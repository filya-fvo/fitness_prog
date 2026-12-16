"""Deterministic audit of the exercise catalog, manifest and local GIF files."""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from collections import Counter
from pathlib import Path

from PIL import Image

from audit_exercise_images import (
    VALID_LICENSES, audit_images, credit_matches, load_media_credits,
)


REPO = Path(__file__).resolve().parents[2]
SEED = REPO / "backend" / "scripts" / "seed_content" / "exercises.json"
GIFS = REPO / "frontend" / "public" / "exercise-gifs"
MANIFEST = GIFS / "exercise-gifs-manifest.json"
DEFAULT_REPORT = REPO / "docs" / "EXERCISE_MEDIA_AUDIT_2026-08-20.md"
FILFIT_ANIMATION_SOURCE = "source:filfit-illustrated"

# These catalog entries intentionally share one accurate source animation.
ACCEPTABLE_SHARED_MEDIA = {
    "0375-9XjtHvS.gif": {
        "Пуловер с гантелью",
        "Пуловер с гантелью лёжа поперёк скамьи",
    },
    "0334-DsgkuIt.gif": {
        "Разводка гантелей в стороны",
        "Махи гантелями в стороны",
    },
    "3305-f7Y9eDZ.gif": {
        "Присед с жимом над головой",
        "Комплекс присед + жим",
    },
}


def load_json(path: Path) -> list[dict]:
    return json.loads(path.read_text(encoding="utf-8"))


def audit() -> tuple[list[dict[str, str]], list[str]]:
    seed = load_json(SEED)
    manifest_rows = load_json(MANIFEST)
    manifest = {str(row["name_ru"]): row for row in manifest_rows}
    errors: list[str] = audit_images(seed)
    rows: list[dict[str, str]] = []
    credits = load_media_credits()
    local_videos = {
        row["video_url"] for row in seed if (row.get("video_url") or "").startswith("/exercise-videos/")
    }
    if set(credits) != local_videos:
        errors.append("Состав источников локальных видео не совпадает с seed.")

    seed_names = [str(row["name_ru"]) for row in seed]
    manifest_names = [str(row["name_ru"]) for row in manifest_rows]
    if len(seed_names) != len(set(seed_names)):
        errors.append("В seed есть повторяющиеся названия упражнений.")
    if len(manifest_names) != len(set(manifest_names)):
        errors.append("В manifest есть повторяющиеся названия упражнений.")
    if set(seed_names) != set(manifest_names):
        errors.append("Состав manifest не совпадает с активным seed-каталогом.")

    media_uses = Counter(Path(str(row.get("animation_url") or "")).name for row in seed)
    media_uses.pop("", None)
    users_by_file: dict[str, set[str]] = {}
    for row in seed:
        filename = Path(str(row.get("animation_url") or "")).name
        if filename:
            users_by_file.setdefault(filename, set()).add(str(row["name_ru"]))

    for filename, users in users_by_file.items():
        if len(users) > 1 and ACCEPTABLE_SHARED_MEDIA.get(filename) != users:
            errors.append(f"Непроверенное совместное медиа {filename}: {', '.join(sorted(users))}")

    referenced_gifs = set(users_by_file)
    local_gifs = {path.name for path in GIFS.iterdir() if path.is_file() and path.suffix.lower() == ".gif"}
    orphan_gifs = sorted(local_gifs - referenced_gifs)
    backup_gifs = sorted(path.name for path in GIFS.glob("*.gif_bk") if path.is_file())
    if orphan_gifs:
        errors.append(f"Неиспользуемые GIF в runtime-каталоге: {', '.join(orphan_gifs)}")
    if backup_gifs:
        errors.append(f"Резервные GIF попали в runtime-каталог: {', '.join(backup_gifs)}")

    for row in seed:
        name = str(row["name_ru"])
        tags = {str(tag) for tag in row.get("tags") or []}
        source_ids = sorted(tag[3:] for tag in tags if tag.startswith("ds:"))
        source_id = source_ids[0] if len(source_ids) == 1 else ""
        filfit_animation = FILFIT_ANIMATION_SOURCE in tags
        animation = str(row.get("animation_url") or "")
        filename = Path(animation).name
        manifest_row = manifest.get(name)

        video_url = row.get("video_url")
        if video_url in local_videos:
            credit = credits.get(video_url, {})
            video_path = GIFS.parent / video_url.lstrip("/")
            if (
                not manifest_row or not credit_matches(manifest_row, credit)
                or not credit.get("source_url", "").startswith("https://")
                or not credit.get("license_label")
                or VALID_LICENSES.get(credit.get("license_url", "")) != credit["license_label"]
                or not credit.get("reviewed_on") or not video_path.is_file()
                or hashlib.sha256(video_path.read_bytes()).hexdigest() != manifest_row.get("video_sha256")
            ):
                errors.append(f"{name}: локальное видео не совпадает с проверенным файлом.")
        if manifest_row is None:
            errors.append(f"{name}: отсутствует в manifest.")

        if animation:
            status = "допустимый вариант" if media_uses[filename] > 1 else "точное"
            if "media:no-exact-gif" in tags:
                errors.append(f"{name}: GIF назначен, но оставлен тег media:no-exact-gif.")
            if "media:verified" not in tags or not any(
                re.fullmatch(r"media:reviewed:\d{4}-\d{2}-\d{2}", tag) for tag in tags
            ):
                errors.append(f"{name}: активный GIF не прошёл зафиксированную визуальную проверку.")
            if not animation.startswith("/exercise-gifs/"):
                errors.append(f"{name}: некорректный локальный URL {animation}.")
            if filfit_animation:
                approval = (manifest_row or {}).get("owner_approved_on", "")
                checksum = (manifest_row or {}).get("animation_sha256", "")
                if (
                    source_ids or not re.fullmatch(r"filfit-[a-z0-9-]+-[0-9a-f]{12}\.gif", filename)
                    or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", approval)
                    or not re.fullmatch(r"[0-9a-f]{64}", checksum)
                    or not filename.endswith(f"-{checksum[:12]}.gif")
                ):
                    errors.append(f"{name}: отсутствует согласование или отпечаток анимации FilFit.")
            elif not source_id.isdigit() or not filename.startswith(f"{source_id}-"):
                errors.append(f"{name}: файл не соответствует source ds:{source_id}.")
            if manifest_row and (
                str(manifest_row.get("file") or "") != filename
                or str(manifest_row.get("animation_url") or "") != animation
            ):
                errors.append(f"{name}: seed и manifest расходятся.")
            file_path = GIFS / filename
            if not file_path.is_file() or file_path.stat().st_size < 500:
                errors.append(f"{name}: файл отсутствует или пуст: {filename}.")
            elif file_path.read_bytes()[:6] not in {b"GIF87a", b"GIF89a"}:
                errors.append(f"{name}: файл не является GIF: {filename}.")
            else:
                checksum = (manifest_row or {}).get("animation_sha256")
                if checksum and hashlib.sha256(file_path.read_bytes()).hexdigest() != checksum:
                    errors.append(f"{name}: файл отличается от проверенной версии.")
                with Image.open(file_path) as gif:
                    if not gif.is_animated:
                        errors.append(f"{name}: GIF содержит один кадр.")
        else:
            status = "отклонено: нет точного GIF" if "media:no-exact-gif" in tags else "отсутствует"
            if "media:no-exact-gif" not in tags:
                errors.append(f"{name}: медиа отсутствует без причины.")
            if manifest_row and (
                str(manifest_row.get("file") or "")
                or str(manifest_row.get("animation_url") or "")
            ):
                errors.append(f"{name}: manifest назначает медиа, отсутствующее в seed.")

        source_label = "FilFit" if filfit_animation else f"ds:{source_id}" if source_id else "—"
        rows.append(
            {
                "name": name,
                "status": status,
                "source": source_label,
                "source_name": name,
                "file": filename or "—",
            }
        )

    return rows, errors


