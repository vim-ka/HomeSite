import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ServiceStatus from "./ServiceStatus";

const mocked = vi.hoisted(() => ({ enabled: true, sms: "ok" as string | null }));
vi.mock("@/api/client", () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock("@/hooks/useSmsEnabled", () => ({ useSmsEnabled: () => mocked.enabled }));
vi.mock("@/hooks/useServiceHealth", () => ({
  useServiceHealth: () => ({
    health: { backend: true, database: true, gateway: true, mqtt: true, sms: mocked.sms }, sensors: null, devices: null,
  }),
}));

const show = () => render(<MemoryRouter><ServiceStatus /></MemoryRouter>);
beforeEach(() => { mocked.enabled = true; mocked.sms = "ok"; });

describe("ServiceStatus: SMS", () => {
  it("is absent while SMS is switched off", () => {
    mocked.enabled = false;
    show();
    expect(screen.queryByText("SMS")).toBeNull();
    expect(screen.getByText("MQTT")).toBeInTheDocument();
  });

  it.each([["ok", "bg-emerald-500"], ["silent", "bg-red-500"], ["failed", "bg-amber-400"],
           ["no_phone", "bg-amber-400"], [null, "bg-amber-400"]])("phone %s → %s", (sms, color) => {
    mocked.sms = sms;
    show();
    expect(screen.getByText("SMS").querySelector("span")!.className).toContain(color);
  });
});
