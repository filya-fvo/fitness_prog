import uuid
from datetime import date, time

import pytest
from fastapi import HTTPException

from app.schemas.short_workout import ShortWorkoutSelection
from app.schemas.workout import WorkoutCompleteRequest, WorkoutCreate, WorkoutPlan
from app.services import scheduler, workout_service
from app.services.short_workout import apply_short_workout
from app.services.offline_schedule import schedule_fingerprint
from app.services.workout_preparation import plan_fingerprint
from tests.test_workout_customization import database as database


IDS = [str(uuid.uuid4()) for _ in range(4)]
GROUP_ID = str(uuid.uuid4())


def plan():
    return {
        "execution_version": 2,
        "title": "День B",
        "day_index": 2,
        "week_phase": "heavy",
        "customization_revisions": {"occurrence": 1},
        "exercises": [
            {"exercise_id": exercise_id, "order": index, "target_sets": 3}
            for index, exercise_id in enumerate(IDS, 1)
        ],
        "groups": [{"id": GROUP_ID, "kind": "superset", "exercise_ids": IDS[1:3], "rounds": 3}],
    }


def selection(items):
    return ShortWorkoutSelection.model_validate({
        "budget_minutes": 20,
        "exercises": [{"exercise_id": IDS[index], "target_sets": count} for index, count in items],
    })


def test_short_plan_preserves_program_day_and_group_topology():
    source = plan()
    result = apply_short_workout(source, selection([(0, 3), (1, 2), (2, 2)]))
    parsed = WorkoutPlan.model_validate(result)
    assert parsed.day_index == 2
    assert parsed.week_phase == "heavy"
    assert parsed.customization_revisions == {"occurrence": 1}
    assert parsed.title == "День B · короткая (20 мин)"
    assert parsed.groups[0].rounds == 2
    assert [row.target_sets for row in parsed.exercises] == [3, 2, 2]
    assert source["groups"][0]["rounds"] == 3
    assert len(source["exercises"]) == 4


@pytest.mark.parametrize("items", [
    [(0, 2), (1, 2)],
    [(0, 2), (1, 2), (2, 1)],
    [(1, 2), (2, 2)],
    [(0, 4)],
    [(0, 3), (1, 3), (2, 3), (3, 3)],
])
def test_short_plan_rejects_stale_or_invalid_selection(items):
    with pytest.raises(HTTPException) as error:
        apply_short_workout(plan(), selection(items))
    assert error.value.status_code == 409


@pytest.mark.asyncio
@pytest.mark.parametrize("prepared", [False, True])
async def test_short_start_is_one_occurrence_and_completes_the_program_day(database, prepared):
    session, owner, _, program, _, exercise, _ = database
    day_plan = program.structure["schedule"][0]
    program.structure = {"schedule": [day_plan, {**day_plan, "day_index": 2}]}
    owner.goals = {"active_program_id": str(program.id), "active_program_next_day": 1}
    await session.commit()
    settings = await scheduler.update_workout_schedule_settings(session, owner, days={1, 4}, start_time=time(19))
    day = date(2026, 11, 23)
    selection = ShortWorkoutSelection.model_validate(
        {"budget_minutes": 20, "exercises": [{"exercise_id": exercise.id, "target_sets": 1}]}
    )
    args = {"day_index": 1, "scheduled_date": day, "week_phase": "heavy", "cycle_readiness": "normal"}
    expected = await workout_service.build_program_plan_for_user(session, owner, program, **args)
    if prepared:
        payload = WorkoutCreate(
            **args, execution_version=2, program_id=program.id, client_workout_id=uuid.uuid4(),
            short_workout=selection, plan=expected, preparation={
                "prepared_at": "2026-11-23T09:00:00+00:00",
                "schedule_fingerprint": schedule_fingerprint(owner.goals),
                "plan_fingerprint": plan_fingerprint(owner, program, expected, **args),
            },
        )
        workout = await workout_service.create_workout(session, owner, payload)
        assert (await workout_service.create_workout(session, owner, payload)).id == workout.id
    else:
        workout = await workout_service.start_program_workout(
            session, owner, program.id, **args, execution_version=2, short_workout=selection,
        )
    assert workout.plan["title"].endswith(" · короткая (20 мин)")
    assert workout.plan["day_index"] == 1
    assert len(workout.sets) == 1
    assert await workout_service.build_program_plan_for_user(session, owner, program, **args) == expected

    completed = await workout_service.complete_workout(
        session, owner, workout.id, WorkoutCompleteRequest(execution_version=2),
    )
    assert completed.status == "completed"
    assert owner.goals["active_program_next_day"] == 2
    assert scheduler.workout_schedule_settings(owner.goals) == settings
    assert program.structure["schedule"][0]["exercises"][0]["sets"] == 3
