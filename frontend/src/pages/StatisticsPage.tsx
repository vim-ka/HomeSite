import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Thermometer,
  Droplets,
  Gauge,
  Flame,
  Heater,
  Waves,
  Activity,
} from "lucide-react";
import { useDashboard } from "@/hooks/useDashboard";
import { fmt } from "@/lib/utils";
import CollapsibleSection from "@/components/CollapsibleSection";
import { PERIODS, SensorChart, type Period } from "@/components/SensorChart";

/* ------------------------------------------------------------------ */
/*  Stats summary cards                                               */
/* ------------------------------------------------------------------ */

function StatCard({
  label,
  value,
  unit,
  icon: Icon,
  color,
}: {
  label: string;
  value: number;
  unit: string;
  icon: typeof Thermometer;
  color: string;
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
      <div className="flex items-center gap-2 mb-1">
        <Icon className={`h-4 w-4 ${color}`} />
        <span className="text-xs text-gray-500">{label}</span>
      </div>
      <span className="text-2xl font-bold text-gray-800">
        {fmt(value)}
        <span className="text-sm font-normal text-gray-400 ml-1">{unit}</span>
      </span>
    </div>
  );
}

/* ================================================================== */
/*  Main page                                                         */
/* ================================================================== */

export default function StatisticsPage() {
  const { t } = useTranslation();
  const [period, setPeriod] = useState<Period>("7d");
  const { data: dashboard } = useDashboard();

  const stats = dashboard?.stats;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <h2 className="text-xl font-bold text-gray-800">{t("statistics.title")}</h2>

        {/* Period selector */}
        <div className="flex gap-1.5 bg-gray-100 dark:bg-gray-700 rounded-lg p-1">
          {PERIODS.map((p) => (
            <button
              key={p.key}
              onClick={() => setPeriod(p.key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                period === p.key
                  ? "bg-white dark:bg-gray-500 text-gray-800 dark:text-gray-100 shadow-sm"
                  : "text-gray-500 dark:text-gray-300 hover:text-gray-700 dark:hover:text-gray-100"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* 24h summary cards */}
      {stats && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <StatCard
            label={t("statistics.boilerHours")}
            value={stats.whk24}
            unit="ч"
            icon={Flame}
            color="text-red-500"
          />
          <StatCard
            label={t("statistics.radiatorHours")}
            value={stats.whr24}
            unit="ч"
            icon={Heater}
            color="text-orange-500"
          />
          <StatCard
            label={t("statistics.floorHours")}
            value={stats.whf24}
            unit="ч"
            icon={Waves}
            color="text-amber-500"
          />
          <StatCard
            label={t("statistics.ihbHours")}
            value={stats.whb24}
            unit="ч"
            icon={Droplets}
            color="text-blue-500"
          />
        </div>
      )}

      {/* Climate charts */}
      <CollapsibleSection title={t("statistics.climate")} icon={Thermometer} defaultOpen={false} lazy>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <SensorChart
            type="ChartTemperature"
            title={t("statistics.temperatureChart")}
            unit="°"
            icon={Thermometer}
            period={period}
            area
          />
          <SensorChart
            type="ChartHumidity"
            title={t("statistics.humidityChart")}
            unit="%"
            icon={Droplets}
            period={period}
            area
          />
          <SensorChart
            type="ChartPressureAtmo"
            title={t("statistics.pressureAtmoChart")}
            unit=" гПа"
            icon={Gauge}
            period={period}
          />
        </div>
      </CollapsibleSection>

      {/* Efficiency: supply − return of the circuits, the boiler return (non-condensing boiler) */}
      <CollapsibleSection title={t("statistics.efficiency")} icon={Activity} defaultOpen={false} lazy>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <SensorChart
            type="ChartDeltas"
            title={t("statistics.deltasChart")}
            note={t("statistics.deltasNote")}
            unit="°"
            icon={Activity}
            period={period}
            allOn
            refLines={[{ y: 3, label: "пол от 3°", color: "#0ea5e9" }, { y: 10, label: "пол до 10°", color: "#0ea5e9" },
                       { y: 20, label: "котёл до 20°", color: "#ef4444" },
                       { y: 25, label: "радиаторы до 25°", color: "#f59e0b" }]}
          />
          <SensorChart
            type="ChartBoilerReturn"
            title={t("statistics.boilerReturnChart")}
            note={t("statistics.boilerReturnNote")}
            unit="°"
            icon={Flame}
            period={period}
            allOn
            refLines={[{ y: 50, label: "50° — ниже конденсат", color: "#dc2626" }]}
          />
        </div>
      </CollapsibleSection>

      {/* Heating charts */}
      <CollapsibleSection title={t("statistics.heatingCharts")} icon={Flame} defaultOpen={false} lazy>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <SensorChart
            type="ChartPressureSystem"
            title={t("statistics.pressureChart")}
            unit=" бар"
            icon={Gauge}
            period={period}
          />
          <SensorChart
            type="ChartHeating"
            title={t("statistics.heatingTempChart")}
            unit="°"
            icon={Flame}
            period={period}
          />
        </div>
      </CollapsibleSection>
    </div>
  );
}
