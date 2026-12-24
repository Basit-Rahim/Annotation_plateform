import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import ForeignKey, Index, Text, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base
from app.models._common import TIMESTAMPTZ, utcnow, uuid_pk

REQUEST_PENDING = "pending"
REQUEST_APPROVED = "approved"
REQUEST_REJECTED = "rejected"
REQUEST_WITHDRAWN = "withdrawn"


class AnnotationUpdateRequest(Base):
    """An annotator's proposed change to a submitted annotation.

    The submitted annotation stays as it is until an admin approves the
    request; approval writes the proposed payload over it. The payload has the
    same shape as the layer's submit body.
    """

    __tablename__ = "annotation_update_requests"
    __table_args__ = (
        # At most one open request per task.
        Index(
            "uq_update_requests_one_pending_per_task",
            "task_id",
            unique=True,
            postgresql_where=text("status = 'pending'"),
        ),
        Index("ix_update_requests_status_created", "status", "created_at"),
    )

    id: Mapped[uuid.UUID] = uuid_pk()
    task_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("tasks.id"), nullable=False, index=True)
    layer: Mapped[str] = mapped_column(Text, nullable=False)
    requested_by: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB, nullable=False)
    note: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str] = mapped_column(Text, nullable=False, default=REQUEST_PENDING)
    created_at: Mapped[datetime] = mapped_column(TIMESTAMPTZ, nullable=False, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(TIMESTAMPTZ, nullable=False, default=utcnow)
    reviewed_by: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    reviewed_at: Mapped[datetime | None] = mapped_column(TIMESTAMPTZ)
    review_note: Mapped[str | None] = mapped_column(Text)
