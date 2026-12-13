import { useTranslation } from "react-i18next";
import TimeInput from "@/components/TimeInput";
import TipLabel from "@/components/TipLabel";
import { useQuery } from "@tanstack/react-query";
import {
  Flame,
  Zap,
  ShieldCheck,
  Waves,
} from "lucide-react";
import api from "@/api/client";
import { useDashboard } from "@/hooks/useDashboard";
import { useSettingUpdate } from "@/hooks/useSettingUpdate";
import { fmt } from "@/lib/utils";
import CollapsibleSection from "@/components/CollapsibleSection";

function supplyGlow(actual: number | null | undefined, setpoint: number | null | undefined): string {
  if (actual == null || setpoint == null) return "font-semibold text-gray-800";
  if (actual > setpoint) return "font-bold temp-glow-red";
  if (actual < setpoint) return "font-bold temp-glow-blue";
  return "font-semibold text-gray-800";
}

/* ------------------------------------------------------------------ */
/*  Reusable UI primitives (same style as HeatingPage)                */
/* ------------------------------------------------------------------ */

function Toggle({
  value,
  onChange,
  disabled,
}: {
  value: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <button
      disabled={disabled}
      onClick={() => onChange(!value)}
      className={`relative inline-flex h-8 w-20 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 ${
        disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
      } ${value ? "bg-green-500" : "bg-gray-300 dark:bg-gray-600"}`}
    >
      <span
        className={`absolute text-[10px] font-semibold text-white transition-opacity ${
          value ? "left-2 opacity-100" : "left-2 opacity-0"
        }`}
      >
        {t("dashboard.on")}
      </span>
      <span
        className={`absolute text-[10px] font-semibold text-gray-500 dark:text-gray-200 transition-opacity ${
          value ? "right-2 opacity-0" : "right-2 opacity-100"
        }`}
      >
        {t("dashboard.off")}
      </span>
      <span
        className={`inline-block h-6 w-6 rounded-full bg-white shadow-md transition-transform ${
          value ? "translate-x-12" : "translate-x-1"
        }`}
      />
    </button>
  );
}

function SettingRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2">
      <TipLabel text={label} tip={hint} className="text-sm text-gray-600" />
      <div className="flex items-center gap-2 shrink-0">{children}</div>
    </div>
  );
}

function TempSlider({
  value,
  min,
  max,
  unit,
  onChange,
  disabled,
  formatValue,
}: {
  value: number;
  min: number;
  max: number;
  unit?: string;
  onChange: (v: number) => void;
  disabled?: boolean;
  formatValue?: (v: number) => string;
}) {
  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-32 sm:w-48 accent-primary-600 disabled:opacity-50"
      />
      <span className="min-w-[3.5rem] text-right text-sm font-medium text-gray-800">
        {formatValue ? formatValue(value) : value}
        {unit ?? "°C"}
      </span>
    </div>
  );
}

const DAYS = [
  { key: "1", label: "Пн" },
  { key: "2", label: "Вт" },
  { key: "3", label: "Ср" },
  { key: "4", label: "Чт" },
  { key: "5", label: "Пт" },
  { key: "6", label: "Сб" },
  { key: "7", label: "Вс" },
];

/* ================================================================== */
/*  Main page                                                         */
/* ================================================================== */

