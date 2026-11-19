import { render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@/i18n";
import api from "@/api/client";
import { NAV_ITEMS } from "@/components/navItems";
import UpsPage from "./UpsPage";

vi.mock("@/api/client", () => ({ default: { get: vi.fn() } }));

const STATUS = {
  flags: ["ONLINE"], linev: 228.0, outputv: 230.0, bcharge: 100.0, timeleft: 41.5, loadpct: 12.0, load_watts: 86.4,
  battv: 27.2, selftest: "OK", battdate: "2024-03-01", lastxfer: "Low line voltage", numxfers: 3, tonbatt_s: 0,
  cumonbatt_s: 125,
};
const base = { model: "br1200g", model_title: "Back-UPS Pro 1200", battery: "APCRBC124", watts: 720,
  powers: "сервер, роутер", source: "apcupsd", boiler_room: false, online: true, last_ok: "2026-11-14T10:00:00+00:00" };

function setup(state: object[]) {
  vi.mocked(api.get).mockImplementation(async (url: string) => {
    if (url === "/ups/state") return { data: state };
    if (url.startsWith("/charts/")) return { data: { labels: [], datasets: [] } };
    if (url === "/settings") return { data: [] };
    throw new Error("unexpected " + url);
  });
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter><UpsPage /></MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => { vi.mocked(api.get).mockReset(); });

describe("UpsPage", () => {
  it("shows a UPS on mains with its voltage", async () => {
    setup([{ ...base, id: 1, name: "Серверный", status: STATUS }]);
    const card = await screen.findByTestId("ups-card-1");
    expect(within(card).getByText("От сети")).toBeInTheDocument();
    expect(within(card).getByText("228 В")).toBeInTheDocument();
    expect(within(card).getByText("12% · 86 Вт")).toBeInTheDocument();
    expect(within(card).getByText("сервер, роутер")).toBeInTheDocument();
  });

  it("says «нет данных» for a field the UPS doesn't report", async () => {
    setup([{ ...base, id: 2, name: "Кабинет", status: { ...STATUS, linev: null } }]);
    const card = await screen.findByTestId("ups-card-2");
    const row = within(card).getByText("Напряжение сети").closest("div")!;
    expect(within(row).getByText("нет данных")).toBeInTheDocument();
  });

  it("shows «Нет связи» for a silent UPS", async () => {
    setup([{ ...base, id: 3, name: "Котельная", online: false, status: null }]);
    expect(within(await screen.findByTestId("ups-card-3")).getByText("Нет связи")).toBeInTheDocument();
  });

  it("names the battery to buy when it needs replacing", async () => {
    setup([{ ...base, id: 1, name: "Серверный", status: { ...STATUS, flags: ["ONLINE", "REPLACEBATT"] } }]);
    expect(within(await screen.findByTestId("ups-card-1")).getByText("пора менять (APCRBC124)")).toBeInTheDocument();
  });

  it("shows the time left on battery", async () => {
    setup([{ ...base, id: 1, name: "Серверный", status: { ...STATUS, flags: ["ONBATT"], timeleft: 30, bcharge: 85 } }]);
    expect(within(await screen.findByTestId("ups-card-1")).getByText("От батареи · ~30 мин")).toBeInTheDocument();
  });

  it("is in the menu for everyone", () => {
    expect(NAV_ITEMS.some((i) => i.to === "/ups" && i.key === "ups")).toBe(true);
  });
});
