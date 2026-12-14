import { useState, useEffect, useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Radio, Users, Database, Download, MapPin, Cpu, Waypoints, Radar, Wrench, CircuitBoard, SlidersHorizontal, MessageSquare, BatteryCharging } from "lucide-react";
import api, { authFetch } from "@/api/client";
import { useAuthStore } from "@/stores/authStore";
import { useThemeStore } from "@/stores/themeStore";
import CollapsibleSection from "@/components/CollapsibleSection";
import UpsSettingsSection, { NewUpsBoardModal } from "@/components/UpsSettingsSection";
import { MAINS_LIMITS } from "@/components/MeterCard";
import LinkState from "@/components/LinkState";
import Thresholds from "@/components/Thresholds";
import TimeInput from "@/components/TimeInput";
import TipLabel from "@/components/TipLabel";
import { useToast } from "@/components/Toast";
import RfDebugPanel from "@/components/RfDebugPanel";
import UserSmsModal from "@/components/UserSmsModal";
import { BOARD_ROLES, type BoardRole, type DetectedBoard } from "@/hooks/useBoards";
import BoardsTable from "@/components/BoardsTable";
import SmsTab from "@/components/SmsTab";
import UpsBoardCards, { useUpsBoards } from "@/components/UpsBoardCards";
import SmsFeatureToggle from "@/components/SmsFeatureToggle";
import { isOn, useSettingsMap } from "@/hooks/useSmsEnabled";
import Modal from "@/components/Modal";

// ---- Types ----

interface MqttSettings {
  host: string;
  port: string;
  user: string;
  password: string;
}

interface UserInfo {
  id: number;
  username: string;
  email: string;
  role: string;
  is_active: boolean;
  phone?: string | null;
  sms_categories?: string[];
}

interface DatabaseInfo {
  type: "sqlite" | "postgresql";
  url: string;
}

interface BackupInfo {
  filename: string;
  size_bytes: number;
  created_at: string;
}

interface BackupSchedule {
  enabled: boolean;
  interval: "daily" | "weekly";
  time: string;
}

interface PlaceInfo {
  id: number;
  name: string;
}

interface SensorOffsetBadge {
  datatype_code: string;
  value: number;
}

interface SensorDetail {
  id: number;
  name: string;
  sensor_type_id: number;
  sensor_type_name: string;
  mount_point_id: number;
  mount_point_name: string;
  place_name: string;
  system_name: string;
  actuator_id: number | null;
  actuator_name: string | null;
  actuator_mqtt_device_name: string | null;
  datatype_ids: number[];
  offsets: SensorOffsetBadge[];
  last_reading: string | null;
}

interface SensorOffsetInfo {
  sensor_id: number;
  datatype_id: number;
  datatype_code: string;
  datatype_name: string;
  value: number;
}

interface SensorDataTypeInfo {
  id: number;
  name: string;
  code: string;
}

interface SensorTypeInfo {
  id: number;
  name: string;
  datatype_ids: number[];
}

interface MountPointInfo {
  id: number;
  name: string;
  system_id: number;
  place_id: number;
  system_name: string;
  place_name: string;
  temperature_sensor_id: number | null;
  pressure_sensor_id: number | null;
  humidity_sensor_id: number | null;
  temperature_sensor_name: string | null;
  pressure_sensor_name: string | null;
  humidity_sensor_name: string | null;
}

interface SystemTypeInfo {
  id: number;
  name: string;
}

interface PendingSensorInfo {
  id: number;
  device_name: string;
  last_payload: string;
  last_value: number | null;
  message_count: number;
  first_seen: string;
  last_seen: string;
}

interface HeatingCircuitInfo {
  id: number;
  circuit_name: string;
  supply_mount_point_id: number | null;
  return_mount_point_id: number | null;
  supply_mount_point_name: string | null;
  return_mount_point_name: string | null;
  config_temp_key: string | null;
  config_pump_key: string | null;
  config_prefix: string | null;
  mqtt_device_name: string | null;
  delta_threshold: number;
  show_on_dashboard: boolean;
  display_order: number;
}

interface ActuatorInfo {
  id: number;
  name: string;
  mqtt_device_name: string;
  description: string | null;
  role: BoardRole;
}

interface DeviceInfo {
  id: number;
  name: string;
  mqtt_device_name: string;
  description: string | null;
  role: BoardRole;
  online: boolean;
  last_heartbeat: string | null;
  heartbeat_data: Record<string, unknown>;
}

interface DevicesResponse {
  devices: DeviceInfo[];
  total: number;
  online: number;
  pending_commands: number;
  unsynced_commands: number;
}

interface ScannedSensor {
  // OneWire shape
  addr?: string;
  type?: string;
  temp?: number;
  // RF shape (presence of `protocol` discriminates)
  protocol?: string;
  id?: string;
  channel?: number;
  rssi?: number;
  age_s?: number;
  bat_low?: number;
  tmp?: number;
  hmt?: number;
  // Common: assigned logical name (if any)
  name?: string;
}

// Build the unique address string used by sensor_assign / sensor_remove commands.
// OneWire devices use the hardware address as-is; RF devices encode "protocol:id:channel".
function scannedAddress(s: ScannedSensor): string {
  if (s.protocol) return `${s.protocol}:${s.id ?? ""}:${s.channel ?? 0}`;
  return s.addr ?? "";
}

const OFFSET_UNITS: Record<string, string> = {
  tmp: "°C",
  prs: "бар",
  hmt: "%",
};

function formatOffset(o: SensorOffsetBadge): string {
  const sign = o.value > 0 ? "+" : "";
  return `${sign}${o.value}${OFFSET_UNITS[o.datatype_code] ?? ""}`;
}

// ---- AddUserModal ----

function AddUserModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState({ username: "", email: "", password: "", role: "viewer" });

  const mutation = useMutation({
    mutationFn: async (data: typeof form) => {
      await api.post("/auth/users", data);
    },
    onSuccess: () => {
      setForm({ username: "", email: "", password: "", role: "viewer" });
      onCreated();
      onClose();
    },
  });

  return (
    <Modal open={open} onClose={onClose}>
      <h3 className="mb-4 text-lg font-semibold text-gray-800">
        {t("settings.addUserTitle")}
      </h3>
      <div className="space-y-3">
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("auth.username")}</label>
          <input
            type="text"
            value={form.username}
            onChange={(e) => setForm({ ...form, username: e.target.value })}
            className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-sm text-gray-600 mb-1">Email</label>
          <input
            type="email"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("auth.password")}</label>
          <input
            type="password"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("settings.role")}</label>
          <select
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })}
            className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
          >
            <option value="viewer">Viewer</option>
            <option value="operator">Operator</option>
            <option value="admin">Admin</option>
          </select>
        </div>
      </div>
      <div className="mt-5 flex justify-end gap-3">
        <button
          onClick={() => mutation.mutate(form)}
          disabled={mutation.isPending || !form.username || !form.password}
          className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
        >
          {t("settings.create")}
        </button>
        <button
          onClick={onClose}
          className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800"
        >
          {t("common.cancel")}
        </button>
      </div>
    </Modal>
  );
}

// ---- ChangePasswordModal ----

function ChangePasswordModal({
  open,
  onClose,
  userId,
  username,
}: {
  open: boolean;
  onClose: () => void;
  userId: number;
  username: string;
}) {
  const { t } = useTranslation();
  const [newPassword, setNewPassword] = useState("");

  const mutation = useMutation({
    mutationFn: async () => {
      await api.put(`/auth/users/${userId}/password`, { new_password: newPassword });
    },
    onSuccess: () => {
      setNewPassword("");
      onClose();
    },
  });

  return (
    <Modal open={open} onClose={onClose}>
      <h3 className="mb-4 text-lg font-semibold text-gray-800">
        {t("settings.changePasswordTitle")} — {username}
      </h3>
      <div>
        <label className="block text-sm text-gray-600 mb-1">{t("settings.newPassword")}</label>
        <input
          type="password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
        />
      </div>
      <div className="mt-5 flex justify-end gap-3">
        <button
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending || !newPassword}
          className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
        >
          {t("common.save")}
        </button>
        <button
          onClick={onClose}
          className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800"
        >
          {t("common.cancel")}
        </button>
      </div>
    </Modal>
  );
}

// ---- PlaceModal (add/edit) ----

function PlaceModal({
  open,
  onClose,
  onSaved,
  editPlace,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  editPlace: PlaceInfo | null;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");

  useEffect(() => {
    if (open) setName(editPlace?.name ?? "");
  }, [open, editPlace]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (editPlace) {
        await api.put(`/catalog/places/${editPlace.id}`, { name });
      } else {
        await api.post("/catalog/places", { name });
      }
    },
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  return (
    <Modal open={open} onClose={onClose}>
      <h3 className="mb-4 text-lg font-semibold text-gray-800">
        {editPlace ? t("settings.editRoomTitle") : t("settings.addRoomTitle")}
      </h3>
      <div>
        <label className="block text-sm text-gray-600 mb-1">{t("settings.roomName")}</label>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
        />
      </div>
      {mutation.isError && (
        <p className="mt-2 text-xs text-red-600">{t("common.error")}</p>
      )}
      <div className="mt-5 flex justify-end gap-3">
        <button
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending || !name.trim()}
          className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
        >
          {t("common.save")}
        </button>
        <button
          onClick={onClose}
          className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800"
        >
          {t("common.cancel")}
        </button>
      </div>
    </Modal>
  );
}

// ---- SensorTypeModal (add/edit) ----

function SensorTypeModal({
  open,
  onClose,
  onSaved,
  editSensorType,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  editSensorType: SensorTypeInfo | null;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [datatypeIds, setDatatypeIds] = useState<number[]>([]);

  const { data: dataTypes } = useQuery<SensorDataTypeInfo[]>({
    queryKey: ["catalog-data-types"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/data-types");
      return data;
    },
    enabled: open,
  });

  useEffect(() => {
    if (open) {
      setName(editSensorType?.name ?? "");
      setDatatypeIds(editSensorType?.datatype_ids ?? []);
    }
  }, [open, editSensorType]);

  const toggleDatatype = (id: number) => {
    setDatatypeIds((prev) =>
      prev.includes(id) ? prev.filter((d) => d !== id) : [...prev, id]
    );
  };

  const mutation = useMutation({
    mutationFn: async () => {
      const payload = { name: name.trim(), datatype_ids: datatypeIds };
      if (editSensorType) {
        await api.put(`/catalog/sensor-types/${editSensorType.id}`, payload);
      } else {
        await api.post("/catalog/sensor-types", payload);
      }
    },
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  return (
    <Modal open={open} onClose={onClose}>
      <h3 className="mb-4 text-lg font-semibold text-gray-800">
        {editSensorType ? t("settings.editSensorTypeTitle") : t("settings.addSensorTypeTitle")}
      </h3>
      <div className="space-y-3">
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("settings.sensorTypeName")}</label>
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("settings.dataTypes")}</label>
          <div className="flex flex-wrap gap-3 mt-1">
            {dataTypes?.map((dt) => (
              <label key={dt.id} className="flex items-center gap-1.5 text-sm text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={datatypeIds.includes(dt.id)}
                  onChange={() => toggleDatatype(dt.id)}
                  className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                />
                {dt.name}
              </label>
            ))}
          </div>
        </div>
      </div>
      {mutation.isError && (
        <p className="mt-2 text-xs text-red-600">{t("common.error")}</p>
      )}
      <div className="mt-5 flex justify-end gap-3">
        <button
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending || !name.trim()}
          className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
        >
          {t("common.save")}
        </button>
        <button
          onClick={onClose}
          className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800"
        >
          {t("common.cancel")}
        </button>
      </div>
    </Modal>
  );
}

// ---- SensorModal (add/edit) ----

