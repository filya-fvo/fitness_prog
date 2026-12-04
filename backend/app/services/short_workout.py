"""Apply a one-off reduction to the current program plan before seeding results."""

from typing import Any

from fastapi import HTTPException

from app.schemas.short_workout import ShortWorkoutSelection


def _plan_changed() -> HTTPException:
    return HTTPException(409, "План изменился. Откройте короткий вариант снова.")


def _suffix(selection: ShortWorkoutSelection) -> str:
    return f" · короткая ({selection.budget_minutes} мин)"


def matches_short_workout(plan: dict[str, Any], selection: ShortWorkoutSelection) -> bool:
    if not (plan.get("title") or "").endswith(_suffix(selection)):
        return False
    rows = sorted(plan.get("exercises") or [], key=lambda row: row["order"])
    return (
        len(rows) == len(selection.exercises)
        and all(
            str(item.exercise_id) == str(row["exercise_id"]) and item.target_sets == row["target_sets"]
            for item, row in zip(selection.exercises, rows)
        )
    )


def apply_short_workout(plan: dict[str, Any], selection: ShortWorkoutSelection) -> dict[str, Any]:
    rows = sorted(plan["exercises"], key=lambda row: row["order"])
    if len(selection.exercises) > len(rows):
        raise _plan_changed()
    exercises = []
    reduced = len(selection.exercises) < len(rows)
    for item, row in zip(selection.exercises, rows):
        if str(item.exercise_id) != str(row["exercise_id"]) or item.target_sets > row["target_sets"]:
            raise _plan_changed()
        reduced |= item.target_sets < row["target_sets"]
        exercise = {**row, "target_sets": item.target_sets}
        if "set_methods" in exercise:
            exercise["set_methods"] = [
                method for method in row["set_methods"] if method["set_number"] <= item.target_sets
            ]
        exercises.append(exercise)
    if not reduced:
        raise _plan_changed()

    counts = {str(row["exercise_id"]): row["target_sets"] for row in exercises}
    groups = []
    for group in plan.get("groups") or []:
        rounds = counts.get(str(group["exercise_ids"][0]))
        if any(counts.get(str(member)) != rounds for member in group["exercise_ids"]):
            raise _plan_changed()
        if rounds is not None:
            groups.append({**group, "rounds": rounds})

    return {
        **plan,
        "title": (plan.get("title") or "Тренировка") + _suffix(selection),
        "exercises": exercises,
        **({"groups": groups} if "groups" in plan else {}),
    }
