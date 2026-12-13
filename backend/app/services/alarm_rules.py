"""What is wrong in the house right now — alarm rules and the tracker of active alarms.

`evaluate()` is pure: it looks at one snapshot (the scheme state plus rooms, services and the raw
controller heartbeat) and lists the conditions that are true now. `AlarmTracker` turns that into
active alarms: a condition must hold for its delay before it is raised, and an alarm clears as soon
as its condition is gone (hysteresis lives in the rules, which see the active codes).

The HealthMonitor runs both every poll and logs raise/clear events; the scheme page and the header
read the active list, so the event log and the screen never disagree.
"""

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import datetime

from app.services.controller_flags import CONTROLLER_FLAGS
from app.services.ups_client import UpsStatus

LEVEL_RANK = {"INFO": 0, "WARNING": 1, "ERROR": 2}

ROOM_DELAY_S = 10 * 60
ROOM_THRESHOLDS = [  # (below, level, text) — checked coldest first
    (5.0, "ERROR", "Угроза замерзания в помещении «{name}»: {v} °C"),
    (10.0, "ERROR", "Холодно в помещении «{name}»: {v} °C — проверьте отопление"),
    (15.0, "WARNING", "Прохладно в помещении «{name}»: {v} °C"),
]
BOILER_ROOM_THRESHOLDS = [
    (3.0, "ERROR", "ОПАСНОСТЬ РАЗМОРОЗКИ: в котельной {v} °C"),
    (5.0, "ERROR", "Холодно в котельной: {v} °C — трубы могут замёрзнуть"),
    (8.0, "WARNING", "Прохладно в котельной: {v} °C"),
]
TEMP_HYSTERESIS = 1.0

PRESSURE_EMERGENCY_FLOOR = 0.5   # the emergency level is min - 0.2, but never below this (boiler lockout zone)
PRESSURE_RELIEF_WARN = 2.5       # safety valve opens at ~3 bar
PRESSURE_HYSTERESIS = 0.05
CLEAR_AFTER_S = 120              # an alarm clears only after its condition has been gone this long (no flapping)


@dataclass(frozen=True)
class Alarm:
    code: str
    level: str
    text: str
    delay_s: int = 0
    # alarms of one group replace each other (warning → error, no link → gateway down): the old one stays
    # until the new one is raised, so the log never shows a false "all clear" in between
    group: str | None = None


@dataclass
class UpsView:
    """One enabled UPS as the rules see it (UpsMonitor.views()): online = answering, status = its last answer."""
    id: int
    name: str
    battery: str | None          # replacement battery part number, for «пора менять батарею (…)»
    watts: int | None
    online: bool
    status: UpsStatus | None


@dataclass
class MeterView:
    """One mains meter: voltage is None while the board is silent or its PZEM doesn't answer."""
    device: str
    name: str
    voltage: float | None


MAINS_VOLTAGE = "mains_voltage:"
MAINS_VOLTAGE_HYSTERESIS = 3.0
UPS_VOLTAGE_HYSTERESIS = 5.0
UPS_CODES = ("ups_on_battery", "ups_low_battery", "ups_voltage", "ups_replace_battery", "ups_selftest",
             "ups_overload", "ups_unreachable")


@dataclass
class Snapshot:
    now: datetime
    services: dict[str, bool]                 # gateway, mqtt
    online: bool                              # controller heartbeat is fresh
    values: dict[str, dict]                   # role → {"value", "stale"} (scheme state)
    relays: dict[str, bool]
    flags: dict[str, bool]
    targets: dict[str, float | None]
    settings: dict[str, str]
    rooms: list[tuple[str, float | None]]     # heated rooms: (name, fresh value or None)
    hb: dict = field(default_factory=dict)    # raw controller heartbeat data ({} when offline)
    net: dict = field(default_factory=dict)   # {"internet": bool|None, "router": bool|None, "down_s": int}; {} = no probe
    #                                           internet None = the probe failed (unknown, alarms held)
    sms: dict = field(default_factory=dict)   # {"silent": bool, "failed": int} — the SMS phone queue
    ups: list[UpsView] = field(default_factory=list)   # enabled UPSes (UPS monitoring)
    mains: list[MeterView] = field(default_factory=list)   # mains meters
    # added boards except the boiler controller (no_link is about it): (MQTT name, title, on the air)
    boards: list[tuple[str, str, bool]] = field(default_factory=list)