function SensorModal({
  open,
  onClose,
  onSaved,
  editSensor,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  editSensor: SensorDetail | null;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    name: "",
    sensor_type_id: 0,
    mount_point_id: 0,
    actuator_id: null as number | null,
  });

  const { data: actuatorList } = useQuery<ActuatorInfo[]>({
    queryKey: ["catalog-actuators"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/actuators");
      return data;
    },
    enabled: open,
  });

  const { data: sensorTypes } = useQuery<SensorTypeInfo[]>({
    queryKey: ["catalog-sensor-types"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/sensor-types");
      return data;
    },
    enabled: open,
  });

  const { data: mountPoints } = useQuery<MountPointInfo[]>({
    queryKey: ["catalog-mount-points"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/mount-points");
      return data;
    },
    enabled: open,
  });

  useEffect(() => {
    if (open) {
      setForm({
        name: editSensor?.name ?? "",
        sensor_type_id: editSensor?.sensor_type_id ?? 0,
        mount_point_id: editSensor?.mount_point_id ?? 0,
        actuator_id: editSensor?.actuator_id ?? null,
      });
    }
  }, [open, editSensor]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (editSensor) {
        await api.put(`/catalog/sensors/${editSensor.id}`, form);
      } else {
        await api.post("/catalog/sensors", form);
      }
    },
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  const inputCls =
    "w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none";

  return (
    <Modal open={open} onClose={onClose}>
      <h3 className="mb-4 text-lg font-semibold text-gray-800">
        {editSensor ? t("settings.editSensorTitle") : t("settings.addSensorTitle")}
      </h3>
      <div className="space-y-3">
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("settings.sensorName")}</label>
          <input
            type="text"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("settings.sensorType")}</label>
          <select
            value={form.sensor_type_id}
            onChange={(e) => setForm({ ...form, sensor_type_id: Number(e.target.value) })}
            className={inputCls}
          >
            <option value={0} disabled>--</option>
            {sensorTypes?.map((st) => (
              <option key={st.id} value={st.id}>{st.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("settings.mountPoint")}</label>
          <select
            value={form.mount_point_id}
            onChange={(e) => setForm({ ...form, mount_point_id: Number(e.target.value) })}
            className={inputCls}
          >
            <option value={0} disabled>--</option>
            {mountPoints?.map((mp) => (
              <option key={mp.id} value={mp.id}>
                {mp.name} ({mp.place_name} / {mp.system_name})
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("settings.sensorActuator")}</label>
          <select
            value={form.actuator_id ?? ""}
            onChange={(e) => setForm({ ...form, actuator_id: e.target.value === "" ? null : Number(e.target.value) })}
            className={inputCls}
          >
            <option value="">{t("settings.sensorActuatorNone")}</option>
            {actuatorList?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} ({a.mqtt_device_name})
              </option>
            ))}
          </select>
        </div>
      </div>
      {mutation.isError && (
        <p className="mt-2 text-xs text-red-600">{t("common.error")}</p>
      )}
      <div className="mt-5 flex justify-end gap-3">
        <button
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending || !form.name.trim() || !form.sensor_type_id || !form.mount_point_id}
          className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
        >
          {t("common.save")}
        </button>
        <button
          onClick={onClose}
          className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800"
        >
          {t("common.cancel")}
        </button>
      </div>
    </Modal>
  );
}

// ---- SensorOffsetsModal ----

function SensorOffsetsModal({
  open,
  onClose,
  sensor,
}: {
  open: boolean;
  onClose: () => void;
  sensor: SensorDetail | null;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [values, setValues] = useState<Record<number, string>>({});

  const { data: offsets, isLoading } = useQuery<SensorOffsetInfo[]>({
    queryKey: ["catalog-sensor-offsets", sensor?.id],
    queryFn: async () => {
      const { data } = await api.get(`/catalog/sensors/${sensor!.id}/offsets`);
      return data;
    },
    enabled: open && !!sensor,
  });

  useEffect(() => {
    if (offsets) {
      const map: Record<number, string> = {};
      for (const o of offsets) map[o.datatype_id] = String(o.value);
      setValues(map);
    }
  }, [offsets]);

  const mutation = useMutation({
    mutationFn: async (entry: { datatype_id: number; value: number }) => {
      await api.put(`/catalog/sensors/${sensor!.id}/offsets/${entry.datatype_id}`, { value: entry.value });
    },
  });

  const handleSave = async () => {
    if (!offsets || !sensor) return;
    try {
      let changed = 0;
      for (const o of offsets) {
        const raw = values[o.datatype_id] ?? "0";
        const num = Number(raw);
        if (!Number.isFinite(num)) continue;
        if (num !== o.value) {
          await mutation.mutateAsync({ datatype_id: o.datatype_id, value: num });
          changed++;
        }
      }
      queryClient.invalidateQueries({ queryKey: ["catalog-sensor-offsets", sensor.id] });
      queryClient.invalidateQueries({ queryKey: ["catalog-sensors"] });
      toast.success(changed > 0 ? t("settings.saved") : t("settings.noChanges"));
      onClose();
    } catch (e: any) {
      const detail = e?.response?.data?.detail ?? e?.message ?? t("common.error");
      toast.error(detail);
    }
  };

  const inputCls =
    "w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none";

  return (
    <Modal open={open} onClose={onClose}>
      <h3 className="mb-2 text-lg font-semibold text-gray-800">
        {t("settings.sensorOffsetsTitle")}
      </h3>
      <p className="mb-4 text-xs text-gray-500">
        {sensor?.name}
        {sensor?.actuator_mqtt_device_name
          ? ` → ${sensor.actuator_mqtt_device_name}`
          : ` — ${t("settings.sensorOffsetsNoActuator")}`}
      </p>
      <p className="mb-4 text-xs text-gray-400">{t("settings.sensorOffsetsHint")}</p>
      {isLoading ? (
        <p className="text-sm text-gray-400">{t("common.loading")}</p>
      ) : offsets && offsets.length > 0 ? (
        <div className="space-y-3">
          {offsets.map((o) => (
            <div key={o.datatype_id}>
              <label className="block text-sm text-gray-600 mb-1">
                {o.datatype_name} <span className="text-gray-400">({o.datatype_code})</span>
              </label>
              <input
                type="number"
                step="0.01"
                value={values[o.datatype_id] ?? ""}
                onChange={(e) => setValues({ ...values, [o.datatype_id]: e.target.value })}
                className={inputCls}
              />
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-gray-400">{t("settings.sensorOffsetsEmpty")}</p>
      )}
      <div className="mt-5 flex justify-end gap-3">
        <button
          onClick={handleSave}
          disabled={mutation.isPending || !offsets || offsets.length === 0}
          className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
        >
          {t("common.save")}
        </button>
        <button
          onClick={onClose}
          className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800"
        >
          {t("common.cancel")}
        </button>
      </div>
    </Modal>
  );
}

// ---- AcceptPendingSensorModal ----

function AcceptPendingSensorModal({
  open,
  onClose,
  onAccepted,
  pending,
}: {
  open: boolean;
  onClose: () => void;
  onAccepted: () => void;
  pending: PendingSensorInfo | null;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState({ sensor_type_id: 0, mount_point_id: 0 });

  const { data: sensorTypes } = useQuery<SensorTypeInfo[]>({
    queryKey: ["catalog-sensor-types"],
    queryFn: async () => { const { data } = await api.get("/catalog/sensor-types"); return data; },
    enabled: open,
  });

  const { data: mountPoints } = useQuery<MountPointInfo[]>({
    queryKey: ["catalog-mount-points"],
    queryFn: async () => { const { data } = await api.get("/catalog/mount-points"); return data; },
    enabled: open,
  });

  useEffect(() => {
    if (open) {
      setForm({ sensor_type_id: 0, mount_point_id: 0 });
    }
  }, [open, pending]);

  const mutation = useMutation({
    mutationFn: async () => {
      await api.post(`/catalog/pending-sensors/${pending!.id}/accept`, form);
    },
    onSuccess: () => {
      onAccepted();
      onClose();
    },
  });

  const inputCls =
    "w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none";

  return (
    <Modal open={open} onClose={onClose}>
      <h3 className="mb-4 text-lg font-semibold text-gray-800">
        {t("settings.acceptSensorTitle")}
      </h3>
      {pending && (
        <div className="mb-4 rounded-lg bg-blue-50 p-3 text-sm">
          <p className="font-medium text-blue-800">{pending.device_name}</p>
          <p className="text-blue-600 text-xs mt-1">{pending.last_payload}</p>
        </div>
      )}
      <div className="space-y-3">
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("settings.sensorType")}</label>
          <select
            value={form.sensor_type_id}
            onChange={(e) => setForm({ ...form, sensor_type_id: Number(e.target.value) })}
            className={inputCls}
          >
            <option value={0} disabled>--</option>
            {sensorTypes?.map((st) => (
              <option key={st.id} value={st.id}>{st.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("settings.mountPoint")}</label>
          <select
            value={form.mount_point_id}
            onChange={(e) => setForm({ ...form, mount_point_id: Number(e.target.value) })}
            className={inputCls}
          >
            <option value={0} disabled>--</option>
            {mountPoints?.map((mp) => (
              <option key={mp.id} value={mp.id}>
                {mp.name} ({mp.place_name} / {mp.system_name})
              </option>
            ))}
          </select>
        </div>
      </div>
      {mutation.isError && (
        <p className="mt-2 text-xs text-red-600">{t("common.error")}</p>
      )}
      <div className="mt-5 flex justify-end gap-3">
        <button
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending || !form.sensor_type_id || !form.mount_point_id}
          className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
        >
          {t("settings.pendingAccept")}
        </button>
        <button
          onClick={onClose}
          className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800"
        >
          {t("common.cancel")}
        </button>
      </div>
    </Modal>
  );
}

// ---- MountPointModal (add/edit) ----

function MountPointModal({
  open,
  onClose,
  onSaved,
  editMountPoint,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  editMountPoint: MountPointInfo | null;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    name: "",
    system_id: 0,
    place_id: 0,
    temperature_sensor_id: null as number | null,
    pressure_sensor_id: null as number | null,
    humidity_sensor_id: null as number | null,
  });
  const [error, setError] = useState("");

  const { data: systemTypes } = useQuery<SystemTypeInfo[]>({
    queryKey: ["catalog-system-types"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/system-types");
      return data;
    },
    enabled: open,
  });

  const { data: placesList } = useQuery<PlaceInfo[]>({
    queryKey: ["catalog-places"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/places");
      return data;
    },
    enabled: open,
  });

  const { data: sensorsList } = useQuery<SensorDetail[]>({
    queryKey: ["catalog-sensors"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/sensors");
      return data;
    },
    enabled: open,
  });

  const { data: dataTypes } = useQuery<SensorDataTypeInfo[]>({
    queryKey: ["catalog-data-types"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/data-types");
      return data;
    },
    enabled: open,
  });

  useEffect(() => {
    if (open) {
      setForm({
        name: editMountPoint?.name ?? "",
        system_id: editMountPoint?.system_id ?? 0,
        place_id: editMountPoint?.place_id ?? 0,
        temperature_sensor_id: editMountPoint?.temperature_sensor_id ?? null,
        pressure_sensor_id: editMountPoint?.pressure_sensor_id ?? null,
        humidity_sensor_id: editMountPoint?.humidity_sensor_id ?? null,
      });
      setError("");
    }
  }, [open, editMountPoint]);

  const mutation = useMutation({
    mutationFn: async () => {
      const payload = {
        ...form,
        temperature_sensor_id: form.temperature_sensor_id || null,
        pressure_sensor_id: form.pressure_sensor_id || null,
        humidity_sensor_id: form.humidity_sensor_id || null,
      };
      if (editMountPoint) {
        await api.put(`/catalog/mount-points/${editMountPoint.id}`, payload);
      } else {
        await api.post("/catalog/mount-points", payload);
      }
    },
    onSuccess: () => {
      onSaved();
      onClose();
    },
    onError: (err: any) => {
      setError(err?.response?.data?.detail ?? t("common.error"));
    },
  });

  const inputCls =
    "w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none";

  // Only sensors that measure this quantity (their type has the data type); the sensor already
  // bound stays listed even if it doesn't, so opening the card never drops a binding silently.
  const sensorSelect = (
    label: string,
    value: number | null,
    onChange: (v: number | null) => void,
    datatypeCode: string,
  ) => {
    const datatypeId = dataTypes?.find((d) => d.code === datatypeCode)?.id;
    const options = (sensorsList ?? []).filter(
      (s) => datatypeId === undefined || s.datatype_ids.includes(datatypeId) || s.id === value,
    );
    return (
      <div>
        <label className="block text-sm text-gray-600 mb-1">{label}</label>
        <select
          value={String(value ?? "")}
          onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
          className={inputCls}
        >
          <option value="">—</option>
          {options.map((s) => (
            <option key={s.id} value={String(s.id)}>
              {s.name} ({s.sensor_type_name})
            </option>
          ))}
        </select>
      </div>
    );
  };

  return (
    <Modal open={open} onClose={onClose}>
      <h3 className="mb-4 text-lg font-semibold text-gray-800">
        {editMountPoint ? t("settings.editMountPointTitle") : t("settings.addMountPointTitle")}
      </h3>
      <div className="space-y-3">
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("settings.mountPointName")}</label>
          <input
            type="text"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className={inputCls}
          />
        </div>
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("settings.mountPointSystem")}</label>
          <select
            value={form.system_id}
            onChange={(e) => setForm({ ...form, system_id: Number(e.target.value) })}
            className={inputCls}
          >
            <option value={0} disabled>--</option>
            {systemTypes?.map((st) => (
              <option key={st.id} value={st.id}>{st.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("settings.mountPointPlace")}</label>
          <select
            value={form.place_id}
            onChange={(e) => setForm({ ...form, place_id: Number(e.target.value) })}
            className={inputCls}
          >
            <option value={0} disabled>--</option>
            {placesList?.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
        </div>
        <hr className="border-gray-200" />
        <p className="text-xs text-gray-500 font-medium">{t("settings.sensorBindings")}</p>
        {sensorSelect(t("settings.temperatureSensor"), form.temperature_sensor_id, (v) =>
          setForm({ ...form, temperature_sensor_id: v }), "tmp"
        )}
        {sensorSelect(t("settings.pressureSensor"), form.pressure_sensor_id, (v) =>
          setForm({ ...form, pressure_sensor_id: v }), "prs"
        )}
        {sensorSelect(t("settings.humiditySensor"), form.humidity_sensor_id, (v) =>
          setForm({ ...form, humidity_sensor_id: v }), "hmt"
        )}
      </div>
      {error && (
        <p className="mt-2 text-xs text-red-600">{error}</p>
      )}
      {mutation.isError && !error && (
        <p className="mt-2 text-xs text-red-600">{t("common.error")}</p>
      )}
      <div className="mt-5 flex justify-end gap-3">
        <button
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending || !form.name.trim() || !form.system_id || !form.place_id}
          className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
        >
          {t("common.save")}
        </button>
        <button
          onClick={onClose}
          className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800"
        >
          {t("common.cancel")}
        </button>
      </div>
    </Modal>
  );
}

// ---- ActuatorSelect (dropdown for mqtt_device_name) ----

function ActuatorSelect({ value, onChange, className }: { value: string; onChange: (v: string) => void; className?: string }) {
  const { data: list } = useQuery<ActuatorInfo[]>({
    queryKey: ["catalog-actuators"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/actuators");
      return data;
    },
  });
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} className={className}>
      <option value="">—</option>
      {list?.map((a) => (
        <option key={a.id} value={a.mqtt_device_name}>{a.name} ({a.mqtt_device_name})</option>
      ))}
    </select>
  );
}


// ---- HeatingCircuitModal (add/edit) ----

function HeatingCircuitModal({
  open,
  onClose,
  onSaved,
  editCircuit,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  editCircuit: HeatingCircuitInfo | null;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    circuit_name: "",
    supply_mount_point_id: null as number | null,
    return_mount_point_id: null as number | null,
    config_temp_key: "",
    config_pump_key: "",
    config_prefix: "",
    mqtt_device_name: "",
    delta_threshold: 5.0,
    show_on_dashboard: true,
    display_order: 0,
  });

  const { data: heatingMountPoints } = useQuery<MountPointInfo[]>({
    queryKey: ["catalog-mount-points-heating"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/mount-points");
      return (data as MountPointInfo[]).filter((mp) => mp.system_id === 1);
    },
    enabled: open,
  });

  useEffect(() => {
    if (open) {
      setForm({
        circuit_name: editCircuit?.circuit_name ?? "",
        supply_mount_point_id: editCircuit?.supply_mount_point_id ?? null,
        return_mount_point_id: editCircuit?.return_mount_point_id ?? null,
        config_temp_key: editCircuit?.config_temp_key ?? "",
        config_pump_key: editCircuit?.config_pump_key ?? "",
        config_prefix: editCircuit?.config_prefix ?? "",
        mqtt_device_name: editCircuit?.mqtt_device_name ?? "",
        delta_threshold: editCircuit?.delta_threshold ?? 5.0,
        show_on_dashboard: editCircuit?.show_on_dashboard ?? true,
        display_order: editCircuit?.display_order ?? 0,
      });
    }
  }, [open, editCircuit]);

  const mutation = useMutation({
    mutationFn: async () => {
      const payload = {
        ...form,
        supply_mount_point_id: form.supply_mount_point_id || null,
        return_mount_point_id: form.return_mount_point_id || null,
        config_temp_key: form.config_temp_key || null,
        config_pump_key: form.config_pump_key || null,
        config_prefix: form.config_prefix || null,
        mqtt_device_name: form.mqtt_device_name || null,
      };
      if (editCircuit) {
        await api.put(`/catalog/heating-circuits/${editCircuit.id}`, payload);
      } else {
        await api.post("/catalog/heating-circuits", payload);
      }
    },
    onSuccess: () => {
      onSaved();
      onClose();
    },
  });

  const inputCls =
    "w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none";

  const mpSelect = (label: string, value: number | null, onChange: (v: number | null) => void) => (
    <div>
      <label className="block text-sm text-gray-600 mb-1">{label}</label>
      <select
        value={String(value ?? "")}
        onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}
        className={inputCls}
      >
        <option value="">—</option>
        {heatingMountPoints?.map((mp) => (
          <option key={mp.id} value={String(mp.id)}>
            {mp.place_name} — {mp.name}
          </option>
        ))}
      </select>
    </div>
  );

  return (
    <Modal open={open} onClose={onClose}>
      <h3 className="mb-4 text-lg font-semibold text-gray-800">
        {editCircuit ? t("settings.editCircuitTitle") : t("settings.addCircuitTitle")}
      </h3>
      <div className="space-y-3">
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("settings.circuitName")}</label>
          <input
            type="text"
            value={form.circuit_name}
            onChange={(e) => setForm({ ...form, circuit_name: e.target.value })}
            className={inputCls}
          />
        </div>
        {mpSelect(t("settings.supplyMountPoint"), form.supply_mount_point_id, (v) =>
          setForm({ ...form, supply_mount_point_id: v })
        )}
        {mpSelect(t("settings.returnMountPoint"), form.return_mount_point_id, (v) =>
          setForm({ ...form, return_mount_point_id: v })
        )}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <TipLabel text={t("settings.configPrefix")} tip={t("settings.tips.configPrefix")} className="block text-sm text-gray-600 mb-1" />
            <input
              type="text"
              value={form.config_prefix}
              onChange={(e) => setForm({ ...form, config_prefix: e.target.value })}
              className={inputCls}
              placeholder="heating_boiler"
            />
          </div>
          <div>
            <TipLabel text={t("settings.mqttDeviceName")} tip={t("settings.tips.mqttDeviceName")} className="block text-sm text-gray-600 mb-1" />
            <ActuatorSelect value={form.mqtt_device_name} onChange={(v) => setForm({ ...form, mqtt_device_name: v })} className={inputCls} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm text-gray-600 mb-1">{t("settings.displayOrder")}</label>
            <input
              type="number"
              value={form.display_order}
              onChange={(e) => setForm({ ...form, display_order: Number(e.target.value) })}
              className={inputCls}
            />
          </div>
          <div>
            <label className="block text-sm text-gray-600 mb-1">{t("settings.deltaThreshold")}</label>
            <input
              type="number"
              step={0.5}
              value={form.delta_threshold}
              onChange={(e) => setForm({ ...form, delta_threshold: Number(e.target.value) })}
              className={inputCls}
            />
          </div>
        </div>
        <label className="flex items-center gap-2 text-sm text-gray-600 mt-3">
          <input
            type="checkbox"
            checked={form.show_on_dashboard}
            onChange={(e) => setForm({ ...form, show_on_dashboard: e.target.checked })}
            className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
          />
          {t("settings.showOnDashboard")}
        </label>
      </div>
      {mutation.isError && (
        <p className="mt-2 text-xs text-red-600">{t("common.error")}</p>
      )}
      <div className="mt-5 flex justify-end gap-3">
        <button
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending || !form.circuit_name.trim()}
          className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
        >
          {t("common.save")}
        </button>
        <button
          onClick={onClose}
          className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800"
        >
          {t("common.cancel")}
        </button>
      </div>
    </Modal>
  );
}

