"""UPS emulator for the dev stand.

    cd tools && python3 -m ups_emulator --nis 13551:serverny --nis 13552:es550 --mqtt ups_kotelnaya \\
        --meter panel_meter --broker-port 18830 --scenarios .dev_stack/ups_scenarios.json

apcupsd UPSes answer NIS on 127.0.0.1:<port>; the esp32-ups board publishes home/devices/<name>/ups (not retained)
once a minute and at once when it goes mains ↔ battery. Switch a scenario by editing the JSON file:
{"serverny": "outage"} — normal, outage, low_voltage, replace_battery, no_linev, comm_lost.
A mains meter (--meter) sends home/devices/<name>/heartbeat every 10 s; its scenarios are in meter.py.
"""

import argparse
import asyncio
import json
from datetime import UTC, datetime
from pathlib import Path

import aiomqtt

from .meter import Meter
from .mqtt_board import Board
from .nis import serve_nis
from .scenarios import Fleet

PUBLISH_EVERY_S = 60
HEARTBEAT_EVERY_S = 10
TICK_S = 2


async def run_boards(boards: list[Board], broker_port: int, prefix: str) -> None:
    last: dict[str, datetime] = {}
    while True:
        try:
            async with aiomqtt.Client("127.0.0.1", broker_port) as client:
                while True:
                    now = datetime.now(UTC)
                    for b in boards:
                        due = b.name not in last or (now - last[b.name]).total_seconds() >= PUBLISH_EVERY_S
                        if b.mode_changed(now) or due:
                            await client.publish(f"{prefix}{b.name}/ups", json.dumps(b.report(now)), retain=False)
                            last[b.name] = now
                    await asyncio.sleep(TICK_S)
        except aiomqtt.MqttError as exc:
            print(f"MQTT: {exc}; retry in 5 s", flush=True)
            await asyncio.sleep(5)


def handle_command(boards: list[Board | Meter], topic: str, payload: bytes, prefix: str,
                   now: datetime) -> tuple[str, dict] | None:
    """`{prefix}<name>/cmd` → the ack to publish (topic, body). The boards know one command, `restart`."""
    board = next((b for b in boards if topic == f"{prefix}{b.name}/cmd"), None)
    try:
        params = json.loads(payload)
    except ValueError:
        return None
    if board is None or not isinstance(params, dict):
        return None
    if "restart" in params:
        board.restart(now)
        print(f"{board.name}: restarted", flush=True)
    return f"{prefix}{board.name}/ack", {k: "ok" if k == "restart" else "unknown_key" for k in params}


async def run_commands(boards: list[Board | Meter], broker_port: int, prefix: str) -> None:
    while True:
        try:
            async with aiomqtt.Client("127.0.0.1", broker_port) as client:
                for b in boards:
                    await client.subscribe(f"{prefix}{b.name}/cmd", qos=1)
                async for msg in client.messages:
                    answer = handle_command(boards, str(msg.topic), msg.payload, prefix, datetime.now(UTC))
                    if answer:
                        await client.publish(answer[0], json.dumps(answer[1]), qos=1)
        except aiomqtt.MqttError as exc:
            print(f"MQTT: {exc}; retry in 5 s", flush=True)
            await asyncio.sleep(5)


async def run_meters(meters: list[Meter], broker_port: int, prefix: str) -> None:
    while True:
        try:
            async with aiomqtt.Client("127.0.0.1", broker_port) as client:
                while True:
                    for m in meters:
                        beat = m.heartbeat(datetime.now(UTC))
                        if beat is not None:
                            await client.publish(f"{prefix}{m.name}/heartbeat", json.dumps(beat), retain=False)
                    await asyncio.sleep(HEARTBEAT_EVERY_S)
        except aiomqtt.MqttError as exc:
            print(f"MQTT: {exc}; retry in 5 s", flush=True)
            await asyncio.sleep(5)


async def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--nis", action="append", default=[], metavar="PORT:NAME", help="apcupsd NIS server")
    ap.add_argument("--mqtt", action="append", default=[], metavar="NAME", help="esp32-ups board over MQTT")
    ap.add_argument("--meter", action="append", default=[], metavar="NAME", help="mains meter board over MQTT")
    ap.add_argument("--broker-port", type=int, default=18830)
    ap.add_argument("--prefix", default="home/devices/")
    ap.add_argument("--scenarios", type=Path, required=True)
    args = ap.parse_args()

    if not args.scenarios.exists():
        names = [n.split(":", 1)[1] for n in args.nis] + args.mqtt + args.meter
        args.scenarios.write_text(json.dumps({n: "normal" for n in names}, indent=2))
    fleet = Fleet(args.scenarios)
    servers = []
    for spec in args.nis:
        port, name = spec.split(":", 1)
        servers.append(await serve_nis("127.0.0.1", int(port), name, fleet))
        print(f"NIS {name} on 127.0.0.1:{port}", flush=True)
    tasks = [asyncio.create_task(s.serve_forever()) for s in servers]
    commanded: list[Board | Meter] = []
    if args.mqtt:
        boards = [Board(n, fleet, booted=datetime.now(UTC)) for n in args.mqtt]
        commanded += boards
        tasks.append(asyncio.create_task(run_boards(boards, args.broker_port, args.prefix)))
        print(f"MQTT boards {', '.join(args.mqtt)} → 127.0.0.1:{args.broker_port}", flush=True)
    if args.meter:
        meters = [Meter(n, fleet, booted=datetime.now(UTC)) for n in args.meter]
        commanded += meters
        tasks.append(asyncio.create_task(run_meters(meters, args.broker_port, args.prefix)))
        print(f"Mains meters {', '.join(args.meter)} → 127.0.0.1:{args.broker_port}", flush=True)
    if commanded:
        tasks.append(asyncio.create_task(run_commands(commanded, args.broker_port, args.prefix)))
    print(f"Scenarios: {args.scenarios}", flush=True)
    await asyncio.gather(*tasks)


if __name__ == "__main__":
    asyncio.run(main())