def _fmt(v: float) -> str:
    return f"{v:.1f}".replace("-", "−")


def _num(settings: dict[str, str], key: str, default: float) -> float:
    try:
        return float(settings[key])
    except (KeyError, ValueError):
        return default


def _val(s: Snapshot, role: str) -> float | None:
    r = s.values.get(role) or {}
    return None if r.get("stale") or r.get("value") is None else float(r["value"])


def _cold(code: str, v: float | None, thresholds, active: set[str], **fmt) -> Alarm | None:
    if v is None:
        return None
    extra = TEMP_HYSTERESIS if code in active else 0.0
    for below, level, text in thresholds:
        if v < below + extra:
            return Alarm(code, level, text.format(v=_fmt(v), **fmt), ROOM_DELAY_S)
    return None


BOARD_LOST = "board_lost:"


def _link_known(s: Snapshot) -> bool:
    """With the gateway or the broker down nothing is known about a single board (that is an alarm of its own)."""
    return s.services.get("gateway", True) and s.services.get("mqtt", True)


def evaluate(s: Snapshot, active: set[str]) -> list[Alarm]:
    out: list[Alarm | None] = []
    add = out.append

    # --- services and the link to the controller
    if not s.services.get("gateway", True):
        add(Alarm("svc:gateway", "ERROR", "Шлюз устройств недоступен — команды и данные контроллера не проходят", 30,
                  "link"))
    elif not s.services.get("mqtt", True):
        add(Alarm("svc:mqtt", "ERROR", "Брокер MQTT недоступен — нет связи с контроллером и датчиками", 60, "link"))
    elif not s.online:
        outdoor = _val(s, "outdoor")
        text = "Нет связи с контроллером котельной"
        if outdoor is not None and outdoor < 0:
            text += (f" (на улице {outdoor:.0f} °C)".replace("-", "−")
                     + ". Если контроллер не работает, котёл и насосы выключены — проверьте котельную")
        add(Alarm("no_link", "ERROR", text, 60, "link"))

    if _link_known(s):
        for device, title, online in s.boards:
            if not online:
                add(Alarm(f"{BOARD_LOST}{device}", "ERROR", f"Нет связи с платой «{title}»", 60))

    # --- controller safety flags (held by the tracker while the controller is unreachable)
    if s.online:
        for flag, (level, text) in CONTROLLER_FLAGS.items():
            if s.flags.get(flag):
                add(Alarm(f"flag:{flag}", level, text))
        if (s.hb.get("rad_wbm") or s.hb.get("floor_wbm")) and "outdoor" not in s.hb:
            add(Alarm("pza_no_outdoor", "WARNING",
                      "Нет уличной температуры — погодное регулирование (ПЗА) не работает, действуют ручные уставки",
                      5 * 60))
        if s.hb.get("alm_last") == "failed":
            add(Alarm("alm_failed", "WARNING",
                      f"Термодезинфекция не выполнена: бойлер не нагрелся до "
                      f"{_num(s.settings, 'watersupply_alm_temp', 60):.0f} °C"))
        if s.hb.get("alm_no_time"):
            add(Alarm("alm_no_time", "WARNING",
                      "Контроллер не знает точного времени — термодезинфекция и ночные режимы не работают",
                      10 * 60))  # right after a reboot NTP needs a moment

    # --- rooms, boiler room, water pipes
    for name, v in s.rooms:
        add(_cold(f"room:{name}", v, ROOM_THRESHOLDS, active, name=name))
    add(_cold("boiler_room", _val(s, "boiler_room"), BOILER_ROOM_THRESHOLDS, active))
    cold = _val(s, "cold_water")
    if cold is not None and cold < 3.0 + (TEMP_HYSTERESIS if "cold_water" in active else 0):
        add(Alarm("cold_water", "ERROR", f"Холодная вода {_fmt(cold)} °C — трубы водопровода могут замёрзнуть",
                  ROOM_DELAY_S))

    # --- heating pressure (0 bar is the controller's pressure_zero flag)
    p = _val(s, "heating_pressure")
    if p is not None and not s.flags.get("pressure_zero") and p >= 0.05:
        p_min = _num(s.settings, "heating_pressure_min", 1.0)
        p_max = _num(s.settings, "heating_pressure_max", 1.8)
        emergency = max(PRESSURE_EMERGENCY_FLOOR, p_min - 0.2)

        def below(code: str, limit: float) -> bool:
            return p < limit + (PRESSURE_HYSTERESIS if code in active else 0)

        def above(code: str, limit: float) -> bool:
            return p > limit - (PRESSURE_HYSTERESIS if code in active else 0)

        if below("pressure_low", emergency):
            add(Alarm("pressure_low", "ERROR", f"Давление в отоплении {p:.2f} бар — ниже аварийного {emergency:g} бар", 60,
                      "pressure_low"))
        elif below("pressure_low_long", p_min):
            why = ("подпитка не справляется (утечка?)" if s.settings.get("heating_autofill_enabled") == "1"
                   else "автоподпитка выключена — долейте систему")
            add(Alarm("pressure_low_long", "WARNING", f"Давление {p:.2f} бар ниже нормы {p_min:g} уже 10 мин — {why}",
                      10 * 60, "pressure_low"))
        if above("pressure_high", PRESSURE_RELIEF_WARN):
            add(Alarm("pressure_high", "ERROR",
                      f"Давление в отоплении {p:.2f} бар — близко к срабатыванию предохранительного клапана", 60,
                      "pressure_high"))
        elif above("pressure_high_long", p_max):
            add(Alarm("pressure_high_long", "WARNING",
                      f"Давление {p:.2f} бар выше нормы {p_max:g} уже 10 мин — проверьте расширительный бак", 10 * 60,
                      "pressure_high"))

    # --- circuits that don't warm up although the boiler is hot (pump or 3-way valve failure)
    boiler = _val(s, "boiler_supply")
    for circuit, relay, title in (("rad", "rad_pump", "Радиаторы не прогреваются"),
                                  ("floor", "floor_pump", "Тёплый пол не прогревается")):
        supply, target = _val(s, f"{circuit}_supply"), s.targets.get(circuit)
        if (s.online and s.relays.get(relay) and supply is not None and target is not None and boiler is not None
                and supply < target - 8 and boiler > supply + 15):
            add(Alarm(f"no_heat:{circuit}", "ERROR",
                      f"{title}: подача {_fmt(supply)} °C при цели {target:.0f} °C, котёл {_fmt(boiler)} °C. "
                      "Проверьте насос и трёхходовой клапан", 20 * 60))

    # --- DHW tank
    tank, tank_target = _val(s, "tank"), s.targets.get("ihb")
    if tank is not None and tank >= max(80.0, (tank_target or 0) + 10):
        add(Alarm("tank_overheat", "ERROR",
                  f"Бойлер ГВС перегрет ({_fmt(tank)} °C) — ТЭН или насос загрузки не отключается, опасность ожога", 120))
    if (s.online and s.relays.get("ihb_pump") and tank is not None and tank_target is not None and boiler is not None
            and tank < tank_target - 5 and boiler > tank + 10):
        add(Alarm("tank_no_heat", "WARNING",
                  f"Бойлер ГВС не нагревается: {_fmt(tank)} °C при цели {tank_target:.0f} °C, котёл {_fmt(boiler)} °C — "
                  "проверьте насос загрузки", 60 * 60))

    # --- sensor sanity
    ret = _val(s, "boiler_return")
    if (s.online and any(s.relays.get(r) for r in ("rad_pump", "floor_pump", "ihb_pump"))
            and boiler is not None and ret is not None and boiler < ret - 3):
        add(Alarm("supply_below_return", "WARNING",
                  "Подача котла холоднее обратки — перепутаны датчики или вода идёт в обратную сторону", 10 * 60))

    # --- internet / local network. The router only matters once the internet is gone: a working internet goes
    # through the router, so the LAN is fine (a gateway may simply ignore the TCP probe). No internet and no router
    # → the LAN is down (banner only: the phone can't reach the server either); no internet, router there → ISP.
    if s.net.get("internet") is False:
        if s.net.get("router") is False:
            add(Alarm("lan_down", "WARNING", "Нет локальной сети — сервер не видит роутер", 300))
        else:
            add(Alarm("internet_down", "ERROR", "Нет интернета", int(s.net.get("down_s", 300))))

    # --- SMS phone queue (banner only)
    if s.sms.get("silent"):
        add(Alarm("sms_phone_silent", "ERROR", "Телефон СМС не на связи — СМС не уходят"))
    failed = int(s.sms.get("failed") or 0)
    if failed > 0:
        add(Alarm("sms_failed", "WARNING", f"{failed} СМС не отправлено — смотрите журнал СМС"))

    for meter in s.mains:
        if meter.voltage is None:
            continue
        code = f"{MAINS_VOLTAGE}{meter.device}"
        margin = MAINS_VOLTAGE_HYSTERESIS if code in active else 0.0
        v_min, v_max = _num(s.settings, "mains_voltage_min", 207), _num(s.settings, "mains_voltage_max", 253)
        what = ("Низкое" if meter.voltage < v_min + margin else "Высокое" if meter.voltage > v_max - margin else None)
        if what:
            add(Alarm(code, "ERROR", f"{what} напряжение в сети: {meter.voltage:.0f} В («{meter.name}»)", 60))

    for view in s.ups:
        out.extend(_ups_alarms(view, s.settings, active))

    return [a for a in out if a is not None]