// ---- Helper: format bytes ----

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ---- Main page ----


// ---- ActuatorModal (add/edit) ----

function ActuatorModal({
  open, onClose, onSaved, editActuator, detected, onUps,
}: {
  open: boolean; onClose: () => void; onSaved: () => void;
  editActuator: ActuatorInfo | null;
  /** A board found on the air: the new-board form starts with its MQTT name and function */
  detected: DetectedBoard | null;
  /** «Плата ИБП» needs a model, what it powers… — the UPS form takes over */
  onUps: (board: { name: string; device: string }) => void;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState({ name: "", mqtt_device_name: "", description: "", role: "other" as BoardRole });

  useEffect(() => {
    if (open) {
      setForm(editActuator
        ? { name: editActuator.name, mqtt_device_name: editActuator.mqtt_device_name, description: editActuator.description ?? "", role: editActuator.role }
        : detected && detected.role !== "ups"
          ? { name: detected.role === "other" ? "" : t(`settings.boardRole.${detected.role}`), mqtt_device_name: detected.mqtt_device_name, description: "", role: detected.role }
          : { name: "", mqtt_device_name: "", description: "", role: "other" });
    }
  }, [open, editActuator, detected, t]);

  const mutation = useMutation({
    mutationFn: async () => {
      if (editActuator) {
        await api.put(`/catalog/actuators/${editActuator.id}`, form);
      } else {
        await api.post("/catalog/actuators", form);
      }
    },
    onSuccess: () => { onSaved(); onClose(); },
  });

  const inputCls = "w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none";

  return (
    <Modal open={open} onClose={onClose}>
      <h3 className="mb-4 text-lg font-semibold text-gray-800">
        {editActuator ? t("settings.editActuatorTitle") : t("settings.addActuatorTitle")}
      </h3>
      <div className="space-y-3">
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("settings.actuatorName")}</label>
          <input type="text" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} placeholder="Контроллер котельной" />
        </div>
        <div>
          <label htmlFor="board-role" className="block text-sm text-gray-600 mb-1">{t("settings.boardFunction")}</label>
          <select id="board-role" value={form.role} className={inputCls} onChange={(e) => {
            if (e.target.value === "ups") { onClose(); onUps({ name: form.name, device: form.mqtt_device_name }); }
            else setForm({ ...form, role: e.target.value as BoardRole });
          }}>
            {BOARD_ROLES.flatMap((r) => (r === "other" && !editActuator ? ["ups", r] : [r]))
              .map((r) => <option key={r} value={r}>{t(`settings.boardRole.${r}`)}</option>)}
          </select>
          <p className="mt-1 text-xs text-gray-500">{t("settings.boardFunctionHint")}</p>
        </div>
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("settings.actuatorMqttName")}</label>
          <input type="text" value={form.mqtt_device_name} onChange={(e) => setForm({ ...form, mqtt_device_name: e.target.value })} className={`${inputCls} font-mono`} placeholder="boiler_unit" />
        </div>
        <div>
          <label className="block text-sm text-gray-600 mb-1">{t("settings.actuatorDescription")}</label>
          <input type="text" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className={inputCls} />
        </div>
      </div>
      <div className="mt-5 flex justify-end gap-3">
        <button onClick={() => mutation.mutate()} disabled={mutation.isPending || !form.name.trim() || !form.mqtt_device_name.trim()} className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors">{t("common.save")}</button>
        <button onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">{t("common.cancel")}</button>
      </div>
    </Modal>
  );
}


