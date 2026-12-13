"""board role

Revision ID: b1c7d2e4f5a6
Revises: 674860716015
Create Date: 2026-12-12 23:10:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b1c7d2e4f5a6'
down_revision: Union[str, None] = '674860716015'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # What an added board does: ties it to its box on the architecture diagram
    op.add_column('actuators', sa.Column('role', sa.String(length=32), server_default='other', nullable=False))
    op.execute("UPDATE actuators SET role = 'controller' WHERE mqtt_device_name = 'boiler_unit'")
    op.execute("UPDATE actuators SET role = 'rf_gateway' WHERE mqtt_device_name = 'rf-gateway'")


def downgrade() -> None:
    op.drop_column('actuators', 'role')
