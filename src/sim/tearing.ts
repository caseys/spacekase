import { canBreak } from "../vessel/breaking";
import { gLimit, partDef, tempLimit } from "../vessel/catalog";
import type { Compiled } from "../vessel/craft";
import type { Surface } from "./aero";
import type { SimEvent } from "./protocol";
import { comesOff, hanging, joint } from "./knock";
import { damageOf } from "./damage";
import { len, sub, type Vec3 } from "./vec";

const GENTLY = "Turn gently while the air is thick";
/** What goes: the parts that come off, what the page is told, and the words for it (given the parts' names). */
export interface Give {
  torn: number[];
  event: SimEvent;
  text: (names: string[]) => string;
}

/**
 * What gives way first when the air is too much for a ship: the wing or fin that stands out farthest, then, with none
 * left, the joint nearest the middle of the ship, where the side load bends it most. Nothing (null): there is nothing
 * left to give, or the break would be where somebody hangs on or the ship is held to another.
 */
export function whatGivesWay(
  def: Compiled,
  fins: readonly Surface[],
  com: Vec3,
  why: string,
  fitted: (i: number) => boolean,
  docked: boolean,
  seats: readonly number[],
): Give | null {
  let part = -1;
  let most = 0;
  for (const f of fins) {
    const score = f.body || !fitted(f.i) ? 0 : len(sub(f.pos, com)) * f.area;
    if (score > most) {
      most = score;
      part = f.i;
    }
  }
  if (part >= 0)
    return {
      torn: [...hanging(def, part)],
      event: { type: "tornOff", parts: [...hanging(def, part)] },
      text: (names) => `${names.join(", ")} torn off, ${why}. ${GENTLY}`,
    };
  // Where it can break: the joints where nobody hangs on (nor, docked, anywhere). A capsule's neck gives sooner than the
  // stack, being a narrow join under a heavy end; else the joint nearest the middle, where the side load bends most.
  let cut = -1;
  let near = Infinity;
  if (!docked)
    def.parts.forEach((p, k) => {
      if (!fitted(k) || joint(def, k, fitted) !== k) return;
      if (divides(def, k, seats)) return;
      const neck = partDef(p.def).kind === "pod";
      const d = Math.abs(p.pos[1] - com[1]) * (neck ? 0.5 : 1);
      if (d < near) {
        near = d;
        cut = k;
      }
    });
  return cut < 0
    ? null
    : {
        torn: [],
        event: { type: "split", part: cut },
        text: () => `Broke apart, ${why}. ${GENTLY}`,
      };
}

/** A break at joint k would leave some of the crew on each side of it. */
function divides(def: Compiled, k: number, seats: readonly number[]) {
  const under = hanging(def, k);
  const n = seats.filter((x) => under.has(x)).length;
  return n > 0 && n < seats.length;
}

/**
 * How part i gives way under g: off with all that hangs on it if it sits on the side or at an end, else the ship in two
 * at the joint by it. Null: it can't (nothing to break at, or it would throw the crew out or between them).
 */
export function gGives(
  def: Compiled,
  i: number,
  fitted: (i: number) => boolean,
  docked: boolean,
  seats: readonly number[],
): Give | null {
  const p = def.parts[i];
  const why = "too many g";
  if (
    (p.on ?? -1) >= 0 &&
    (Math.hypot(p.pos[0], p.pos[2]) > 0.1 || comesOff(def, i, fitted))
  ) {
    const off = [...hanging(def, i)];
    if (!seats.some((x) => off.includes(x)))
      return {
        torn: off,
        event: { type: "tornOff", parts: off },
        text: (names) => `${names.join(", ")} torn off: ${why}`,
      };
  }
  const k = docked ? -1 : joint(def, i, fitted);
  return k < 0 || divides(def, k, seats)
    ? null
    : {
        torn: [],
        event: { type: "split", part: k },
        text: () => `Broke apart: ${why}`,
      };
}

/** "40° off the airflow at 30.2 kPa": q Pa of dynamic pressure, c the cosine of the angle. */
export const offAirflow = (q: number, c: number) =>
  `${((Math.acos(Math.min(1, Math.abs(c))) * 180) / Math.PI).toFixed(0)}° off the airflow at ${(q / 1000).toFixed(1)} kPa`;

/** How much of its limit the skin of the end can reach before a part that sticks out there is at its own: they heat faster. */
const EXPOSED = [0, 0.98, 0.86, 0.78, 0.7];
/**
 * The part to burn off an end whose skin is at temp K, its own limit being face K. Each part has a limit of its own (its
 * `maxTemp`, else by kind), reached sooner the more it sticks out, so they go in the order they fail: antennas, lights and
 * the like, then power, then wings and fins, and the parachute last, when the end itself is failing. The one nearest that
 * end of its kind goes first. Capsules and shields never. -1: nothing is hot enough, or nothing is left.
 */
