# -*- coding: utf-8 -*-
"""Seed catalog consistency (no DB required)."""
from __future__ import annotations

import json
from pathlib import Path

SEED = Path(__file__).resolve().parents[1] / "scripts" / "seed_content"
GIFS = Path(__file__).resolve().parents[2] / "frontend" / "public" / "exercise-gifs"
THUMBNAILS = Path(__file__).resolve().parents[2] / "frontend" / "public" / "exercise-thumbnails"
FITNESSSCAPE = "source:fitnessscape-incline-press"


def test_exercises_seed_has_traceable_media_and_unique_names() -> None:
    rows = json.loads((SEED / "exercises.json").read_text(encoding="utf-8"))
    assert len(rows) >= 80
    names = [r["name_ru"] for r in rows]
    assert len(names) == len(set(names))
    sources = {
        row["name_ru"]: row
        for row in json.loads((GIFS / "exercise-gifs-manifest.json").read_text(encoding="utf-8"))
    }
    missing = []
    for r in rows:
        au = r.get("animation_url") or ""
        tags = {str(tag) for tag in (r.get("tags") or [])}
        if not au:
            assert "media:no-exact-gif" in tags, r["name_ru"]
            continue
        assert au.startswith("/exercise-gifs/"), r["name_ru"]
        source_ids = [tag[3:] for tag in tags if tag.startswith("ds:")]
        if FITNESSSCAPE in tags:
            source = sources[r["name_ru"]]
            assert not source_ids
            assert source["animation_url"] == au
            assert source["author"] == "FitnessScape"
            assert source["source_url"] == "https://commons.wikimedia.org/wiki/File:Incline_press_-_exercise_demonstration_video.webm"
            assert source["license_url"] == "https://creativecommons.org/licenses/by/3.0/"
        else:
            assert len(source_ids) == 1, f"untraceable gif: {r['name_ru']}"
            assert source_ids[0].isdigit(), f"invalid source id: {r['name_ru']}"
            assert Path(au).name.startswith(f"{source_ids[0]}-"), r["name_ru"]
        fp = GIFS / Path(au).name
        if not fp.is_file() or fp.stat().st_size < 500:
            missing.append(r["name_ru"])
    assert not missing, f"missing gif files: {missing[:10]}"


def test_runtime_media_contains_only_catalog_assets() -> None:
    rows = json.loads((SEED / "exercises.json").read_text(encoding="utf-8"))
    expected_gifs = {
        Path(str(row["animation_url"])).name
        for row in rows
        if row.get("animation_url")
    }
    actual_gifs = {path.name for path in GIFS.iterdir() if path.suffix.lower() == ".gif"}
    expected_thumbnails = {
        Path(row["animation_url"]).with_suffix(".png").name
        for row in rows
        if row.get("animation_url") and FITNESSSCAPE not in row.get("tags", [])
    }
    actual_thumbnails = {path.name for path in THUMBNAILS.glob("*.png")}

    assert actual_gifs == expected_gifs
    assert actual_thumbnails == expected_thumbnails
    expected_initial_phases = {
        Path(row["thumbnail_url"]).name for row in rows if row.get("image_url")
    }
    assert {path.name for path in THUMBNAILS.glob("*.webp")} == expected_initial_phases
    assert not list(GIFS.glob("*.gif_bk"))


def test_programs_only_reference_known_exercises() -> None:
    exercises = {
        r["name_ru"]
        for r in json.loads((SEED / "exercises.json").read_text(encoding="utf-8"))
    }
    programs = json.loads((SEED / "programs.json").read_text(encoding="utf-8"))
    assert len(programs) >= 25
    canonical_equipment = {"bodyweight", "bands", "dumbbells", "barbell", "machines"}
    bad: list[str] = []
    for p in programs:
        assert p.get("is_template") is True
        structure = p.get("structure") or {}
        schedule = structure.get("schedule") or []
        assert schedule, p.get("name")
        assert len(schedule) == structure.get("days_per_week"), p.get("name")
        assert set(structure.get("equipment") or []) <= canonical_equipment, p.get("name")
        compact_start = (
            structure.get("level") == "beginner"
            and structure.get("workout_type") == "full_body"
            and structure.get("days_per_week") == 2
        )
        allowed_counts = {5, 6, 7} if compact_start else {6, 7}
        for day in schedule:
            assert day.get("exercises"), p.get("name")
            assert len(day["exercises"]) in allowed_counts, f"{p.get('name')}:{day.get('name')}"
            day_names = [e.get("exercise_name") for e in day["exercises"]]
            assert len(day_names) == len(set(day_names)), f"{p.get('name')}:{day.get('name')}"
            for e in day["exercises"]:
                name = e.get("exercise_name")
                if name not in exercises:
                    bad.append(f"{p.get('name')}:{name}")
    assert not bad, bad[:20]


