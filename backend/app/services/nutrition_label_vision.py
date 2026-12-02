"""Local nutrition-label OCR and conservative nutrient extraction."""

from __future__ import annotations

import re
from urllib.parse import urlsplit

import httpx
from loguru import logger
from app.core.config import Settings
from app.schemas.nutrition import NutritionLabelRecognitionResponse

MAX_LABEL_IMAGE_BYTES = 8 * 1024 * 1024
SUPPORTED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp"}
_NUMBER_RE = r"(\d{1,4}(?:[.,]\d{1,3})?)"
_NUTRIENT_PATTERNS = {
    "proteins_g": r"белк\w*|белок\w*|proteins?",
    "fats_g": r"жир\w*|fats?",
    "carbs_g": r"углевод\w*|carbohydrates?|carbs",
    "fiber_g": r"клетчат\w*|пищев\w*\s+волок\w*|fib(?:er|re)",
    # Sucrose is a subcomponent, not the total amount of sugars.
    "sugars_g": r"сахар(?:а|ы|ов)?|sugars?",
    "salt_g": r"соль|соли|salt",
}
_NUTRIENT_LABEL_RE = re.compile(
    "|".join(rf"(?P<{field}>\b(?:{pattern})\b)" for field, pattern in _NUTRIENT_PATTERNS.items()),
    re.IGNORECASE,
)
_NUTRITION_HEADER_RE = re.compile(
    r"\b(?:пищев\w*\s+цен(?:н)?ос\w*|"
    r"цен(?:н)?ос\w*\s*(?:(?:на|в)\s*)?\d{1,4}\s*(?:г|g|мл|ml)\b|"
    r"nutrition(?:al)?\s+(?:facts|information|value))\b",
    re.IGNORECASE,
)
_SECTION_END_RE = re.compile(
    r"\b(?:состав|ингредиент\w*|ingredients?|способ\s+приготов\w*|"
    r"условия\s+хран\w*|хранить|изготовител\w*|производител\w*|"
    r"срок\s+годност\w*|масса\s+нетто|net\s+weight|best\s+before)\b",
    re.IGNORECASE,
)
_VALUE_AFTER_LABEL_RE = re.compile(r"^[\s:;=–—-]*(?:\([гg]\)\s*)?" + _NUMBER_RE)
_PER_100_RE = re.compile(r"(?:на|в|per)\s*100\s*(?:г(?:р)?|g|мл|ml)\b", re.IGNORECASE)
_SERVING_RE = re.compile(r"(?:порц\w*|serving)[^\d]{0,20}" + _NUMBER_RE + r"\s*(?:г|g|мл|ml)\b", re.IGNORECASE)
_SERVING_COLUMN_RE = re.compile(r"\b(?:порци[яию]|serving|portion)\b", re.IGNORECASE)
_LOCAL_OCR_HOSTS = {"ocr", "localhost", "127.0.0.1", "::1"}


class NutritionLabelImageError(ValueError):
    """The uploaded file is not a supported, bounded image."""


class NutritionLabelUnavailable(RuntimeError):
    """The local OCR service is unavailable."""


class NutritionLabelInvalidResponse(RuntimeError):
    """A local service returned no usable structured result."""


def is_local_ocr_config(settings: Settings) -> bool:
    parsed = urlsplit(settings.ocr_base_url.strip())
    return parsed.scheme == "http" and (parsed.hostname or "").casefold() in _LOCAL_OCR_HOSTS


def detect_image_mime(data: bytes) -> str | None:
    if len(data) >= 3 and data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if len(data) >= 8 and data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


async def read_label_image(upload) -> tuple[bytes, str]:
    """Read one upload with a hard limit and verify its magic bytes."""
    data = await upload.read(MAX_LABEL_IMAGE_BYTES + 1)
    if not data:
        raise NutritionLabelImageError("empty_image")
    if len(data) > MAX_LABEL_IMAGE_BYTES:
        raise NutritionLabelImageError("image_too_large")
    detected = detect_image_mime(data)
    if detected not in SUPPORTED_IMAGE_TYPES:
        raise NutritionLabelImageError("unsupported_image")
    declared = str(getattr(upload, "content_type", "") or "").lower()
    if declared and declared not in SUPPORTED_IMAGE_TYPES:
        raise NutritionLabelImageError("unsupported_image")
    return data, detected


def _decimal(raw: str) -> float:
    return float(raw.replace(",", "."))


