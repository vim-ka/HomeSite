import { useMutation, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import api from "@/api/client";
import LinkState from "@/components/LinkState";
import { useBoards } from "@/hooks/useBoards";

/** UPS boards (an UPS read by its own ESP32): they are added in «ИБП», but are boards like the others. */
export function useUpsBoards() {
  const { ups } = useBoards();
  const { data: list = [] } = useQuery<{ id: number; device: string | null }[]>({
    queryKey: ["ups-list"], queryFn: async () => (await api.get("/ups")).data,
  });
  return (ups ?? []).filter((u) => u.source === "mqtt")
    .map((u) => ({ ...u, device: list.find((x) => x.id === u.id)?.device ?? "—" }));
}

/** Settings → «Устройства»: cards of the UPS boards. The only command such a board takes is `restart`. */
export default function UpsBoardCards({ boards }: { boards: ReturnType<typeof useUpsBoards> }) {
  const { t } = useTranslation();
  const restart = useMutation({
    mutationFn: async (device: string) =>
      (await api.post(`/catalog/devices/${encodeURIComponent(device)}/command`, { params: { restart: "1" } })).data,
  });
  const val = (v: number | null | undefined, unit: string) => (v == null ? t("ups.noData") : `${Math.round(v)} ${unit}`);
  return (
    <>
      {boards.map((u) => (
        <div key={u.id} data-ups-board className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <div className="flex items-center gap-2">
                <span className="font-semibold text-gray-800">{u.name}</span>
                <code className="rounded bg-gray-50 px-1.5 py-0.5 text-xs text-gray-400">{u.device}</code>
              </div>
              <p className="mt-0.5 text-xs text-gray-500">{t("settings.boardRole.ups")} · {u.model_title}</p>
            </div>
            <LinkState online={u.online} />
          </div>
          {u.online && (
            <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {([["linev", u.status?.linev, "В"], ["charge", u.status?.bcharge, "%"], ["load", u.status?.loadpct, "%"],
                ["timeleft", u.status?.timeleft, "мин"]] as const).map(([key, v, unit]) => (
                <div key={key} className="rounded-lg bg-gray-50 p-2 text-center">
                  <div className="text-[10px] uppercase text-gray-500">{t(`ups.${key}`)}</div>
                  <div className="text-sm font-medium text-gray-800">{val(v, unit)}</div>
                </div>
              ))}
            </div>
          )}
          {u.last_ok && (
            <div className="mb-4 text-xs text-gray-400">
              {t("settings.upsBoardLastReport")}: {new Date(/Z$|[+-]\d\d:\d\d$/.test(u.last_ok) ? u.last_ok : `${u.last_ok}Z`).toLocaleString("ru-RU")}
            </div>
          )}
          <div className="flex flex-wrap items-center gap-4 border-t border-gray-100 pt-4 text-xs">
            <button
              onClick={() => { if (confirm(t("settings.upsBoardRestartConfirm"))) restart.mutate(u.device); }}
              disabled={(restart.isPending && restart.variables === u.device) || u.device === "—"}
              className="rounded-lg bg-red-50 px-3 py-1.5 text-sm text-red-700 transition-colors hover:bg-red-100 disabled:opacity-50"
            >
              {t("settings.deviceRestart")}
            </button>
            <Link to="/ups" className="text-primary-600 hover:text-primary-800">{t("ups.pageTitle")}</Link>
            <Link to="/settings#ups" className="text-primary-600 hover:text-primary-800">{t("settings.boardInUps")}</Link>
            {restart.variables === u.device && restart.isSuccess && <span className="text-emerald-700">{t("settings.upsBoardRestartSent")}</span>}
            {restart.variables === u.device && restart.isError && <span className="text-red-600">{t("settings.upsBoardRestartFailed")}</span>}
          </div>
        </div>
      ))}
    </>
  );
}