def test_two_day_beginner_full_body_has_compact_balanced_days() -> None:
    programs = json.loads((SEED / "programs.json").read_text(encoding="utf-8"))
    by_name = {program["name"]: program for program in programs}
    male = by_name["М · Зал · Новичок · Full Body 2 дня"]["structure"]
    female = by_name["Ж · Зал · Новичок · Full Body 2 дня"]["structure"]
    expected_exercises = [
        [
            "Жим ногами", "Жим в тренажёре", "Тяга верхнего блока",
            "Сгибания ног лёжа", "Планка",
        ],
        [
            "Приседания с гантелью у груди", "Тяга горизонтального блока",
            "Жим гантелей на наклонной", "Ягодичный мост", "Мёртвый жук",
        ],
    ]

    assert male["schedule"] == female["schedule"]
    assert male["exclude_warmup"] and female["exclude_warmup"]
    assert [
        [item["exercise_name"] for item in day["exercises"]] for day in male["schedule"]
    ] == expected_exercises
    assert [sum(item["sets"] for item in day["exercises"]) for day in male["schedule"]] == [10, 10]


def test_bodyweight_program_names_match_required_equipment() -> None:
    programs = json.loads((SEED / "programs.json").read_text(encoding="utf-8"))
    named_bodyweight = [program for program in programs if "Свой вес" in program["name"]]

    assert len(named_bodyweight) == 4
    for program in named_bodyweight:
        structure = program["structure"]
        exercise_names = {
            item["exercise_name"].lower()
            for day in structure["schedule"]
            for item in day["exercises"]
        }
        if program["name"].endswith("Свой вес"):
            assert structure["equipment"] == ["bodyweight"], program["name"]
            assert not any("резинк" in name for name in exercise_names), program["name"]
        else:
            assert program["name"].endswith("Свой вес + резинки"), program["name"]
            assert set(structure["equipment"]) == {"bodyweight", "bands"}, program["name"]
            assert any("резинк" in name for name in exercise_names), program["name"]


def test_bodyweight_only_programs_use_no_load_leg_variants() -> None:
    programs = json.loads((SEED / "programs.json").read_text(encoding="utf-8"))
    loaded_generic_names = {
        "Выпады вперёд",
        "Боковые выпады",
        "Болгарские выпады",
        "Подъёмы на носки стоя",
    }
    expected_bodyweight_variants = {
        "Выпады вперёд без веса",
        "Боковые выпады без веса",
        "Болгарские приседания без веса",
        "Подъёмы на носки без веса",
    }
    used_variants: set[str] = set()
    for program in programs:
        equipment = set(program["structure"].get("equipment") or [])
        if equipment & {"dumbbells", "barbell", "machines"}:
            continue
        names = {
            item["exercise_name"]
            for day in program["structure"]["schedule"]
            for item in day["exercises"]
        }
        assert not (names & loaded_generic_names), program["name"]
        used_variants.update(names & expected_bodyweight_variants)
    assert used_variants == expected_bodyweight_variants


def test_corrected_catalog_equipment_and_media_are_explicit() -> None:
    rows = json.loads((SEED / "exercises.json").read_text(encoding="utf-8"))
    by_name = {row["name_ru"]: row for row in rows}

    assert by_name["Планка"]["equipment"] == "свой вес"
    smith_bridge = by_name["Ягодичный мост в машине Смита"]
    assert smith_bridge["animation_url"] is None
    assert "media:no-exact-gif" in smith_bridge["tags"]

    exact_bodyweight_media = {
        "Приседания со своим весом": ("/exercise-gifs/3119-75Bgtjy.gif", "ds:3119"),
        "Боковая планка": ("/exercise-gifs/0705-RKjH6Lt.gif", "ds:0705"),
    }
    for name, (animation_url, source_tag) in exact_bodyweight_media.items():
        assert by_name[name]["animation_url"] == animation_url
        assert source_tag in by_name[name]["tags"]
        assert "media:no-exact-gif" not in by_name[name]["tags"]


