import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "@/i18n";
import api from "@/api/client";
import { ToastProvider } from "@/components/Toast";
import UpsSettingsSection from "./UpsSettingsSection";
import UserSmsModal from "./UserSmsModal";

vi.mock("@/api/client", () => ({ default: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));

const MODELS = [
  { key: "br1200g", title: "Back-UPS Pro 1200", va: 1200, watts: 720, battery: "APCRBC124", shape: "tower" },
  { key: "be550g", title: "Back-UPS ES 550", va: 550, watts: 330, battery: "APCRBC110", shape: "tower_small" },
  { key: "sua750i", title: "Smart-UPS 750", va: 750, watts: 500, battery: "RBC48", shape: "tower" },
  { key: "other", title: "Другая", va: null, watts: null, battery: null, shape: "tower" },
];
const LIST = [
  { id: 1, name: "Серверный", model: "br1200g", watts: null, powers: "сервер, роутер", source: "apcupsd",
    host: "192.168.55.2", port: 3551, device: null, enabled: true, boiler_room: false },
  { id: 3, name: "Котельная", model: "sua750i", watts: null, powers: "щит", source: "mqtt",
    host: null, port: 3551, device: "ups_kotelnaya", enabled: true, boiler_room: true },
];
const STATE = [{ id: 1, online: true }, { id: 3, online: false }];

function setup() {
  vi.mocked(api.get).mockImplementation(async (url: string) => {
    if (url === "/ups/models") return { data: MODELS };
    if (url === "/ups") return { data: LIST };
    if (url === "/ups/state") return { data: STATE };
    if (url === "/settings") return { data: [{ key: "ups_voltage_min", value: "200" }] };
    throw new Error("unexpected " + url);
  });
  vi.mocked(api.post).mockResolvedValue({ data: { id: 9 } });
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ToastProvider><UpsSettingsSection /></ToastProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(api.get).mockReset();
  vi.mocked(api.post).mockReset();
});

describe("UpsSettingsSection", () => {
  it("lists the UPSes with their source and link", async () => {
    setup();
    expect(await screen.findByText("Серверный")).toBeInTheDocument();
    expect(screen.getByText("192.168.55.2:3551")).toBeInTheDocument();
    expect(screen.getByText("ups_kotelnaya")).toBeInTheDocument();
    expect(await screen.findByText("на связи")).toBeInTheDocument();
    expect(screen.getByText("нет связи")).toBeInTheDocument();
  });

  it("adds an apcupsd UPS with the form's values", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Добавить ИБП" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Название"), { target: { value: "Кабинет" } });
    fireEvent.change(within(dialog).getByLabelText("Модель"), { target: { value: "be550g" } });
    fireEvent.change(within(dialog).getByLabelText("Что питает"), { target: { value: "компьютер" } });
    fireEvent.change(within(dialog).getByLabelText("Адрес"), { target: { value: "192.168.55.3" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Сохранить" }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith("/ups", {
      name: "Кабинет", model: "be550g", watts: null, powers: "компьютер", source: "apcupsd",
      host: "192.168.55.3", port: 3551, device: null, enabled: true, boiler_room: false,
    }));
  });

  it("asks for the device name instead of the address for an ESP32 UPS", async () => {
    setup();
    fireEvent.click(await screen.findByRole("button", { name: "Добавить ИБП" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText("ESP32 по MQTT"));
    expect(within(dialog).getByLabelText("Устройство")).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Адрес")).not.toBeInTheDocument();
  });

  it("shows what the connection check found", async () => {
    setup();
    vi.mocked(api.post).mockResolvedValue({ data: { ok: true, error: null, model: "Back-UPS Pro 1200",
      flags: ["ONLINE"], fields: ["linev", "bcharge"] } });
    fireEvent.click(await screen.findByRole("button", { name: "Добавить ИБП" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("Адрес"), { target: { value: "192.168.55.2" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Проверить связь" }));
    expect(await within(dialog).findByText("Модель: Back-UPS Pro 1200")).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith("/ups/check", { source: "apcupsd", host: "192.168.55.2", port: 3551, device: null });
  });
});

describe("UserSmsModal", () => {
  it("offers the «Электричество» category", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <UserSmsModal open onClose={() => {}} userId={3} username="ivan" phone={null} categories={["power"]} />
      </QueryClientProvider>,
    );
    expect(screen.getByLabelText("Электричество")).toBeChecked();
  });
});
