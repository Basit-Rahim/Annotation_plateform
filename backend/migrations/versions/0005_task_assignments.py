"""tasks.assigned_to for admin assignment pool

Revision ID: 0005
Revises: 0004
Create Date: 2026-11-30 04:15:00
"""
from alembic import op
import sqlalchemy as sa

revision = '0005'
down_revision = '0004'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('tasks', sa.Column('assigned_to', sa.Uuid(), nullable=True))
    op.create_foreign_key('fk_tasks_assigned_to_users', 'tasks', 'users', ['assigned_to'], ['id'])
    op.create_index('ix_tasks_assigned_to', 'tasks', ['assigned_to'])


def downgrade() -> None:
    op.drop_index('ix_tasks_assigned_to', table_name='tasks')
    op.drop_constraint('fk_tasks_assigned_to_users', 'tasks', type_='foreignkey')
    op.drop_column('tasks', 'assigned_to')
