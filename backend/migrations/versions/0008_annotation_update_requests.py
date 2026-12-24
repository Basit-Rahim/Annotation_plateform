"""Annotators can propose changes to a submitted annotation for admin review.

Revision ID: 0008
Revises: 0007
Create Date: 2026-12-24 10:00:00
"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0008"
down_revision = "0007"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "annotation_update_requests",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("task_id", sa.Uuid(), sa.ForeignKey("tasks.id"), nullable=False),
        sa.Column("layer", sa.Text(), nullable=False),
        sa.Column("requested_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("payload", postgresql.JSONB(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("reviewed_by", sa.Uuid(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("review_note", sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_annotation_update_requests_task_id", "annotation_update_requests", ["task_id"])
    op.create_index("ix_update_requests_status_created", "annotation_update_requests", ["status", "created_at"])
    op.create_index(
        "uq_update_requests_one_pending_per_task",
        "annotation_update_requests",
        ["task_id"],
        unique=True,
        postgresql_where=sa.text("status = 'pending'"),
    )


def downgrade() -> None:
    op.drop_index("uq_update_requests_one_pending_per_task", table_name="annotation_update_requests")
    op.drop_index("ix_update_requests_status_created", table_name="annotation_update_requests")
    op.drop_index("ix_annotation_update_requests_task_id", table_name="annotation_update_requests")
    op.drop_table("annotation_update_requests")
