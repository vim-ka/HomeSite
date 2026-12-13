import { useTranslation } from "react-i18next";

/** Link to a board / UPS / device: the same dot and words everywhere; null — can't tell (the gateway is down). */
export default function LinkState({ online }: { online: boolean | null }) {
  const { t } = useTranslation();
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-xs text-gray-600">
      <span className={`h-2 w-2 rounded-full ${online === null ? "bg-gray-400" : online ? "bg-emerald-500" : "bg-red-500"}`} />
      {t(online === null ? "settings.boardUnknown" : online ? "settings.boardOnline" : "settings.boardOffline")}
    </span>
  );
}
