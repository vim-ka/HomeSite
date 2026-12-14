import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import api from "@/api/client";
import UpsBoardCards, { useUpsBoards } from "./UpsBoardCards";

vi.mock("@/api/client", () => ({
  default: { post: vi.fn(async () => ({ data: {} })), get: vi.fn(async (url: string) => ({
    data: url === "/ups" ? [{ id: 3, device: "ups_kotelnaya" }, { id: 1, device: null }]
      : [{ id: 3, name: "Котельная", model_title: "Smart-UPS 750", source: "mqtt", online: true, last_ok: null,
           status: { linev: 229.6, bcharge: 100, loadpct: null, timeleft: 42 } },
         { id: 1, name: "Серверный", model_title: "Back-UPS", source: "apcupsd", online: true, last_ok: null, status: null }],
  })) },
  authFetch: vi.fn(async () => ({ ok: true, json: async () => ({ gateway: true, devices: [], detected: [] }) })),
}));

const Probe = () => <UpsBoardCards boards={useUpsBoards()} />;

it("shows the UPS read by a board, not the one read over apcupsd", async () => {
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><Probe /></MemoryRouter></QueryClientProvider>);
  await screen.findByText("ups_kotelnaya");
  expect(document.querySelectorAll("[data-ups-board]")).toHaveLength(1);
  expect(screen.queryByText("Серверный")).toBeNull();
  expect(screen.getByText("230 В")).toBeTruthy();
  vi.stubGlobal("confirm", () => true);
  fireEvent.click(screen.getByRole("button"));
  await waitFor(() => expect(api.post).toHaveBeenCalledWith(
    "/catalog/devices/ups_kotelnaya/command", { params: { restart: "1" } }));
});
