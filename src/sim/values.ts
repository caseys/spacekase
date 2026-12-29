/**
 * What holds now in the sim: factors, numbers, locks, wanted controls, and the air tables per body. Set from outside
 * (a mod, the page), read wherever the sim needs it. Nothing set gives exactly the game's own numbers.
 */

import type { SasMode } from "./sas";
import type { Aims } from "./steering";

/** Points by altitude (m), rising; the sim reads between them and holds the end values beyond. */
export type Table<T> = readonly (readonly [number, T])[];
export type Triple = readonly [number, number, number];

/** What the pilot's own controls are, as a mod may want them: what is set replaces the pilot's, the rest stays theirs. */
export interface Wanted {
  pitch?: number;
  yaw?: number;
  roll?: number;
  throttle?: number;
  hold?: number | null;
  sas?: SasMode;
  targetDir?: [number, number, number] | null;
  tx?: number;
  ty?: number;
  tz?: number;
}

/** One body's air: a table replaces what the game works out, a factor scales it. */
export interface AirValues {
  density?: Table<number> | number;
  sound?: Table<number> | number;
  turbulence?: Table<number> | number;
  wind?: Table<Triple>;
}
export type AirKey = "density" | "sound" | "turbulence";

const air = new Map<number, AirValues>();
const factors = new Map<string, number>();
const numbers = new Map<string, number>();
const locks = new Map<string, string>();
/** The fastest time warp a mod allows, and what is said when it holds. */
export interface WarpMost {
  most: number;
  why: string;
}
let warpLimit: WarpMost | null = null;
let wanted: Wanted | null = null;
let aims: Aims | null = null;

const keyOf = (name: string, key: string) => (key ? `${name}:${key}` : name);

/** Set what holds for a body's air; null takes a quantity back. */
export function setAir<K extends keyof AirValues>(
  body: number,
  what: K,
  is: AirValues[K] | null,
) {
  const a = air.get(body) ?? {};
  if (is === null) delete a[what];
  else a[what] = is;
  if (Object.keys(a).length) air.set(body, a);
  else air.delete(body);
}
/** Between the points of a table (held at both ends). */
function between(t: Table<number>, alt: number) {
  if (alt <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    const [h, v] = t[i];
    if (alt <= h) {
      const [h0, v0] = t[i - 1];
      return v0 + ((v - v0) * (alt - h0)) / (h - h0 || 1);
    }
  }
  return t[t.length - 1][1];
}
let ownAir = false;
/** What is worked out once for good goes by the worlds' own air: no mod's tables or factors in it. */
export function inOwnAir<T>(f: () => T): T {
  const was = ownAir;
  ownAir = true;
  try {
    return f();
  } finally {
    ownAir = was;
  }
}
/** The game's own number `own` for a body at an altitude, or what a table or factor says. */
export function airValue(
  body: number,
  what: AirKey,
  alt: number,
  own: number,
): number {
  const v = air.get(body)?.[what];
  if (v === undefined || ownAir) return own;
  if (typeof v === "number") return own * v;
  return v.length ? between(v, alt) : own;
}
/** The wind's east, north, up at an altitude, m/s; null where no table says. */
export function windValue(body: number, alt: number): Triple | null {
  const t = air.get(body)?.wind;
  if (!t?.length) return null;
  if (alt <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    const [h, w] = t[i];
    if (alt > h) continue;
    const [h0, w0] = t[i - 1];
    const k = (alt - h0) / (h - h0 || 1);
    return [
      w0[0] + (w[0] - w0[0]) * k,
      w0[1] + (w[1] - w0[1]) * k,
      w0[2] + (w[2] - w0[2]) * k,
    ];
  }
  return t[t.length - 1][1];
}

/** A factor on something the sim works out (1 when none); key narrows it to a part or kind. */
export const setFactor = (name: string, is: number | null, key = "") =>
  void (is === null
    ? factors.delete(keyOf(name, key))
    : factors.set(keyOf(name, key), is));
export const factor = (name: string, key = "") =>
  factors.get(keyOf(name, key)) ?? factors.get(name) ?? 1;

/** A number that replaces the game's own (a limit), if one is set. */
export const setNumber = (name: string, is: number | null, key = "") =>
  void (is === null
    ? numbers.delete(keyOf(name, key))
    : numbers.set(keyOf(name, key), is));
export const numberOr = (name: string, own: number, key = "") =>
  numbers.get(keyOf(name, key)) ?? numbers.get(name) ?? own;

/** A lock with its reason ("staging held: …"); null lets go. */
export const setLock = (name: string, reason: string | null) =>
  void (reason === null ? locks.delete(name) : locks.set(name, reason));
/** The reason a lock holds, or null when it is open. */
export const lockedBy = (name: string) => locks.get(name) ?? null;

export const setWarpMost = (w: WarpMost | null) => void (warpLimit = w);
export const warpMost = () => warpLimit;

/** The controls a mod wants, like the pilot's own; null gives them back. */
export const setWanted = (c: Wanted | null) => void (wanted = c);
export const wantedControls = () => wanted;
/** What a mod aims for (src/sim/steering.ts), followed every tick; null gives it back. */
export const setAims = (a: Aims | null) => void (aims = a);
export const aimsInForce = () => aims;

export type Parts = readonly { def: string }[];

const marks = new WeakMap<Parts, string>();
/** A short name for a ship's list of parts: what is said of a part by its place holds only while the list is the same. */
export function shipMark(parts: Parts) {
  let m = marks.get(parts);
  if (m === undefined) {
    let h = 0;
    for (const p of parts)
      for (let i = 0; i <= p.def.length; i++)
        h = (Math.imul(h, 31) + (p.def.charCodeAt(i) || 0)) | 0;
    marks.set(parts, (m = (h >>> 0).toString(36)));
  }
  return m;
}
/** What a save keeps is as the game has it: no mod's rates or faults in it. */
let plain = false;
export function unmodded<T>(f: () => T): T {
  plain = true;
  try {
    return f();
  } finally {
    plain = false;
  }
}

/** What a mod said of a rate under this key (power.ts, partRate), or undefined. */
export const rateSaid = (key: string) =>
  plain || !factors.size ? undefined : factors.get(`partRate:${key}`);

export type FaultKind =
  | "engine"
  | "chute"
  | "panel"
  | "generator"
  | "battery"
  | "wheel"
  | "gyro"
  | "rcs";
/** A mod's `faults`: what doesn't work of the ship with this mark, by part. */
export interface Faults {
  mark: string;
  parts: Record<number, FaultKind>;
}
let faults: Faults | null = null;
export const setFaults = (f: Faults | null) => void (faults = f);
export const faulted = (parts: Parts, i: number, kind: FaultKind) =>
  !plain && faults?.parts[i] === kind && faults.mark === shipMark(parts);

/** Back to the game's own numbers everywhere. */
export function clearValues() {
  air.clear();
  factors.clear();
  numbers.clear();
  locks.clear();
  warpLimit = null;
  faults = null;
  wanted = null;
  aims = null;
}
