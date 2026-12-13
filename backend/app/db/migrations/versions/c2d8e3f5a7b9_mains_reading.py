"""mains meter reading history

Revision ID: c2d8e3f5a7b9
Revises: b1c7d2e4f5a6
Create Date: 2026-12-13 10:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'c2d8e3f5a7b9'
down_revision: Union[str, None] = 'b1c7d2e4f5a6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'mains_reading',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('device', sa.String(length=100), nullable=False),
        sa.Column('ts', sa.DateTime(timezone=True), nullable=False),
        *(sa.Column(c, sa.Float(), nullable=True) for c in ('v', 'hz', 'a', 'w', 'kwh', 'pf')),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index('ix_mains_reading_device_ts', 'mains_reading', ['device', 'ts'], unique=False)


def downgrade() -> None:
    op.drop_index('ix_mains_reading_device_ts', table_name='mains_reading')
    op.drop_table('mains_reading')