export function whatBurns(
  def: Compiled,
  fins: readonly Surface[],
  end: "top" | "bottom",
  temp: number,
  face: number,
  fitted: (i: number) => boolean,
): number {
  const sign = end === "top" ? 1 : -1;
  const wing = new Set(fins.map((f) => f.i));
  const mid =
    def.parts.reduce((a, p) => a + p.pos[1], 0) / Math.max(1, def.parts.length);
  let best = -1;
  let rank = -Infinity;
  def.parts.forEach((p, k) => {
    const d = partDef(p.def);
    if (!fitted(k) || d.kind === "shield" || d.kind === "pod") return;
    if (sign * (p.pos[1] - mid) < 0) return; // (the other end is not in the flow)
    const hot =
      d.kind === "chute"
        ? 1
        : wing.has(k)
          ? 2
          : d.power?.source === "sun"
            ? 3
            : canBreak(d)
              ? 4
              : 0;
    if (!hot) return;
    const own = hot === 1 ? face : tempLimit(d, end) * EXPOSED[hot];
    if (damageOf({ kind: "heat", temp, limit: own }).level < 3) return;
    const r = hot * 1000 + sign * p.pos[1];
    if (r > rank) {
      rank = r;
      best = k;
    }
  });
  return best;
}

/** (A wing of more than 2 m² is built to carry the ship and has half as much again.) Arm over the root of its area at which a wing or fin goes while the hull is at its limit: a usual one (ratio 1.4) goes at three quarters of it. */
const FIN_REF = 1.05;
/**
 * Each wing and fin has a limit of its own: the air's side load, as the hull feels it, times how much the part sticks
 * out (its arm from the centre of mass over the root of its area: long and slim breaks sooner). A big fin far out goes before the hull does; a small one near it, after.
 * Each is given a second over its limit before it goes, and the next one a second after that.
 */
export class FinLoads {
  private over = new Map<number, number>();
  private last = -Infinity;
  /** The part to tear off now, or -1. stress: the hull's (1 is its limit); t: sim time. */
  step(
    h: number,
    t: number,
    stress: number,
    fins: readonly Surface[],
    com: Vec3,
    fitted: (i: number) => boolean,
  ): number {
    let go = -1;
    for (const f of fins) {
      if (f.body || !fitted(f.i)) continue;
      const load =
        (stress * len(sub(f.pos, com))) /
        Math.sqrt(Math.max(0.05, f.area)) /
        (FIN_REF * (f.area > 2 ? 1.5 : 1));
      const wrecked = damageOf({ kind: "air", load }).level === 3;
      const s = wrecked ? (this.over.get(f.i) ?? 0) + h : 0;
      this.over.set(f.i, s);
      if (s > 1 && (go < 0 || wrecked)) go = f.i;
    }
    if (go < 0 || t - this.last < 1) return -1;
    this.last = t;
    this.over.delete(go);
    return go;
  }
  clear() {
    this.over.clear();
  }
}
/** Share of its g limit at which a part is warned of and rattles. */
const G_NEAR = 0.8;
/**
 * The g on the ship against what each part takes (catalog.ts gLimit). One held over its limit for a second goes (a third
 * of that at half as much again), and the next a second after. Only parts that can give way count.
 */
export class GLoads {
  /** The worst share of a limit now, from G_NEAR up (below it: 0), and whose. */
  strain = 0;
  worst = -1;
  private over = new Map<number, number>();
  private last = -Infinity;
  /** The parts due to go now, the weakest first. t: sim time. */
  step(
    h: number,
    t: number,
    g: number,
    def: Compiled,
    can: (i: number) => boolean,
  ): number[] {
    const held = new Map<number, number>();
    const due: number[] = [];
    this.strain = 0;
    this.worst = -1;
    def.parts.forEach((p, i) => {
      const limit = gLimit(partDef(p.def));
      if (g < G_NEAR * limit || !can(i)) return;
      if (g / limit > this.strain) {
        this.strain = g / limit;
        this.worst = i;
      }
      const { level } = damageOf({ kind: "g", g, limit });
      if (level < 2) return;
      const s = (this.over.get(i) ?? 0) + (level === 3 ? 3 * h : h);
      held.set(i, s);
      if (s > 1) due.push(i);
    });
    this.over = held;
    if (!due.length || (t - this.last < 1 && t >= this.last)) return [];
    this.last = t;
    const weak = (i: number) => gLimit(partDef(def.parts[i].def));
    return due.sort((a, b) => weak(a) - weak(b));
  }
}