export default function WaterSupplyPage() {
  const { t } = useTranslation();
  const { data: dashboard } = useDashboard();
  const { update } = useSettingUpdate();

  const { data: settings } = useQuery<Record<string, string>>({
    queryKey: ["settings"],
    queryFn: async () => {
      const { data } = await api.get("/settings");
      return Object.fromEntries(
        (data as { key: string; value: string }[]).map((s) => [s.key, s.value]),
      );
    },
  });

  if (!settings) return null;

  const s = (key: string, fallback = "0") => settings[key] ?? fallback;
  const bool = (key: string) => s(key) === "1";
  const num = (key: string, fallback = "0") => Number(s(key, fallback));

  const toggle = (key: string) =>
    update({ [key]: bool(key) ? "0" : "1" }, true);

  const set = (key: string, value: string | number) =>
    update({ [key]: String(value) });

  const ihbAuto = bool("watersupply_ihb_automode");
  const almEnabled = bool("watersupply_ihb_alm_mode");

  // Anti-legionella days
  const almDays = s("watersupply_alm_days", "").split(",").filter(Boolean);
  const toggleDay = (day: string) => {
    const next = almDays.includes(day)
      ? almDays.filter((d) => d !== day)
      : [...almDays, day];
    set("watersupply_alm_days", next.join(","));
  };

  return (
    <div className="space-y-5">
      <h2 className="text-xl font-bold text-gray-800">{t("waterSupply.title")}</h2>

      {/* Water Supply Status */}
      {dashboard?.water_supply && dashboard.water_supply.length > 0 && (
        <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-semibold text-gray-500 uppercase tracking-wide mb-3">
            {t("waterSupply.currentReadings")}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {dashboard.water_supply.map((w) => {
              const isHot = w.type.toLowerCase().includes("горяч");
              const pumpKey = isHot ? "watersupply_pump_hot" : "watersupply_pump";
              const pumpOn = bool(pumpKey);
              return (
                <div
                  key={w.type}
                  className="rounded-lg border border-gray-100 bg-gray-50 p-3"
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="font-medium text-gray-800 text-sm">{w.type}</span>
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                        pumpOn
                          ? "bg-green-100 text-green-700"
                          : "bg-gray-100 text-gray-500"
                      }`}
                    >
                      {pumpOn ? t("dashboard.on") : t("dashboard.off")}
                    </span>
                  </div>
                  <div className="space-y-1 text-xs text-gray-600">
                    <div className="flex justify-between">
                      <span>{t("dashboard.tempSet")}</span>
                      <span className="font-semibold text-gray-800">
                        {fmt(w.temp_set)}°C
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>{t("waterSupply.actual")}</span>
                      <span className={supplyGlow(w.temp_fact, w.temp_set)}>
                        {fmt(w.temp_fact)}°C
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* IHB + Pumps side by side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* IHB (БКН) */}
        <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <CollapsibleSection title={t("waterSupply.ihb")} icon={Flame}>
            <div className="divide-y divide-gray-100">
              <SettingRow label={t("waterSupply.ihbAutoMode")} hint={t("waterSupply.hints.ihbAutoMode")}>
                <Toggle
                  value={ihbAuto}
                  onChange={() => toggle("watersupply_ihb_automode")}
                />
              </SettingRow>
              <SettingRow label={t("waterSupply.ihbPump")} hint={t("waterSupply.hints.ihbPump")}>
                <Toggle
                  value={bool("watersupply_ihb_pump")}
                  onChange={() => toggle("watersupply_ihb_pump")}
                  disabled={ihbAuto}
                />
              </SettingRow>
              <SettingRow label={t("waterSupply.ihbTemp")} hint={t("waterSupply.hints.ihbTemp")}>
                <TempSlider
                  value={num("watersupply_ihb_temp", "45")}
                  min={40}
                  max={70}
                  onChange={(v) => set("watersupply_ihb_temp", v)}
                />
              </SettingRow>
              <SettingRow label={t("waterSupply.ihbBoost")} hint={t("waterSupply.hints.ihbBoost")}>
                <TempSlider
                  value={num("watersupply_ihb_boost", "15")}
                  min={0}
                  max={20}
                  unit="°"
                  onChange={(v) => set("watersupply_ihb_boost", v)}
                  formatValue={(v) => `+${v}`}
                />
              </SettingRow>
              {/* recirculation only in two daily windows: the loop loses heat around the clock otherwise */}
              <SettingRow label={t("waterSupply.recircSchedule")} hint={t("waterSupply.hints.recircSchedule")}>
                <Toggle
                  value={bool("watersupply_recirc_schedule_enabled")}
                  onChange={() => toggle("watersupply_recirc_schedule_enabled")}
                  disabled={!bool("watersupply_pump_hot")}
                />
              </SettingRow>
              {(["morning", "evening"] as const).map((w) => (
                <SettingRow key={w} label={t(`waterSupply.recirc_${w}`)}>
                  <div className="flex items-center gap-1">
                    <TimeInput
                      value={s(`watersupply_recirc_${w}_start`, w === "morning" ? "06:00" : "18:00")}
                      onChange={(v) => set(`watersupply_recirc_${w}_start`, v)}
                      disabled={!bool("watersupply_recirc_schedule_enabled") || !bool("watersupply_pump_hot")}
                    />
                    <span className="text-gray-400">—</span>
                    <TimeInput
                      value={s(`watersupply_recirc_${w}_end`, w === "morning" ? "09:00" : "23:00")}
                      onChange={(v) => set(`watersupply_recirc_${w}_end`, v)}
                      disabled={!bool("watersupply_recirc_schedule_enabled") || !bool("watersupply_pump_hot")}
                    />
                  </div>
                </SettingRow>
              ))}
            </div>
            {ihbAuto && (
              <p className="mt-2 text-xs text-amber-600">
                {t("waterSupply.ihbAutoHint")}
              </p>
            )}
          </CollapsibleSection>
        </section>

        {/* Pumps */}
        <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <CollapsibleSection title={t("waterSupply.pumps")} icon={Waves}>
            <div className="divide-y divide-gray-100">
              <SettingRow label={t("waterSupply.coldPump")} hint={t("waterSupply.hints.coldPump")}>
                <Toggle
                  value={bool("watersupply_pump")}
                  onChange={() => toggle("watersupply_pump")}
                />
              </SettingRow>
              <SettingRow label={t("waterSupply.hotPump")} hint={t("waterSupply.hints.hotPump")}>
                <Toggle
                  value={bool("watersupply_pump_hot")}
                  onChange={() => toggle("watersupply_pump_hot")}
                />
              </SettingRow>
              {/* the manometer's green zone on the scheme (display only, not sent to the controller) */}
              <SettingRow label={t("waterSupply.pressureMin")} hint={t("waterSupply.hints.pressureRange")}>
                <TempSlider
                  value={Math.round(num("water_pressure_min", "1.5") * 10)}
                  min={5}
                  max={40}
                  unit=" бар"
                  onChange={(v) => {
                    if (v / 10 >= num("water_pressure_max", "3.5")) return;
                    set("water_pressure_min", (v / 10).toFixed(1));
                  }}
                  formatValue={(v) => (v / 10).toFixed(1)}
                />
              </SettingRow>
              <SettingRow label={t("waterSupply.pressureMax")} hint={t("waterSupply.hints.pressureRange")}>
                <TempSlider
                  value={Math.round(num("water_pressure_max", "3.5") * 10)}
                  min={10}
                  max={60}
                  unit=" бар"
                  onChange={(v) => {
                    if (v / 10 <= num("water_pressure_min", "1.5")) return;
                    set("water_pressure_max", (v / 10).toFixed(1));
                  }}
                  formatValue={(v) => (v / 10).toFixed(1)}
                />
              </SettingRow>
            </div>
          </CollapsibleSection>
        </section>
      </div>

      {/* TEN + Anti-legionella side by side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* TEN (ТЭН) */}
        <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <CollapsibleSection title={t("waterSupply.ten")} icon={Zap}>
            <div className="divide-y divide-gray-100">
              <SettingRow label={t("waterSupply.tenAutoMode")} hint={t("waterSupply.hints.tenAutoMode")}>
                <Toggle
                  value={bool("watersupply_ihb_teh_automode")}
                  onChange={() => toggle("watersupply_ihb_teh_automode")}
                />
              </SettingRow>
              <SettingRow label={t("waterSupply.tenDelay")} hint={t("waterSupply.hints.tenDelay")}>
                <TempSlider
                  value={num("watersupply_ihb_teh_heating_delay", "120")}
                  min={1}
                  max={240}
                  unit=" мин"
                  onChange={(v) => set("watersupply_ihb_teh_heating_delay", v)}
                  disabled={!bool("watersupply_ihb_teh_automode")}
                />
              </SettingRow>
              <SettingRow label={t("waterSupply.tenPower")} hint={t("waterSupply.hints.tenPower")}>
                <Toggle
                  value={bool("watersupply_ihb_teh_power")}
                  onChange={() => toggle("watersupply_ihb_teh_power")}
                  disabled={bool("watersupply_ihb_teh_automode")}
                />
              </SettingRow>
            </div>
            {bool("watersupply_ihb_teh_automode") && (
              <p className="mt-2 text-xs text-amber-600">
                {t("waterSupply.tenAutoHint")}
              </p>
            )}
          </CollapsibleSection>
        </section>

        {/* Anti-legionella */}
        <section className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <CollapsibleSection title={t("waterSupply.antiLegionella")} icon={ShieldCheck}>
            <div className="divide-y divide-gray-100">
              <SettingRow label={t("waterSupply.almEnabled")} hint={t("waterSupply.hints.almEnabled")}>
                <Toggle
                  value={almEnabled}
                  onChange={() => toggle("watersupply_ihb_alm_mode")}
                />
              </SettingRow>
              <SettingRow label={t("waterSupply.almTemp")} hint={t("waterSupply.hints.almTemp")}>
                <TempSlider
                  value={num("watersupply_alm_temp", "60")}
                  min={55}
                  max={70}
                  onChange={(v) => set("watersupply_alm_temp", v)}
                  disabled={!almEnabled}
                />
              </SettingRow>
              <div className="py-2">
                <TipLabel text={t("waterSupply.almDays")} tip={t("waterSupply.hints.almDays")} className="text-sm text-gray-600 mb-2" />
                <div className="flex flex-wrap gap-1.5">
                  {DAYS.map((d) => (
                    <button
                      key={d.key}
                      disabled={!almEnabled}
                      onClick={() => toggleDay(d.key)}
                      className={`w-9 h-9 rounded-lg text-xs font-medium transition-colors disabled:opacity-50 ${
                        almDays.includes(d.key)
                          ? "bg-primary-600 text-white"
                          : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>
              <SettingRow label={t("waterSupply.almStartTime")} hint={t("waterSupply.hints.almStartTime")}>
                <TimeInput
                  value={s("watersupply_alm_start_time", "03:00")}
                  onChange={(v) => set("watersupply_alm_start_time", v)}
                  disabled={!almEnabled}
                />
              </SettingRow>
              <SettingRow label={t("waterSupply.almDuration")} hint={t("waterSupply.hints.almDuration")}>
                <TempSlider
                  value={num("watersupply_alm_duration", "30")}
                  min={10}
                  max={120}
                  unit=" мин"
                  onChange={(v) => set("watersupply_alm_duration", v)}
                  disabled={!almEnabled}
                />
              </SettingRow>
            </div>
          </CollapsibleSection>
        </section>
      </div>
    </div>
  );
}
