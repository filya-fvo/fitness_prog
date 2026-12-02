import pytest

from app.core.config import Settings
from app.services import nutrition_label_vision
from app.services.nutrition_label_vision import (
    MAX_LABEL_IMAGE_BYTES,
    NutritionLabelImageError,
    detect_image_mime,
    parse_ocr_text,
    read_label_image,
)


class FakeUpload:
    def __init__(self, data: bytes, content_type: str = "image/jpeg") -> None:
        self.data = data
        self.content_type = content_type

    async def read(self, size: int) -> bytes:
        return self.data[:size]


@pytest.mark.parametrize("reverse", [False, True])
@pytest.mark.parametrize("serving_label", ["Serving 50 g", "Per serving"])
def test_parser_uses_explicit_per_100_column(reverse, serving_label):
    rows = [
        ("", serving_label, "per 100 g"),
        ("Energy ", "120 kcal", "240 kcal"),
        ("Protein ", "6 g", "12 g"),
        ("Fat ", "4 g", "8 g"),
        ("Carbohydrates ", "15 g", "30 g"),
    ]
    label = "Nutrition facts\n" + "\n".join(
        name + " | ".join((per_100, serving) if reverse else (serving, per_100))
        for name, serving, per_100 in rows
    )
    parsed = parse_ocr_text(label)
    assert (parsed.calories_kcal, parsed.proteins_g, parsed.fats_g, parsed.carbs_g) == (240, 12, 8, 30)


@pytest.mark.parametrize("separator", [" ", "\n"])
def test_parser_does_not_guess_unaligned_serving_and_per_100_columns(separator):
    parsed = parse_ocr_text(f"Nutrition facts\nServing 50 g{separator}per 100 g\nEnergy 120 kcal 240 kcal\nProtein 6 g 12 g")
    assert parsed.recognized is False
    assert parsed.calories_kcal is None
    assert any("столбц" in warning for warning in parsed.warnings)


class FakeOcrResponse:
    def raise_for_status(self) -> None:
        return None

    def json(self) -> dict:
        return {
            "text": (
                "Пищевая ценность на 100 г\n"
                "Энергетическая ценность 929 кДж / 222 ккал\n"
                "Белки 7,5 г\nЖиры 12 г\nУглеводы 21 г"
            ),
            "confidence": 0.86,
        }


class FakeOcrClient:
    requests: list[dict] = []

    def __init__(self, **_kwargs: object) -> None:
        pass

    async def __aenter__(self) -> "FakeOcrClient":
        return self

    async def __aexit__(self, *_args: object) -> None:
        return None

    async def post(self, url: str, *, headers: dict, content: bytes) -> FakeOcrResponse:
        self.requests.append({"url": url, "headers": headers, "content": content})
        return FakeOcrResponse()


def test_detect_image_mime_uses_magic_bytes():
    assert detect_image_mime(b"\xff\xd8\xffrest") == "image/jpeg"
    assert detect_image_mime(b"\x89PNG\r\n\x1a\nrest") == "image/png"
    assert detect_image_mime(b"RIFF1234WEBPrest") == "image/webp"
    assert detect_image_mime(b"not-an-image") is None


@pytest.mark.asyncio
async def test_read_label_image_rejects_oversize_and_fake_image():
    with pytest.raises(NutritionLabelImageError, match="image_too_large"):
        await read_label_image(FakeUpload(b"\xff\xd8\xff" + b"x" * MAX_LABEL_IMAGE_BYTES))
    with pytest.raises(NutritionLabelImageError, match="unsupported_image"):
        await read_label_image(FakeUpload(b"plain text"))


def test_parser_keeps_kilojoules_separate_and_reads_decimal_comma():
    parsed = parse_ocr_text(
        "Пищевая ценность на 100 г\n"
        "Энергетическая ценность 929 кДж / 222 ккал\n"
        "Белки 7,5 г\nЖиры 12 г\nУглеводы 21 г",
        ocr_confidence=0.84,
    )

    assert parsed.recognized is True
    assert parsed.calories_kcal == 222
    assert parsed.proteins_g == 7.5
    assert parsed.fats_g == 12
    assert parsed.carbs_g == 21
    assert parsed.basis_label == "На 100 г/мл"


def test_parser_recovers_ocr_truncated_kcal_unit_when_kilojoules_confirm_it():
    parsed = parse_ocr_text(
        "Пищевая ценность на 100 г\n"
        "Энергетическая ценность: 449 кал/1879 кДж, белки 4.7 г"
    )
    assert parsed.calories_kcal == 449
    assert parsed.proteins_g == 4.7


def test_parser_does_not_use_an_unconfirmed_or_inconsistent_truncated_unit():
    assert parse_ocr_text("Энергетическая ценность: 449 кал").calories_kcal is None
    assert parse_ocr_text("Энергетическая ценность: 900 кал/1879 кДж").calories_kcal == 449.1


