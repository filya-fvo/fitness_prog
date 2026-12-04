import uuid

from pydantic import BaseModel


class ProgramShareLink(BaseModel):
    token: uuid.UUID | None


class SharedProgramExercise(BaseModel):
    name: str
    sets: int
    reps: str
    rest_sec: int


class SharedProgramDay(BaseModel):
    name: str
    exercises: list[SharedProgramExercise]


class SharedProgramPreview(BaseModel):
    name: str
    duration_weeks: int
    days: list[SharedProgramDay]


class SharedProgramCopy(BaseModel):
    id: uuid.UUID
