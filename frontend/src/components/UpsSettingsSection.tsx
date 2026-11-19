import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import api from "@/api/client";
import Modal from "@/components/Modal";
import { useSettingUpdate } from "@/hooks/useSettingUpdate";
import { useSettingsMap } from "@/hooks/useSmsEnabled";

export interface UpsModel { key: string; title: string; va: number | null; watts: number | null; battery: string | null; shape: string }
export interface UpsConfig {
  id: number; name: string; model: string; watts: number | null; powers: string; source: "apcupsd" | "mqtt";
  host: string | null; port: number; device: string | null; enabled: boolean; boiler_room: boolean;
}
interface CheckResult { ok: boolean; error: string | null; model: string | null; flags: string[]; fields: string[]; age_s?: number | null }

type Form = Omit<UpsConfig, "id" | "watts" | "host" | "device"> & { watts: string; host: string; device: string };

const EMPTY: Form = { name: "", model: "br1200g", watts: "", powers: "", source: "apcupsd", host: "", port: 3551,
  device: "", enabled: true, boiler_room: false };

const THRESHOLDS = ["ups_voltage_min", "ups_voltage_max", "ups_low_battery_pct", "ups_load_max_pct"] as const;
const DEFAULTS: Record<(typeof THRESHOLDS)[number], string> = {
  ups_voltage_min: "200", ups_voltage_max: "250", ups_low_battery_pct: "30", ups_load_max_pct: "90",
};

const input = "w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none";

function toForm(u: UpsConfig): Form {
  return { ...u, watts: u.watts != null ? String(u.watts) : "", host: u.host ?? "", device: u.device ?? "" };
}

