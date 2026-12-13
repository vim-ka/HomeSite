"""Alarm rules (what is wrong right now) and the tracker (delays, raise/clear events)."""

from datetime import UTC, datetime, timedelta

from app.services.alarm_rules import Alarm, AlarmTracker, Snapshot, evaluate, unknown

NOW = datetime(2026, 1, 20, 3, 0, tzinfo=UTC)


def reading(v: float | None) -> dict:
    return {"value": v, "stale": v is None}


def snap(**over) -> Snapshot:
    values = {r: reading(None) for r in (
        "boiler_supply", "boiler_return", "rad_supply", "floor_supply", "tank", "cold_water",
        "heating_pressure", "outdoor", "boiler_room")}
    values.update({"boiler_supply": reading(60), "boiler_return": reading(45), "rad_supply": reading(50),
                   "floor_supply": reading(30), "tank": reading(50), "cold_water": reading(8),
                   "heating_pressure": reading(1.4), "outdoor": reading(-10), "boiler_room": reading(15)})
    values.update(over.pop("values", {}))
    relays = {"boiler": True, "rad_pump": True, "floor_pump": True, "ihb_pump": False}
    relays.update(over.pop("relays", {}))
    base = dict(
        now=NOW,
        services={"gateway": True, "mqtt": True},
        online=True,
        values=values,
        relays=relays,
        flags={},
        targets={"boiler": 65.0, "rad": 52.0, "floor": 31.0, "ihb": 55.0},
        settings={"heating_pressure_min": "1.0", "heating_pressure_max": "2.0", "heating_autofill_enabled": "1",
                  "watersupply_alm_temp": "60"},
        rooms=[("Детская", 21.0), ("Кухня", 22.0)],
        hb={"rad_wbm": False, "floor_wbm": False, "outdoor": -10},
    )
    base.update(over)
    return Snapshot(**base)


def codes(s: Snapshot, active: set[str] | None = None) -> dict[str, Alarm]:
    return {a.code: a for a in evaluate(s, active or set())}


def test_normal_winter_night_has_no_alarms():
    assert codes(snap()) == {}


# ---------------------------------------------------------------- rooms and the boiler room
def test_room_temperature_levels_with_names():
    a = codes(snap(rooms=[("Детская", 14.0), ("Кухня", 9.0), ("Спальня", 4.0)]))
    assert a["room:Детская"].level == "WARNING" and "Детская" in a["room:Детская"].text
    assert a["room:Кухня"].level == "ERROR" and "Холодно" in a["room:Кухня"].text
    assert a["room:Спальня"].level == "ERROR" and "замерзания" in a["room:Спальня"].text
    assert all(x.delay_s == 600 for x in a.values())


def test_room_alarm_clears_only_1_degree_above_the_threshold():
    s = snap(rooms=[("Детская", 15.5)])
    assert "room:Детская" in codes(s, {"room:Детская"})
    assert "room:Детская" not in codes(s)
    assert "room:Детская" not in codes(snap(rooms=[("Детская", 16.1)]), {"room:Детская"})


def test_stale_room_sensor_is_not_a_cold_room():
    assert codes(snap(rooms=[("Детская", None)])) == {}


def test_boiler_room_and_cold_water_near_freezing():
    a = codes(snap(values={"boiler_room": reading(2.5), "cold_water": reading(2.0)}))
    assert a["boiler_room"].level == "ERROR" and "РАЗМОРОЗКИ" in a["boiler_room"].text
    assert a["cold_water"].level == "ERROR"
    assert codes(snap(values={"boiler_room": reading(7.0)}))["boiler_room"].level == "WARNING"


# ---------------------------------------------------------------- pressure
def test_pressure_just_below_min_is_the_autofill_working_not_an_alarm_yet():
    a = codes(snap(values={"heating_pressure": reading(0.95)}))
    assert set(a) == {"pressure_low_long"}
    assert a["pressure_low_long"].level == "WARNING" and a["pressure_low_long"].delay_s == 600
    assert "подпитка не справляется" in a["pressure_low_long"].text


