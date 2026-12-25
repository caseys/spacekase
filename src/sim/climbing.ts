/** climbing.ts: what somebody outside can climb where there is weight: how steep, and which edges are in reach. */
import { HALF } from "./evaPose";
import { add, dot, norm, scale, len, sub, type Vec3 } from "./vec";

/** Less than this felt, m/s², is no weight: a hand holds anything. */
export const NO_WEIGHT = 1;
/** Up to 55° one walks; to 78° one climbs on hands and feet, slowly; steeper is a wall. As the up part of a normal. */
export const WALKS = Math.cos((55 * Math.PI) / 180);
export const CLIMBS = Math.cos((78 * Math.PI) / 180);
const STEEP_PACE = 1 / 3;
/** s it takes to pull oneself up onto an edge. */
export const HAUL = 0.7;
/** The hands above the feet, m. */
const HANDS = 2.2;

/** How high an edge or a ladder's foot can be and still be got up to, under g m/s² and jumping at jump m/s. */
export const reach = (g: number, jump: number) =>
  HANDS + (jump * jump) / (2 * Math.max(g, NO_WEIGHT));

/** The ground ahead, rising (or falling) so much in each metre along: how much of the walking pace is left (0: a wall). */
export function pace(rise: number) {
  if (rise > Math.sqrt(1 - CLIMBS * CLIMBS) / CLIMBS) return 0;
  const cos = 1 / Math.hypot(1, rise);
  return cos >= WALKS ? 1 : STEEP_PACE * cos;
}

/** What is asked of the world round somebody, in the planet's frame. */
export interface Probe {
  /** The top of what is under a body's middle at pf (from the planet's middle, m), and whether that is the bare ground. */
  floor(pf: Vec3): { R: number; bare: boolean };
  /** Is a standing body with its middle at pf into anything? The way out of it. */
  into(pf: Vec3): Vec3 | null;
}
/** Where one gets to. solid: it stands on the ship or a thing, not on the ground or what is level with it. */
export interface Top {
  pf: Vec3;
  solid: boolean;
}

const AHEAD = [0.4, 0.7, 1];
const STEP = 0.15;
/** A top this low is just walked onto. */
const LOW = 0.5;

/** The lowest edge in reach ahead of a body at pf facing `face`, with room on it and on the way up (null: none). */
export function edge(
  probe: Probe,
  pf: Vec3,
  face: Vec3,
  most: number,
): Top | null {
  const up = norm(pf);
  const way = norm(sub(face, scale(up, dot(face, up))));
  const feet = len(pf) - HALF;
  /** A body h above where the feet are now, m metres ahead. */
  const at = (h: number, m: number) =>
    scale(norm(add(pf, scale(way, m))), feet + h + HALF);
  let best: { top: Top; h: number } | null = null;
  for (const m of AHEAD) {
    for (let h = LOW; h <= most && (!best || h < best.h); h += STEP) {
      const to = at(h, m);
      if (probe.into(to)) continue;
      const under = probe.floor(to);
      const rest = under.R - feet;
      let top: Top | null = null;
      if (rest > h - STEP - 0.01 && rest <= h + 0.01) {
        // A hillside is no edge: the bare ground has to go on level from there.
        const on = probe.floor(at(h, m + 0.3));
        if (under.bare && Math.abs(on.R - under.R) > 0.3 / WALKS) continue;
        top = { pf: at(rest, m), solid: false };
      } else {
        const n = probe.into(at(h - STEP, m));
        if (n && dot(n, up) > WALKS) top = { pf: to, solid: true };
      }
      if (!top) continue;
      // Room to get there: straight up from where they are, and over.
      if (probe.into(at(h, 0)) || probe.into(at(h, m / 2))) break;
      best = { top, h };
    }
  }
  return best?.top ?? null;
}
