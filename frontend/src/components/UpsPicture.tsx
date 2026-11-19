/** Schematic UPS case by shape (no photos yet): a tower or a small desktop tower, light and dark themes. */
export default function UpsPicture({ shape, state }: { shape: string; state: "mains" | "battery" | "offline" }) {
  const small = shape === "tower_small";
  const led = state === "mains" ? "#22c55e" : state === "battery" ? "#f59e0b" : "#9ca3af";
  const w = small ? 56 : 64;
  const h = small ? 70 : 96;
  const x = (80 - w) / 2;
  const y = 100 - h - 4;
  return (
    <svg viewBox="0 0 80 100" className="h-24 w-20 shrink-0" aria-hidden>
      <rect x={x} y={y} width={w} height={h} rx={6} className="fill-gray-700 dark:fill-slate-600" />
      <rect x={x + 6} y={y + 8} width={w - 12} height={small ? 18 : 26} rx={3} className="fill-gray-900 dark:fill-slate-800" />
      <circle cx={x + w - 14} cy={y + (small ? 17 : 21)} r={3.5} fill={led} />
      <rect x={x + 10} y={y + (small ? 14 : 18)} width={w / 3} height={5} rx={1} className="fill-gray-600 dark:fill-slate-500" />
      {[0, 1, 2].map((i) => (
        <rect key={i} x={x + 8} y={y + (small ? 36 : 46) + i * 8} width={w - 16} height={3} rx={1.5}
          className="fill-gray-600 dark:fill-slate-500" />
      ))}
      <rect x={x + 4} y={y + h - 4} width={w - 8} height={4} rx={1} className="fill-gray-800 dark:fill-slate-700" />
    </svg>
  );
}