def test_pressure_low_with_autofill_off_says_so():
    s = snap(values={"heating_pressure": reading(0.95)})
    s.settings["heating_autofill_enabled"] = "0"
    assert "автоподпитка выключена" in codes(s)["pressure_low_long"].text


def test_pressure_below_the_emergency_level_is_an_error_within_a_minute():
    a = codes(snap(values={"heating_pressure": reading(0.7)}))
    assert a["pressure_low"].level == "ERROR" and a["pressure_low"].delay_s == 60


def test_zero_pressure_is_left_to_the_controller_flag():
    a = codes(snap(values={"heating_pressure": reading(0.0)}, flags={"pressure_zero": True}))
    assert "pressure_low" not in a and "flag:pressure_zero" in a


def test_pressure_near_the_relief_valve():
    a = codes(snap(values={"heating_pressure": reading(2.6)}))
    assert a["pressure_high"].level == "ERROR"
    assert codes(snap(values={"heating_pressure": reading(2.2)}))["pressure_high_long"].level == "WARNING"


# ---------------------------------------------------------------- controller link, services, flags
def test_controller_offline_in_frost_warns_that_everything_may_be_off():
    a = codes(snap(online=False, flags={}, hb={}))
    assert a["no_link"].level == "ERROR" and a["no_link"].delay_s == 60
    assert "насосы" in a["no_link"].text and "−10" in a["no_link"].text


def test_gateway_down_is_one_alarm_not_also_no_link():
    a = codes(snap(online=False, services={"gateway": False, "mqtt": True}, hb={}))
    assert set(a) == {"svc:gateway"}


def test_controller_flags_become_alarms():
    a = codes(snap(flags={"frost_protect": True, "overtemp": False}))
    assert set(a) == {"flag:frost_protect"} and "замерзания" in a["flag:frost_protect"].text


def test_pza_without_outdoor_temperature():
    a = codes(snap(hb={"rad_wbm": True, "floor_wbm": False}))
    assert a["pza_no_outdoor"].level == "WARNING"


# ---------------------------------------------------------------- circuits and DHW
def test_circuit_that_does_not_warm_up_although_the_boiler_is_hot():
    a = codes(snap(values={"rad_supply": reading(30), "boiler_supply": reading(70)}))
    assert a["no_heat:rad"].level == "ERROR" and a["no_heat:rad"].delay_s == 20 * 60
    assert "Радиаторы" in a["no_heat:rad"].text


def test_circuit_with_its_pump_off_is_not_checked():
    assert "no_heat:rad" not in codes(snap(values={"rad_supply": reading(30), "boiler_supply": reading(70)},
                                           relays={"rad_pump": False}))


def test_tank_overheat_and_tank_not_heating():
    assert codes(snap(values={"tank": reading(82)}))["tank_overheat"].level == "ERROR"
    a = codes(snap(values={"tank": reading(40), "boiler_supply": reading(70)}, relays={"ihb_pump": True}))
    assert a["tank_no_heat"].level == "WARNING" and a["tank_no_heat"].delay_s == 60 * 60


def test_supply_colder_than_return():
    a = codes(snap(values={"boiler_supply": reading(40), "boiler_return": reading(45)}))
    assert a["supply_below_return"].level == "WARNING"


def test_anti_legionella_result_and_missing_clock():
    a = codes(snap(hb={"rad_wbm": False, "floor_wbm": False, "outdoor": -10, "alm_last": "failed", "alm_no_time": True}))
    assert a["alm_failed"].level == "WARNING" and "60" in a["alm_failed"].text
    assert a["alm_no_time"].level == "WARNING"