function UpsModal({ open, onClose, edit, models }: { open: boolean; onClose: () => void; edit: UpsConfig | null; models: UpsModel[] }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [form, setForm] = useState<Form>(edit ? toForm(edit) : EMPTY);
  const [check, setCheck] = useState<CheckResult | null>(null);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((f) => ({ ...f, [k]: v }));

  const body = () => ({
    name: form.name.trim(), model: form.model, watts: form.model === "other" ? Number(form.watts) || null : null,
    powers: form.powers.trim(), source: form.source,
    host: form.source === "apcupsd" ? form.host.trim() : null, port: Number(form.port) || 3551,
    device: form.source === "mqtt" ? form.device.trim() : null, enabled: form.enabled, boiler_room: form.boiler_room,
  });
  const done = () => {
    queryClient.invalidateQueries({ queryKey: ["ups-list"] });
    queryClient.invalidateQueries({ queryKey: ["ups-state"] });
    onClose();
  };
  const save = useMutation({
    mutationFn: () => (edit ? api.put(`/ups/${edit.id}`, body()) : api.post("/ups", body())),
    onSuccess: done,
  });
  const remove = useMutation({ mutationFn: () => api.delete(`/ups/${edit!.id}`), onSuccess: done });
  const probe = useMutation({
    mutationFn: async () => (await api.post<CheckResult>("/ups/check", {
      source: form.source, host: form.source === "apcupsd" ? form.host.trim() : null, port: Number(form.port) || 3551,
      device: form.source === "mqtt" ? form.device.trim() : null,
    })).data,
    onSuccess: setCheck,
    onError: () => setCheck({ ok: false, error: t("ups.checkFailed"), model: null, flags: [], fields: [] }),
  });

  return (
    <Modal open={open} onClose={onClose}>
      <div role="dialog" aria-label={edit ? t("ups.edit") : t("ups.add")} className="max-h-[80vh] overflow-y-auto pr-1">
        <h3 className="mb-4 text-base font-semibold text-gray-800">{edit ? t("ups.edit") : t("ups.add")}</h3>
        <div className="space-y-3">
          <div>
            <label htmlFor="ups-name" className="block text-sm text-gray-600 mb-1">{t("ups.name")}</label>
            <input id="ups-name" className={input} value={form.name} maxLength={64} onChange={(e) => set("name", e.target.value)} />
          </div>
          <div>
            <label htmlFor="ups-model" className="block text-sm text-gray-600 mb-1">{t("ups.model")}</label>
            <select id="ups-model" className={input} value={form.model} onChange={(e) => set("model", e.target.value)}>
              {models.map((m) => <option key={m.key} value={m.key}>{m.title}</option>)}
            </select>
          </div>
          {form.model === "other" && (
            <div>
              <label htmlFor="ups-watts" className="block text-sm text-gray-600 mb-1">{t("ups.watts")}</label>
              <input id="ups-watts" type="number" min={50} max={10000} className={input} value={form.watts}
                onChange={(e) => set("watts", e.target.value)} />
            </div>
          )}
          <div>
            <label htmlFor="ups-powers" className="block text-sm text-gray-600 mb-1">{t("ups.powers")}</label>
            <input id="ups-powers" className={input} value={form.powers} maxLength={200} placeholder={t("ups.powersHint")}
              onChange={(e) => set("powers", e.target.value)} />
          </div>
          <fieldset>
            <legend className="text-sm text-gray-600 mb-1">{t("ups.source")}</legend>
            <div className="flex flex-wrap gap-4">
              {(["apcupsd", "mqtt"] as const).map((src) => (
                <label key={src} className="flex items-center gap-2 text-sm text-gray-700">
                  <input type="radio" name="ups-source" checked={form.source === src}
                    onChange={() => { set("source", src); setCheck(null); }} />
                  {t(`ups.source_${src}`)}
                </label>
              ))}
            </div>
          </fieldset>
          {form.source === "apcupsd" ? (
            <div className="grid grid-cols-[1fr_6rem] gap-2">
              <div>
                <label htmlFor="ups-host" className="block text-sm text-gray-600 mb-1">{t("ups.host")}</label>
                <input id="ups-host" className={input} value={form.host} placeholder="192.168.55.2" onChange={(e) => set("host", e.target.value)} />
              </div>
              <div>
                <label htmlFor="ups-port" className="block text-sm text-gray-600 mb-1">{t("ups.port")}</label>
                <input id="ups-port" type="number" className={input} value={form.port} onChange={(e) => set("port", Number(e.target.value))} />
              </div>
            </div>
          ) : (
            <div>
              <label htmlFor="ups-device" className="block text-sm text-gray-600 mb-1">{t("ups.device")}</label>
              <input id="ups-device" className={input} value={form.device} placeholder="ups_kotelnaya" onChange={(e) => set("device", e.target.value)} />
              <p className="mt-1 text-xs text-gray-400">{t("ups.deviceHint")}</p>
            </div>
          )}
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={form.enabled} onChange={(e) => set("enabled", e.target.checked)} /> {t("ups.enabled")}
          </label>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={form.boiler_room} onChange={(e) => set("boiler_room", e.target.checked)} /> {t("ups.boilerRoom")}
          </label>
          <div>
            <button type="button" onClick={() => probe.mutate()} disabled={probe.isPending}
              className="px-3 py-1.5 text-sm rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 disabled:opacity-50">
              {t("ups.check")}
            </button>
            {check && (
              <div className={`mt-2 rounded-lg p-2 text-xs ${check.ok ? "bg-green-50 text-green-800" : "bg-red-50 text-red-700"}`}>
                {check.ok ? (
                  <>
                    {check.model && <p>{t("ups.checkModel", { model: check.model })}</p>}
                    <p>{t("ups.checkMode", { flags: check.flags.join(" ") || "—" })}</p>
                    <p>{t("ups.checkFields", { fields: check.fields.join(", ") || "—" })}</p>
                    {check.age_s != null && <p>{t("ups.checkAge", { s: check.age_s })}</p>}
                  </>
                ) : <p>{check.error}</p>}
              </div>
            )}
          </div>
        </div>
        {save.isError && <p className="mt-3 text-xs text-red-600">{t("ups.saveFailed")}</p>}
        <div className="mt-5 flex flex-wrap justify-end gap-3">
          {edit && (
            <button type="button" onClick={() => { if (window.confirm(t("ups.deleteConfirm", { name: edit.name }))) remove.mutate(); }}
              className="mr-auto px-3 py-2 text-sm text-red-600 hover:text-red-800">{t("ups.delete")}</button>
          )}
          <button type="button" onClick={() => save.mutate()} disabled={save.isPending || !form.name.trim()}
            className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 disabled:opacity-50">
            {t("common.save")}
          </button>
          <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-gray-600 hover:text-gray-800">{t("common.cancel")}</button>
        </div>
      </div>
    </Modal>
  );
}

