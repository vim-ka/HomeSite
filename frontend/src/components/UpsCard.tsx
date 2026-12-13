import { useTranslation } from "react-i18next";
import UpsPicture from "./UpsPicture";

export interface UpsStatusView {
  flags: string[]; linev: number | null; outputv: number | null; bcharge: number | null; timeleft: number | null;
  loadpct: number | null; load_watts: number | null; battv: number | null; selftest: string | null;
  battdate: string | null; lastxfer: string | null; numxfers: number | null; tonbatt_s: number | null;
  cumonbatt_s: number | null;
}
export interface UpsLive {
  id: number; name: string; model: string; model_title: string; battery: string | null; watts: number | null;
  powers: string; source: string; boiler_room: boolean; online: boolean; last_ok: string | null;
  status: UpsStatusView | null;
}

export type UpsMode = "offline" | "lowbatt" | "battery" | "mains";

export function upsMode(u: Pick<UpsLive, "online" | "status">): UpsMode {
  if (!u.online || !u.status) return "offline";
  if (u.status.flags.includes("LOWBATT")) return "lowbatt";
  if (u.status.flags.includes("ONBATT")) return "battery";
  return "mains";
}

const round = (v: number) => Math.round(v);

export function InfoRow({ label, value }: { label: string; value: string | null }) {
  const { t } = useTranslation();
  return (
    <div className="flex justify-between gap-3 py-1 text-sm">
      <span className="text-gray-500">{label}</span>
      <span className={value == null ? "text-gray-400 whitespace-nowrap" : "text-gray-800 font-medium text-right"}>{value ?? t("ups.noData")}</span>
    </div>
  );
}

/** One UPS on the «ИБП» page: picture, mode, charge / runtime / load / voltages, battery health. */
export default function UpsCard({ ups, shape }: { ups: UpsLive; shape: string }) {
  const { t } = useTranslation();
  const st = ups.status;
  const mode = upsMode(ups);
  const modeText = mode === "offline" ? t("ups.modeOffline")
    : mode === "lowbatt" ? t("ups.modeLowBatt")
    : mode === "battery" ? (st?.timeleft != null ? t("ups.modeBatteryLeft", { min: round(st.timeleft) }) : t("ups.modeBattery"))
    : t("ups.modeMains");
  const modeColor = mode === "mains" ? "text-green-700" : mode === "offline" ? "text-gray-500" : "text-red-600";
  const has = (v: number | null | undefined) => v != null;
  const load = st && has(st.loadpct)
    ? `${round(st.loadpct!)}%${has(st.load_watts) ? ` · ${round(st.load_watts!)} Вт` : ""}` : null;
  const selftest = st?.selftest == null ? null
    : st.selftest === "OK" ? t("ups.selftestOk")
    : ["BT", "NG"].includes(st.selftest) ? t("ups.selftestFailed") : st.selftest;
  const battery = !st ? null : st.flags.includes("REPLACEBATT")
    ? t("ups.batteryReplace", { part: ups.battery ?? "?" }) : t("ups.batteryOk");

  return (
    <div data-testid={`ups-card-${ups.id}`} className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
      <div className="flex gap-4">
        <UpsPicture shape={shape} state={mode === "mains" ? "mains" : mode === "offline" ? "offline" : "battery"} />
        <div className="min-w-0">
          <h3 className="text-lg font-semibold text-gray-800">{ups.name}</h3>
          <p className="text-xs text-gray-500">{ups.model_title}</p>
          {ups.powers && <p className="text-xs text-gray-500">{ups.powers}</p>}
          <p className={`mt-2 text-lg font-semibold ${modeColor}`}>{modeText}</p>
        </div>
      </div>
      <div className="mt-3 divide-y divide-gray-100">
        <InfoRow label={t("ups.charge")} value={st && has(st.bcharge) ? `${round(st.bcharge!)}%` : null} />
        <InfoRow label={t("ups.timeleft")} value={st && has(st.timeleft) ? `~${round(st.timeleft!)} мин` : null} />
        <InfoRow label={t("ups.load")} value={load} />
        <InfoRow label={t("ups.linev")} value={st && has(st.linev) ? `${round(st.linev!)} В` : null} />
        <InfoRow label={t("ups.battv")} value={st && has(st.battv) ? `${st.battv!.toFixed(1)} В` : null} />
      </div>
      <p className="mt-3 mb-1 text-xs font-semibold uppercase tracking-wide text-gray-400">{t("ups.health")}</p>
      <div className="divide-y divide-gray-100">
        <InfoRow label={t("ups.battery")} value={battery} />
        <InfoRow label={t("ups.selftest")} value={selftest} />
        <InfoRow label={t("ups.battdate")} value={st?.battdate ?? null} />
        <InfoRow label={t("ups.numxfers")} value={st && has(st.numxfers) ? String(st.numxfers) : null} />
        <InfoRow label={t("ups.cumonbatt")} value={st && has(st.cumonbatt_s) ? `${round(st.cumonbatt_s! / 60)} мин` : null} />
        <InfoRow label={t("ups.lastxfer")} value={st?.lastxfer ?? null} />
      </div>
    </div>
  );
}
