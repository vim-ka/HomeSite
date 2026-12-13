import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import "@/i18n";
import api from "@/api/client";
import PowerSection from "./PowerSection";

vi.mock("@/api/client", () => ({ default: { get: vi.fn() } }));
const ups = (id: number, online: boolean, flags: string[]) =>
  ({ id, name: `ИБП ${id}`, powers: "", online, status: { flags, linev: 228.4, bcharge: 85, timeleft: 30.2 } });
const mockGet = (upses: object[], meters: object[] = []) => vi.mocked(api.get).mockClear().mockImplementation(async (url: string) =>
  ({ data: url === "/ups/state" ? upses : url === "/mains/state" ? meters : [] }));
const show = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><PowerSection /></MemoryRouter></QueryClientProvider>);

it("a card per UPS; a silent one shows no old readings", async () => {
  mockGet([ups(1, true, ["ONBATT"]), ups(2, false, ["ONLINE"])]);
  show();
  expect(await screen.findByText("ИБП 1")).toBeInTheDocument();
  expect(screen.getAllByText("228 В")).toHaveLength(1);
  expect(document.querySelector("[data-ups='1']")).toHaveTextContent("85%");
  expect(document.querySelector("[data-ups='2']")).not.toHaveTextContent("85%");
});

it("no UPS — no section", async () => {
  mockGet([]);
  const { container } = show();
  await waitFor(() => expect(api.get).toHaveBeenCalled());
  expect(container).toBeEmptyDOMElement();
});

it("the mains meter: voltage outside the limits is marked, a silent board shows no numbers", async () => {
  const meter = (device: string, online: boolean, v: number | null) =>
    ({ device, name: device, description: "", online, kwh_24h: null, values: { v, w: v && 1480.4, a: 6, hz: 50, kwh: 1, pf: 1 } });
  mockGet([], [meter("m1", true, 230), meter("m2", true, 262), meter("m3", false, null)]);
  show();
  expect(await screen.findByText("m1")).toBeInTheDocument();
  const tile = (d: string) => document.querySelector(`[data-meter='${d}']`)!;
  expect(tile("m1")).toHaveTextContent("Норма");
  expect(tile("m1")).toHaveTextContent("1480 Вт");
  expect(tile("m2")).toHaveTextContent("Высокое");
  expect(tile("m3")).toHaveTextContent("Нет связи");
});
