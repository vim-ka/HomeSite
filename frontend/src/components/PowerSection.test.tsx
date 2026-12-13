import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import api from "@/api/client";
import PowerSection from "./PowerSection";

vi.mock("@/api/client", () => ({ default: { get: vi.fn() } }));
const ups = (id: number, online: boolean, flags: string[]) =>
  ({ id, name: `ИБП ${id}`, powers: "", online, status: { flags, linev: 228.4, bcharge: 85, timeleft: 30.2 } });
const show = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><PowerSection /></MemoryRouter></QueryClientProvider>);

it("a card per UPS; a silent one shows no old readings", async () => {
  vi.mocked(api.get).mockResolvedValue({ data: [ups(1, true, ["ONBATT"]), ups(2, false, ["ONLINE"])] });
  show();
  expect(await screen.findByText("ИБП 1")).toBeInTheDocument();
  expect(screen.getAllByText("228 В")).toHaveLength(1);
  expect(document.querySelector("[data-ups='1']")).toHaveTextContent("85%");
  expect(document.querySelector("[data-ups='2']")).not.toHaveTextContent("85%");
});

it("no UPS — no section", async () => {
  vi.mocked(api.get).mockClear().mockResolvedValue({ data: [] });
  const { container } = show();
  await waitFor(() => expect(api.get).toHaveBeenCalled());
  expect(container).toBeEmptyDOMElement();
});
