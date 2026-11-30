from datetime import datetime

from sqlalchemy import Boolean, Integer, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base
from app.models._common import TIMESTAMPTZ, utcnow


class ErrorTag(Base):
    """Admin-editable Layer 2 error-tag dropdown option."""

    __tablename__ = "error_tags"

    code: Mapped[str] = mapped_column(Text, primary_key=True)
    label: Mapped[str] = mapped_column(Text, nullable=False)
    # True = real mistake, False = note (does not lower score), None = special (AUD/UNSURE).
    counts_as_error: Mapped[bool | None] = mapped_column(Boolean)
    sort_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(TIMESTAMPTZ, nullable=False, default=utcnow)
