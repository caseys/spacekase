import type { Compiled } from "../vessel/craft";
import type { Body } from "./bodies";
import { RING_UP } from "./galaxy";
import { elements } from "./kepler";
import { T_AMBIENT } from "./limits";
import type { SimEvent } from "./protocol";
import { dot, len, type Vec3 } from "./vec";

/**
 * nearHole.ts: what it is like close to a black hole. The gas that goes round it glows, so a hull gets hot, whatever it is
 * made of, and past what it stands it burns up: a shield buys some way further in. The disc lies along the Milky Way, and two
 * jets go out along its axis, the galaxy's pole. Lengths are in radii of the hole; the picture (render/blackHole.ts) has the
 * same ones.
 */
/** The disc: inside it nothing goes round for long. */
export const INNER = 3;
export const OUTER = 12;
/** How far out the jets go. */
export const JET = 62;
/** How wide a jet is, so far out along it. */
export const jetWidth = (y: number) => 0.22 + 0.052 * y;
/** % a day in the open, at r from the hole: of the gas, and of a jet. */
export function holeRates(b: Body, r: Vec3) {
  const d = len(r) / b.radius;
  const y = Math.abs(dot(r, RING_UP)) / b.radius;
  const aside = Math.sqrt(Math.max(0, d * d - y * y));
  return {
    gas: 800 * (5 / d) ** 4,
    jet:
      4000 *
      Math.exp(-((aside / jetWidth(y)) ** 2)) *
      Math.max(0, Math.min(1, 2 - (2 * y) / JET)),
  };
}
/** K of a hull that far from it, once it has taken on the glow. */
export const glowAt = (b: Body, far: number) =>
  Math.max(T_AMBIENT, 2400 * (5 / (far / b.radius)) ** 1.5);
/** From here in it is worth a word. */
const WARM = 600;

/** The ship, as much of it as the heat has to do with. */
interface Hull {
  readonly body: Body;
  readonly def: Compiled;
  readonly stageIdx: number;
  readonly r: Vec3;
  readonly v: Vec3;
  mode: string;
  tTop: number;
  tBot: number;
  warp: number;
  warpTarget: number | null;
  say(m: string): void;
  emit(e: SimEvent): void;
}
/** s: no step is longer on a way that leads into the heat, so that warp never carries a ship past it unseen. */
export function stepNear(f: Hull, dt: number): number {
  if (!f.body.hole || dt < 1) return dt;
  const { periapsis } = elements(f.r, f.v, f.body.mu);
  const far = len(f.r);
  return glowAt(f.body, periapsis) > WARM && dot(f.r, f.v) < 0
    ? Math.min(dt, Math.max(1, (0.03 * far) / len(f.v)))
    : dt;
}
/** After a step that began at `was`: the hull is as hot as the place makes it. */
export function scorch(f: Hull, was: Vec3) {
  if (!f.body.hole || f.mode === "destroyed") return;
  const T = glowAt(f.body, len(f.r));
  f.tTop = f.tBot = T; // (nothing else heats it out there)
  const top = f.def.heatTop[f.stageIdx];
  const bot = f.def.heatBot[f.stageIdx];
  if (T > Math.max(top.limit, bot.limit)) {
    f.mode = "destroyed";
    f.say(
      `Vessel destroyed: it burned up in the glow round ${f.body.name} (${Math.round(T)} K). Backspace to reset.`,
    );
    f.emit({
      type: "destroyed",
      reason: `burned up in the glow round ${f.body.name}`,
    });
  } else if (T > WARM && glowAt(f.body, len(was)) <= WARM) {
    f.warp = Math.min(f.warp, 1);
    f.warpTarget = null;
    f.say(
      `The gas round ${f.body.name} glows: the hull gets hotter from here in`,
    );
  }
}
