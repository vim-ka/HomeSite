import { useNavigate } from "react-router-dom";
import { useServiceHealth, type SensorHealth, type DeviceHealth, type ServiceHealth } from "@/hooks/useServiceHealth";
import { useSmsEnabled } from "@/hooks/useSmsEnabled";
import { useAuthStore } from "@/stores/authStore";
import { cn } from "@/lib/utils";
import { RefreshCw } from "lucide-react";
import api from "@/api/client";

const SERVICES = [
  { key: "backend", label: "API", hash: "" },
  { key: "database", label: "DB", hash: "database" },
  { key: "gateway", label: "Gateway", hash: "gateway" },
  { key: "mqtt", label: "MQTT", hash: "mqtt" },
] as const;

function Dot({ color }: { color: "green" | "red" | "yellow" }) {
  return (
    <span
      className={cn(
        "inline-block h-2 w-2 rounded-full",
        color === "green" && "bg-emerald-500",
        color === "red" && "bg-red-500",
        color === "yellow" && "bg-amber-400",
      )}
    />
  );
}

function sensorDotColor(s: SensorHealth): "green" | "red" | "yellow" {
  if (s.active < s.total) return "red";
  if (s.pending > 0) return "yellow";
  return "green";
}

function deviceDotColor(d: DeviceHealth): "green" | "red" | "yellow" {
  if (d.unsynced_commands > 0) return "red";
  if (d.boards.online < d.boards.total) return "red";
  if (d.pending_commands > 0) return "yellow";
  return "green";
}

/** SMS is switched on: can the phone send? Right after switching on the answer comes with the next health poll. */
function smsDot(h: ServiceHealth): { color: "green" | "red" | "yellow"; title: string } {
  if (!h.backend) return { color: "red", title: "СМС: сервер не отвечает" };
  switch (h.sms) {
    case "ok": return { color: "green", title: "СМС: телефон на связи" };
    case "silent": return { color: "red", title: "СМС: телефон не на связи — СМС не уходят" };
    case "failed": return { color: "yellow", title: "СМС: есть неотправленные сообщения" };
    case "no_phone": return { color: "yellow", title: "СМС: телефон ещё не подключён" };
    default: return { color: "yellow", title: "СМС: состояние телефона проверяется" };
  }
}

export default function ServiceStatus() {
  const { health, sensors, devices } = useServiceHealth();
  const smsEnabled = useSmsEnabled();
  const isAdmin = useAuthStore((s) => s.user?.role === "admin");
  const navigate = useNavigate();

  if (!health) return null;
  const sms = smsDot(health);

  return (
    <div className="flex items-center gap-3 text-xs text-gray-500">
      {SERVICES.map(({ key, label, hash }) => (
        <button
          key={key}
          onClick={() => navigate(hash ? `/settings#${hash}` : "/settings")}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-gray-100 transition-colors"
        >
          <Dot color={health[key as keyof typeof health] ? "green" : "red"} />
          {label}
        </button>
      ))}
      {smsEnabled && (
        <button
          onClick={() => navigate(isAdmin ? "/settings#sms" : "/settings")}   // the tab is admin only
          title={sms.title}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-gray-100 transition-colors"
        >
          <Dot color={sms.color} />
          SMS
        </button>
      )}
      {devices && devices.boards.total > 0 && (
        <button
          onClick={() => navigate("/settings#actuators")}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-gray-100 transition-colors"
        >
          <Dot color={deviceDotColor(devices)} />
          <span>
            {devices.boards.online}/{devices.boards.total} Boards
            {devices.pending_commands > 0 && (
              <span className="ml-1 text-amber-500">{devices.pending_commands} cmd</span>
            )}
            {devices.unsynced_commands > 0 && (
              <span className="ml-1 inline-flex items-center gap-1 text-red-500">
                {devices.unsynced_commands} unsync
                <button
                  onClick={async (e) => {
                    e.stopPropagation();
                    await api.post("/settings/retry-unsynced");
                    setTimeout(() => window.dispatchEvent(new Event("health-refresh")), 500);
                  }}
                  className="hover:text-red-700 transition-colors"
                  title="Повторить отправку"
                >
                  <RefreshCw className="h-3 w-3" />
                </button>
              </span>
            )}
          </span>
        </button>
      )}
      {sensors && (
        <button
          onClick={() => navigate("/settings#sensors")}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-gray-100 transition-colors"
        >
          <Dot color={sensorDotColor(sensors)} />
          <span>
            {sensors.active}/{sensors.total} Sensors
            {sensors.pending > 0 && (
              <span className="ml-1 text-amber-500">+{sensors.pending} new</span>
            )}
          </span>
        </button>
      )}
    </div>
  );
}
