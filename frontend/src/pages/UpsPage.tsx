import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { BatteryCharging, Zap } from "lucide-react";
import api from "@/api/client";
import LoadingSpinner from "@/components/LoadingSpinner";
import { PERIODS, SensorChart, type Period } from "@/components/SensorChart";
import UpsCard, { type UpsLive } from "@/components/UpsCard";
import { useSettingsMap } from "@/hooks/useSmsEnabled";

const SHAPE: Record<string, string> = { be550g: "tower_small" };

/** «ИБП»: a card per UPS (mode, charge, runtime, voltages, battery health) and history charts. */
export default function UpsPage() {
  const { t } = useTranslation();
  const { data: settings } = useSettingsMap();
  const pollMs = Math.max(2, Number(settings?.frontend_poll_seconds) || 10) * 1000;
  const { data, isLoading } = useQuery<UpsLive[]>({
    queryKey: ["ups-state"], queryFn: async () => (await api.get("/ups/state")).data, refetchInterval: pollMs,
  });
  const [period, setPeriod] = useState<Period>("24h");
  const vMin = Number(settings?.ups_voltage_min ?? 200);
  const vMax = Number(settings?.ups_voltage_max ?? 250);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-gray-800">{t("ups.pageTitle")}</h1>
      {isLoading ? <LoadingSpinner /> : !data || data.length === 0 ? (
        <p className="text-sm text-gray-500">{t("ups.pageEmpty")}</p>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {data.map((u) => <UpsCard key={u.id} ups={u} shape={SHAPE[u.model] ?? "tower"} />)}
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
        <SensorChart type="ChartUpsVoltage" title={t("ups.chartVoltage")} unit=" В" icon={Zap} period={period} allOn gaps
          refLines={[{ y: vMin, label: `${vMin} В`, color: "#dc2626" }, { y: vMax, label: `${vMax} В`, color: "#dc2626" }]} />
        <SensorChart type="ChartUpsCharge" title={t("ups.chartCharge")} unit="%" icon={BatteryCharging} period={period} allOn gaps />
      </div>
    </div>
  );
}
