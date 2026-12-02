"""Unit tests for BMR/TDEE and calorie adjustment."""

from datetime import date

from app.services.energy_targets import (
    age_from_birth_date,
    compute_energy_targets,
    mifflin_st_jeor_bmr,
    resolve_adjustment_pct,
)


def test_mifflin_male_known_values() -> None:
    # 80kg, 180cm, 30y male = 10*80 + 6.25*180 - 5*30 + 5 = 1780
    bmr = mifflin_st_jeor_bmr(sex="male", weight_kg=80, height_cm=180, age=30)
    assert bmr == 1780.0


def test_mifflin_female_known_values() -> None:
    # 65kg, 165cm, 28y female = 10*65 + 6.25*165 - 5*28 - 161 = 1380.25
    bmr = mifflin_st_jeor_bmr(sex="female", weight_kg=65, height_cm=165, age=28)
    assert abs(bmr - 1380.25) < 1e-9


def test_russian_female_sex_uses_female_bmr_and_floor() -> None:
    result = compute_energy_targets(
        {
            "sex": "женский",
            "weight_kg": 45,
            "height_cm": 155,
            "age": 50,
        },
        {
            "primary_goal": "lose_fat",
            "activity_level": "sedentary",
            "calorie_adjustment_pct": -30,
        },
    )
    assert result["complete"] is True
    # same BMR as english female
    bmr_en = mifflin_st_jeor_bmr(sex="female", weight_kg=45, height_cm=155, age=50)
    assert result["bmr"] == round(bmr_en)
    # floor 1200 for women (not 1500)
    assert result["calories_target"] == 1200.0
    assert result.get("calorie_floor_applied") is True


def test_age_from_birth_date() -> None:
    age = age_from_birth_date("1996-07-22", today=date(2026, 7, 22))
    assert age == 30


def test_default_deficit_for_lose_fat() -> None:
    assert resolve_adjustment_pct({"primary_goal": "lose_fat"}) == -15.0
    assert resolve_adjustment_pct({"calorie_adjustment_pct": -20}) == -20.0


def test_compute_targets_complete() -> None:
    result = compute_energy_targets(
        {
            "sex": "male",
            "weight_kg": 80,
            "height_cm": 180,
            "birth_date": "1996-01-01",
        },
        {
            "primary_goal": "lose_fat",
            "activity_level": "moderate",
            "calorie_adjustment_pct": -15,
            "days_per_week": 4,
        },
        today=date(2026, 7, 22),
    )
    assert result["complete"] is True
    assert result["bmr"] and result["bmr"] > 1500
    assert result["tdee"] and result["tdee"] > result["bmr"]
    assert result["calories_target"] and result["calories_target"] < result["tdee"]
    assert result["macros"]["proteins_g"] > 0


def test_compute_targets_incomplete_without_age() -> None:
    result = compute_energy_targets(
        {"weight_kg": 70, "height_cm": 170, "sex": "female"},
        {"primary_goal": "maintain"},
    )
    assert result["complete"] is False
    assert result["reason"] == "need_age_or_birth_date"


def test_unspecified_sex_requires_manual_target_instead_of_male_formula() -> None:
    result = compute_energy_targets(
        {"sex": "unspecified", "weight_kg": 70, "height_cm": 170, "age": 30},
        {"primary_goal": "maintain"},
    )
    assert result["complete"] is False
    assert result["reason"] == "need_sex_or_manual_target"
    assert result["bmr"] is None


def test_unknown_sex_never_falls_back_to_male_formula() -> None:
    result = compute_energy_targets(
        {"sex": "unknown", "weight_kg": 70, "height_cm": 170, "age": 30},
        {"primary_goal": "maintain"},
    )
    assert result["complete"] is False
    assert result["reason"] == "need_sex_or_manual_target"
    assert result["bmr"] is None


def test_unspecified_sex_uses_manual_calorie_target() -> None:
    result = compute_energy_targets(
        {"sex": "unspecified", "weight_kg": 70},
        {"primary_goal": "maintain", "manual_calorie_target": 2100},
    )
    assert result["complete"] is True
    assert result["formula"] == "manual"
    assert result["calories_target"] == 2100
    assert result["bmr"] is None
    assert result["tdee"] is None
    assert result["macros"]["proteins_g"] > 0


def test_maintenance_protein_uses_weight_without_a_fixed_minimum() -> None:
    result = compute_energy_targets(
        {"sex": "female", "weight_kg": 44, "height_cm": 155, "age": 30},
        {"primary_goal": "maintain", "activity_level": "sedentary"},
    )
    assert result["macros"]["proteins_g"] == 70.4


def test_manual_target_is_kept_when_macros_cannot_fit() -> None:
    result = compute_energy_targets(
        {"sex": "unspecified", "weight_kg": 120},
        {"primary_goal": "lose_fat", "manual_calorie_target": 800},
    )
    assert result["complete"] is True
    assert result["calories_target"] == 800.0
    assert result["macros"] is None


def test_automatic_target_is_kept_when_macros_cannot_fit() -> None:
    result = compute_energy_targets(
        {"sex": "female", "weight_kg": 150, "height_cm": 155, "age": 50},
        {"primary_goal": "lose_fat", "activity_level": "sedentary", "calorie_adjustment_pct": -40},
    )
    assert result["complete"] is True
    assert result["calories_target"] == 1482.0
    assert result["macros"] is None


def test_adult_formula_does_not_suggest_calorie_targets_to_minors() -> None:
    result = compute_energy_targets(
        {"sex": "female", "weight_kg": 45, "height_cm": 150, "age": 13},
        {"primary_goal": "lose_fat", "activity_level": "sedentary"},
    )
    assert result["complete"] is False
    assert result["reason"] == "adult_formula_only"
    assert result["calories_target"] is None


def test_minor_can_keep_manual_target_without_auto_macros() -> None:
    result = compute_energy_targets(
        {"sex": "unspecified", "weight_kg": 45, "age": 13},
        {"primary_goal": "maintain", "manual_calorie_target": 1800},
    )
    assert result["calories_target"] == 1800.0
    assert result["macros"] is None
