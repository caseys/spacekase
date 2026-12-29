import {
  AMBER,
  DIM,
  FOOT,
  GREEN,
  RED,
  say,
  type Readings,
  type Sheet,
} from "./cockpitPages";
import type { System } from "../sim/faults";
import { glitch, lookKey, STEADY } from "./glitch";

/** What is round the ship. */
export interface AroundNow {
  /** Pressure outside, 1 on the ground of this world; null: it has no air. */
  air: number | null;
  /** How hard the air pushes, Pa. */
  push: number;
  /** % a day, in the open; null: no counter aboard. */
  rad: number | null;
  /** % a day that gets to the crew after what shelters them (what the counter's clicks follow); null: nobody aboard. */
  cabin: number | null;
}

/** Which system's trouble shows on a row. */
const OF: Record<string, System> = {
  "G FORCE": "hull",
  HEAT: "heat",
  STRESS: "hull",
};
/** The end of the bar for the air's push: as on the flat screen's gauge. */
const PUSH = 40_000;
const share = (x: number) =>
  `${x > 0 && x < 0.095 ? (x * 100).toFixed(1) : Math.round(Math.max(0, x) * 100)}%`;

/** The ENVIRON page: what the flight does to the ship and those in it, a bar each, with the part to stay out of in red. */
export function environPage(s: Readings): Sheet {
  const a = s.around();
  // name, value, how far along its bar, and from where it is amber and red (as the warning lamps have it)
  const rows: [string, string, number, number, number][] = [
    ["G FORCE", `${s.g.toFixed(1)} g`, s.g / 10, 0.4, 0.6],
    ["HEAT", share(s.heat), s.heat, 0.4, 0.75],
    ["STRESS", share(s.stress), s.stress, 0.4, 0.7],
    ["PRESSURE", a.air === null ? "NO AIR" : share(a.air), a.air ?? 0, 2, 2],
    ["AIR DRAG", `${(a.push / 1000).toFixed(1)} kPa`, a.push / PUSH, 2, 2],
  ];
  // The crew's own, where there is a crew: what matters to them. Else what the counter finds outside.
  const rad = a.cabin ?? a.rad;
  if (rad !== null)
    rows.push([
      a.cabin !== null ? "CABIN RAD" : "RADIATION",
      `${rad < 9.95 ? rad.toFixed(1) : Math.round(rad)}%/day`,
      rad / 50,
      0.1,
      0.5,
    ]);
  const each = FOOT / rows.length;
  // The heat and load meters jolt, dim and drop out while their system fails (glitch.ts).
  const t = performance.now() / 1000;
  const looks = rows.map(([name], i) => {
    const system = OF[name];
    return system && s.faults[system]
      ? glitch(system, s.faults[system], t, i)
      : STEADY;
  });
  return {
    key: rows
      .map(([, v, n], i) => `${v} ${Math.round(n * 88)} ${lookKey(looks[i])}`)
      .join(),
    paint: (g) =>
      rows.forEach(([name, shown, n0, warn, bad], i) => {
        const l = looks[i];
        const n = l.out ? 0 : n0 + l.dx * 0.2;
        const value = l.out ? "--" : shown;
        const y = i * each;
        const color = n >= bad ? RED : n >= warn ? AMBER : GREEN;
        g.save();
        g.translate(l.dx * 10, l.dy * 5);
        g.globalAlpha = 1 - l.dim;
        say(g, name, 24, y + 38, 28, n >= bad ? RED : DIM);
        // (a long name leaves less room)
        const px = name.length > 8 ? 30 : 38;
        say(g, value, 376, y + 40, px, color, "right", 700);
        g.fillStyle = "#1d2733";
        g.fillRect(24, y + 50, 352, 16);
        if (bad < 1) {
          g.fillStyle = "#5a2a28";
          g.fillRect(24 + 352 * bad, y + 50, 352 * (1 - bad), 16);
        }
        g.fillStyle = color;
        g.fillRect(24, y + 50, 352 * Math.max(0, Math.min(1, n)), 16);
        g.restore();
      }),
  };
}
