/**
 * The damage a ship's parts carry: one number per part, `hurt`, from 0 (works) to 1 (doesn't), and which of its
 * capabilities are hit; the same for the airframe as a whole (part HULL). Stress peaks are turned into it a few at a time.
 *
 * Where damage is held today, and what hurt is to each. Replaces: `broken` (hurt 1, isBroken), `strength` (the airframe's
 * hurt, strengthOf). Feeds: leaks (through leaks.ts), flat tyres, spent dampers and folded legs, flame-out (used starts and
 * repriming), glitch levels, a part askew, leak spray. Leaves alone: parts torn off (`lost`), what a sea or air has eaten,
 * worn ablator, temperatures and over-limit timers, parachutes, mods' faults, pads, people.
 * Nothing calls this yet, and `broken` and `strength` are still what the game goes by.
 */
import { partDef, type PartDef } from "../vessel/catalog";
import type { Compiled } from "../vessel/craft";
import { level } from "./bodies";
import { difficulty } from "./difficulty";
import type { HurtList } from "./protocol";
import { seeded } from "./seeded";

/** Capabilities: bits of a part's mask. */
export const THRUST = 1;
export const ISP = 2;
export const GIMBAL = 4;
export const LEAK = 8;
export const BURST = 16;
export const AUTHORITY = 32;
export const LOAD = 64;

/** The airframe as a whole, where a part's number is asked for (as the engineer's "Hull" job has it). */
export const HULL = -1;

/** The most hurt the airframe's strength lets through: a part's, or the hull's, at 1. */
const WEAKENS = 0.6;
/** The least strength the airframe has (wear.ts). */
const LEAST = 0.4;

/** What of a part can be hit. */
export function capsOf(d: PartDef): number {
  let m = 0;
  if (d.engine) {
    m |= THRUST | ISP;
    if ((d.engine.gimbal ?? (d.kind === "solid" ? 0 : 5)) > 0) m |= GIMBAL;
  }
  if (d.prop > 0) m |= LEAK | BURST;
  if (d.fin) m |= d.fin.steer || d.fin.flap ? AUTHORITY | LOAD : LOAD;
  return m;
}

/**
 * A ship's. Every array is by slot: part + 1, the airframe's in 0. Slots and lists go by part index, and vessel/dock.ts
 * `renumbered` drops part −1 (HULL): whoever wires this in has to remap these at docking.
 */
export interface PartHurt {
  hurt: Float64Array;
  mask: Uint16Array;
  /** What use has added up to since it was last mended (worsen). */
  dose: Float64Array;
  can: Uint16Array;
  /** Peaks that wait to be turned into hurt (0: none), and the slots that have one, in the order they came: a ring. */
  due: Float64Array;
  ring: Int16Array;
  head: number;
  waiting: number;
  /** listHurt()'s own: the list as last made, and whether it still holds. */
  list: HurtList | undefined;
  stale: boolean;
}

export function hurtOf(def: Compiled): PartHurt {
  const n = def.parts.length + 1;
  const can = new Uint16Array(n);
  can[0] = LOAD;
  def.parts.forEach((p, i) => (can[i + 1] = capsOf(partDef(p.def))));
  return {
    hurt: new Float64Array(n),
    mask: new Uint16Array(n),
    dose: new Float64Array(n),
    can,
    due: new Float64Array(n),
    ring: new Int16Array(n),
    head: 0,
    waiting: 0,
    list: undefined,
    stale: false,
  };
}

/**
 * The hurt that one event does, from the most a part held in it as a share of what it takes (stress.ts, peakOf). Up to 1:
 * none. Past that it starts at 0.1, and goes in a straight line to 0.5 at bends² and from there towards 1 at folds²
 * (difficulty().steps); on Easy, half of that. At folds² and past it: 1, on every level.
 */
export function hurtFrom(peak: number): number {
  if (!(peak > 1)) return 0;
  const { bends, folds } = difficulty().steps;
  const b = bends * bends;
  const f = folds * folds;
  if (peak >= f) return 1;
  const h =
    peak <= b
      ? 0.1 + (0.4 * (peak - 1)) / (b - 1)
      : 0.5 + (0.5 * (peak - b)) / (f - b);
  return level === "easy" ? h / 2 : h;
}

/** From this much on, what comes of combining is 1. */
const GONE = 0.95;

/** Hurt that was there, and more that comes. */
export function combine(h: number, more: number) {
  const both = 1 - (1 - h) * (1 - more);
  return both >= GONE ? 1 : both;
}

/** `more` hurt to a part, or to HULL. */
export function addHurt(s: PartHurt, part: number, more: number) {
  const k = part + 1;
  if (!(more > 0) || !(k >= 0 && k < s.hurt.length)) return;
  s.hurt[k] = combine(s.hurt[k], Math.min(1, more));
  s.mask[k] |= s.can[k];
  s.stale = true;
}

/**
 * A part is done with an event, at this peak: to be turned into hurt later. The ring has a place for every part and no
 * part is in it twice, so it can't overflow; a part that is still waiting keeps the worse of its two peaks.
 */
export function queueHurt(s: PartHurt, part: number, peak: number) {
  const k = part + 1;
  if (!(peak > 1) || !(k >= 0 && k < s.due.length)) return;
  if (!s.due[k]) s.ring[(s.head + s.waiting++) % s.ring.length] = k;
  if (peak > s.due[k]) s.due[k] = peak;
}

