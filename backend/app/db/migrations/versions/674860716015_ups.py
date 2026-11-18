"""ups

Revision ID: 674860716015
Revises: 92f14ea2e26f
Create Date: 2026-11-18 23:47:35.310809

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '674860716015'
down_revision: Union[str, None] = '92f14ea2e26f'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # UPS monitoring: the UPSes from Settings and their reading history
    op.create_table('ups',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('name', sa.String(length=64), nullable=False),
    sa.Column('model', sa.String(length=16), nullable=False),
    sa.Column('watts', sa.Integer(), nullable=True),
    sa.Column('powers', sa.String(length=200), nullable=False),
    sa.Column('source', sa.String(length=8), nullable=False),
    sa.Column('host', sa.String(length=128), nullable=True),
    sa.Column('port', sa.Integer(), nullable=False),
    sa.Column('device', sa.String(length=64), nullable=True),
    sa.Column('enabled', sa.Boolean(), nullable=False),
    sa.Column('boiler_room', sa.Boolean(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_table('ups_reading',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('ups_id', sa.Integer(), nullable=False),
    sa.Column('ts', sa.DateTime(timezone=True), nullable=False),
    sa.Column('linev', sa.Float(), nullable=True),
    sa.Column('bcharge', sa.Float(), nullable=True),
    sa.Column('loadpct', sa.Float(), nullable=True),
    sa.Column('timeleft', sa.Float(), nullable=True),
    sa.Column('battv', sa.Float(), nullable=True),
    sa.Column('on_battery', sa.Boolean(), nullable=False),
    sa.ForeignKeyConstraint(['ups_id'], ['ups.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id')
    )
    op.create_index('ix_ups_reading_ups_ts', 'ups_reading', ['ups_id', 'ts'], unique=False)


def downgrade() -> None:
    op.drop_index('ix_ups_reading_ups_ts', table_name='ups_reading')
    op.drop_table('ups_reading')
    op.drop_table('ups')
