"""Private persistent note attached to an exercise."""

import uuid

from sqlalchemy import CheckConstraint, ForeignKey, Text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class UserExerciseNote(Base):
    __tablename__ = "user_exercise_notes"
    __table_args__ = (CheckConstraint("char_length(note) BETWEEN 1 AND 500"),)

    user_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    exercise_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("exercises.id", ondelete="CASCADE"), primary_key=True)
    note: Mapped[str] = mapped_column(Text, nullable=False)
