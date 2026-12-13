from datetime import UTC, datetime, timedelta

from app.services.alarm_rules import Alarm
from app.services.sms_text import SMS_LIMIT, Part, merge, summary_text

NOW = datetime(2026, 11, 12, 12, 0, tzinfo=UTC)


def P(problem, text="x", level="ERROR", raised=True):
    return Part(problem=problem, level=level, raised=raised, text=text)


def test_merge_orders_error_first():
    parts = [P("a", "w-cleared", "WARNING", False), P("b", "w-raised", "WARNING", True),
             P("c", "e-cleared", "ERROR", False), P("d", "e-raised", "ERROR", True)]
    text, out = merge(parts)
    assert text == "e-raised; e-cleared; w-raised; w-cleared"
    assert [p.problem for p in out] == ["d", "c", "b", "a"]


def test_merge_limit_134_with_tail():
    parts = [P(str(i), "x" * 40) for i in range(5)]
    text, out = merge(parts)
    assert len(text) <= SMS_LIMIT
    assert text.endswith("…и ещё 3, подробнее на сайте")
    assert len(out) == 5


def test_merge_single_too_long_truncated():
    text, out = merge([P("a", "y" * 200)])
    assert len(text) == SMS_LIMIT and text.endswith("…")
    assert len(out) == 1


def test_merge_first_too_long_with_tail_fits():
    text, out = merge([P("a", "y" * 200), P("b", "z")])
    assert len(text) <= SMS_LIMIT and text.endswith("…и ещё 1, подробнее на сайте")
    assert len(out) == 2


def test_merge_dedupes_problem():
    text, out = merge([P("a", "first"), P("a", "second", "WARNING"), P("b", "other")])
    assert text == "first; other"
    assert [p.problem for p in out] == ["a", "b"]


def test_merge_keeps_a_raise_and_its_clear_of_one_problem():
    """A short ERROR whose first SMS and «Снято» are formed together: both are told, raise first."""
    text, out = merge([P("a", "Снято: low", raised=False), P("a", "low")])
    assert text == "low; Снято: low"
    assert [(p.problem, p.raised) for p in out] == [("a", True), ("a", False)]


def test_summary_internet():
    assert summary_text("internet_down", None, "", 1, NOW - timedelta(minutes=47), NOW) == "Интернет есть, не было 47 мин"


def test_summary_cleared_and_active():
    assert summary_text("x", None, "Давление низкое", 1, NOW, NOW) == "Снято: Давление низкое"
    a = Alarm(code="x", level="ERROR", text="Давление низкое")
    assert summary_text("x", a, "old", 1, NOW, NOW) == "Давление низкое"


def test_summary_counts_flaps():
    a = Alarm(code="x", level="ERROR", text="Т")
    t = summary_text("x", a, "", 5, NOW - timedelta(minutes=40), NOW)
    assert "за 40 мин 5 раз туда-обратно" in t


def test_summary_single_change_no_counter():
    a = Alarm(code="x", level="ERROR", text="Т")
    assert summary_text("x", a, "", 1, NOW - timedelta(minutes=40), NOW) == "Т"


def test_power_restored_text():
    from app.services.sms_text import UPS_ONBATT_DELAY_S, outage_start

    last = "Нет электричества: «Серверный» работает от батареи, заряд 95%"
    raised_at = NOW - timedelta(minutes=12)                 # alarm raised 12 min ago, outage began 30 s before
    start = outage_start("ups_on_battery:1", raised_at, internet_down_s=300)
    assert start == raised_at - timedelta(seconds=UPS_ONBATT_DELAY_S)
    text = summary_text("ups_on_battery:1", None, last, 1, start, NOW)
    assert text == "Электричество вернулось («Серверный»), не было 12 мин"
    assert outage_start("internet_down", raised_at, internet_down_s=300) == raised_at - timedelta(seconds=300)
    assert outage_start("pressure_low", raised_at, internet_down_s=300) == raised_at
    # no name in the text it was raised with → plain wording
    assert summary_text("ups_on_battery:1", None, "x", 1, start, NOW) == "Электричество вернулось, не было 12 мин"


def test_merge_names_the_main_trouble_first():
    """What does not fit is hidden behind «…и ещё N»: the controller and the mains must not be."""
    link = "Нет связи с контроллером котельной (на улице −10 °C). " + "x" * 90
    text, _ = merge([P("board_lost:rf-gateway", "Нет связи с платой «RF-шлюз»"), P("link", link)])
    assert text.startswith("Нет связи с контроллером котельной") and len(text) <= 134
    text, _ = merge([P("ups_low_battery:1", "Снято: " + "y" * 60, raised=False), P("ups_voltage:2", "z" * 60, "WARNING", False),
                     P("ups_on_battery:1", "Электричество вернулось («Серверный»), не было 10 мин", raised=False)])
    assert text.startswith("Электричество вернулось")


def test_summary_flaps_plural():
    assert "3 раза туда-обратно" in summary_text("pressure_low", None, "low", 3, NOW, NOW)
    assert "12 раз туда-обратно" in summary_text("pressure_low", None, "low", 12, NOW, NOW)
