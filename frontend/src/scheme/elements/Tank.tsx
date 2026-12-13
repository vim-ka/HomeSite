import { useId } from "react";

/** Where the loading pipes meet the tank (tank's own 80×190 coordinates) and what flows in them. */
export interface CoilDef {
  /** Wall the coil's inlet and outlet go through */
  side: "left" | "right";
  inY: number; outY: number;
  supplyColor: string; returnColor: string;
  /** Loading pump runs: water moves through the coil */
  flowing: boolean;
}

const TURNS = 5;
const COIL_X0 = 14, COIL_X1 = 66;   // across the tank, clear of its rounded walls
const COIL_BOTTOM = 136;            // the TEH lives below

/**
 * The coil as a helix seen from the side and slightly above, from the inlet down to the outlet: front
 * half-turns sag, back half-turns (drawn dimmer, behind) arch up. At the sides the line is vertical, so
 * the halves join without a kink. One path in the flow direction.
 */
export function coilPath(c: Pick<CoilDef, "side" | "inY" | "outY">): { front: string; back: string; all: string } {
  const wall = c.side === "left" ? 0 : 80;
  const near = c.side === "left" ? COIL_X0 : COIL_X1;
  const top = c.inY, bottom = Math.min(c.outY, COIL_BOTTOM);
  const pitch = (bottom - top) / TURNS;
  const cx = (COIL_X0 + COIL_X1) / 2, rx = near - cx, ry = pitch * 0.35;
  const r = (v: number) => Math.round(v * 100) / 100;
  // a quarter turn of x = cx + rx·cos t, y = top + pitch·t/2π + ry·sin t as a Bézier with the exact end tangents
  const at = (t: number) => ({
    x: cx + rx * Math.cos(t), y: top + (pitch * t) / (2 * Math.PI) + ry * Math.sin(t),
    dx: -rx * Math.sin(t), dy: pitch / (2 * Math.PI) + ry * Math.cos(t),
  });
  const quarter = (n: number) => {
    const p = at((n * Math.PI) / 2), q = at(((n + 1) * Math.PI) / 2), k = Math.PI / 6;
    return ` C${r(p.x + k * p.dx)} ${r(p.y + k * p.dy)} ${r(q.x - k * q.dx)} ${r(q.y - k * q.dy)} ${r(q.x)} ${r(q.y)}`;
  };
  const start = (n: number) => { const p = at((n * Math.PI) / 2); return `M${r(p.x)} ${r(p.y)}`; };
  let all = `M${wall} ${top} H${near}`;
  const front: string[] = [], back: string[] = [];
  for (let n = 0; n < TURNS * 4; n += 4) {
    const f = quarter(n) + quarter(n + 1), b = quarter(n + 2) + quarter(n + 3);
    front.push(start(n) + f);
    back.push(start(n + 2) + b);
    all += f + b;
  }
  // the outlet below the coil (the tall layout's return is lower than the TEH top): down along the wall side
  const tail = c.outY > bottom ? ` V${c.outY}` : "";
  const exit = ` H${wall}`;
  return {
    front: `M${wall} ${top} H${near} ${front.join(" ")}`,
    back: `${back.join(" ")} M${near} ${bottom}${tail}${exit}`,
    all: all + tail + exit,
  };
}

/** DHW tank with its coil; fill 0..1 = heat level (red top / blue bottom). The TEH is its own element (Teh). */
export function Tank({ x, y, fill, coil }: { x: number; y: number; fill: number; coil?: CoilDef }) {
  const id = useId().replace(/:/g, "");
  const hot = 190 * Math.min(1, Math.max(0.1, fill));
  const path = coil && coilPath(coil);
  return (
    <g transform={`translate(${x} ${y})`}>
      <defs>
        <linearGradient id={`tank-heat-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ef4444" />
          <stop offset={hot / 190} stopColor="#f97316" />
          <stop offset="1" stopColor="#3b82f6" />
        </linearGradient>
        {coil && (
          // the coil cools down on its way: inlet in the supply colour, outlet in the return colour
          <linearGradient id={`coil-${id}`} gradientUnits="userSpaceOnUse" x1="0" y1={coil.inY} x2="0" y2={coil.outY}>
            <stop offset="0" stopColor={coil.supplyColor} />
            <stop offset="1" stopColor={coil.returnColor} />
          </linearGradient>
        )}
      </defs>
      <rect width={80} height={190} rx={36} fill={`url(#tank-heat-${id})`} opacity={0.25} />
      {path && (
        <g data-part="coil" data-flowing={String(coil!.flowing)} fill="none" strokeLinecap="round">
          <path d={path.back} stroke={`url(#coil-${id})`} strokeWidth={2.5} opacity={0.45} />
          <path d={path.front} stroke={`url(#coil-${id})`} strokeWidth={3.5} />
          {coil!.flowing && (
            <path data-part="coil-flow" d={path.all} stroke="#fff" strokeOpacity={0.7} strokeWidth={1.5}
                  strokeLinecap="butt" strokeDasharray="4 14" className="scheme-flow" />
          )}
        </g>
      )}
      <rect width={80} height={190} rx={36} fill="none" stroke="var(--scheme-stroke)" strokeWidth={2} />
    </g>
  );
}
