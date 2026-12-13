import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { BatteryCharging, Clock, Gauge, PlugZap, Zap, type LucideIcon } from "lucide-react";
import api from "@/api/client";
import CollapsibleSection from "@/components/CollapsibleSection";
import { meterMode, num, useMeters, type MeterLive } from "@/components/MeterCard";
import { upsMode, type UpsLive } from "@/components/UpsCard";
import { cn } from "@/lib/utils";

function Metric({ icon: Icon, color, label, value }: { icon: LucideIcon; color: string; label: string; value: string | null }) {
  return (
    <div className="flex items-center justify-between">
      <div className="flex items-center gap-2 text-sm text-gray-500"><Icon className={cn("h-4 w-4", color)} /><span>{label}</span></div>
      <span className={cn("text-xl font-bold", value ? color : "text-gray-400")}>{value ?? "—"}</span>
    </div>
  );
}

function PowerCard({ ups }: { ups: UpsLive }) {
  const { t } = useTranslation();
  const mode = upsMode(ups);
  const st = mode === "offline" ? null : ups.status;   // the last answer of a silent UPS is not "now"
  const round = (v: number | null | undefined, unit: string, prefix = "") => (v == null ? null : `${prefix}${Math.round(v)}${unit}`);
  const text = { mains: t("ups.modeMains"), battery: t("ups.modeBatteryShort"), lowbatt: t("ups.modeLowBatt"), offline: t("ups.modeOffline") }[mode];
  return (
    <Link to="/ups" data-ups={ups.id} className="block rounded-xl border border-gray-200 bg-white p-5 shadow-sm hover:bg-gray-50">
      <div className="mb-4 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-lg font-semibold text-gray-800">{ups.name}</h4>
          {ups.powers && <p className="text-xs text-gray-500">{ups.powers}</p>}
        </div>
        <span className={cn(PILL,
          mode === "mains" ? "bg-green-100 text-green-700" : mode === "offline" ? "bg-gray-100 text-gray-500" : "bg-red-100 text-red-700")}>
          {text}
        </span>
      </div>
      <div className="space-y-3">
        <Metric icon={Zap} color="text-amber-500" label={t("ups.linev")} value={round(st?.linev, " В")} />
        <Metric icon={BatteryCharging} color="text-emerald-500" label={t("ups.charge")} value={round(st?.bcharge, "%")} />
        <Metric icon={Clock} color="text-sky-500" label={t("ups.timeleft")} value={round(st?.timeleft, " мин", "~")} />
      </div>
    </Link>
  );
}

const PILL = "shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium";

function MeterTile({ meter, min, max }: { meter: MeterLive; min: number; max: number }) {
  const { t } = useTranslation();
  const mode = meterMode(meter, min, max);
  return (
    <Link to="/ups" data-meter={meter.device} className="block rounded-xl border border-gray-200 bg-white p-5 shadow-sm hover:bg-gray-50">
      <div className="mb-4 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-lg font-semibold text-gray-800">{meter.name}</h4>
          {meter.description && <p className="text-xs text-gray-500">{meter.description}</p>}
        </div>
        <span className={cn(PILL, mode === "ok" ? "bg-green-100 text-green-700" : mode === "low" || mode === "high" ? "bg-red-100 text-red-700" : "bg-gray-100 text-gray-500")}>
          {t(`ups.meter.${mode}Short`)}
        </span>
      </div>
      <div className="space-y-3">
        <Metric icon={Zap} color="text-amber-500" label={t("ups.linev")} value={num(meter.values.v, "В")} />
        <Metric icon={Gauge} color="text-emerald-500" label={t("ups.meter.power")} value={num(meter.values.w, "Вт")} />
        <Metric icon={PlugZap} color="text-sky-500" label={t("ups.meter.day")} value={num(meter.kwh_24h, "кВт·ч", 1)} />
      </div>
    </Link>
  );
}

/** Dashboard → «Электроснабжение»: the mains meter and the UPSes, leading to their page. None — no section. */
export default function PowerSection() {
  const { t } = useTranslation();
  const { data } = useQuery<UpsLive[]>({
    queryKey: ["ups-state"], queryFn: async () => (await api.get("/ups/state")).data, refetchInterval: 10_000,
  });
  const { meters, min, max } = useMeters();
  if (!data?.length && !meters.length) return null;
  return (
    <CollapsibleSection title={t("ups.pageTitle")} icon={PlugZap}>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {meters.map((m) => <MeterTile key={m.device} meter={m} min={min} max={max} />)}
        {data?.map((u) => <PowerCard key={u.id} ups={u} />)}
      </div>
    </CollapsibleSection>
  );
}
