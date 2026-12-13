import { useTranslation } from "react-i18next";
import { useSettingUpdate } from "@/hooks/useSettingUpdate";
import { useSettingsMap } from "@/hooks/useSmsEnabled";

/** Alarm limits (system settings) saved when the field loses focus. `defaults`: setting key → value while it is not set. */
export default function Thresholds({ defaults }: { defaults: Record<string, string> }) {
  const { t } = useTranslation();
  const { data: settings } = useSettingsMap();
  const { update } = useSettingUpdate(800);
  return (
    <div className="mt-6 border-t border-gray-100 pt-4">
      <p className="mb-2 text-sm font-medium text-gray-700">{t("ups.thresholds")}</p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {Object.entries(defaults).map(([key, fallback]) => {
          const value = settings?.[key] ?? fallback;
          return (
            <div key={key}>
              <label htmlFor={key} className="block text-xs text-gray-600 mb-1">{t(`ups.th.${key}`)}</label>
              <input id={key} key={value} type="number" defaultValue={value}
                className="w-full px-3 py-2 border rounded-lg text-sm focus:ring-2 focus:ring-primary-500 focus:outline-none"
                onBlur={(e) => { if (e.target.value && e.target.value !== value) update({ [key]: e.target.value }, true); }} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