def test_hip_adduction_and_abduction_are_available_in_relevant_programs() -> None:
    rows = json.loads((SEED / "exercises.json").read_text(encoding="utf-8"))
    by_name = {row["name_ru"]: row for row in rows}
    expected_media = {
        "Сведение ног в тренажёре": ("/exercise-gifs/0598-oHsrypV.gif", "ds:0598"),
        "Разведение ног в тренажёре": ("/exercise-gifs/0597-CHpahtl.gif", "ds:0597"),
    }
    for name, (animation_url, source_tag) in expected_media.items():
        assert by_name[name]["equipment"] == "тренажёр"
        assert by_name[name]["animation_url"] == animation_url
        assert source_tag in by_name[name]["tags"]

    programs = json.loads((SEED / "programs.json").read_text(encoding="utf-8"))
    by_program = {program["name"]: program for program in programs}
    target_programs = [
        by_program["М · Зал · Опытный · Только тренажёры 4 дня"],
        by_program["Ж · Зал · Опытный · Только тренажёры 4 дня"],
        by_program["Ж · Зал · Новичок · Ягодицы + верх"],
        by_program["Ж · Зал · Опытный · Верх/Низ 4 дня"],
    ]
    for program in target_programs:
        names = {
            item["exercise_name"]
            for workout_day in program["structure"]["schedule"]
            for item in workout_day["exercises"]
        }
        assert expected_media.keys() <= names, program["name"]


def test_regular_programs_cover_the_full_sex_location_level_matrix() -> None:
    programs = json.loads((SEED / "programs.json").read_text(encoding="utf-8"))
    regular = [
        program
        for program in programs
        if not (program.get("structure") or {}).get("limitations")
    ]
    expected = {
        (sex, location, level)
        for sex in ("male", "female")
        for location in ("gym", "home", "outdoor")
        for level in ("beginner", "intermediate", "advanced")
    }
    actual = {
        (
            program["structure"]["sex"][0],
            program["structure"]["location"],
            program["structure"]["level"],
        )
        for program in regular
    }
    assert expected <= actual

    outdoor_advanced = [
        program
        for program in regular
        if program["structure"]["location"] == "outdoor"
        and program["structure"]["level"] == "advanced"
    ]
    assert len(outdoor_advanced) == 4
    for sex in ("male", "female"):
        variants = [
            program for program in outdoor_advanced
            if program["structure"]["sex"] == [sex]
        ]
        assert {program["workout_type"] for program in variants} == {
            "strength", "conditioning",
        }
        assert all(program["structure"]["days_per_week"] == 3 for program in variants)
        assert all(program["structure"]["equipment"] == ["bodyweight"] for program in variants)


def test_gym_no_knee_programs_use_loaded_knee_sparing_leg_variants() -> None:
    exercise_rows = json.loads((SEED / "exercises.json").read_text(encoding="utf-8"))
    exercises = {row["name_ru"]: row for row in exercise_rows}
    expected_variants = {
        "Тяга с канатом между ног",
        "Отведение ноги назад в кроссовере",
        "Обратная гиперэкстензия в тренажёре",
        "Ягодичный мост с гантелью",
    }
    assert expected_variants <= exercises.keys()
    for name in expected_variants - {"Ягодичный мост с гантелью"}:
        animation_url = exercises[name].get("animation_url") or ""
        assert animation_url.startswith("/exercise-gifs/"), name

    programs = json.loads((SEED / "programs.json").read_text(encoding="utf-8"))
    gym_no_knee = [
        program
        for program in programs
        if program["structure"].get("location") == "gym"
        and "no_knee" in program["structure"].get("limitations", [])
    ]
    assert len(gym_no_knee) == 6
    knee_dominant = ("присед", "выпад", "разгибания ног", "жим ногами", "прыж")
    for program in gym_no_knee:
        all_names = [
            item["exercise_name"]
            for day in program["structure"]["schedule"]
            for item in day["exercises"]
        ]
        assert "Ягодичный мост" not in all_names
        assert not any(
            token in exercise_name.lower()
            for exercise_name in all_names
            for token in knee_dominant
        )

    female = next(
        program for program in gym_no_knee
        if program["structure"]["sex"] == ["female"]
        and program["structure"]["level"] == "beginner"
    )
    female_days = female["structure"]["schedule"]
    assert female_days[0]["exercises"][4]["exercise_name"] == "Отведение ноги назад в кроссовере"
    assert female_days[1]["exercises"][3]["exercise_name"] == "Ягодичный мост с гантелью"
    assert female_days[2]["exercises"][0]["exercise_name"] == "Тяга с канатом между ног"