# ---------------------------------------------------------------- tracker
def test_tracker_raises_after_the_delay_and_clears_with_the_condition():
    t = AlarmTracker()
    a = Alarm("room:Детская", "ERROR", "Холодно", delay_s=600)
    raised, cleared = t.update([a], NOW)
    assert raised == [] and t.active == {}
    raised, _ = t.update([a], NOW + timedelta(seconds=599))
    assert raised == []
    raised, _ = t.update([a], NOW + timedelta(seconds=600))
    assert raised == [a] and "room:Детская" in t.active
    _, cleared = t.update([], NOW + timedelta(seconds=700))
    assert cleared == []                                               # gone, but only just
    _, cleared = t.update([], NOW + timedelta(seconds=821))
    assert [c.code for c in cleared] == ["room:Детская"] and t.active == {}


def test_tracker_restarts_the_delay_when_the_condition_blinks():
    t = AlarmTracker()
    a = Alarm("pressure_low", "ERROR", "x", delay_s=60)
    t.update([a], NOW)
    t.update([], NOW + timedelta(seconds=30))
    raised, _ = t.update([a], NOW + timedelta(seconds=70))
    assert raised == []


def test_tracker_logs_an_escalation_but_not_a_repeat():
    t = AlarmTracker()
    t.update([Alarm("room:Кухня", "WARNING", "Прохладно")], NOW)
    raised, _ = t.update([Alarm("room:Кухня", "WARNING", "Прохладно")], NOW)
    assert raised == []
    raised, _ = t.update([Alarm("room:Кухня", "ERROR", "Холодно")], NOW)
    assert [r.level for r in raised] == ["ERROR"]


def test_tracker_holds_flags_while_the_controller_is_unreachable():
    t = AlarmTracker()
    t.update([Alarm("flag:autofill_fault", "ERROR", "x")], NOW)
    raised, cleared = t.update([Alarm("no_link", "ERROR", "y")], NOW, hold_prefixes=("flag:",))
    assert cleared == [] and "flag:autofill_fault" in t.active
    raised, _ = t.update([Alarm("flag:autofill_fault", "ERROR", "x")], NOW)   # link back, flag still set
    assert raised == []


def test_tracker_active_list_is_most_severe_first():
    t = AlarmTracker()
    t.update([Alarm("a", "WARNING", "w"), Alarm("b", "ERROR", "e")], NOW)
    assert [a["code"] for a in t.active_list()] == ["b", "a"]


def test_tracker_acknowledgement_and_its_reset_on_escalation():
    t = AlarmTracker()
    t.update([Alarm("room:Кухня", "WARNING", "Прохладно")], NOW)
    [item] = t.active_list()
    assert item["acked"] is False and item["since"] == NOW.isoformat()
    assert t.ack("room:Кухня") is True and t.active_list()[0]["acked"] is True
    assert t.ack("no:such") is False
    t.update([Alarm("room:Кухня", "WARNING", "Прохладно")], NOW + timedelta(minutes=1))
    assert t.active_list()[0]["acked"] is True           # same alarm: stays acknowledged
    t.update([Alarm("room:Кухня", "ERROR", "Холодно")], NOW + timedelta(minutes=2))
    assert t.active_list()[0]["acked"] is False          # got worse: needs attention again
    t.update([], NOW + timedelta(minutes=3))
    t.update([], NOW + timedelta(minutes=6))
    t.update([Alarm("room:Кухня", "WARNING", "Прохладно")], NOW + timedelta(minutes=7))
    assert t.active_list()[0]["acked"] is False          # a new occurrence is not acknowledged


# ---------------------------------------------------------------- review fixes (I5, I6)
def test_worse_pressure_does_not_log_a_false_all_clear_while_the_error_waits_its_delay():
    t = AlarmTracker()
    warn = Alarm("pressure_low_long", "WARNING", "ниже нормы", 600, group="pressure_low")
    err = Alarm("pressure_low", "ERROR", "ниже аварийного", 60, group="pressure_low")
    t.update([warn], NOW)
    t.update([warn], NOW + timedelta(seconds=600))
    _, cleared = t.update([err], NOW + timedelta(seconds=630))
    assert cleared == [] and "pressure_low_long" in t.active        # still shown until the ERROR takes over
    raised, cleared = t.update([err], NOW + timedelta(seconds=700))
    assert [r.code for r in raised] == ["pressure_low"] and [c.code for c in cleared] == ["pressure_low_long"]