/** Settings → «Оборудование» → «ИБП»: the UPS list, add / edit form with a connection check, alarm thresholds. */
export default function UpsSettingsSection() {
  const { t } = useTranslation();
  const { data: models = [] } = useQuery<UpsModel[]>({ queryKey: ["ups-models"], queryFn: async () => (await api.get("/ups/models")).data });
  const { data: list = [] } = useQuery<UpsConfig[]>({ queryKey: ["ups-list"], queryFn: async () => (await api.get("/ups")).data });
  const { data: state = [] } = useQuery<{ id: number; online: boolean }[]>({
    queryKey: ["ups-state"], queryFn: async () => (await api.get("/ups/state")).data, refetchInterval: 30_000,
  });
  const { data: settings } = useSettingsMap();
  const { update } = useSettingUpdate(800);
  const [modal, setModal] = useState<{ edit: UpsConfig | null } | null>(null);
  const title = (key: string) => models.find((m) => m.key === key)?.title ?? key;
  const link = (id: number) => state.find((s) => s.id === id);

  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
      {list.length > 0 ? (
        <div className="overflow-x-auto mb-4">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="px-3 py-2 text-left">{t("ups.name")}</th>
                <th className="px-3 py-2 text-left">{t("ups.model")}</th>
                <th className="px-3 py-2 text-left">{t("ups.powers")}</th>
                <th className="px-3 py-2 text-left">{t("ups.source")}</th>
                <th className="px-3 py-2 text-left">{t("ups.link")}</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {list.map((u) => {
                const l = link(u.id);
                return (
                  <tr key={u.id} className={u.enabled ? "" : "opacity-50"}>
                    <td className="px-3 py-2 font-medium">{u.name}{u.boiler_room && <span className="ml-1 text-xs text-primary-600">· {t("ups.boilerRoomShort")}</span>}</td>
                    <td className="px-3 py-2 text-gray-600">{title(u.model)}</td>
                    <td className="px-3 py-2 text-gray-600">{u.powers || "—"}</td>
                    <td className="px-3 py-2 text-gray-600 font-mono text-xs">{u.source === "apcupsd" ? `${u.host}:${u.port}` : u.device}</td>
                    <td className="px-3 py-2">
                      {!u.enabled || !l ? <span className="text-gray-400">—</span>
                        : l.online ? <span className="text-green-700">{t("ups.online")}</span>
                        : <span className="text-red-600">{t("ups.offline")}</span>}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button onClick={() => setModal({ edit: u })} className="text-primary-600 hover:text-primary-800 text-xs">{t("ups.editShort")}</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : <p className="mb-4 text-sm text-gray-400">{t("ups.empty")}</p>}
      <button onClick={() => setModal({ edit: null })}
        className="px-4 py-2 bg-primary-600 text-white text-sm rounded-lg hover:bg-primary-700 transition-colors">
        {t("ups.add")}
      </button>

      <div className="mt-6 border-t border-gray-100 pt-4">
        <p className="mb-2 text-sm font-medium text-gray-700">{t("ups.thresholds")}</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {THRESHOLDS.map((key) => (
            <div key={key}>
              <label htmlFor={key} className="block text-xs text-gray-600 mb-1">{t(`ups.th.${key}`)}</label>
              <input id={key} type="number" className={input} defaultValue={settings?.[key] ?? DEFAULTS[key]}
                key={settings?.[key] ?? DEFAULTS[key]}
                onBlur={(e) => { if (e.target.value && e.target.value !== (settings?.[key] ?? DEFAULTS[key])) update({ [key]: e.target.value }, true); }} />
            </div>
          ))}
        </div>
      </div>

      {modal && <UpsModal open onClose={() => setModal(null)} edit={modal.edit} models={models} />}
    </div>
  );
}