export default function SettingsPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const currentUser = useAuthStore((s) => s.user);
  const isAdmin = currentUser?.role === "admin";
  const themeStore = useThemeStore();

  // ---- MQTT ----

  const { data: mqtt } = useQuery<MqttSettings>({
    queryKey: ["mqtt-settings"],
    queryFn: async () => {
      const { data } = await api.get("/settings/mqtt");
      return data;
    },
    enabled: isAdmin,
  });

  const [mqttForm, setMqttForm] = useState<MqttSettings | null>(null);
  const mqttData = mqttForm ?? mqtt ?? { host: "", port: "1883", user: "", password: "" };

  const [mqttGatewayStatus, setMqttGatewayStatus] = useState<"reloaded" | "failed" | null>(null);

  const mqttMutation = useMutation({
    mutationFn: async (data: MqttSettings) => {
      const { data: result } = await api.put("/settings/mqtt", data);
      return result;
    },
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ["mqtt-settings"] });
      setMqttForm(null);
      setMqttGatewayStatus(result?.gateway_reloaded ? "reloaded" : "failed");
      setTimeout(() => setMqttGatewayStatus(null), 5000);
    },
  });

  // ---- Users ----

  const { data: users } = useQuery<UserInfo[]>({
    queryKey: ["users"],
    queryFn: async () => {
      const { data } = await api.get("/auth/users");
      return data;
    },
    enabled: isAdmin,
  });

  const deleteUserMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/auth/users/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["users"] });
    },
  });

  const [addUserOpen, setAddUserOpen] = useState(false);
  const [smsUser, setSmsUser] = useState<UserInfo | null>(null);
  const [pwdModal, setPwdModal] = useState<{ userId: number; username: string } | null>(null);

  // ---- Database ----

  const { data: dbInfo } = useQuery<DatabaseInfo>({
    queryKey: ["database-info"],
    queryFn: async () => {
      const { data } = await api.get("/settings/database");
      return data;
    },
    enabled: isAdmin,
  });

  const [dbType, setDbType] = useState<"sqlite" | "postgresql">("sqlite");
  const [sqlitePath, setSqlitePath] = useState("./sensors.db");
  const [pgForm, setPgForm] = useState({ host: "", port: "5432", dbname: "", user: "", password: "" });

  useEffect(() => {
    if (dbInfo) {
      setDbType(dbInfo.type);
      if (dbInfo.type === "sqlite") {
        // Extract path from URL like "sqlite+aiosqlite:///./sensors.db"
        const match = dbInfo.url.match(/sqlite.*:\/\/\/(.+)/);
        if (match?.[1]) setSqlitePath(match[1]);
      }
    }
  }, [dbInfo]);

  const dbMutation = useMutation<{ success: boolean; restart_required: boolean; target_is_empty: boolean }>({
    mutationFn: async () => {
      const { data } = await api.put("/settings/database", {
        type: dbType,
        ...(dbType === "sqlite" ? { path: sqlitePath } : {
          host: pgForm.host,
          port: parseInt(pgForm.port, 10),
          dbname: pgForm.dbname,
          user: pgForm.user,
          password: pgForm.password,
        }),
      });
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["database-info"] });
    },
  });

  // ---- Backups ----

  const { data: backups } = useQuery<BackupInfo[]>({
    queryKey: ["backups"],
    queryFn: async () => {
      const { data } = await api.get("/settings/backups");
      return data;
    },
    enabled: isAdmin,
  });

  const createBackupMutation = useMutation({
    mutationFn: async () => {
      await api.post("/settings/backup");
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["backups"] });
    },
  });

  const { data: schedule } = useQuery<BackupSchedule>({
    queryKey: ["backup-schedule"],
    queryFn: async () => {
      const { data } = await api.get("/settings/backup-schedule");
      return data;
    },
    enabled: isAdmin,
  });

  const [schedForm, setSchedForm] = useState<BackupSchedule | null>(null);
  const schedData = schedForm ?? schedule ?? { enabled: false, interval: "daily" as const, time: "03:00" };

  const schedMutation = useMutation({
    mutationFn: async (data: BackupSchedule) => {
      await api.put("/settings/backup-schedule", data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["backup-schedule"] });
      setSchedForm(null);
    },
  });

  const handleDownload = useCallback((filename: string) => {
    api.get(`/settings/backups/${filename}`, { responseType: "blob" }).then(({ data }) => {
      const url = URL.createObjectURL(data);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    });
  }, []);

  // ---- Places ----

  const { data: places } = useQuery<PlaceInfo[]>({
    queryKey: ["catalog-places"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/places");
      return data;
    },
    enabled: isAdmin,
  });

  const deletePlaceMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/catalog/places/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["catalog-places"] });
    },
  });

  const [placeModalOpen, setPlaceModalOpen] = useState(false);
  const [editPlace, setEditPlace] = useState<PlaceInfo | null>(null);

  // ---- Sensors ----

  const { data: sensors } = useQuery<SensorDetail[]>({
    queryKey: ["catalog-sensors"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/sensors");
      return data;
    },
    enabled: isAdmin,
  });

  const deleteSensorMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/catalog/sensors/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["catalog-sensors"] });
    },
  });

  const [sensorModalOpen, setSensorModalOpen] = useState(false);
  const [editSensor, setEditSensor] = useState<SensorDetail | null>(null);
  const [offsetsSensor, setOffsetsSensor] = useState<SensorDetail | null>(null);

  // ---- Pending Sensors ----

  const { data: pendingSensors } = useQuery<PendingSensorInfo[]>({
    queryKey: ["pending-sensors"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/pending-sensors");
      return data;
    },
    enabled: isAdmin,
    refetchInterval: 15000,
  });

  const dismissPendingMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/catalog/pending-sensors/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["pending-sensors"] });
    },
  });

  const [acceptModalOpen, setAcceptModalOpen] = useState(false);
  const [acceptTarget, setAcceptTarget] = useState<PendingSensorInfo | null>(null);

  // ---- Mount Points ----

  const { data: mountPoints } = useQuery<MountPointInfo[]>({
    queryKey: ["catalog-mount-points"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/mount-points");
      return data;
    },
    enabled: isAdmin,
  });

  const deleteMountPointMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/catalog/mount-points/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["catalog-mount-points"] });
    },
  });

  const [mpModalOpen, setMpModalOpen] = useState(false);
  const [editMountPoint, setEditMountPoint] = useState<MountPointInfo | null>(null);

  // ---- Sensor Types ----

  const { data: sensorTypes } = useQuery<SensorTypeInfo[]>({
    queryKey: ["catalog-sensor-types"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/sensor-types");
      return data;
    },
    enabled: isAdmin,
  });

  const { data: dataTypes } = useQuery<SensorDataTypeInfo[]>({
    queryKey: ["catalog-data-types"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/data-types");
      return data;
    },
    enabled: isAdmin,
  });

  const [stModalOpen, setStModalOpen] = useState(false);
  const [editSt, setEditSt] = useState<SensorTypeInfo | null>(null);

  const deleteStMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/catalog/sensor-types/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["catalog-sensor-types"] });
    },
  });

  // ---- Heating Circuits ----

  const { data: heatingCircuits } = useQuery<HeatingCircuitInfo[]>({
    queryKey: ["catalog-heating-circuits"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/heating-circuits");
      return data;
    },
    enabled: isAdmin,
  });

  const deleteCircuitMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/catalog/heating-circuits/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["catalog-heating-circuits"] });
    },
  });

  const [circuitModalOpen, setCircuitModalOpen] = useState(false);
  const [editCircuit, setEditCircuit] = useState<HeatingCircuitInfo | null>(null);

  // ---- Actuators ----

  const { data: actuators } = useQuery<ActuatorInfo[]>({
    queryKey: ["catalog-actuators"],
    queryFn: async () => {
      const { data } = await api.get("/catalog/actuators");
      return data;
    },
    enabled: isAdmin,
  });

  const deleteActuatorMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/catalog/actuators/${id}`);
    },
    onSuccess: () => {
      refreshBoards();
    },
  });

  const [actuatorModalOpen, setActuatorModalOpen] = useState(false);
  const [editActuator, setEditActuator] = useState<ActuatorInfo | null>(null);
  const [upsBoard, setUpsBoard] = useState<{ name: string; device: string } | null>(null);
  const [detectedBoard, setDetectedBoard] = useState<DetectedBoard | null>(null);
  // the table, the header counter and the diagram all show the boards: refresh them together
  const refreshBoards = () => {
    queryClient.invalidateQueries({ queryKey: ["catalog-actuators"] });
    queryClient.invalidateQueries({ queryKey: ["boards"] });
    window.dispatchEvent(new Event("health-refresh"));
  };

  // ---- System tuning ----

  interface SettingKV { key: string; value: string }

  const { data: allKv } = useQuery<SettingKV[]>({
    queryKey: ["all-settings"],
    queryFn: async () => {
      const { data } = await api.get("/settings");
      return data;
    },
    enabled: isAdmin,
  });

  const systemKeys = [
    "access_token_expire_minutes",
    "refresh_token_expire_days",
    "sensor_stale_minutes",
    "health_poll_seconds",
    "gateway_timeout_seconds",
    "ack_timeout_seconds",
    "heartbeat_timeout_seconds",
    "chart_history_days",
    "frontend_poll_seconds",
    "mqtt_topic_prefix",
    "log_level",
    "device_gateway_url",
  ] as const;

  const systemDefaults: Record<string, string> = {
    access_token_expire_minutes: "30",
    refresh_token_expire_days: "7",
    sensor_stale_minutes: "5",
    health_poll_seconds: "30",
    gateway_timeout_seconds: "5",
    ack_timeout_seconds: "30",
    heartbeat_timeout_seconds: "60",
    chart_history_days: "100",
    frontend_poll_seconds: "30",
    mqtt_topic_prefix: "home/devices/",
    log_level: "INFO",
    device_gateway_url: "http://localhost:8001",
  };

  const kvMap = Object.fromEntries((allKv ?? []).map((s) => [s.key, s.value]));
  const [systemForm, setSystemForm] = useState<Record<string, string> | null>(null);

  useEffect(() => {
    if (allKv && !systemForm) {
      const init: Record<string, string> = {};
      for (const k of systemKeys) {
        init[k] = kvMap[k] ?? systemDefaults[k] ?? "";
      }
      setSystemForm(init);
    }
  }, [allKv]);

  const systemData = systemForm ?? Object.fromEntries(systemKeys.map((k) => [k, kvMap[k] ?? systemDefaults[k] ?? ""]));

  const systemMutation = useMutation({
    mutationFn: async (data: Record<string, string>) => {
      await api.put("/settings", { settings: data });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["all-settings"] });
    },
  });

  // ---- Sensor activity helper ----

  const staleMinutes = parseInt(kvMap["sensor_stale_minutes"] ?? "5", 10) || 5;
  const STALE_MS = staleMinutes * 60 * 1000;
  const isSensorActive = (s: SensorDetail) => {
    if (!s.last_reading) return false;
    // Backend stores UTC but may omit 'Z' suffix — append if missing
    const ts = s.last_reading.endsWith("Z") ? s.last_reading : s.last_reading + "Z";
    return Date.now() - new Date(ts).getTime() < STALE_MS;
  };
  const activeSensorCount = sensors?.filter(isSensorActive).length ?? 0;
  const totalSensorCount = sensors?.length ?? 0;

  // ---- Input helper ----

  const location = useLocation();
  const navigate = useNavigate();
  const hash = location.hash.replace("#", "");

  const [activeTab, setActiveTab] = useState<"equipment" | "system" | "infra" | "devices" | "sms">("equipment");
  const { data: settingsMap } = useSettingsMap();
  const smsEnabled = isOn(settingsMap?.sms_enabled);
  // SMS switched off (or opened by an old /sms link while off): the tab doesn't exist
  useEffect(() => {
    if (settingsMap && !smsEnabled && activeTab === "sms") setActiveTab("infra");
  }, [settingsMap, smsEnabled, activeTab]);
  // on a phone the tab bar scrolls sideways: keep the chosen tab in sight
  useEffect(() => {
    document.querySelector(`[data-tab="${activeTab}"]`)?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [activeTab]);

  useEffect(() => {
    if (!hash) return;
    const equipmentHashes = ["pending-sensors", "sensors", "sensor-types", "mount-points", "rooms", "heating-circuits", "actuators", "ups"];
    const infraHashes = ["mqtt", "gateway", "database"];
    const tab = (["equipment", "devices", "system", "infra", "sms"] as const).find((id) => hash === `tab-${id}`);
    if (tab) setActiveTab(tab);   // the tab itself is kept in the address, so a page reload stays on it
    else if (equipmentHashes.includes(hash)) setActiveTab("equipment");
    else if (hash === "system" || hash === "users") setActiveTab("system");
    else if (infraHashes.includes(hash)) setActiveTab("infra");
    else if (hash === "devices") setActiveTab("devices");
    else if (hash === "sms") setActiveTab("sms");
  }, [hash]);

  // ---- Devices (ESP32) ----

  const { data: devicesData, refetch: refetchDevices } = useQuery<DevicesResponse>({
    queryKey: ["health-devices"],
    queryFn: async () => {
      const res = await authFetch("/health/devices");
      if (!res.ok) throw new Error("Failed to fetch devices");
      return res.json();
    },
    enabled: isAdmin && activeTab === "devices",
    refetchInterval: 30000,
  });

  const upsBoards = useUpsBoards();
  const [deviceSettings, setDeviceSettings] = useState<Record<string, Record<string, string>>>({});

  const getDeviceSetting = (mqttName: string, key: string, fallback: string) => {
    return deviceSettings[mqttName]?.[key] ?? fallback;
  };

  const setDeviceSetting = (mqttName: string, key: string, value: string) => {
    setDeviceSettings((prev) => ({
      ...prev,
      [mqttName]: { ...prev[mqttName], [key]: value },
    }));
  };

  const deviceSettingsMutation = useMutation({
    mutationFn: async ({ device, params }: { device: string; params: Record<string, string> }) => {
      await api.post(`/catalog/devices/${encodeURIComponent(device)}/command`, { params });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["health-devices"] });
    },
  });

  // ---- Sensor scanning ----
  const [scanDevice, setScanDevice] = useState<string | null>(null);
  const [scanResults, setScanResults] = useState<ScannedSensor[]>([]);
  const [scanLoading, setScanLoading] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [assignNames, setAssignNames] = useState<Record<string, string>>({});

  const doScan = async (mqttDeviceName: string) => {
    setScanDevice(mqttDeviceName);
    setScanLoading(true);
    setScanError(null);
    setScanResults([]);
    setAssignNames({});
    try {
      const { data } = await api.post(`/catalog/devices/${mqttDeviceName}/scan-sensors`);
      setScanResults(data.sensors ?? []);
    } catch {
      setScanError(t("settings.deviceScanTimeout"));
    } finally {
      setScanLoading(false);
    }
  };

  const doAssign = async (addr: string, name: string) => {
    if (!scanDevice || !name.trim()) return;
    await api.post(`/catalog/devices/${scanDevice}/sensor-assign`, { address: addr, name: name.trim() });
    doScan(scanDevice);
  };

  const doRemoveMapping = async (addr: string) => {
    if (!scanDevice) return;
    await api.post(`/catalog/devices/${scanDevice}/sensor-remove`, { address: addr });
    doScan(scanDevice);
  };

  const formatUptime = (seconds: number): string => {
    const d = Math.floor(seconds / 86400);
    const h = Math.floor((seconds % 86400) / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    if (d > 0) return `${d}д ${h}ч ${m}м`;
    if (h > 0) return `${h}ч ${m}м`;
    return `${m}м`;
  };

  const formatBytes = (bytes: number): string => {
    if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${(bytes / 1024).toFixed(1)} KB`;
  };

  const RELAY_NAMES = [
    "Котёл", "Насос рад.", "Насос ТП", "Насос БКН",
    "Насос ХВС", "Насос ГВС", "ТЭН", "Автоподп.откр", "Автоподп.закр",
    "Кл.рад.откр", "Кл.рад.закр", "Кл.ТП откр", "Кл.ТП закр",
    "Лампа WARN", "Лампа CRIT", "Резерв",
  ];

  const inputCls =
    "w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none";
  const labelCls = "block text-sm text-gray-600 mb-1";

  return (
    <div className="space-y-6">
      <h2 className="text-xl font-bold text-gray-800">{t("settings.title")}</h2>

      {!isAdmin && (
        <p className="text-sm text-gray-500">{t("settings.adminOnly")}</p>
      )}

      {isAdmin && (
        <div className="flex overflow-x-auto border-b border-gray-200">
          {([
            { id: "equipment", label: t("settings.tabEquipment"), icon: Cpu },
            { id: "devices", label: t("settings.tabDevices"), icon: CircuitBoard },
            { id: "system", label: t("settings.tabSystem"), icon: SlidersHorizontal },
            { id: "infra", label: t("settings.tabInfra"), icon: Database },
            { id: "sms", label: t("settings.tabSms"), icon: MessageSquare },
          ] as const).filter(({ id }) => id !== "sms" || smsEnabled).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              data-tab={id}
              onClick={() => { setActiveTab(id); navigate({ hash: `tab-${id}` }, { replace: true }); }}
              className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap px-5 py-2.5 text-sm font-medium border-b-2 transition-colors ${
                activeTab === id
                  ? "border-primary-600 text-primary-700"
                  : "border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300"
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </div>
      )}

      {isAdmin && activeTab === "sms" && smsEnabled && <SmsTab />}

      {/* ======== TAB: EQUIPMENT ======== */}
      {/* Pending Sensors — standalone, only shown when there are new devices */}
      {isAdmin && activeTab === "equipment" && pendingSensors && pendingSensors.length > 0 && (
            <CollapsibleSection
              title={`${t("settings.pendingSensors")} (${pendingSensors.length})`}
              icon={Radar}
              id="pending-sensors"
              forceOpen={hash === "pending-sensors"}
            >
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 shadow-sm">
                <p className="text-xs text-amber-700 mb-3">{t("settings.pendingSensorsHint")}</p>
                <div className="space-y-2">
                  {pendingSensors.map((ps) => (
                    <div
                      key={ps.id}
                      className="flex items-center justify-between rounded-lg bg-white border border-amber-100 p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-sm text-gray-800 truncate">{ps.device_name}</p>
                        <p className="text-xs text-gray-500 mt-0.5">
                          {ps.last_payload} &middot; {t("settings.pendingMessages")}: {ps.message_count}
                        </p>
                      </div>
                      <div className="flex gap-2 ml-3 flex-shrink-0">
                        <button
                          onClick={() => { setAcceptTarget(ps); setAcceptModalOpen(true); }}
                          className="px-3 py-1.5 bg-primary-600 text-white text-xs rounded-lg hover:bg-primary-700 transition-colors"
                        >
                          {t("settings.pendingAccept")}
                        </button>
                        <button
                          onClick={() => dismissPendingMutation.mutate(ps.id)}
                          className="px-3 py-1.5 bg-gray-200 text-gray-600 text-xs rounded-lg hover:bg-gray-300 transition-colors"
                        >
                          {t("settings.pendingDismiss")}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <AcceptPendingSensorModal
                open={acceptModalOpen}
                onClose={() => setAcceptModalOpen(false)}
                onAccepted={() => {
                  queryClient.invalidateQueries({ queryKey: ["pending-sensors"] });
                  queryClient.invalidateQueries({ queryKey: ["catalog-sensors"] });
                }}
                pending={acceptTarget}
              />
            </CollapsibleSection>
      )}

      {/* Sensors + Sensor Types side by side */}
      {isAdmin && activeTab === "equipment" && (
        <div className="grid grid-cols-1 2xl:grid-cols-2 gap-6">
          {/* Sensors */}
          <CollapsibleSection title={`${t("settings.sensors")} (${activeSensorCount}/${totalSensorCount})`} icon={Cpu} id="sensors" forceOpen={hash === "sensors"}>
            <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              {sensors && sensors.length > 0 ? (
                <div className="overflow-x-auto mb-4">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 text-gray-600">
                      <tr>
                        <th className="px-3 py-2 text-left">{t("settings.sensorName")}</th>
                        <th className="px-3 py-2 text-left">{t("settings.sensorType")}</th>
                        <th className="px-3 py-2 text-left">{t("settings.mountPoint")}</th>
                        <th className="px-3 py-2 text-center">{t("settings.actions")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {sensors.map((s) => (
                        <tr key={s.id} className="hover:bg-gray-50">
                          <td className="px-3 py-2 font-medium">
                            <span className="flex items-center gap-2 flex-wrap">
                              <span className={`inline-block h-2 w-2 rounded-full ${isSensorActive(s) ? "bg-emerald-500" : "bg-red-500"}`} />
                              {s.name}
                              {s.offsets.map((o) => (
                                <span
                                  key={o.datatype_code}
                                  className="text-[9px] px-1 py-0.5 rounded bg-green-100 text-green-700 dark:bg-green-900 dark:text-green-300"
                                  title={t("settings.sensorOffsetsTitle")}
                                >
                                  {formatOffset(o)}
                                </span>
                              ))}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-gray-600">{s.sensor_type_name}</td>
                          <td className="px-3 py-2 text-gray-600">{s.mount_point_name}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-center space-x-2">
                            <button
                              onClick={() => { setEditSensor(s); setSensorModalOpen(true); }}
                              className="text-primary-600 hover:text-primary-800 text-xs"
                            >
                              {t("settings.editSensor")}
                            </button>
                            <button
                              onClick={() => setOffsetsSensor(s)}
                              className="text-primary-600 hover:text-primary-800 text-xs"
                            >
                              {t("settings.sensorOffsets")}
                            </button>
                            <button
                              onClick={() => {
                                if (window.confirm(t("settings.deleteConfirm"))) {
                                  deleteSensorMutation.mutate(s.id);
                                }
                              }}
                              className="text-red-600 hover:text-red-800 text-xs"
                            >
                              {t("settings.deleteSensor")}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mb-4 text-sm text-gray-400">{t("settings.noSensors")}</p>
              )}

              {deleteSensorMutation.isError && (
                <p className="mb-2 text-xs text-red-600">{t("settings.conflictError")}</p>
              )}

              <button
                onClick={() => { setEditSensor(null); setSensorModalOpen(true); }}
                className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 transition-colors"
              >
                {t("settings.addSensor")}
              </button>
            </div>

            <SensorModal
              open={sensorModalOpen}
              onClose={() => setSensorModalOpen(false)}
              onSaved={() => queryClient.invalidateQueries({ queryKey: ["catalog-sensors"] })}
              editSensor={editSensor}
            />

            <SensorOffsetsModal
              open={!!offsetsSensor}
              onClose={() => setOffsetsSensor(null)}
              sensor={offsetsSensor}
            />
          </CollapsibleSection>

          {/* Sensor Types */}
          <CollapsibleSection title={t("settings.sensorTypes")} icon={Cpu} id="sensor-types" forceOpen={hash === "sensor-types"}>
            <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              {sensorTypes && sensorTypes.length > 0 ? (
                <div className="overflow-x-auto mb-4">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 text-gray-600">
                      <tr>
                        <th className="px-3 py-2 text-left">ID</th>
                        <th className="px-3 py-2 text-left">{t("settings.sensorTypeName")}</th>
                        <th className="px-3 py-2 text-left">{t("settings.dataTypes")}</th>
                        <th className="px-3 py-2 text-center">{t("settings.actions")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {sensorTypes.map((st) => (
                        <tr key={st.id} className="hover:bg-gray-50">
                          <td className="px-3 py-2 text-gray-500">{st.id}</td>
                          <td className="px-3 py-2 font-medium">{st.name}</td>
                          <td className="px-3 py-2 text-gray-600 text-xs">
                            {st.datatype_ids
                              .map((id) => dataTypes?.find((dt) => dt.id === id)?.name)
                              .filter(Boolean)
                              .join(", ") || "—"}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-center space-x-2">
                            <button
                              onClick={() => { setEditSt(st); setStModalOpen(true); }}
                              className="text-primary-600 hover:text-primary-800 text-xs"
                            >
                              {t("settings.editRoom")}
                            </button>
                            <button
                              onClick={() => {
                                if (window.confirm(t("settings.deleteConfirm"))) {
                                  deleteStMutation.mutate(st.id);
                                }
                              }}
                              className="text-red-600 hover:text-red-800 text-xs"
                            >
                              {t("common.delete")}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mb-4 text-sm text-gray-400">{t("settings.noSensorTypes")}</p>
              )}

              {deleteStMutation.isError && (
                <p className="mb-2 text-xs text-red-600">{t("settings.conflictError")}</p>
              )}

              <button
                onClick={() => { setEditSt(null); setStModalOpen(true); }}
                className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 transition-colors"
              >
                {t("settings.addSensorType")}
              </button>
            </div>
            <SensorTypeModal
              open={stModalOpen}
              onClose={() => { setStModalOpen(false); setEditSt(null); }}
              onSaved={() => queryClient.invalidateQueries({ queryKey: ["catalog-sensor-types"] })}
              editSensorType={editSt}
            />
          </CollapsibleSection>
        </div>
      )}

      {isAdmin && activeTab === "equipment" && (
        <div className="grid grid-cols-1 2xl:grid-cols-2 gap-6">
          {/* Rooms */}
          <CollapsibleSection title={t("settings.rooms")} icon={MapPin} id="rooms" forceOpen={hash === "rooms"}>
            <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              {places && places.length > 0 ? (
                <div className="overflow-x-auto mb-4">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 text-gray-600">
                      <tr>
                        <th className="px-3 py-2 text-left">{t("settings.roomName")}</th>
                        <th className="px-3 py-2 text-center">{t("settings.actions")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {places.map((p) => (
                        <tr key={p.id} className="hover:bg-gray-50">
                          <td className="px-3 py-2 font-medium">{p.name}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-center space-x-2">
                            <button
                              onClick={() => { setEditPlace(p); setPlaceModalOpen(true); }}
                              className="text-primary-600 hover:text-primary-800 text-xs"
                            >
                              {t("settings.editRoom")}
                            </button>
                            <button
                              onClick={() => {
                                if (window.confirm(t("settings.deleteConfirm"))) {
                                  deletePlaceMutation.mutate(p.id);
                                }
                              }}
                              className="text-red-600 hover:text-red-800 text-xs"
                            >
                              {t("settings.deleteRoom")}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mb-4 text-sm text-gray-400">{t("settings.noRooms")}</p>
              )}

              {deletePlaceMutation.isError && (
                <p className="mb-2 text-xs text-red-600">{t("settings.conflictError")}</p>
              )}

              <button
                onClick={() => { setEditPlace(null); setPlaceModalOpen(true); }}
                className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 transition-colors"
              >
                {t("settings.addRoom")}
              </button>
            </div>

            <PlaceModal
              open={placeModalOpen}
              onClose={() => setPlaceModalOpen(false)}
              onSaved={() => queryClient.invalidateQueries({ queryKey: ["catalog-places"] })}
              editPlace={editPlace}
            />
          </CollapsibleSection>

          {/* Heating Circuits */}
          <CollapsibleSection title={t("settings.heatingCircuits")} icon={CircuitBoard} id="heating-circuits" forceOpen={hash === "heating-circuits"}>
            <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              {heatingCircuits && heatingCircuits.length > 0 ? (
                <div className="overflow-x-auto mb-4">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 text-gray-600">
                      <tr>
                        <th className="px-3 py-2 text-left">{t("settings.circuitName")}</th>
                        <th className="px-3 py-2 text-left">{t("settings.supplyMountPoint")}</th>
                        <th className="px-3 py-2 text-left">{t("settings.returnMountPoint")}</th>
                        <th className="px-3 py-2 text-center">{t("settings.actions")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {heatingCircuits.map((c) => (
                        <tr key={c.id} className="hover:bg-gray-50">
                          <td className="px-3 py-2 font-medium">{c.circuit_name}</td>
                          <td className="px-3 py-2 text-gray-600">{c.supply_mount_point_name ?? "—"}</td>
                          <td className="px-3 py-2 text-gray-600">{c.return_mount_point_name ?? "—"}</td>
                          <td className="whitespace-nowrap px-3 py-2 text-center space-x-2">
                            <button
                              onClick={() => { setEditCircuit(c); setCircuitModalOpen(true); }}
                              className="text-primary-600 hover:text-primary-800 text-xs"
                            >
                              {t("settings.editRoom")}
                            </button>
                            <button
                              onClick={() => {
                                if (window.confirm(t("settings.deleteConfirm"))) {
                                  deleteCircuitMutation.mutate(c.id);
                                }
                              }}
                              className="text-red-600 hover:text-red-800 text-xs"
                            >
                              {t("common.delete")}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mb-4 text-sm text-gray-400">{t("settings.noCircuits")}</p>
              )}

              <button
                onClick={() => { setEditCircuit(null); setCircuitModalOpen(true); }}
                className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 transition-colors"
              >
                {t("settings.addCircuit")}
              </button>
            </div>

            <HeatingCircuitModal
              open={circuitModalOpen}
              onClose={() => setCircuitModalOpen(false)}
              onSaved={() => queryClient.invalidateQueries({ queryKey: ["catalog-heating-circuits"] })}
              editCircuit={editCircuit}
            />
          </CollapsibleSection>
        </div>
      )}

      {/* Actuators */}
      {isAdmin && activeTab === "equipment" && (
        <CollapsibleSection title={t("settings.actuators")} icon={CircuitBoard} id="actuators" forceOpen={hash === "actuators"}>
          <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
            <BoardsTable
              actuators={actuators ?? []}
              onAdd={(b) => {
                if (b.role === "ups") { setUpsBoard({ name: "", device: b.mqtt_device_name }); return; }
                setEditActuator(null); setDetectedBoard(b); setActuatorModalOpen(true);
              }}
              onEdit={(a) => { setEditActuator(a); setActuatorModalOpen(true); }}
              onDelete={(a) => { if (window.confirm(t("settings.deleteConfirm"))) deleteActuatorMutation.mutate(a.id); }}
            />

            <button
              onClick={() => { setEditActuator(null); setDetectedBoard(null); setActuatorModalOpen(true); }}
              className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 transition-colors"
            >
              {t("settings.addActuator")}
            </button>
            {actuators?.some((a) => a.role === "mains_meter") && <Thresholds defaults={MAINS_LIMITS} />}
          </div>

          <ActuatorModal
            open={actuatorModalOpen}
            onClose={() => setActuatorModalOpen(false)}
            onSaved={refreshBoards}
            editActuator={editActuator}
            detected={detectedBoard}
            onUps={setUpsBoard}
          />
          {upsBoard && <NewUpsBoardModal board={upsBoard} onClose={() => setUpsBoard(null)} />}
        </CollapsibleSection>
      )}

      {/* Mount Points (full width — wide table) */}
      {isAdmin && activeTab === "equipment" && (
        <CollapsibleSection title={t("settings.mountPoints")} icon={Waypoints} id="mount-points" forceOpen={hash === "mount-points"}>
          <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
            {mountPoints && mountPoints.length > 0 ? (
              <div className="overflow-x-auto mb-4">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50 text-gray-600">
                    <tr>
                      <th className="px-3 py-2 text-left">{t("settings.mountPointName")}</th>
                      <th className="px-3 py-2 text-left">{t("settings.mountPointSystem")}</th>
                      <th className="px-3 py-2 text-left">{t("settings.mountPointPlace")}</th>
                      <th className="px-3 py-2 text-left">{t("settings.temperatureSensor")}</th>
                      <th className="px-3 py-2 text-left">{t("settings.pressureSensor")}</th>
                      <th className="px-3 py-2 text-left">{t("settings.humiditySensor")}</th>
                      <th className="px-3 py-2 text-center">{t("settings.actions")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {mountPoints.map((mp) => (
                      <tr key={mp.id} className="hover:bg-gray-50">
                        <td className="px-3 py-2 font-medium">{mp.name}</td>
                        <td className="px-3 py-2 text-gray-600">{mp.system_name}</td>
                        <td className="px-3 py-2 text-gray-600">{mp.place_name}</td>
                        <td className="px-3 py-2 text-gray-600">{mp.temperature_sensor_name ?? "—"}</td>
                        <td className="px-3 py-2 text-gray-600">{mp.pressure_sensor_name ?? "—"}</td>
                        <td className="px-3 py-2 text-gray-600">{mp.humidity_sensor_name ?? "—"}</td>
                        <td className="whitespace-nowrap px-3 py-2 text-center space-x-2">
                          <button
                            onClick={() => { setEditMountPoint(mp); setMpModalOpen(true); }}
                            className="text-primary-600 hover:text-primary-800 text-xs"
                          >
                            {t("settings.editMountPoint")}
                          </button>
                          <button
                            onClick={() => {
                              if (window.confirm(t("settings.deleteConfirm"))) {
                                deleteMountPointMutation.mutate(mp.id);
                              }
                            }}
                            className="text-red-600 hover:text-red-800 text-xs"
                          >
                            {t("settings.deleteMountPoint")}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="mb-4 text-sm text-gray-400">{t("settings.noMountPoints")}</p>
            )}

            {deleteMountPointMutation.isError && (
              <p className="mb-2 text-xs text-red-600">{t("settings.conflictError")}</p>
            )}

            <button
              onClick={() => { setEditMountPoint(null); setMpModalOpen(true); }}
              className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 transition-colors"
            >
              {t("settings.addMountPoint")}
            </button>
          </div>

          <MountPointModal
            open={mpModalOpen}
            onClose={() => setMpModalOpen(false)}
            onSaved={() => queryClient.invalidateQueries({ queryKey: ["catalog-mount-points"] })}
            editMountPoint={editMountPoint}
          />
        </CollapsibleSection>
      )}

      {isAdmin && activeTab === "equipment" && (
        <CollapsibleSection title={t("ups.title")} icon={BatteryCharging} id="ups" forceOpen={hash === "ups"}>
          <UpsSettingsSection />
        </CollapsibleSection>
      )}

      {/* ======== TAB: SYSTEM ======== */}
      {isAdmin && activeTab === "system" && (
        <div className="grid grid-cols-1 2xl:grid-cols-2 gap-6">
          {/* Users */}
          <CollapsibleSection title={t("settings.users")} icon={Users} id="users" forceOpen={hash === "users"}>
            <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              {users && users.length > 0 && (
                <div className="overflow-x-auto mb-4">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 text-gray-600">
                      <tr>
                        <th className="px-3 py-2 text-left">{t("settings.user")}</th>
                        <th className="px-3 py-2 text-left">Email</th>
                        <th className="px-3 py-2 text-left">{t("settings.smsPhone")}</th>
                        <th className="px-3 py-2 text-left">{t("settings.role")}</th>
                        <th className="px-3 py-2 text-center">{t("settings.actions")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {users.map((u) => (
                        <tr key={u.id} className="hover:bg-gray-50">
                          <td className="px-3 py-2 font-medium">{u.username}</td>
                          <td className="px-3 py-2 text-gray-600">{u.email}</td>
                          <td className="px-3 py-2 text-gray-600 whitespace-nowrap">
                            {u.phone ? (
                              <>
                                {u.phone}
                                {(u.sms_categories?.length ?? 0) > 0 && (
                                  <MessageSquare className="ml-1 inline h-3.5 w-3.5 text-primary-600" />
                                )}
                              </>
                            ) : "—"}
                          </td>
                          <td className="px-3 py-2">
                            <span className="px-2 py-0.5 rounded text-xs bg-primary-100 text-primary-700">
                              {u.role}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-center space-x-2">
                            {smsEnabled && (
                              <button
                                onClick={() => setSmsUser(u)}
                                className="text-primary-600 hover:text-primary-800 text-xs"
                              >
                                {t("settings.smsButton")}
                              </button>
                            )}
                            <button
                              onClick={() => setPwdModal({ userId: u.id, username: u.username })}
                              className="text-primary-600 hover:text-primary-800 text-xs"
                            >
                              {t("settings.changePassword")}
                            </button>
                            {u.username !== "admin" && (
                              <button
                                onClick={() => deleteUserMutation.mutate(u.id)}
                                className="text-red-600 hover:text-red-800 text-xs"
                              >
                                {t("settings.deleteUser")}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <button
                onClick={() => setAddUserOpen(true)}
                className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 transition-colors"
              >
                {t("settings.addUser")}
              </button>
            </div>

            <AddUserModal
              open={addUserOpen}
              onClose={() => setAddUserOpen(false)}
              onCreated={() => queryClient.invalidateQueries({ queryKey: ["users"] })}
            />

            {smsUser && (
              <UserSmsModal
                open={true}
                onClose={() => setSmsUser(null)}
                userId={smsUser.id}
                username={smsUser.username}
                phone={smsUser.phone ?? null}
                categories={smsUser.sms_categories ?? []}
              />
            )}

            {pwdModal && (
              <ChangePasswordModal
                open={true}
                onClose={() => setPwdModal(null)}
                userId={pwdModal.userId}
                username={pwdModal.username}
              />
            )}
          </CollapsibleSection>

          {/* System Tuning */}
          <CollapsibleSection title={t("settings.system")} icon={Wrench} id="system" forceOpen={hash === "system"}>
            <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              <div className="space-y-4">
                <div>
                  <label className={labelCls}>{t("settings.theme")}</label>
                  <div className="flex gap-2">
                    {(["light", "dark", "system"] as const).map((v) => (
                      <button
                        key={v}
                        onClick={() => themeStore.setTheme(v)}
                        className={`px-3 py-1.5 text-sm rounded-lg border transition-colors ${
                          themeStore.theme === v
                            ? "bg-primary-600 text-white border-primary-600"
                            : "border-gray-200 text-gray-600 hover:bg-gray-100"
                        }`}
                      >
                        {t(`settings.theme${v.charAt(0).toUpperCase() + v.slice(1)}`)}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <TipLabel text={t("settings.tokenExpireMinutes")} tip={t("settings.tips.tokenExpireMinutes")} className={labelCls} />
                  <input
                    type="number"
                    value={systemData.access_token_expire_minutes}
                    onChange={(e) => setSystemForm({ ...systemData, access_token_expire_minutes: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <TipLabel text={t("settings.refreshExpireDays")} tip={t("settings.tips.refreshExpireDays")} className={labelCls} />
                  <input
                    type="number"
                    value={systemData.refresh_token_expire_days}
                    onChange={(e) => setSystemForm({ ...systemData, refresh_token_expire_days: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <TipLabel text={t("settings.sensorStaleMinutes")} tip={t("settings.tips.sensorStaleMinutes")} className={labelCls} />
                  <input
                    type="number"
                    value={systemData.sensor_stale_minutes}
                    onChange={(e) => setSystemForm({ ...systemData, sensor_stale_minutes: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <TipLabel text={t("settings.healthPollSeconds")} tip={t("settings.tips.healthPollSeconds")} className={labelCls} />
                  <input
                    type="number"
                    value={systemData.health_poll_seconds}
                    onChange={(e) => setSystemForm({ ...systemData, health_poll_seconds: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <TipLabel text={t("settings.chartHistoryDays")} tip={t("settings.tips.chartHistoryDays")} className={labelCls} />
                  <input
                    type="number"
                    value={systemData.chart_history_days}
                    onChange={(e) => setSystemForm({ ...systemData, chart_history_days: e.target.value })}
                    className={inputCls}
                  />
                </div>
              </div>
              <div className="mt-4 flex items-center gap-3">
                <button
                  onClick={() => systemMutation.mutate(systemData)}
                  disabled={systemMutation.isPending}
                  className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
                >
                  {systemMutation.isSuccess ? t("settings.saved") : t("settings.save")}
                </button>
                <span className="text-xs text-gray-400">{t("settings.restartRequired")}</span>
              </div>
            </div>
          </CollapsibleSection>
        </div>
      )}

      {/* ======== TAB: DEVICES ======== */}
      {isAdmin && activeTab === "devices" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-700">
              {t("settings.tabDevices")} ({(devicesData?.total ?? 0) + upsBoards.length})
            </h3>
            <button
              onClick={() => refetchDevices()}
              className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100 transition-colors"
              title={t("common.retry")}
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </button>
          </div>

          {devicesData && devicesData.devices.length + upsBoards.length === 0 && (
            <p className="text-sm text-gray-500">{t("settings.noDevices")}</p>
          )}

          {devicesData?.devices.map((device) => {
            const hb = device.heartbeat_data;
            const uptime = typeof hb.uptime === "number" ? hb.uptime : null;
            const freeHeap = typeof hb.free_heap === "number" ? hb.free_heap : null;
            const relayState = typeof hb.relays === "number" ? hb.relays : null;
            const prsHeat = typeof hb.prs_heat === "number" ? hb.prs_heat : null;
            const prsWater = typeof hb.prs_water === "number" ? hb.prs_water : null;
            const boilerAuto = typeof hb.boiler_auto === "boolean" ? hb.boiler_auto : null;
            const boilerAutoTarget = typeof hb.boiler_auto_target === "number" ? hb.boiler_auto_target : null;
            const radWbm = typeof hb.rad_wbm === "boolean" ? hb.rad_wbm : null;
            const floorWbm = typeof hb.floor_wbm === "boolean" ? hb.floor_wbm : null;
            const outdoor = typeof hb.outdoor === "number" ? hb.outdoor : null;

            // One mutation serves all cards: only the card whose command it is reacts
            const ownCommand = deviceSettingsMutation.variables?.device === device.mqtt_device_name;
            const sending = ownCommand && deviceSettingsMutation.isPending;
            const params = deviceSettingsMutation.variables?.params ?? {};
            const saved = ownCommand && deviceSettingsMutation.isSuccess && !("restart" in params) && !("autofill_reset" in params);

            const editNodeName = getDeviceSetting(device.mqtt_device_name, "node_name", "");
            const editInterval = getDeviceSetting(device.mqtt_device_name, "interval", "");
            const editTimezone = getDeviceSetting(device.mqtt_device_name, "timezone", "");
            const editRawDebug = getDeviceSetting(device.mqtt_device_name, "raw_debug", "");

            return (
              <div
                key={device.id}
                className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm"
              >
                {/* Header */}
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-gray-800">{device.name}</span>
                      <code className="text-xs text-gray-400 bg-gray-50 px-1.5 py-0.5 rounded">{device.mqtt_device_name}</code>
                    </div>
                    {device.description && (
                      <p className="text-xs text-gray-500 mt-0.5">{device.description}</p>
                    )}
                  </div>
                  <LinkState online={device.online} />
                </div>

                {/* Status info from heartbeat */}
                {device.online && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
                    {uptime !== null && (
                      <div className="text-center p-2 rounded-lg bg-gray-50">
                        <div className="text-[10px] text-gray-500 uppercase">{t("settings.deviceUptime")}</div>
                        <div className="text-sm font-medium text-gray-800">{formatUptime(uptime)}</div>
                      </div>
                    )}
                    {freeHeap !== null && (
                      <div className="text-center p-2 rounded-lg bg-gray-50">
                        <div className="text-[10px] text-gray-500 uppercase">{t("settings.deviceHeap")}</div>
                        <div className="text-sm font-medium text-gray-800">{formatBytes(freeHeap)}</div>
                      </div>
                    )}
                    {prsHeat !== null && (
                      <div className="text-center p-2 rounded-lg bg-gray-50">
                        <div className="text-[10px] text-gray-500 uppercase">{t("settings.devicePrsHeat")}</div>
                        <div className="text-sm font-medium text-gray-800">{prsHeat.toFixed(2)} {t("heating.bar")}</div>
                      </div>
                    )}
                    {prsWater !== null && (
                      <div className="text-center p-2 rounded-lg bg-gray-50">
                        <div className="text-[10px] text-gray-500 uppercase">{t("settings.devicePrsWater")}</div>
                        <div className="text-sm font-medium text-gray-800">{prsWater.toFixed(2)} {t("heating.bar")}</div>
                      </div>
                    )}
                  </div>
                )}

                {/* PZA & boiler status */}
                {device.online && (boilerAuto !== null || radWbm !== null || floorWbm !== null || outdoor !== null) && (
                  <div className="flex flex-wrap gap-2 mb-4">
                    {boilerAuto !== null && (
                      <span className={`text-xs px-2 py-0.5 rounded-full ${boilerAuto ? "bg-emerald-50 text-emerald-700" : "bg-gray-100 text-gray-500"}`}>
                        {t("heating.autoRegulation")}: {boilerAuto ? t("dashboard.on") : t("dashboard.off")}
                        {boilerAuto && boilerAutoTarget !== null && ` → ${boilerAutoTarget.toFixed(1)}°C`}
                      </span>
                    )}
                    {radWbm !== null && (
                      <span className={`text-xs px-2 py-0.5 rounded-full ${radWbm ? "bg-blue-50 text-blue-700" : "bg-gray-100 text-gray-500"}`}>
                        {t("heating.pzaMode")} {t("heating.radiators").toLowerCase()}: {radWbm ? t("dashboard.on") : t("dashboard.off")}
                      </span>
                    )}
                    {floorWbm !== null && (
                      <span className={`text-xs px-2 py-0.5 rounded-full ${floorWbm ? "bg-blue-50 text-blue-700" : "bg-gray-100 text-gray-500"}`}>
                        {t("heating.pzaMode")} {t("heating.floorHeating").toLowerCase()}: {floorWbm ? t("dashboard.on") : t("dashboard.off")}
                      </span>
                    )}
                    {outdoor !== null && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-sky-50 text-sky-700">
                        {t("heating.outdoorTemp")}: {outdoor.toFixed(1)}°C
                      </span>
                    )}
                  </div>
                )}

                {/* Relay states */}
                {device.online && relayState !== null && (
                  <div className="mb-4">
                    <div className="text-xs text-gray-500 mb-1.5">{t("settings.deviceRelays")}</div>
                    <div className="flex flex-wrap gap-1">
                      {RELAY_NAMES.map((name, i) => {
                        const on = (relayState >> i) & 1;
                        return (
                          <span
                            key={i}
                            className={`text-[10px] px-1.5 py-0.5 rounded ${
                              on ? "bg-emerald-100 text-emerald-800" : "bg-gray-100 text-gray-400"
                            }`}
                            title={`${name}: ${on ? "ON" : "OFF"}`}
                          >
                            {name}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Last heartbeat timestamp */}
                {device.last_heartbeat && (
                  <div className="text-xs text-gray-400 mb-4">
                    {t("settings.deviceLastSeen")}: {new Date(device.last_heartbeat).toLocaleString("ru-RU")}
                  </div>
                )}

                {/* Editable settings */}
                <div className="border-t border-gray-100 pt-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className={labelCls}>{t("settings.deviceNodeName")}</label>
                      <input
                        type="text"
                        placeholder={device.mqtt_device_name}
                        value={editNodeName}
                        onChange={(e) => setDeviceSetting(device.mqtt_device_name, "node_name", e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>{t("settings.deviceInterval")} ({t("settings.deviceIntervalUnit")})</label>
                      <input
                        type="number"
                        placeholder="10"
                        value={editInterval}
                        onChange={(e) => setDeviceSetting(device.mqtt_device_name, "interval", e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>{t("settings.deviceTimezone")}</label>
                      <input
                        type="text"
                        placeholder="MSK-3"
                        value={editTimezone}
                        onChange={(e) => setDeviceSetting(device.mqtt_device_name, "timezone", e.target.value)}
                        className={inputCls}
                      />
                    </div>
                  </div>
                  {(device.role === "rf_gateway" || "raw_debug" in hb) && (
                    <label className="mt-3 flex items-center gap-2 text-sm text-gray-600 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={editRawDebug === "1"}
                        onChange={(e) => setDeviceSetting(device.mqtt_device_name, "raw_debug", e.target.checked ? "1" : "0")}
                        className="rounded border-gray-300"
                      />
                      {t("settings.deviceRawDebug")}
                      <span className="text-xs text-gray-400">{t("settings.deviceRawDebugHint")}</span>
                    </label>
                  )}
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      onClick={() => {
                        const settings: Record<string, string> = {};
                        if (editNodeName) settings["node_name"] = editNodeName;
                        if (editInterval) settings["interval"] = editInterval;
                        if (editTimezone) settings["timezone"] = editTimezone;
                        if (editRawDebug) settings["raw_debug"] = editRawDebug;
                        if (Object.keys(settings).length > 0) {
                          deviceSettingsMutation.mutate({ device: device.mqtt_device_name, params: settings });
                        }
                      }}
                      disabled={sending}
                      className="px-3 py-1.5 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
                    >
                      {saved ? t("settings.saved") : t("settings.deviceSaveSettings")}
                    </button>
                    <button
                      onClick={() => {
                        if (confirm(t("settings.deviceRestartConfirm"))) {
                          deviceSettingsMutation.mutate({ device: device.mqtt_device_name, params: { restart: "1" } });
                        }
                      }}
                      disabled={sending}
                      className="px-3 py-1.5 bg-red-50 text-red-700 text-sm rounded-lg hover:bg-red-100 disabled:opacity-50 transition-colors"
                    >
                      {t("settings.deviceRestart")}
                    </button>
                    {device.heartbeat_data?.autofill_fault === true && (
                      <button
                        onClick={() => {
                          if (confirm(t("settings.deviceAutofillResetConfirm"))) {
                            deviceSettingsMutation.mutate({ device: device.mqtt_device_name, params: { autofill_reset: "1" } });
                          }
                        }}
                        disabled={sending}
                        className="px-3 py-1.5 bg-amber-50 text-amber-800 text-sm rounded-lg hover:bg-amber-100 disabled:opacity-50 transition-colors"
                      >
                        {t("settings.deviceAutofillReset")}
                      </button>
                    )}
                    {device.online && (
                      <button
                        onClick={() => doScan(device.mqtt_device_name)}
                        disabled={scanLoading && scanDevice === device.mqtt_device_name}
                        className="px-3 py-1.5 bg-blue-50 text-blue-700 text-sm rounded-lg hover:bg-blue-100 disabled:opacity-50 transition-colors"
                      >
                        {scanLoading && scanDevice === device.mqtt_device_name ? t("settings.deviceScanLoading") : t("settings.deviceScanSensors")}
                      </button>
                    )}
                  </div>
                </div>

                {/* RF debug live frames — visible while raw_debug is on */}
                {editRawDebug === "1" && device.online && (
                  <RfDebugPanel deviceName={device.mqtt_device_name} />
                )}

                {/* Scan results panel */}
                {scanDevice === device.mqtt_device_name && !scanLoading && (scanResults.length > 0 || scanError) && (
                  <div className="border-t border-gray-100 pt-4 mt-4">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-sm font-semibold text-gray-700">{t("settings.deviceScanTitle")}</h4>
                      <button onClick={() => setScanDevice(null)} className="text-xs text-gray-400 hover:text-gray-600">&times;</button>
                    </div>
                    {scanError && (
                      <p className="text-sm text-red-600">{scanError}</p>
                    )}
                    {scanResults.length === 0 && !scanError && (
                      <p className="text-sm text-gray-500">{t("settings.deviceScanEmpty")}</p>
                    )}
                    {scanResults.length > 0 && (
                      <div className="space-y-2">
                        {scanResults.map((s) => {
                          const addr = scannedAddress(s);
                          const isRf = !!s.protocol;
                          return (
                            <div key={addr} className="flex items-center gap-2 p-2 rounded-lg bg-gray-50">
                              {isRf ? (
                                <>
                                  <span className="text-xs px-1.5 py-0.5 rounded bg-purple-100 text-purple-700 font-semibold uppercase">{s.protocol}</span>
                                  <code className="text-xs text-gray-500 font-mono">id={s.id}{s.channel ? ` ch${s.channel}` : ""}</code>
                                  {s.rssi != null && (
                                    <span className="text-[10px] text-gray-500">{s.rssi} dBm</span>
                                  )}
                                  {s.tmp != null && (
                                    <span className="text-sm font-medium text-emerald-700">{s.tmp.toFixed(1)}°C</span>
                                  )}
                                  {s.hmt != null && (
                                    <span className="text-sm font-medium text-sky-700">{s.hmt.toFixed(0)}%</span>
                                  )}
                                  {s.bat_low === 1 && (
                                    <span className="text-[10px] px-1 py-0.5 rounded bg-amber-100 text-amber-700">bat low</span>
                                  )}
                                </>
                              ) : (
                                <>
                                  <code className="text-xs text-gray-500 font-mono min-w-[130px]">{(s.addr ?? "").substring(0, 4)}-{(s.addr ?? "").substring(4, 8)}-...</code>
                                  <span className="text-xs px-1.5 py-0.5 rounded bg-blue-100 text-blue-700">{s.type}</span>
                                  {s.temp != null && s.temp > -55 && (
                                    <span className="text-sm font-medium text-emerald-700 min-w-[55px]">{s.temp.toFixed(1)}°C</span>
                                  )}
                                </>
                              )}
                              {s.name ? (
                                <div className="flex items-center gap-1.5 ml-auto">
                                  <span className="text-xs text-emerald-700 font-medium">{s.name}</span>
                                  <button
                                    onClick={() => doRemoveMapping(addr)}
                                    className="text-xs text-red-500 hover:text-red-700"
                                    title={t("settings.deviceScanRemove")}
                                  >
                                    &times;
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center gap-1.5 ml-auto">
                                  <input
                                    type="text"
                                    placeholder={t("settings.deviceScanName")}
                                    value={assignNames[addr] ?? ""}
                                    onChange={(e) => setAssignNames((p) => ({ ...p, [addr]: e.target.value }))}
                                    className="text-xs border border-gray-300 rounded px-2 py-1 w-32"
                                  />
                                  <button
                                    onClick={() => doAssign(addr, assignNames[addr] ?? "")}
                                    disabled={!(assignNames[addr] ?? "").trim()}
                                    className="text-xs px-2 py-1 bg-primary-600 text-white rounded-lg hover:bg-primary-700 disabled:opacity-50"
                                  >
                                    {t("settings.deviceScanAssign")}
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          <UpsBoardCards boards={upsBoards} />

          {/* Summary bar */}
          {devicesData && devicesData.total + upsBoards.length > 0 && (
            <div className="flex items-center gap-4 text-xs text-gray-500 px-1">
              <span>{t("settings.deviceOnline")}: {devicesData.online + upsBoards.filter((u) => u.online).length}/{devicesData.total + upsBoards.length}</span>
              {devicesData.pending_commands > 0 && (
                <span className="text-amber-600">{t("settings.devicePendingCmds")}: {devicesData.pending_commands}</span>
              )}
              {devicesData.unsynced_commands > 0 && (
                <span className="text-red-600">{t("settings.deviceUnsyncedCmds")}: {devicesData.unsynced_commands}</span>
              )}
            </div>
          )}
        </div>
      )}

      {/* ======== TAB: INFRA ======== */}
      {isAdmin && activeTab === "infra" && (
        <CollapsibleSection title={t("settings.database")} icon={Database} id="database" forceOpen={hash === "database"}>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Connection card */}
            <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              <h4 className="text-base font-semibold text-gray-700 mb-4">
                {t("settings.dbConnection")}
              </h4>

              {dbInfo && (
                <p className="mb-3 text-xs text-gray-400 break-all">{dbInfo.url}</p>
              )}

              <div className="mb-3">
                <TipLabel text={t("settings.dbType")} tip={t("settings.tips.dbType")} className={labelCls} />
                <select
                  value={dbType}
                  onChange={(e) => setDbType(e.target.value as "sqlite" | "postgresql")}
                  className={inputCls}
                >
                  <option value="sqlite">SQLite</option>
                  <option value="postgresql">PostgreSQL</option>
                </select>
              </div>

              {dbType === "sqlite" && (
                <div className="mb-3">
                  <TipLabel text={t("settings.dbPath")} tip={t("settings.tips.dbPath")} className={labelCls} />
                  <input
                    type="text"
                    value={sqlitePath}
                    onChange={(e) => setSqlitePath(e.target.value)}
                    className={inputCls}
                    placeholder="./sensors.db"
                  />
                </div>
              )}

              {dbType === "postgresql" && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>{t("settings.dbHost")}</label>
                    <input
                      type="text"
                      value={pgForm.host}
                      onChange={(e) => setPgForm({ ...pgForm, host: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>{t("settings.dbPort")}</label>
                    <input
                      type="text"
                      value={pgForm.port}
                      onChange={(e) => setPgForm({ ...pgForm, port: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>{t("settings.dbName")}</label>
                    <input
                      type="text"
                      value={pgForm.dbname}
                      onChange={(e) => setPgForm({ ...pgForm, dbname: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>{t("settings.dbUser")}</label>
                    <input
                      type="text"
                      value={pgForm.user}
                      onChange={(e) => setPgForm({ ...pgForm, user: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                  <div className="col-span-2">
                    <label className={labelCls}>{t("settings.dbPassword")}</label>
                    <input
                      type="password"
                      value={pgForm.password}
                      onChange={(e) => setPgForm({ ...pgForm, password: e.target.value })}
                      className={inputCls}
                    />
                  </div>
                </div>
              )}

              <p className="mt-4 text-xs text-amber-600">{t("settings.dbNoMigrationWarning")}</p>

              <button
                onClick={() => dbMutation.mutate()}
                disabled={dbMutation.isPending}
                className="mt-3 px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
              >
                {t("settings.apply")}
              </button>
              {dbMutation.isSuccess && dbMutation.data?.target_is_empty && (
                <div className="mt-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-700">
                  {t("settings.dbTargetEmpty")}
                </div>
              )}
              {dbMutation.isSuccess && (
                <p className="mt-2 text-xs text-amber-600">{t("settings.restartRequired")}</p>
              )}
              {dbMutation.isError && (
                <p className="mt-2 text-xs text-red-600">{t("settings.dbConnectionError")}</p>
              )}
            </div>

            {/* Backup card */}
            <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              <h4 className="text-base font-semibold text-gray-700 mb-4">
                {t("settings.backup")}
              </h4>

              <button
                onClick={() => createBackupMutation.mutate()}
                disabled={createBackupMutation.isPending}
                className="mb-4 px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
              >
                {createBackupMutation.isPending
                  ? t("common.loading")
                  : t("settings.createBackup")}
              </button>

              {/* Backup list */}
              {backups && backups.length > 0 ? (
                <div className="overflow-x-auto mb-4">
                  <table className="w-full text-sm">
                    <thead className="bg-gray-50 text-gray-600">
                      <tr>
                        <th className="px-3 py-2 text-left">{t("settings.filename")}</th>
                        <th className="px-3 py-2 text-left">{t("settings.size")}</th>
                        <th className="px-3 py-2 text-center"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {backups.map((b) => (
                        <tr key={b.filename} className="hover:bg-gray-50">
                          <td className="px-3 py-2 text-xs font-mono">{b.filename}</td>
                          <td className="px-3 py-2 text-xs text-gray-500">
                            {fmtBytes(b.size_bytes)}
                          </td>
                          <td className="px-3 py-2 text-center">
                            <button
                              onClick={() => handleDownload(b.filename)}
                              className="text-primary-600 hover:text-primary-800"
                            >
                              <Download className="h-4 w-4" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mb-4 text-sm text-gray-400">{t("settings.noBackups")}</p>
              )}

              {/* Schedule */}
              <div className="border-t border-gray-200 pt-4">
                <h5 className="text-sm font-medium text-gray-700 mb-3">
                  {t("settings.backupSchedule")}
                </h5>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-2 text-sm text-gray-600">
                    <input
                      type="checkbox"
                      checked={schedData.enabled}
                      onChange={(e) =>
                        setSchedForm({ ...schedData, enabled: e.target.checked })
                      }
                      className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                    />
                    {t("settings.scheduleEnabled")}
                  </label>
                  <select
                    value={schedData.interval}
                    onChange={(e) =>
                      setSchedForm({
                        ...schedData,
                        interval: e.target.value as "daily" | "weekly",
                      })
                    }
                    className="px-2 py-1 border rounded text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
                  >
                    <option value="daily">{t("settings.daily")}</option>
                    <option value="weekly">{t("settings.weekly")}</option>
                  </select>
                  <TimeInput
                    value={schedData.time}
                    onChange={(v) => setSchedForm({ ...schedData, time: v })}
                  />
                  <button
                    onClick={() => schedMutation.mutate(schedData)}
                    disabled={schedMutation.isPending}
                    className="px-3 py-1 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
                  >
                    {t("common.save")}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </CollapsibleSection>
      )}

      {isAdmin && activeTab === "infra" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="space-y-6">
          {/* MQTT Broker */}
          <CollapsibleSection title={t("settings.mqtt")} icon={Radio} id="mqtt" forceOpen={hash === "mqtt"}>
            <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <TipLabel text={t("settings.mqttHost")} tip={t("settings.tips.mqttHost")} className={labelCls} />
                  <input
                    type="text"
                    value={mqttData.host}
                    onChange={(e) => setMqttForm({ ...mqttData, host: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <TipLabel text={t("settings.mqttPort")} tip={t("settings.tips.mqttPort")} className={labelCls} />
                  <input
                    type="text"
                    value={mqttData.port}
                    onChange={(e) => setMqttForm({ ...mqttData, port: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <TipLabel text={t("settings.mqttUser")} tip={t("settings.tips.mqttUser")} className={labelCls} />
                  <input
                    type="text"
                    value={mqttData.user}
                    onChange={(e) => setMqttForm({ ...mqttData, user: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <TipLabel text={t("settings.mqttPass")} tip={t("settings.tips.mqttPass")} className={labelCls} />
                  <input
                    type="password"
                    value={mqttData.password}
                    onChange={(e) => setMqttForm({ ...mqttData, password: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div className="sm:col-span-2">
                  <TipLabel text={t("settings.mqttTopicPrefix")} tip={t("settings.tips.mqttTopicPrefix")} className={labelCls} />
                  <input
                    type="text"
                    value={systemData.mqtt_topic_prefix}
                    onChange={(e) => setSystemForm({ ...systemData, mqtt_topic_prefix: e.target.value })}
                    className={inputCls}
                  />
                  <p className="mt-1 text-xs text-amber-600">{t("settings.mqttTopicPrefixWarning")}</p>
                </div>
              </div>
              <div className="mt-4 flex items-center gap-3">
                <button
                  onClick={() => mqttMutation.mutate(mqttData)}
                  disabled={mqttMutation.isPending}
                  className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
                >
                  {mqttMutation.isSuccess ? t("settings.saved") : t("settings.save")}
                </button>
                {mqttGatewayStatus === "reloaded" && (
                  <span className="text-xs text-emerald-600">{t("settings.mqttGatewayReloaded")}</span>
                )}
                {mqttGatewayStatus === "failed" && (
                  <span className="text-xs text-amber-600">{t("settings.mqttGatewayFailed")}</span>
                )}
              </div>
            </div>
          </CollapsibleSection>

          {/* SMS: master switch */}
          <SmsFeatureToggle />
          </div>

          {/* Device Gateway */}
          <CollapsibleSection title={t("settings.gateway")} icon={Wrench} id="gateway" forceOpen={hash === "gateway"}>
            <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              <div className="space-y-4">
                <div>
                  <TipLabel text={t("settings.gatewayUrl")} tip={t("settings.tips.gatewayUrl")} className={labelCls} />
                  <input
                    type="text"
                    value={systemData.device_gateway_url}
                    onChange={(e) => setSystemForm({ ...systemData, device_gateway_url: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <TipLabel text={t("settings.logLevel")} tip={t("settings.tips.logLevel")} className={labelCls} />
                  <select
                    value={systemData.log_level}
                    onChange={(e) => setSystemForm({ ...systemData, log_level: e.target.value })}
                    className={inputCls}
                  >
                    <option value="DEBUG">DEBUG</option>
                    <option value="INFO">INFO</option>
                    <option value="WARNING">WARNING</option>
                    <option value="ERROR">ERROR</option>
                  </select>
                </div>
                <div>
                  <TipLabel text={t("settings.gatewayTimeout")} tip={t("settings.tips.gatewayTimeout")} className={labelCls} />
                  <input
                    type="number"
                    value={systemData.gateway_timeout_seconds}
                    onChange={(e) => setSystemForm({ ...systemData, gateway_timeout_seconds: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <TipLabel text={t("settings.ackTimeout")} tip={t("settings.tips.ackTimeout")} className={labelCls} />
                  <input
                    type="number"
                    value={systemData.ack_timeout_seconds}
                    onChange={(e) => setSystemForm({ ...systemData, ack_timeout_seconds: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <TipLabel text={t("settings.heartbeatTimeout")} tip={t("settings.tips.heartbeatTimeout")} className={labelCls} />
                  <input
                    type="number"
                    value={systemData.heartbeat_timeout_seconds}
                    onChange={(e) => setSystemForm({ ...systemData, heartbeat_timeout_seconds: e.target.value })}
                    className={inputCls}
                  />
                </div>
                <div>
                  <TipLabel text={t("settings.frontendPollSeconds")} tip={t("settings.tips.frontendPollSeconds")} className={labelCls} />
                  <input
                    type="number"
                    value={systemData.frontend_poll_seconds}
                    onChange={(e) => setSystemForm({ ...systemData, frontend_poll_seconds: e.target.value })}
                    className={inputCls}
                  />
                </div>
              </div>
              <div className="mt-4 flex items-center gap-3">
                <button
                  onClick={() => systemMutation.mutate(systemData)}
                  disabled={systemMutation.isPending}
                  className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50 transition-colors"
                >
                  {systemMutation.isSuccess ? t("settings.saved") : t("settings.save")}
                </button>
                <span className="text-xs text-gray-400">{t("settings.restartRequired")}</span>
              </div>
            </div>
          </CollapsibleSection>
        </div>
      )}
    </div>
  );
}
