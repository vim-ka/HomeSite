import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import BoardsTable from "./BoardsTable";

vi.mock("@/api/client", () => ({
  default: { get: vi.fn(async (url: string) => ({
    data: url === "/ups" ? [{ id: 3, device: "ups_kotelnaya" }]
      : [{ id: 3, name: "Котельная", model_title: "Smart-UPS 750", source: "mqtt", online: false },
         { id: 1, name: "Серверный", model_title: "Back-UPS", source: "apcupsd", online: true }],
  })) },
  authFetch: vi.fn(async () => ({ ok: true, json: async () => ({
    gateway: true, devices: [{ name: "Контроллер", mqtt_device_name: "boiler_unit", role: "controller", online: true }],
    detected: [{ mqtt_device_name: "rf-gateway", role: "rf_gateway" }],
  }) })),
}));

it("the table holds the watched boards only; a detected one is offered to be added", async () => {
  const onEdit = vi.fn(), onAdd = vi.fn();
  const a = { id: 1, name: "Контроллер", mqtt_device_name: "boiler_unit", description: null, role: "controller" as const };
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter>
    <BoardsTable actuators={[a]} onEdit={onEdit} onDelete={vi.fn()} onAdd={onAdd} /></MemoryRouter></QueryClientProvider>);
  await screen.findByText("rf-gateway");
  await screen.findByText("ups_kotelnaya");
  const rows = screen.getAllByRole("row").slice(1);
  expect(rows.map((r) => within(r).queryAllByRole("button").length)).toEqual([2, 0]);
  fireEvent.click(within(rows[0]!).getAllByRole("button")[0]!);
  expect(onEdit).toHaveBeenCalledWith(a);
  fireEvent.click(within(document.querySelector<HTMLElement>("[data-detected]")!).getByRole("button"));
  expect(onAdd).toHaveBeenCalledWith({ mqtt_device_name: "rf-gateway", role: "rf_gateway" });
});
