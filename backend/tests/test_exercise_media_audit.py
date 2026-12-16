from __future__ import annotations

import json
import sys
from pathlib import Path


SCRIPTS = Path(__file__).resolve().parents[1] / "scripts"
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

from audit_exercise_media import audit  # noqa: E402
from audit_exercise_images import audit_images  # noqa: E402


def test_every_seed_exercise_has_audited_media_status() -> None:
    rows, errors = audit()
    seed = json.loads(
        (Path(__file__).resolve().parents[1] / "scripts" / "seed_content" / "exercises.json")
        .read_text(encoding="utf-8")
    )

    assert len(rows) == len(seed)
    assert not errors
    assert all(row["status"] != "отсутствует" for row in rows)


def test_verified_core_media_and_rejected_split_squat_are_explicit() -> None:
    rows, _ = audit()
    by_name = {row["name"]: row for row in rows}

    assert by_name["Планка"]["file"] == "2135-VBAWRPG.gif"
    assert by_name["Планка"]["status"] == "точное"
    assert by_name["Боковая планка"]["file"] == "0705-RKjH6Lt.gif"
    assert by_name["Боковая планка"]["status"] == "точное"
    assert by_name["Болгарские приседания без веса"]["file"] == "—"
    assert by_name["Болгарские приседания без веса"]["status"] == "отклонено: нет точного GIF"


def test_complete_picture_cannot_be_replaced_with_initial_phase() -> None:
    seed = json.loads((SCRIPTS / "seed_content/exercises.json").read_text(encoding="utf-8"))
    seed[0]["image_url"] = seed[0]["thumbnail_url"]
    assert any("image_url" in error for error in audit_images(seed))


def test_catalog_media_matches_movement_and_replaces_dvids() -> None:
    rows, _ = audit()
    files = {row["name"]: row["file"] for row in rows}

    assert files["Дровосек на блоке сверху вниз"] == "0862-fhZQPlV.gif"
    assert files["Жим штанги на наклонной скамье"] == "0047-3TZduzM.gif"
    assert files["Кроссовер на верхних блоках"] == "0227-Pr9Rhf4.gif"
    assert files["Разводка в наклоне"] == "0380-v1qBec9.gif"
    assert files["Жим вверх в тренажёре сидя"] == "2318-dNFYIU1.gif"
    assert files["Разведение одной руки в наклоне с резинкой"].startswith("filfit-band-single-arm-rear-delt-raise-")
    assert files["Подъём руки в сторону с резинкой"].startswith("filfit-band-single-arm-lateral-raise-")


def test_reviewed_release_keeps_two_exercise_photos_without_gifs() -> None:
    seed = json.loads((SCRIPTS / "seed_content/exercises.json").read_text(encoding="utf-8"))
    by_name = {row["name_ru"]: row for row in seed}
    for name in (
        "Сгибание ноги лёжа на нижнем блоке",
        "Разгибания рук из-за головы с резинкой",
    ):
        assert by_name[name]["animation_url"] is None
        assert by_name[name]["image_url"]
        assert by_name[name]["thumbnail_url"]

    original_gifs = {row["name_ru"] for row in seed if "source:filfit-illustrated" in row["tags"]}
    assert len(original_gifs) == 8