def _ups_alarms(u: UpsView, settings: dict[str, str], active: set[str]) -> list[Alarm]:
    """Alarms of one UPS; each is its own problem (no group). A field the UPS doesn't report keeps its rule silent."""
    if not u.online:
        return [Alarm(f"ups_unreachable:{u.id}", "WARNING", f"ИБП «{u.name}» не отвечает")]
    st = u.status
    if st is None:
        return []
    out: list[Alarm] = []
    charge = f"заряд {st.bcharge:.0f}%" if st.bcharge is not None else None
    left = f"осталось ~{st.timeleft:.0f} мин" if st.timeleft is not None else None
    if st.on_battery:
        text = ", ".join(p for p in (f"Нет электричества: «{u.name}» работает от батареи", charge, left) if p)
        out.append(Alarm(f"ups_on_battery:{u.id}", "ERROR", text, 30))
    low_pct = _num(settings, "ups_low_battery_pct", 30)
    if "LOWBATT" in st.flags or (st.on_battery and st.bcharge is not None and st.bcharge < low_pct):
        tail = ", ".join(p for p in (charge, left) if p)
        out.append(Alarm(f"ups_low_battery:{u.id}", "ERROR", f"«{u.name}»: батарея садится" + (f" — {tail}" if tail else "")))
    if not st.on_battery and st.linev is not None:
        v_min = _num(settings, "ups_voltage_min", 200)
        v_max = _num(settings, "ups_voltage_max", 250)
        code = f"ups_voltage:{u.id}"
        margin = UPS_VOLTAGE_HYSTERESIS if code in active else 0.0
        if st.linev < v_min + margin or st.linev > v_max - margin:
            out.append(Alarm(code, "WARNING", f"Напряжение в сети {st.linev:.0f} В («{u.name}»)", 120))
    if "REPLACEBATT" in st.flags:
        part = f" ({u.battery})" if u.battery else ""
        out.append(Alarm(f"ups_replace_battery:{u.id}", "WARNING", f"«{u.name}»: пора менять батарею{part}"))
    if st.selftest in ("BT", "NG"):
        out.append(Alarm(f"ups_selftest:{u.id}", "WARNING", f"«{u.name}»: самотест батареи не прошёл"))
    load_max = _num(settings, "ups_load_max_pct", 90)
    if "OVERLOAD" in st.flags or (st.loadpct is not None and st.loadpct > load_max):
        if st.loadpct is None:
            text = f"«{u.name}»: перегрузка"
        else:
            watts = f" ({st.loadpct * u.watts / 100:.0f} Вт)" if u.watts else ""
            text = f"«{u.name}»: нагрузка {st.loadpct:.0f}%{watts}"
        out.append(Alarm(f"ups_overload:{u.id}", "WARNING", text, 300))
    return out