def _nutrition_lines(text: str) -> list[str]:
    """Keep nutrition rows, excluding ingredient percentages and package metadata."""
    header = _NUTRITION_HEADER_RE.search(text)
    block = text[header.start() :] if header else text
    if header:
        preceding = text[: header.start()].strip().splitlines()
        if preceding and re.match(
            r"^\s*(?:порц\w*|serving|(?:на|в|per)\s*100)\b", preceding[-1], re.IGNORECASE
        ):
            block = preceding[-1] + "\n" + block
    end = _SECTION_END_RE.search(block)
    if end:
        block = block[: end.start()]
    lines = [line.strip() for line in block.splitlines() if line.strip()]
    if header:
        return lines
    # A tight OCR crop may contain only standalone rows without a heading.
    for index, line in enumerate(lines):
        if _NUTRIENT_LABEL_RE.match(line) or re.match(
            r"(?:total\s+fat|энерг\w*|energy|ккал|kcal|порц\w*|serving|"
            r"(?:на|в|per)\s*100\s*(?:г|g|мл|ml))\b", line, re.IGNORECASE
        ):
            return lines[index:]
    return []


def _line_value(lines: list[str], field: str) -> float | None:
    for index, line in enumerate(lines):
        labels = list(_NUTRIENT_LABEL_RE.finditer(line))
        for position, label in enumerate(labels):
            if label.lastgroup != field:
                continue
            next_label = labels[position + 1] if position + 1 < len(labels) else None
            segment = line[label.end() : next_label.start() if next_label else len(line)]
            match = _VALUE_AFTER_LABEL_RE.match(segment)
            if match:
                return _decimal(match.group(1))
            if next_label:
                continue
            # Tesseract can put a row label and value on adjacent lines. Never
            # borrow a number from the next nutrient or the energy row.
            for following in lines[index + 1 : index + 3]:
                match = _VALUE_AFTER_LABEL_RE.match(following)
                if match:
                    return _decimal(match.group(1))
                if _NUTRIENT_LABEL_RE.search(following) or re.search(
                    r"энерг|energy|ккал|kcal|кдж|kj", following, re.IGNORECASE
                ):
                    break
    return None


def _energy_kcal(lines: list[str]) -> float | None:
    for index, line in enumerate(lines):
        lowered = line.casefold()
        if not any(word in lowered for word in ("энерг", "energy", "ккал", "kcal")):
            continue
        window = " ".join(lines[index : index + 2]).casefold()
        kcal = re.search(_NUMBER_RE + r"\s*(?:ккал|kcal)", window)
        if not kcal:
            kcal = re.search(r"(?:ккал|kcal)\s*[:=-]?\s*" + _NUMBER_RE, window)
        if kcal:
            return _decimal(kcal.group(1))
        kj = re.search(_NUMBER_RE + r"\s*(?:кдж|кд?ж|kj)", window)
        if not kj:
            kj = re.search(r"(?:кдж|кд?ж|kj)\s*[:=-]?\s*" + _NUMBER_RE, window)
        if kj:
            converted = _decimal(kj.group(1)) / 4.184
            # OCR can drop the first letter of «ккал». Use the printed number
            # only when the adjacent kilojoule value corroborates it.
            truncated = re.search(_NUMBER_RE + r"\s*кал\s*[/|]\s*" + _NUMBER_RE + r"\s*кдж\b", window)
            if truncated:
                printed = _decimal(truncated.group(1))
                paired = _decimal(truncated.group(2)) / 4.184
                if abs(printed - paired) <= 1:
                    return printed
            return round(converted, 1)
    return None