def test_gateway_down_replaces_no_link_without_a_false_all_clear():
    s = snap(online=False, hb={})
    assert codes(s)["no_link"].group == codes(snap(online=False, services={"gateway": False, "mqtt": True}, hb={}))[
        "svc:gateway"].group


def test_a_room_whose_sensor_went_silent_keeps_its_alarm():
    t = AlarmTracker()
    s = snap(rooms=[("Детская", 4.0)])
    t.update(evaluate(s, set()), NOW)
    t.update(evaluate(s, set(t.active)), NOW + timedelta(minutes=11))
    assert "room:Детская" in t.active
    silent = snap(rooms=[("Детская", None)], now=NOW + timedelta(minutes=12))
    _, cleared = t.update(evaluate(silent, set(t.active)), silent.now, hold_codes=unknown(silent))
    assert cleared == [] and "room:Детская" in t.active


def test_alarm_clears_only_after_its_condition_is_gone_for_two_minutes():
    t = AlarmTracker()
    flag = Alarm("flag:well_dry", "ERROR", "сухой ход")
    t.update([flag], NOW)
    _, cleared = t.update([], NOW + timedelta(seconds=60))            # the well retry's grace period
    assert cleared == []
    t.update([flag], NOW + timedelta(seconds=90))
    _, cleared = t.update([], NOW + timedelta(seconds=100))
    assert cleared == []
    _, cleared = t.update([], NOW + timedelta(seconds=221))
    assert [c.code for c in cleared] == ["flag:well_dry"]


def test_clock_warning_waits_for_ntp_after_a_reboot():
    a = codes(snap(hb={"rad_wbm": False, "floor_wbm": False, "outdoor": -10, "alm_no_time": True}))
    assert a["alm_no_time"].delay_s >= 600


def test_emergency_pressure_level_never_sits_above_the_normal_minimum():
    s = snap(values={"heating_pressure": reading(0.7)})
    s.settings["heating_pressure_min"] = "0.6"
    assert codes(s) == {}


def test_well_dry_text_points_to_the_reset_button():
    from app.services.controller_flags import CONTROLLER_FLAGS
    assert "Сбросить блокировку" in CONTROLLER_FLAGS["well_dry"][1]
    assert "ТЭН отключён" in CONTROLLER_FLAGS["ihb_sensor_lost"][1]


# ---------------------------------------------------------------- internet and SMS alarms
def test_internet_down_raised():
    a = codes(snap(net={"internet": False, "router": True, "down_s": 300}))["internet_down"]
    assert (a.level, a.delay_s, a.text) == ("ERROR", 300, "Нет интернета")


def test_lan_down_instead_of_internet():
    got = codes(snap(net={"internet": False, "router": False, "down_s": 300}))
    assert got["lan_down"].level == "WARNING" and got["lan_down"].delay_s == 300
    assert "internet_down" not in got


def test_partial_internet_no_alarm():
    got = codes(snap(net={"internet": True, "router": True, "down_s": 300}))
    assert "internet_down" not in got and "lan_down" not in got


def test_working_internet_means_the_lan_works():
    """The internet goes through the router: if it answers, the LAN is fine even when the router ignores the probe
    (a gateway that drops TCP :80 — e.g. the WSL/Hyper-V virtual switch). No network alarm, nothing held."""
    net = {"internet": True, "router": False, "down_s": 300}
    got = codes(snap(net=net))
    assert "internet_down" not in got and "lan_down" not in got
    assert not {"internet_down", "lan_down"} & unknown(snap(net=net))