def unknown(s: Snapshot) -> set[str]:
    """Codes whose inputs are missing right now: their alarms are held (unknown ≠ all clear)."""
    codes = {f"room:{name}" for name, v in s.rooms if v is None}
    for code, role in (("boiler_room", "boiler_room"), ("cold_water", "cold_water"), ("tank_overheat", "tank")):
        if _val(s, role) is None:
            codes.add(code)
    if _val(s, "heating_pressure") is None:
        codes |= {"pressure_low", "pressure_low_long", "pressure_high", "pressure_high_long"}
    if not s.online or _val(s, "boiler_supply") is None:
        codes |= {"no_heat:rad", "no_heat:floor", "tank_no_heat", "supply_below_return"}
    if s.net:   # no router or a failed probe says nothing about the internet
        if s.net.get("internet") is None:
            codes |= {"internet_down", "lan_down"}
        elif s.net.get("internet") is False and s.net.get("router") is False:
            codes.add("internet_down")
    if not _link_known(s):
        codes |= {f"{BOARD_LOST}{device}" for device, _title, _online in s.boards}
    codes |= {f"{MAINS_VOLTAGE}{m.device}" for m in s.mains if m.voltage is None}
    for view in s.ups:   # a silent UPS says nothing about the mains or its battery: hold its alarms
        if not view.online:
            codes |= {f"{code}:{view.id}" for code in UPS_CODES if code != "ups_unreachable"}
    return codes


