import { useQuery } from "@tanstack/react-query";
import type { UpsLive } from "@/components/UpsCard";
import api, { authFetch } from "@/api/client";

/** What an added board does (column «Функция»); mirrors ActuatorRequest.role. UPS boards live in «ИБП». */
export const BOARD_ROLES = ["controller", "rf_gateway", "mains_meter", "other"] as const;
export type BoardRole = (typeof BOARD_ROLES)[number];

/** online — all on the air; offline — at least one is silent; absent — none added; unknown — can't tell right now */
export type BoardState = "online" | "offline" | "absent" | "unknown";
export interface BoardInfo { state: BoardState; note: string; items: { name: string; online: boolean }[] }
export interface DetectedBoard { mqtt_device_name: string; role: BoardRole | "ups" }
export interface BoardsHealth {
  devices: { name: string; mqtt_device_name: string; role: BoardRole; online: boolean }[];
  detected: DetectedBoard[];
  gateway: boolean;
}
export type UpsLink = Pick<UpsLive, "id" | "name" | "model_title" | "source" | "online">;
export type BoardKey = "controller" | "rfGateway" | "upsBoard" | "panelMeter" | "apcupsd";

/** One box of the diagram stands for all boards of its kind, however many there are. */
function summary(items: BoardInfo["items"] | undefined, absent: string): BoardInfo {
  if (!items) return { state: "unknown", note: "нет данных", items: [] };
  if (!items.length) return { state: "absent", note: absent, items };
  const on = items.filter((i) => i.online).length;
  return {
    state: on === items.length ? "online" : "offline", items,
    note: items.length > 1 ? `на связи ${on} из ${items.length}` : on ? "на связи" : "нет связи",
  };
}

/** Live state of the boxes of the architecture diagram: the boards added in the settings, by their function. */
export function boardStates(health: BoardsHealth | undefined, ups: UpsLink[] | undefined): Record<BoardKey, BoardInfo> {
  const boards = (role: BoardRole, absent = "не добавлена") => {
    const list = health?.devices.filter((d) => d.role === role);
    return summary(list?.length && !health!.gateway ? undefined : list, absent);   // gateway down: the link is unknown
  };
  const upses = (source: string) => summary(ups?.filter((u) => u.source === source), "не добавлены");
  return {
    controller: boards("controller"), rfGateway: boards("rf_gateway"), panelMeter: boards("mains_meter", "не добавлен"),
    upsBoard: upses("mqtt"), apcupsd: upses("apcupsd"),
  };
}

export function useBoards() {
  const { data: health } = useQuery<BoardsHealth>({
    queryKey: ["boards"],
    queryFn: async () => {
      const res = await authFetch("/health/devices");
      if (!res.ok) throw new Error("Failed to fetch devices");
      return res.json();
    },
    refetchInterval: 30_000,
  });
  const { data: ups } = useQuery<UpsLive[]>({
    queryKey: ["ups-state"], queryFn: async () => (await api.get("/ups/state")).data, refetchInterval: 30_000,
  });
  return { health, ups, states: boardStates(health, ups) };
}