def test_serious_programs_cover_both_sexes_and_requested_splits() -> None:
    programs = json.loads((SEED / "programs.json").read_text(encoding="utf-8"))
    names = [p["name"] for p in programs]
    assert len(names) == len(set(names))

    titles = {
        "Опытный · Антагонисты 3 дня": 3,
        "Продвинутый · Сплит 5 дней": 5,
        "Продвинутый · Чередование акцентов": 4,
        "Опытный · Тяни/Жми 4 дня": 4,
        "Опытный · Только тренажёры 4 дня": 4,
        "Новичок · Full Body 2 дня": 2,
        "Продвинутый · Powerbuilding 4 дня": 4,
    }
    by_name = {p["name"]: p for p in programs}
    for prefix, sex in (("М", "male"), ("Ж", "female")):
        for title, days in titles.items():
            program = by_name[f"{prefix} · Зал · {title}"]
            structure = program["structure"]
            assert structure["sex"] == [sex]
            assert structure["days_per_week"] == days
            assert len(structure["schedule"]) == days

    for prefix in ("М", "Ж"):
        machine_only = by_name[f"{prefix} · Зал · Опытный · Только тренажёры 4 дня"]
        assert machine_only["structure"]["equipment"] == ["machines"]

        alternating = by_name[f"{prefix} · Зал · Продвинутый · Чередование акцентов"]
        focuses = [day["focus"] for day in alternating["structure"]["schedule"]]
        assert focuses == [
            "chest_emphasis", "legs_emphasis", "back_emphasis", "shoulders_emphasis",
        ]
        assert "3–6" in alternating["description"]


def test_shoulder_sensitive_program_matrix_and_exercises() -> None:
    programs = json.loads((SEED / "programs.json").read_text(encoding="utf-8"))
    shoulder_programs = [
        p for p in programs
        if "shoulder_sensitive" in (p.get("structure") or {}).get("limitations", [])
    ]
    assert len(shoulder_programs) == 18
    expected = {
        (sex, location, level)
        for sex in ("male", "female")
        for location in ("gym", "home", "outdoor")
        for level in ("beginner", "intermediate", "advanced")
    }
    actual = {
        (p["structure"]["sex"][0], p["structure"]["location"], p["structure"]["level"])
        for p in shoulder_programs
    }
    assert actual == expected

    unsafe = (
        "жим штанги", "жим гантелей", "жим в тренажёре", "жим вверх", "жим арнольда",
        "отжим", "брусь", "подтягив", "верхнего блока", "горизонтального блока",
        "тяга штанги", "тяга гантели", "пуловер", "развод", "развед", "махи",
        "планка", "птица-собака", "фермер", "из-за головы", "француз",
    )
    for program in shoulder_programs:
        for day in program["structure"]["schedule"]:
            for item in day["exercises"]:
                name = item["exercise_name"].lower()
                assert not any(token in name for token in unsafe), item["exercise_name"]


def test_each_single_limitation_covers_full_persona_matrix_safely() -> None:
    programs = json.loads((SEED / "programs.json").read_text(encoding="utf-8"))
    expected = {
        (sex, location, level)
        for sex in ("male", "female")
        for location in ("gym", "home", "outdoor")
        for level in ("beginner", "intermediate", "advanced")
    }
    unsafe_by_limitation = {
        "no_knee": ("присед", "выпад", "разгибания ног", "жим ногами", "прыж", "зашагив"),
        "no_spine": (
            "станов", "румын", "наклоне", "приседания со штангой",
            "фронтальные приседания", "гудморнинг",
        ),
    }

    for limitation in ("no_knee", "no_spine", "shoulder_sensitive"):
        matching = [
            program for program in programs
            if limitation in program["structure"].get("limitations", [])
        ]
        actual = {
            (
                program["structure"]["sex"][0],
                program["structure"]["location"],
                program["structure"]["level"],
            )
            for program in matching
        }
        assert actual == expected
        assert all("При боли остановите" in program["description"] for program in matching)

        for program in matching:
            for workout_day in program["structure"]["schedule"]:
                for item in workout_day["exercises"]:
                    lowered = item["exercise_name"].lower()
                    assert not any(
                        token in lowered
                        for token in unsafe_by_limitation.get(limitation, ())
                    ), f"{program['name']}: {item['exercise_name']}"


def test_key_compound_lifts_present() -> None:
    names = {
        r["name_ru"]
        for r in json.loads((SEED / "exercises.json").read_text(encoding="utf-8"))
    }
    required = {
        "Жим штанги лёжа",
        "Приседания со штангой",
        "Становая тяга классическая",
        "Тяга штанги в наклоне",
        "Подтягивания",
        "Кошка-корова",
        "Ягодичный мост со штангой",
        "Приседания в машине Смита",
        "Гакк-приседания",
        "Болгарские приседания в машине Смита",
        "Жим лёжа в машине Смита",
        "Жим на наклонной в тренажёре",
        "Сведение рук в тренажёре «бабочка»",
        "Жим вверх в тренажёре сидя",
        "Отведение руки в сторону на блоке",
        "Тяга с упором грудью в тренажёре",
        "Тяга верхнего блока нейтральным хватом",
        "Сгибания ног сидя",
        "Ягодичный мост в машине Смита",
        "Подъёмы на носки стоя в тренажёре",
        "Сгибания гантелей на бицепс на наклонной скамье",
        "Молитва",
        "Жим Паллофа с резинкой",
    }
    assert required <= names
