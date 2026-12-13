import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Gauge } from "lucide-react";
import api from "@/api/client";
import { InfoRow } from "@/components/UpsCard";
import { useSettingsMap } from "@/hooks/useSmsEnabled";
import { cn } from "@/lib/utils";

export interface MeterLive {
  device: string; name: string; description: string; online: boolean; kwh_24h: number | null;
  values: Record<"v" | "hz" | "a" | "w" | "kwh" | "pf", number | null>;
}

/** Defaults of alarm_rules: ±10 % of 230 V */
export const MAINS_LIMITS = { mains_voltage_min: "207", mains_voltage_max: "253" };

export type MeterMode = "offline" | "noData" | "low" | "high" | "ok";

export function meterMode(m: MeterLive, min: number, max: number): MeterMode {
  if (!m.online) return "offline";
  const v = m.values.v;
  return v == null ? "noData" : v < min ? "low" : v > max ? "high" : "ok";
}

export function useMeters() {
  const { data: settings } = useSettingsMap();
  const { data } = useQuery<MeterLive[]>({
    queryKey: ["mains-state"], queryFn: async () => (await api.get("/mains/state")).data, refetchInterval: 10_000,
  });
  return {
    meters: data ?? [],
    min: Number(settings?.mains_voltage_min ?? MAINS_LIMITS.mains_voltage_min),
    max: Number(settings?.mains_voltage_max ?? MAINS_LIMITS.mains_voltage_max),
  };
}

export const num = (v: number | null | undefined, unit: string, digits = 0) =>
  v == null ? null : `${v.toFixed(digits)} ${unit}`.trim();

/** «Электроснабжение»: the meter in the house panel — the whole house. */
export default function MeterCard({ meter, min, max }: { meter: MeterLive; min: number; max: number }) {
  const { t } = useTranslation();
  const mode = meterMode(meter, min, max);
  const v = meter.values;
  return (
    <div data-meter={meter.device} className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
      <div className="flex gap-4">
        <Gauge className={cn("h-14 w-14 shrink-0", mode === "ok" ? "text-emerald-500" : mode === "low" || mode === "high" ? "text-red-500" : "text-gray-400")} strokeWidth={1.25} />
        <div className="min-w-0">
          <h3 className="text-lg font-semibold text-gray-800">{meter.name}</h3>
          {meter.description && <p className="text-xs text-gray-500">{meter.description}</p>}
          <p className={cn("mt-2 text-lg font-semibold", mode === "ok" ? "text-green-700" : mode === "low" || mode === "high" ? "text-red-600" : "text-gray-500")}>
            {t(`ups.meter.${mode}`)}
          </p>
        </div>
      </div>
      <div className="mt-3 divide-y divide-gray-100">
        <InfoRow label={t("ups.linev")} value={num(v.v, "В")} />
        <InfoRow label={t("ups.meter.power")} value={num(v.w, "Вт")} />
        <InfoRow label={t("ups.meter.current")} value={num(v.a, "А", 1)} />
        <InfoRow label={t("ups.meter.freq")} value={num(v.hz, "Гц", 1)} />
        <InfoRow label={t("ups.meter.pf")} value={num(v.pf, "", 2)} />
        <InfoRow label={t("ups.meter.day")} value={num(meter.kwh_24h, "кВт·ч", 1)} />
        <InfoRow label={t("ups.meter.total")} value={num(v.kwh, "кВт·ч", 1)} />
      </div>
    </div>
  );
}
