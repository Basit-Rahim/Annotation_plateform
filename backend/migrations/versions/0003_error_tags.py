"""error_tags admin-editable Layer 2 dropdown

Revision ID: 0003
Revises: 0002
Create Date: 2026-11-29 22:00:00
"""
from alembic import op
import sqlalchemy as sa

revision = '0003'
down_revision = '0002'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        'error_tags',
        sa.Column('code', sa.Text(), nullable=False),
        sa.Column('label', sa.Text(), nullable=False),
        sa.Column('counts_as_error', sa.Boolean(), nullable=True),
        sa.Column('sort_order', sa.Integer(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.PrimaryKeyConstraint('code'),
    )
    op.create_index('ix_error_tags_sort_order', 'error_tags', ['sort_order'])


def downgrade() -> None:
    op.drop_index('ix_error_tags_sort_order', table_name='error_tags')
    op.drop_table('error_tags')