/** Up to `max` of the peaks that wait, into hurt. How many. */
export function drain(s: PartHurt, max = 4): number {
  let n = 0;
  for (; n < max && s.waiting; n++) {
    const k = s.ring[s.head];
    s.head = (s.head + 1) % s.ring.length;
    s.waiting--;
    addHurt(s, k - 1, hurtFrom(s.due[k]));
    s.due[k] = 0;
  }
  return n;
}

/** What is hurt, as the snapshot and the save have it (undefined: nothing). The same list until something changes. */
export function listHurt(s: PartHurt): HurtList | undefined {
  if (!s.stale) return s.list;
  const out: HurtList = [];
  for (let k = 0; k < s.hurt.length; k++)
    if (s.dose[k]) out.push([k - 1, s.hurt[k], s.mask[k], s.dose[k]]);
    else if (s.hurt[k]) out.push([k - 1, s.hurt[k], s.mask[k]]);
  s.stale = false;
  return (s.list = out.length ? out : undefined);
}

/** What of a FlightSave says how hurt a ship is. hurtDue: the peaks that waited, [part, peak], next first. */
interface Saved {
  hurt?: HurtList;
  hurtDue?: [part: number, peak: number][];
  broken?: number[];
  strength?: number;
}

/**
 * For a save: the list, and the peaks that still wait, as they are. None is taken in early, since two peaks of a part
 * that wait count as the worse one only: saving changes nothing, and a ship put back goes on the same.
 */
export function saveHurt(s: PartHurt): Pick<Saved, "hurt" | "hurtDue"> {
  const due: NonNullable<Saved["hurtDue"]> = [];
  for (let n = 0; n < s.waiting; n++) {
    const k = s.ring[(s.head + n) % s.ring.length];
    due.push([k - 1, s.due[k]]);
  }
  const hurt = listHurt(s);
  return { ...(hurt && { hurt }), ...(due.length && { hurtDue: due }) };
}

/**
 * A save as hurt, and the patch on its airframe (1: none), which is kept apart from hurt (strengthOf). With no list (a
 * save from before there was hurt): a broken part is at 1, and strength under 1 is the airframe's hurt. A broken part
 * is at 1 with a list too.
 */
export function oldHurt(saved: Saved): { list: HurtList; patch: number } {
  const strength = saved.strength ?? 1;
  const list: HurtList = (saved.hurt ?? []).map((e) => [...e]);
  if (!saved.hurt && strength < 1)
    list.push([HULL, Math.min(1, (1 - strength) / WEAKENS), LOAD]);
  for (const i of saved.broken ?? []) {
    const e = list.find((e) => e[0] === i);
    if (e) e[1] = 1;
    else list.push([i, 1, 0]);
  }
  const hull = list.find((e) => e[0] === HULL)?.[1] ?? 0;
  // (with a list, strength is what strengthOf() made of the two)
  const patch = saved.hurt && hull ? strength + WEAKENS * hull : strength;
  return { list, patch: Math.max(1, patch) };
}

/** A ship as a save has it. Parts that the ship no longer has are left out. The patch on its airframe. */
export function restoreHurt(s: PartHurt, saved: Saved): number {
  for (const a of [s.hurt, s.mask, s.dose, s.due]) a.fill(0);
  s.head = s.waiting = 0;
  const { list, patch } = oldHurt(saved);
  for (const [part, hurt, mask, dose] of list) {
    const k = part + 1;
    if (!(k >= 0 && k < s.hurt.length)) continue;
    s.hurt[k] = Math.max(0, Math.min(1, hurt));
    s.mask[k] = mask || (s.hurt[k] ? s.can[k] : 0);
    s.dose[k] = dose ?? 0;
  }
  for (const [part, peak] of saved.hurtDue ?? []) queueHurt(s, part, peak);
  s.stale = true;
  return patch;
}

/** It doesn't work. */
export const isBroken = (h: number) => h === 1;

/**
 * What is left of its strength. The patch (1: none, up to 1.25) stands outside hurt, and hurt comes off the patched
 * figure, as a dent does today. Patching is the hull's hurt back at 0 with a new patch.
 */
export const strengthOf = (h: number, patch = 1) =>
  Math.max(LEAST, patch - WEAKENS * h);

/** How badly its screens glitch, 0 to 3. */
export const glitchOf = (h: number) =>
  h < 0.1 ? 0 : h <= 0.4 ? 1 : h <= 0.7 ? 2 : 3;

/** h² · use · s that it takes, on the whole, before a hurt part gets worse. A first guess, to tune by playing. */
const DOSE = 120;

/**
 * A hurt part in use for dt s of sim time, use 0..1: h² · use · dt adds to its dose, and at each threshold it gets 0.1
 * worse, which also fills the dose faster. The thresholds go by (seed, part) alone, so one long step and many short ones
 * come to the same. Hard fills twice as fast; on Easy nothing gets worse. Mending sets the dose back to 0.
 */
export function worsen(
  hurt: number,
  dose: number,
  use: number,
  dt: number,
  seed: number,
  part: number,
): { hurt: number; dose: number } {
  if (level === "easy" || !(hurt > 0 && hurt < 1 && use > 0))
    return { hurt, dose };
  let h = hurt;
  let d = dose;
  let k = 0;
  let at = 0;
  const further = () => (at += DOSE * (0.5 + seeded(seed, part, k++)()));
  do further();
  while (at <= d);
  const x = level === "hard" ? 2 * use : use;
  for (let left = dt; left > 0 && h < 1;) {
    const rate = h * h * x;
    const t = (at - d) / rate;
    if (t > left) {
      d += rate * left;
      break;
    }
    left -= t;
    d = at;
    h = h + 0.1 > 1 - 1e-9 ? 1 : h + 0.1;
    further();
  }
  return { hurt: h, dose: d };
}