def parse_ocr_text(text: str, *, ocr_confidence: float = 0.0) -> NutritionLabelRecognitionResponse:
    """Extract only explicit values; never infer a missing nutrient."""
    normalized = re.sub(r"[ \t]+", " ", text.replace("\u00a0", " ")).strip()
    lines = _nutrition_lines(normalized)
    joined = "\n".join(lines).casefold()
    basis_100 = _PER_100_RE.search(joined)
    if not basis_100:
        basis_100 = re.search(
            r"пищев\w*\s+ценност\w*\s*100\s*(?:г(?:р)?|мл)\b", joined
        )
    serving_match = _SERVING_RE.search(joined)
    serving = _decimal(serving_match.group(1)) if serving_match else None
    warnings: list[str] = []
    for index, header in enumerate(lines):
        if not (_PER_100_RE.search(header) and _SERVING_COLUMN_RE.search(header)):
            continue
        columns = header.split("|")
        if len(columns) != 2 or sum(bool(_PER_100_RE.search(column)) for column in columns) != 1:
            warnings.append("Не удалось разделить столбцы «на порцию» и «на 100 г/мл».")
            lines = []
            break
        per_100_column = 0 if _PER_100_RE.search(columns[0]) else 1
        selected_lines = []
        for line in lines[index + 1 :]:
            cells = [cell.strip() for cell in line.split("|")]
            if len(cells) == 3:
                selected_lines.append(f"{cells[0]} {cells[per_100_column + 1]}")
            elif len(cells) == 2 and re.search(r"\d", cells[0]) and re.match(r"\d", cells[1]):
                label = re.split(r"\d", cells[0], maxsplit=1)[0]
                selected_lines.append(cells[0] if per_100_column == 0 else f"{label}{cells[1]}")
        if not selected_lines:
            warnings.append("Не удалось разделить значения по столбцам этикетки.")
        lines = selected_lines
        break
    else:
        if basis_100 and _SERVING_COLUMN_RE.search(joined) and any(
            (len(list(_NUTRIENT_LABEL_RE.finditer(line))) == 1 and len(re.findall(_NUMBER_RE, line)) > 1)
            or len(re.findall(_NUMBER_RE + r"\s*(?:ккал|kcal)", line, re.IGNORECASE)) > 1
            or len(re.findall(_NUMBER_RE + r"\s*(?:кдж|kj)", line, re.IGNORECASE)) > 1
            for line in lines
        ):
            warnings.append("Не удалось разделить столбцы «на порцию» и «на 100 г/мл».")
            lines = []
    values = {field: _line_value(lines, field) for field in _NUTRIENT_PATTERNS}
    calories = _energy_kcal(lines)
    basis_label: str | None = None
    factor = 1.0
    if basis_100:
        basis_label = "На 100 г/мл"
    elif serving:
        basis_label = f"Порция {serving:g} г/мл; пересчитано на 100"
        factor = 100.0 / serving
    elif any(value is not None for value in [calories, *values.values()]):
        basis_label = "Основа не распознана"
        warnings.append("Проверьте, указаны ли значения на 100 г или на порцию")

    def scaled(value: float | None, maximum: float) -> float | None:
        if value is None:
            return None
        result = round(value * factor, 2)
        return result if 0 <= result <= maximum else None

    nutrients = {field: scaled(value, 100) for field, value in values.items()}
    calories = scaled(calories, 1200)
    recognized = calories is not None or any(value is not None for value in nutrients.values())
    if not recognized:
        warnings.append("Пищевая ценность не распознана; попробуйте снять этикетку крупнее")
    confidence = min(max(float(ocr_confidence), 0.0), 1.0)
    if recognized and confidence == 0:
        confidence = 0.45
    return NutritionLabelRecognitionResponse(
        recognized=recognized,
        name_ru=None,
        basis_label=basis_label,
        serving_grams=serving,
        calories_kcal=calories,
        confidence=round(confidence, 2),
        warnings=warnings,
        **nutrients,
    )


async def recognize_nutrition_label(
    data: bytes,
    mime_type: str,
    settings: Settings,
) -> NutritionLabelRecognitionResponse:
    """Run local OCR and conservatively extract editable label fields."""
    if not is_local_ocr_config(settings):
        logger.error("local_ocr_rejected_non_local_configuration")
        raise NutritionLabelUnavailable("local_ocr_non_local_url")
    try:
        async with httpx.AsyncClient(timeout=settings.ocr_timeout_seconds) as client:
            response = await client.post(
                f"{settings.ocr_base_url.rstrip('/')}/recognize",
                headers={"Content-Type": mime_type},
                content=data,
            )
            response.raise_for_status()
        payload = response.json()
        text = str(payload["text"]).strip()
        confidence = float(payload.get("confidence") or 0)
    except (httpx.HTTPError, KeyError, TypeError, ValueError) as exc:
        logger.warning("local_ocr_failed err_type={}", type(exc).__name__)
        raise NutritionLabelUnavailable("local_ocr_unavailable") from exc

    # Never queue label photos behind the single-slot language model: a model
    # may guess absent values, while the editable OCR draft is deterministic.
    return parse_ocr_text(text, ocr_confidence=confidence)
