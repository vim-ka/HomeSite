import { useTranslation } from "react-i18next";
import { CHANGELOG } from "@/changelog";

const day = (iso: string) => new Date(iso).toLocaleDateString("ru-RU", { day: "numeric", month: "long", year: "numeric" });

export default function VersionCard() {
  const { t } = useTranslation();
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
      <h3 className="text-lg font-semibold text-gray-700 dark:text-gray-200 mb-3">{t("about.version")}</h3>
      <p className="text-2xl font-bold text-primary-700 dark:text-primary-400">{__BUILD__.version}</p>
      {__BUILD__.commit && (
        <p className="text-xs text-gray-500 dark:text-gray-400">
          код от {day(__BUILD__.date)} · <span className="font-mono">{__BUILD__.commit}</span>
        </p>
      )}
      <h4 className="mt-4 mb-2 text-sm font-semibold text-gray-700 dark:text-gray-200">Что нового</h4>
      <ol className="space-y-3 text-sm">
        {CHANGELOG.map((r) => (
          <li key={r.title}>
            <p className="font-medium text-gray-700 dark:text-gray-300">
              {r.title} <span className="text-xs font-normal text-gray-500 dark:text-gray-400">· {r.date ? day(r.date) : "в работе"}</span>
            </p>
            <ul className="mt-0.5 list-disc pl-5 text-xs text-gray-500 dark:text-gray-400">
              {r.items.map((i) => <li key={i}>{i}</li>)}
            </ul>
          </li>
        ))}
      </ol>
    </div>
  );
}