def write_report(path: Path, rows: list[dict[str, str]], errors: list[str]) -> None:
    counts = Counter(row["status"] for row in rows)
    lines = [
        "# Аудит медиа упражнений",
        "",
        "Проверены seed-каталог, manifest, идентификаторы источника `ds:<id>`, наличие файлов и GIF-сигнатуры.",
        "У активных анимаций проверяется дата покадровой визуальной проверки в теге `media:reviewed:YYYY-MM-DD`.",
        "Совместное использование одного файла разрешено только для явно перечисленных синонимов/вариантов.",
        "",
        f"- Проверено: **{len(rows)} из {len(rows)} упражнений (100%)**.",
        f"- Точное медиа: **{counts['точное']}**.",
        f"- Допустимые варианты: **{counts['допустимый вариант']}**.",
        f"- Осознанно отклонено из-за отсутствия точного GIF: **{counts['отклонено: нет точного GIF']}**.",
        f"- Ошибки: **{len(errors)}**.",
        "- «Планка»: файл `2135-VBAWRPG.gif` визуально проверен — обычная планка на предплечьях; включён в каталог.",
        "- «Боковая планка»: `0705-RKjH6Lt.gif` визуально подтверждён как точное упражнение; "
        "кандидат `3544-5VXmnV5.gif` отклонён.",
        "- «Приседания со своим весом»: `3119-75Bgtjy.gif` визуально подтверждён как "
        "обычное приседание без прыжка и отягощения.",
        "- «Болгарские приседания без веса»: кандидат `2368-9E25EOx.gif` отклонён, потому что показывает сплит-присед без задней опоры.",
        "- Для карточек без точного GIF исправлены техника и исходное положение; похожее движение больше не выдаётся за требуемое.",
        "",
    ]
    if errors:
        lines.extend(["## Ошибки", "", *[f"- {error}" for error in errors], ""])
    lines.extend(
        [
            "## Полный перечень",
            "",
            "| Упражнение | Статус | Источник | Каталожное имя | Файл |",
            "|---|---|---|---|---|",
        ]
    )
    for row in rows:
        values = [row["name"], row["status"], row["source"], row["source_name"], row["file"]]
        lines.append("| " + " | ".join(value.replace("|", "\\|") for value in values) + " |")
    lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--report", type=Path, default=None)
    args = parser.parse_args()
    rows, errors = audit()
    if args.report:
        write_report(args.report, rows, errors)
    counts = Counter(row["status"] for row in rows)
    print(
        f"checked={len(rows)} exact={counts['точное']} variants={counts['допустимый вариант']} "
        f"rejected={counts['отклонено: нет точного GIF']} errors={len(errors)}"
    )
    for error in errors:
        print(f"ERROR: {error}")
    raise SystemExit(1 if errors else 0)


if __name__ == "__main__":
    main()
