import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { BatteryCharging, Gauge, Zap } from "lucide-react";
import api from "@/api/client";
import LoadingSpinner from "@/components/LoadingSpinner";
import { PERIODS, SensorChart, type Period } from "@/components/SensorChart";
import MeterCard, { useMeters } from "@/components/MeterCard";
import UpsCard, { type UpsLive } from "@/components/UpsCard";
import { useSettingsMap } from "@/hooks/useSmsEnabled";

const SHAPE: Record<string, string> = { be550g: "tower_small" };

/** «Электроснабжение»: the mains meter and a card per UPS (mode, charge, runtime, voltages, battery health) and history charts. */
export default function UpsPage() {
  const { t } = useTranslation();
  const { data: settings } = useSettingsMap();
  const pollMs = Math.max(2, Number(settings?.frontend_poll_seconds) || 10) * 1000;
  const { data, isLoading } = useQuery<UpsLive[]>({
    queryKey: ["ups-state"], queryFn: async () => (await api.get("/ups/state")).data, refetchInterval: pollMs,
  });
  const { meters, min, max } = useMeters();
  const [period, setPeriod] = useState<Period>("24h");
  const vMin = Number(settings?.ups_voltage_min ?? 200);
  const vMax = Number(settings?.ups_voltage_max ?? 250);

  return (
    <div className="space-y-6">
      <h2 className="text-xl font-bold text-gray-800">{t("ups.pageTitle")}</h2>
      {isLoading ? <LoadingSpinner /> : !data?.length && !meters.length ? (
        <p className="text-sm text-gray-500">{t("ups.pageEmpty")}</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {meters.map((m) => <MeterCard key={m.device} meter={m} min={min} max={max} />)}
          {data?.map((u) => <UpsCard key={u.id} ups={u} shape={SHAPE[u.model] ?? "tower"} />)}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {PERIODS.map((p) => (
          <button key={p.key} onClick={() => setPeriod(p.key)}
            className={`px-3 py-1.5 text-sm rounded-lg ${period === p.key ? "bg-primary-600 text-white" : "bg-white text-gray-600 border border-gray-200"}`}>
            {p.label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {meters.length > 0 && (
          <>
            <SensorChart type="ChartMainsVoltage" title={t("ups.meter.chartVoltage")} unit=" В" icon={Zap} period={period} allOn gaps aroundRefs
              refLines={[{ y: min, label: `${min} В`, color: "#dc2626" }, { y: max, label: `${max} В`, color: "#dc2626" }]} />
            <SensorChart type="ChartMainsPower" title={t("ups.meter.chartPower")} unit=" Вт" icon={Gauge} period={period} area allOn gaps />
          </>
        )}
        <SensorChart type="ChartUpsVoltage" title={t("ups.chartVoltage")} unit=" В" icon={Zap} period={period} allOn gaps aroundRefs
          refLines={[{ y: vMin, label: `${vMin} В`, color: "#dc2626" }, { y: vMax, label: `${vMax} В`, color: "#dc2626" }]} />
        <SensorChart type="ChartUpsCharge" title={t("ups.chartCharge")} unit="%" icon={BatteryCharging} period={period} allOn gaps />
      </div>
    </div>
  );
}
