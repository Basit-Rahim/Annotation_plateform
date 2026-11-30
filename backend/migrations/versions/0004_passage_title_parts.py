"""passage title_urdu / title_en / level / grade

Revision ID: 0004
Revises: 0003
Create Date: 2026-11-30 03:40:00
"""
from alembic import op
import sqlalchemy as sa

revision = '0004'
down_revision = '0003'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column('passages', sa.Column('title_urdu', sa.Text(), nullable=True))
    op.add_column('passages', sa.Column('title_en', sa.Text(), nullable=True))
    op.add_column('passages', sa.Column('level', sa.Text(), nullable=True))
    op.add_column('passages', sa.Column('grade', sa.Integer(), nullable=True))

    # Backfill from existing composite titles (Urdu — English (Level) / Grade N, level).
    conn = op.get_bind()
    rows = conn.execute(sa.text('SELECT id, title FROM passages')).mappings().all()
    for row in rows:
        title = (row['title'] or '').strip()
        title_urdu = title or None
        title_en = None
        level = None
        grade = None
        if '—' in title or '–' in title:
            # Prefer em dash, then en dash.
            sep = '—' if '—' in title else '–'
            left, right = title.split(sep, 1)
            left = left.strip()
            right = right.strip()
            title_urdu = left or None
            if right.endswith(')') and '(' in right:
                open_idx = right.rfind('(')
                meta = right[open_idx + 1 : -1].strip()
                title_en = right[:open_idx].strip() or None
                if meta.lower().startswith('grade '):
                    # Grade 2, medium
                    rest = meta[6:].strip()
                    if ',' in rest:
                        g_part, lvl_part = rest.split(',', 1)
                        g_part = g_part.strip()
                        if g_part.isdigit():
                            grade = int(g_part)
                            level = lvl_part.strip() or None
                        else:
                            level = meta
                    else:
                        level = meta
                else:
                    level = meta or None
            else:
                title_en = right or None
        conn.execute(
            sa.text(
                'UPDATE passages SET title_urdu=:tu, title_en=:te, level=:lv, grade=:gr WHERE id=:id'
            ),
            {'tu': title_urdu, 'te': title_en, 'lv': level, 'gr': grade, 'id': row['id']},
        )


def downgrade() -> None:
    op.drop_column('passages', 'grade')
    op.drop_column('passages', 'level')
    op.drop_column('passages', 'title_en')
    op.drop_column('passages', 'title_urdu')