def test_parser_converts_explicit_serving_values_to_per_100():
    parsed = parse_ocr_text(
        "Порция 40 г\nЭнергетическая ценность 100 ккал\nБелки 4 г\nЖиры 2 г\nУглеводы 10 г"
    )

    assert parsed.calories_kcal == 250
    assert parsed.proteins_g == 10
    assert parsed.fats_g == 5
    assert parsed.carbs_g == 25
    assert parsed.serving_grams == 40


def test_parser_reads_values_split_onto_the_next_ocr_line():
    parsed = parse_ocr_text(
        "Пищевая ценность в 100 гр\n"
        "Энергетическая ценность\n929 кДж / 222 ккал\n"
        "Белок\n7,5 г\nЖиры\n12 г\nУглеводы\n21 г"
    )

    assert parsed.recognized is True
    assert parsed.calories_kcal == 222
    assert parsed.proteins_g == 7.5
    assert parsed.fats_g == 12
    assert parsed.carbs_g == 21
    assert parsed.basis_label == "На 100 г/мл"


@pytest.mark.parametrize(
    "text",
    [
        "Состав: сахар, какао 12%, соль 3 г.",
        "Пищевая ценность 100 г: белки 4 г. Состав: сахар, какао 12%.",
        "Пищевая ценность 100 г: белки 4 г.\nСостав:\nсахар 12 г, соль 3 г.",
    ],
)
def test_parser_does_not_extract_nutrients_from_ingredients(text: str):
    parsed = parse_ocr_text(text)

    assert parsed.sugars_g is None
    assert parsed.salt_g is None


def test_parser_keeps_total_sugars_separate_from_sucrose():
    parsed = parse_ocr_text(
        "Пищевая ценность 100 г: углеводы 63 г, сахароза 53,5 г, сахара 60 г."
    )

    assert parsed.sugars_g == 60


def test_parser_does_not_take_the_next_nutrient_value_on_the_same_line():
    parsed = parse_ocr_text("Пищевая ценность 100 г: белки —, жиры 12 г, углеводы 21 г.")

    assert parsed.proteins_g is None
    assert parsed.fats_g == 12


def test_parser_keeps_english_label_and_unknown_basis_compatibility():
    parsed = parse_ocr_text("Nutrition facts per 100 g\nProtein 7.5 g\nTotal Fat 12 g\nSugars 3 g")

    assert parsed.basis_label == "На 100 г/мл"
    assert parsed.proteins_g == 7.5
    assert parsed.fats_g == 12
    assert parsed.sugars_g == 3


def test_parser_preserves_serving_basis_before_the_nutrition_heading():
    parsed = parse_ocr_text("Порция 40 г\nПищевая ценность\nБелки 4 г\nЖиры 2 г")

    assert parsed.serving_grams == 40
    assert parsed.proteins_g == 10
    assert parsed.fats_g == 5


@pytest.mark.asyncio
async def test_recognition_sends_image_only_to_local_ocr(
    monkeypatch: pytest.MonkeyPatch,
):
    FakeOcrClient.requests.clear()
    monkeypatch.setattr(nutrition_label_vision.httpx, "AsyncClient", FakeOcrClient)

    settings = Settings(
        ocr_base_url="http://ocr:8090",
        llm_provider="local",
        llm_base_url="http://llm:8080/v1",
    )

    result = await nutrition_label_vision.recognize_nutrition_label(
        b"\xff\xd8\xffphoto", "image/jpeg", settings
    )

    assert result.calories_kcal == 222
    assert result.proteins_g == 7.5
    assert FakeOcrClient.requests[0]["url"] == "http://ocr:8090/recognize"
    assert FakeOcrClient.requests[0]["content"] == b"\xff\xd8\xffphoto"


@pytest.mark.asyncio
async def test_external_ocr_host_is_rejected_before_sending_image(
    monkeypatch: pytest.MonkeyPatch,
):
    FakeOcrClient.requests.clear()
    monkeypatch.setattr(nutrition_label_vision.httpx, "AsyncClient", FakeOcrClient)
    settings = Settings(ocr_base_url="https://vision.example.com")

    with pytest.raises(nutrition_label_vision.NutritionLabelUnavailable):
        await nutrition_label_vision.recognize_nutrition_label(
            b"\xff\xd8\xffphoto", "image/jpeg", settings
        )

    assert FakeOcrClient.requests == []
def test_split_nutrition_heading_and_energy_on_the_value_line() -> None:
    result = parse_ocr_text(
        "Состав: сахар, какао 12%.\nПищевая\n"
        "ценнос на 100 г: белки 11 г, жиры 13,1 г. Энергетическая\n"
        "ценность на 100 г: 407 ккал."
    )
    assert result.proteins_g == 11
    assert result.fats_g == 13.1
    assert result.calories_kcal == 407


def test_numeric_continuation_before_an_energy_label_is_not_lost() -> None:
    result = parse_ocr_text(
        "Пищевая ценность 100 г: жир -\n"
        "99,9 г, витамин Е 40 мг. Энергетическая\n"
        "ценность: 899 ккал."
    )
    assert result.fats_g == 99.9
