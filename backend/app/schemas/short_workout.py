"""Client selection of a subset of the canonical program workout."""

import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class ShortWorkoutExercise(BaseModel):
    model_config = ConfigDict(extra="forbid")

    exercise_id: uuid.UUID
    target_sets: int = Field(strict=True, ge=1, le=20)


class ShortWorkoutSelection(BaseModel):
    model_config = ConfigDict(extra="forbid")

    budget_minutes: Literal[20, 30]
    exercises: list[ShortWorkoutExercise] = Field(min_length=1, max_length=20)