SMS_CODES = frozenset({"sms_phone_silent", "sms_failed"})


class AlarmTracker:
    """Active alarms with raise delays. `update()` returns what was raised and what cleared this time."""

    def __init__(self) -> None:
        self.active: dict[str, Alarm] = {}
        self._pending: dict[str, tuple[datetime, Alarm]] = {}
        self._absent: dict[str, datetime] = {}
        self._since: dict[str, datetime] = {}
        self._acked: set[str] = set()   # acknowledged by a person; reset when the alarm gets worse or clears

    def update(self, alarms: Iterable[Alarm], now: datetime, hold_prefixes: tuple[str, ...] = (),
               hold_codes: Iterable[str] = (),
               off_codes: Iterable[str] = ()) -> tuple[list[Alarm], list[Alarm]]:
        """`off_codes`: their feature is switched off by the user — cleared at once, no flap protection needed."""
        seen = {a.code: a for a in alarms}
        held, off = set(hold_codes), set(off_codes)
        raised: list[Alarm] = []
        replaced: list[Alarm] = []
        for code, a in seen.items():
            self._absent.pop(code, None)
            if code in self.active:
                old = self.active[code]
                if LEVEL_RANK[a.level] > LEVEL_RANK[old.level]:
                    raised.append(a)          # escalation is news
                    self._acked.discard(code)
                self.active[code] = a         # keep the text current (values change)
                continue
            since, _ = self._pending.setdefault(code, (now, a))
            self._pending[code] = (since, a)
            if (now - since).total_seconds() >= a.delay_s:
                self._pending.pop(code)
                self.active[code] = a
                self._since[code] = now
                raised.append(a)
                if a.group:                   # the new one takes over its group
                    replaced += [old for c, old in self.active.items() if c != code and old.group == a.group]
        for code in [c for c in self._pending if c not in seen]:
            self._pending.pop(code)
        pending_groups = {a.group for _, a in self._pending.values() if a.group}

        cleared: list[Alarm] = [self._drop(a.code) for a in replaced if a.code in self.active]
        for code, a in list(self.active.items()):
            if code in seen:
                continue
            if code in off:
                cleared.append(self._drop(code))
                continue
            if code.startswith(hold_prefixes or ("\0",)) or code in held or (a.group and a.group in pending_groups):
                self._absent.pop(code, None)  # unknown or being replaced — not "all clear"
                continue
            gone = self._absent.setdefault(code, now)
            if (now - gone).total_seconds() >= CLEAR_AFTER_S:
                cleared.append(self._drop(code))
        return raised, cleared

    def _drop(self, code: str) -> Alarm:
        self._absent.pop(code, None)
        self._since.pop(code, None)
        self._acked.discard(code)
        return self.active.pop(code)

    def ack(self, code: str) -> bool:
        if code not in self.active:
            return False
        self._acked.add(code)
        return True

    def active_list(self) -> list[dict]:
        items = sorted(self.active.values(), key=lambda a: (-LEVEL_RANK[a.level], a.code))
        return [{"code": a.code, "level": a.level, "text": a.text,
                 "since": self._since[a.code].isoformat() if a.code in self._since else None,
                 "acked": a.code in self._acked} for a in items]