def test_no_router_found_still_reports_internet_loss():
    got = codes(snap(net={"internet": False, "router": None, "down_s": 300}))
    assert "internet_down" in got and "lan_down" not in got


def test_no_probe_no_alarm():
    got = codes(snap(net={}))
    assert "internet_down" not in got and "lan_down" not in got


def test_internet_is_unknown_without_the_router_or_a_probe_result():
    """No router (or a failed probe) says nothing about the internet: an active «Нет интернета» is held."""
    assert "internet_down" in unknown(snap(net={"internet": False, "router": False, "down_s": 300}))
    failed = unknown(snap(net={"internet": None, "router": None, "down_s": 300}))
    assert {"internet_down", "lan_down"} <= failed
    for net in ({"internet": False, "router": True, "down_s": 300}, {"internet": True, "router": None}, {}):
        assert not {"internet_down", "lan_down"} & unknown(snap(net=net)), net


def test_sms_phone_silent():
    a = codes(snap(sms={"silent": True, "failed": 0}))["sms_phone_silent"]
    assert a.level == "ERROR"


def test_sms_failed_count_in_text():
    got = codes(snap(sms={"silent": False, "failed": 3}))
    assert got["sms_failed"].level == "WARNING" and "3 СМС не отправлено" in got["sms_failed"].text
    assert "sms_phone_silent" not in got


# ---- UPS ----

from app.services.alarm_rules import UpsView  # noqa: E402
from app.services.ups_client import UpsStatus  # noqa: E402


def ups(online: bool = True, name: str = "Серверный", battery: str | None = "APCRBC124", watts: int | None = 720,
        **status) -> UpsView:
    st = None if status.get("none") else UpsStatus(**{"flags": frozenset({"ONLINE"}), "linev": 228.0, **status})
    return UpsView(id=1, name=name, battery=battery, watts=watts, online=online, status=st)


def ups_alarms(view: UpsView, active: set[str] | None = None, settings: dict | None = None) -> dict[str, Alarm]:
    s = snap(ups=[view], settings={**snap().settings, **(settings or {})})
    return {a.code: a for a in evaluate(s, active or set()) if a.code.startswith("ups_")}


def test_on_battery_raised():
    got = ups_alarms(ups(flags=frozenset({"ONBATT"}), bcharge=95.0, timeleft=40.0))
    a = got["ups_on_battery:1"]
    assert a.level == "ERROR" and a.delay_s == 30 and a.group is None
    assert "Нет электричества" in a.text and "«Серверный»" in a.text and "заряд 95%" in a.text and "~40 мин" in a.text
    # parts without data are left out
    bare = ups_alarms(ups(flags=frozenset({"ONBATT"})))["ups_on_battery:1"].text
    assert "заряд" not in bare and "осталось" not in bare
    assert "ups_on_battery:1" not in ups_alarms(ups())


def test_low_battery_by_flag_and_by_threshold():
    by_flag = ups_alarms(ups(flags=frozenset({"ONBATT", "LOWBATT"}), bcharge=60.0))
    assert by_flag["ups_low_battery:1"].level == "ERROR" and by_flag["ups_low_battery:1"].delay_s == 0
    by_pct = ups_alarms(ups(flags=frozenset({"ONBATT"}), bcharge=25.0, timeleft=6.0))
    assert "ups_low_battery:1" in by_pct and "25%" in by_pct["ups_low_battery:1"].text
    assert "ups_low_battery:1" not in ups_alarms(ups(flags=frozenset({"ONBATT"}), bcharge=45.0))
    # a low charge while on mains (charging after an outage) is not an alarm
    assert "ups_low_battery:1" not in ups_alarms(ups(bcharge=10.0))


