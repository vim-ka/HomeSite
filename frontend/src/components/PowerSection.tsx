import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { BatteryCharging, Clock, PlugZap, Zap, type LucideIcon } from "lucide-react";
import api from "@/api/client";
import CollapsibleSection from "@/components/CollapsibleSection";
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
  const num = (v: number | null | undefined, unit: string, prefix = "") => (v == null ? null : `${prefix}${Math.round(v)}${unit}`);
  const text = { mains: t("ups.modeMains"), battery: t("ups.modeBatteryShort"), lowbatt: t("ups.modeLowBatt"), offline: t("ups.modeOffline") }[mode];
  return (
    <Link to="/ups" data-ups={ups.id} className="block rounded-xl border border-gray-200 bg-white p-5 shadow-sm hover:bg-gray-50">
      <div className="mb-4 flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-lg font-semibold text-gray-800">{ups.name}</h4>
          {ups.powers && <p className="text-xs text-gray-500">{ups.powers}</p>}
        </div>
        <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium",
          mode === "mains" ? "bg-green-100 text-green-700" : mode === "offline" ? "bg-gray-100 text-gray-500" : "bg-red-100 text-red-700")}>
          {text}
        </span>
      </div>
      <div className="space-y-3">
        <Metric icon={Zap} color="text-amber-500" label={t("ups.linev")} value={num(st?.linev, " В")} />
        <Metric icon={BatteryCharging} color="text-emerald-500" label={t("ups.charge")} value={num(st?.bcharge, "%")} />
        <Metric icon={Clock} color="text-sky-500" label={t("ups.timeleft")} value={num(st?.timeleft, " мин", "~")} />
      </div>
    </Link>
  );
}

/** Dashboard → «Электроснабжение»: a small card per UPS, leading to the UPS page. No UPS — no section. */
export default function PowerSection() {
  const { t } = useTranslation();
  const { data } = useQuery<UpsLive[]>({
    queryKey: ["ups-state"], queryFn: async () => (await api.get("/ups/state")).data, refetchInterval: 10_000,
  });
  if (!data?.length) return null;
  return (
    <CollapsibleSection title={t("ups.pageTitle")} icon={PlugZap}>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {data.map((u) => <PowerCard key={u.id} ups={u} />)}
      </div>
    </CollapsibleSection>
  );
}
