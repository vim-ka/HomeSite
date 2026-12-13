import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useQuery } from "@tanstack/react-query";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  AreaChart,
  Area,
  ReferenceLine,
} from "recharts";
import type { LucideIcon } from "lucide-react";
import api from "@/api/client";
import LoadingSpinner from "@/components/LoadingSpinner";
import { parseServerTs, fmt } from "@/lib/utils";

/** History chart with per-series checkboxes (Statistics, UPS page). Moved out of StatisticsPage unchanged. */

/* ------------------------------------------------------------------ */
/*  Types                                                             */
/* ------------------------------------------------------------------ */

export interface ChartData {
  labels: string[];
  datasets: { label: string; data: (number | null)[] }[];
}

export type Period = "24h" | "7d" | "30d" | "90d";

export const PERIODS: { key: Period; label: string; days: number }[] = [
  { key: "24h", label: "24 часа", days: 1 },
  { key: "7d", label: "7 дней", days: 7 },
  { key: "30d", label: "30 дней", days: 30 },
  { key: "90d", label: "90 дней", days: 90 },
];

export const COLORS = [
  "#2563eb", "#16a34a", "#d97706", "#dc2626",
  "#7c3aed", "#0891b2", "#be185d", "#65a30d",
];

/* ------------------------------------------------------------------ */
/*  Helpers                                                           */
/* ------------------------------------------------------------------ */

function periodDates(period: Period) {
  const end = new Date();
  const start = new Date();
  const days = PERIODS.find((p) => p.key === period)!.days;
  start.setDate(start.getDate() - days);
  return {
    start: start.toISOString(),
    end: end.toISOString(),
  };
}

function formatLabel(label: string, period: Period): string {
  try {
    const d = parseServerTs(label);
    if (period === "24h") {
      return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
    }
    if (period === "7d") {
      return d.toLocaleDateString("ru-RU", { weekday: "short", day: "numeric" });
    }
    return d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  } catch {
    return label;
  }
}

/* ------------------------------------------------------------------ */
/*  Chart component with per-sensor checkboxes                        */
/* ------------------------------------------------------------------ */

export function SensorChart({
  type,
  title,
  unit,
  icon: Icon,
  period,
  area,
  refLines = [],
  note,
  allOn = false,
  gaps = false,
  aroundRefs = false,
}: {
  type: string;
  title: string;
  unit: string;
  icon: LucideIcon;
  period: Period;
  area?: boolean;
  /** horizontal guides (norms, limits) */
  refLines?: { y: number; label: string; color: string }[];
  /** one line under the title: how to read the chart */
  note?: string;
  /** all series shown from the start (instead of picking sensors) */
  allOn?: boolean;
  /** a missing value breaks the line (UPS fields a model doesn't report) instead of joining over it */
  gaps?: boolean;
  /** the axis spans the guides instead of starting at 0 (voltage: both limits in sight, changes visible) */
  aroundRefs?: boolean;
}) {
  const { t } = useTranslation();
  const { start, end } = periodDates(period);
  const [enabledSensors, setEnabledSensors] = useState<Record<string, boolean>>({});

  const { data, isLoading } = useQuery<ChartData>({
    queryKey: ["chart", type, period],
    queryFn: async () => {
      const { data } = await api.get(`/charts/${type}`, {
        params: { start, end },
      });
      return data;
    },
    refetchInterval: 60_000,
  });

  if (isLoading) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
        <LoadingSpinner />
      </div>
    );
  }

  if (!data || data.labels.length === 0) {
    return (
      <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <Icon className="h-5 w-5 text-gray-400" />
          <h3 className="text-sm font-semibold text-gray-700">{title}</h3>
        </div>
        <p className="text-sm text-gray-400 py-8 text-center">
          {t("statistics.noData")}
        </p>
      </div>
    );
  }

  const isOn = (label: string) => enabledSensors[label] ?? allOn;
  const toggle = (label: string) =>
    setEnabledSensors((prev) => ({ ...prev, [label]: !(prev[label] ?? allOn) }));

  const visibleDatasets = data.datasets.filter((ds) => isOn(ds.label));
  const hasVisible = visibleDatasets.length > 0;

  const chartData = hasVisible
    ? data.labels.map((label, i) => ({
        name: formatLabel(label, period),
        ...Object.fromEntries(
          visibleDatasets.map((ds) => [ds.label, ds.data[i]]),
        ),
      }))
    : [];

  const refs = refLines.map((r) => r.y);
  const Chart = area ? AreaChart : LineChart;

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
      <div className="flex items-center gap-2 mb-3">
        <Icon className="h-5 w-5 text-gray-400" />
        <h3 className="text-sm font-semibold text-gray-700">{title}</h3>
      </div>
      {note && <p className="-mt-2 mb-3 text-xs text-gray-500">{note}</p>}

      {/* Sensor checkboxes */}
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 mb-3">
        {data.datasets.map((ds, i) => (
          <label key={ds.label} className="flex items-center gap-1.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={isOn(ds.label)}
              onChange={() => toggle(ds.label)}
              className="rounded border-gray-300 h-3.5 w-3.5"
              style={{ accentColor: COLORS[i % COLORS.length] }}
            />
            <span
              className="w-2.5 h-2.5 rounded-full inline-block"
              style={{ backgroundColor: COLORS[i % COLORS.length] }}
            />
            <span className="text-xs text-gray-600">{ds.label}</span>
          </label>
        ))}
      </div>

      {hasVisible ? (
        <ResponsiveContainer width="100%" height={260}>
          <Chart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="#94a3b8" strokeOpacity={0.3} />
            <XAxis
              dataKey="name"
              tick={{ fontSize: 10 }}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={{ fontSize: 10 }}
              width={55}
              domain={aroundRefs ? [(lo: number) => Math.floor(Math.min(lo, ...refs) - 5), (hi: number) => Math.ceil(Math.max(hi, ...refs) + 5)] : undefined}
              tickFormatter={(v) => `${v}${unit}`}
            />
            <Tooltip
              contentStyle={{ fontSize: 12, borderRadius: 8 }}
              formatter={(v: number, name: string) => [`${fmt(v)}${unit}`, name]}
            />
            <Legend
              wrapperStyle={{ fontSize: 11 }}
              iconType="circle"
              iconSize={8}
            />
            {refLines.map((r) => (
              <ReferenceLine key={r.label} y={r.y} stroke={r.color} strokeDasharray="4 4"
                             label={{ value: r.label, fontSize: 10, fill: r.color, position: "insideTopRight" }} />
            ))}
            {visibleDatasets.map((ds) => {
              const colorIdx = data.datasets.findIndex((d) => d.label === ds.label);
              const color = COLORS[colorIdx % COLORS.length];
              return area ? (
                <Area
                  key={ds.label}
                  type="monotone"
                  dataKey={ds.label}
                  stroke={color}
                  fill={color}
                  fillOpacity={0.1}
                  strokeWidth={2}
                  dot={false}
                  connectNulls={!gaps}
                />
              ) : (
                <Line
                  key={ds.label}
                  type="monotone"
                  dataKey={ds.label}
                  stroke={color}
                  strokeWidth={2}
                  dot={false}
                  connectNulls={!gaps}
                />
              );
            })}
          </Chart>
        </ResponsiveContainer>
      ) : (
        <div className="h-[260px] flex items-center justify-center text-sm text-gray-400">
          Выберите датчики для отображения
        </div>
      )}
    </div>
  );
}

