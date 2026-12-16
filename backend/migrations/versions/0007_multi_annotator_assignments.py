"""Allow the same recording and layer to be assigned to several annotators.

Each annotator gets their own task row. This index stops the same person from
holding two live or submitted copies of one recording layer.

Revision ID: 0007
Revises: 0006
Create Date: 2026-12-15 14:45:00
"""
from alembic import op
import sqlalchemy as sa

revision = "0007"
down_revision = "0006"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_index(
        "uq_tasks_active_assignee",
        "tasks",
        ["recording_id", "layer", "assigned_to"],
        unique=True,
        postgresql_where=sa.text(
            "assigned_to IS NOT NULL AND status IN ('available', 'checked_out', 'submitted')"
        ),
    )


def downgrade() -> None:
    op.drop_index("uq_tasks_active_assignee", table_name="tasks")
