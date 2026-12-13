import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import api from "@/api/client";
import { useBoards, type BoardRole, type DetectedBoard } from "@/hooks/useBoards";

export interface BoardActuator { id: number; name: string; mqtt_device_name: string; description: string | null; role: BoardRole }

interface Row<A> {
  key: string; name: string; mqtt: string; role: string; description: string;
  online: boolean | null;                 // null — can't tell (the gateway is down)
  actuator?: A;                           // absent: a UPS board, edited in «ИБП»
}

/**
 * Settings → «Платы»: every board the system watches (silence raises an alarm) in one table — the ones added here and
 * the UPS boards from «ИБП». A board on the air that nobody added is not in it: only an offer to add it below.
 */
export default function BoardsTable<A extends BoardActuator>({ actuators, onEdit, onDelete, onAdd }: {
  actuators: A[]; onEdit: (a: A) => void; onDelete: (a: A) => void; onAdd: (b: DetectedBoard) => void;
}) {
  const { t } = useTranslation();
  const { health, ups } = useBoards();
  const { data: upsList = [] } = useQuery<{ id: number; device: string | null }[]>({
    queryKey: ["ups-list"], queryFn: async () => (await api.get("/ups")).data,
  });
  const rows: Row<A>[] = [
    ...actuators.map((a) => ({
      key: `a${a.id}`, name: a.name, mqtt: a.mqtt_device_name, role: t(`settings.boardRole.${a.role}`),
      description: a.description || "—", actuator: a,
      online: health?.gateway ? health.devices.some((d) => d.mqtt_device_name === a.mqtt_device_name && d.online) : null,
    })),
    ...(ups ?? []).filter((u) => u.source === "mqtt").map((u) => ({
      key: `u${u.id}`, name: u.name, mqtt: upsList.find((x) => x.id === u.id)?.device ?? "—", role: t("settings.boardRole.ups"),
      description: u.model_title ?? "—", online: u.online,
    })),
  ];
  const detected = (health?.detected ?? []).filter((b) => !rows.some((r) => r.mqtt === b.mqtt_device_name));
  return (
    <>
      {rows.length === 0 ? <p className="mb-4 text-sm text-gray-400">{t("settings.noActuators")}</p> : (
        <div className="mb-4 overflow-x-auto">
          <table className="w-full text-sm" data-boards>
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="px-3 py-2 text-left">{t("settings.actuatorName")}</th>
                <th className="px-3 py-2 text-left">{t("settings.boardFunction")}</th>
                <th className="px-3 py-2 text-left">{t("settings.actuatorMqttName")}</th>
                <th className="px-3 py-2 text-left">{t("settings.actuatorDescription")}</th>
                <th className="px-3 py-2 text-left">{t("settings.boardLink")}</th>
                <th className="px-3 py-2 text-center">{t("settings.actions")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {rows.map((r) => (
                <tr key={r.key} className="hover:bg-gray-50">
                  <td className="px-3 py-2 font-medium">{r.name}</td>
                  <td className="px-3 py-2 text-xs text-gray-600">{r.role}</td>
                  <td className="px-3 py-2 font-mono text-xs">{r.mqtt}</td>
                  <td className="px-3 py-2 text-xs text-gray-600">{r.description}</td>
                  <td className="whitespace-nowrap px-3 py-2 text-xs text-gray-600">
                    <span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${r.online === null ? "bg-gray-400" : r.online ? "bg-emerald-500" : "bg-red-500"}`} />
                    {t(r.online === null ? "settings.boardUnknown" : r.online ? "settings.boardOnline" : "settings.boardOffline")}
                  </td>
                  <td className="space-x-2 whitespace-nowrap px-3 py-2 text-center text-xs">
                    {r.actuator ? (
                      <>
                        <button onClick={() => onEdit(r.actuator!)} className="text-primary-600 hover:text-primary-800">{t("settings.editRoom")}</button>
                        <button onClick={() => onDelete(r.actuator!)} className="text-red-600 hover:text-red-800">{t("settings.deleteUser")}</button>
                      </>
                    ) : <Link to="/settings#ups" className="text-primary-600 hover:text-primary-800">{t("settings.boardInUps")}</Link>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {detected.map((b) => (
        <p key={b.mqtt_device_name} data-detected className="mb-3 text-sm text-amber-700">
          {t("settings.boardDetected")} <span className="font-mono text-xs">{b.mqtt_device_name}</span>
          {" — "}{t("settings.boardNotWatched")}{" "}
          <button onClick={() => onAdd(b)} className="text-primary-600 underline">{t("settings.boardAdd")}</button>
        </p>
      ))}
    </>
  );
}
