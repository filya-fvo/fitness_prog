from pydantic import BaseModel, ConfigDict, Field


class ExerciseNote(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    note: str = Field(max_length=500)