def test_voltage_low_high_and_hysteresis():
    low = ups_alarms(ups(linev=190.0))["ups_voltage:1"]
    assert low.level == "WARNING" and low.delay_s == 120 and "190 В" in low.text and "Серверный" in low.text
    assert "ups_voltage:1" in ups_alarms(ups(linev=255.0))
    assert "ups_voltage:1" in ups_alarms(ups(linev=203.0), active={"ups_voltage:1"})   # held: below min + 5
    assert "ups_voltage:1" not in ups_alarms(ups(linev=206.0), active={"ups_voltage:1"})
    assert "ups_voltage:1" in ups_alarms(ups(linev=247.0), active={"ups_voltage:1"})   # above max − 5
    assert "ups_voltage:1" not in ups_alarms(ups(linev=203.0))


def test_voltage_rule_silent_without_linev():
    assert "ups_voltage:1" not in ups_alarms(ups(linev=None))
    assert "ups_voltage:1" not in unknown(snap(ups=[ups(linev=None)]))


def test_voltage_not_checked_on_battery():
    assert "ups_voltage:1" not in ups_alarms(ups(flags=frozenset({"ONBATT"}), linev=0.0))


def test_replace_battery_mentions_part():
    a = ups_alarms(ups(flags=frozenset({"ONLINE", "REPLACEBATT"})))["ups_replace_battery:1"]
    assert a.level == "WARNING" and "APCRBC124" in a.text
    no_part = ups_alarms(ups(flags=frozenset({"ONLINE", "REPLACEBATT"}), battery=None))["ups_replace_battery:1"]
    assert "()" not in no_part.text


def test_selftest_bt_ng():
    for result in ("BT", "NG"):
        assert ups_alarms(ups(selftest=result))["ups_selftest:1"].level == "WARNING"
    assert "ups_selftest:1" not in ups_alarms(ups(selftest="OK"))


def test_overload_by_pct_and_flag():
    by_pct = ups_alarms(ups(loadpct=95.0))["ups_overload:1"]
    assert by_pct.delay_s == 300 and "95%" in by_pct.text and "684 Вт" in by_pct.text
    assert "ups_overload:1" in ups_alarms(ups(flags=frozenset({"ONLINE", "OVERLOAD"})))
    assert "Вт" not in ups_alarms(ups(loadpct=95.0, watts=None))["ups_overload:1"].text
    assert "ups_overload:1" not in ups_alarms(ups(loadpct=50.0))


def test_unreachable_and_holds():
    view = ups(online=False, flags=frozenset({"ONBATT"}), bcharge=20.0)
    assert set(ups_alarms(view)) == {"ups_unreachable:1"}
    assert ups_alarms(view)["ups_unreachable:1"].text == "ИБП «Серверный» не отвечает"
    held = unknown(snap(ups=[view]))
    for code in ("ups_on_battery:1", "ups_low_battery:1", "ups_voltage:1", "ups_replace_battery:1",
                 "ups_selftest:1", "ups_overload:1"):
        assert code in held
    assert "ups_unreachable:1" not in held
    assert set(ups_alarms(ups(online=False, none=True))) == {"ups_unreachable:1"}


def test_thresholds_from_settings():
    tight = {"ups_voltage_min": "210", "ups_voltage_max": "240", "ups_low_battery_pct": "50", "ups_load_max_pct": "60"}
    assert "ups_voltage:1" in ups_alarms(ups(linev=205.0), settings=tight)
    assert "ups_voltage:1" in ups_alarms(ups(linev=242.0), settings=tight)
    assert "ups_low_battery:1" in ups_alarms(ups(flags=frozenset({"ONBATT"}), bcharge=45.0), settings=tight)
    assert "ups_overload:1" in ups_alarms(ups(loadpct=65.0), settings=tight)


def test_alarms_of_a_switched_off_feature_clear_at_once():
    t = AlarmTracker()
    silent = Alarm("sms_phone_silent", "ERROR", "Телефон СМС не на связи")
    t.update([silent], NOW)
    _, cleared = t.update([], NOW + timedelta(seconds=5), off_codes={"sms_phone_silent"})
    assert cleared == [silent] and t.active == {}
