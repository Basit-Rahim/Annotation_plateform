"""Layer 2 whole-recording RECITED / SPEECH flags

Revision ID: 0006
Revises: 0005
Create Date: 2026-11-30 15:55:00
"""
from alembic import op
import sqlalchemy as sa

revision = '0006'
down_revision = '0005'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        'annotation_layer_2',
        sa.Column('recited', sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column(
        'annotation_layer_2',
        sa.Column('speech_difficulty', sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column('annotation_layer_2', 'speech_difficulty')
    op.drop_column('annotation_layer_2', 'recited')
