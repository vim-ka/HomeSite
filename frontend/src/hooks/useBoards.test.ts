import { describe, expect, it, vi } from "vitest";
import { boardStates, type BoardRole, type BoardsHealth, type UpsLink } from "./useBoards";

vi.mock("@/api/client", () => ({ default: { get: vi.fn() }, authFetch: vi.fn() }));

const dev = (role: BoardRole, online = true) => ({ name: role, mqtt_device_name: `x-${role}`, role, online });
const health = (devices: BoardsHealth["devices"], gateway = true): BoardsHealth => ({
  gateway, devices, detected: [{ mqtt_device_name: "rf-gateway", role: "rf_gateway" }],
});
const ups = (id: number, online: boolean): UpsLink => ({ id, name: `ИБП ${id}`, model_title: "", source: "mqtt", online });

describe("boardStates", () => {
  it("the function ties a board to its box; a detected board that nobody added is absent", () => {
    const s = boardStates(health([dev("controller"), dev("mains_meter", false)]), []);
    expect([s.controller.state, s.panelMeter.state, s.rfGateway.state, s.upsBoard.state]).toEqual(
      ["online", "offline", "absent", "absent"]);
  });

  it("the gateway is down: the links are unknown, what isn't added is still absent", () => {
    const s = boardStates(health([dev("controller", false)], false), []);
    expect([s.controller.state, s.rfGateway.state]).toEqual(["unknown", "absent"]);
  });

  it("many UPS boards are one box with a count and the list behind it", () => {
    const s = boardStates(health([]), [ups(1, true), ups(2, false), ups(3, true)]).upsBoard;
    expect([s.state, s.note, s.items.length]).toEqual(["offline", "на связи 2 из 3", 3]);
  });
});
