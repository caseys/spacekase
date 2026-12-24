import { powerOf } from "../vessel/power";
import type { PartDef } from "../vessel/catalog";
import { WORLDS, TELLUS, bodyPos, starOf, type Body } from "./bodies";
import { Quat, Vec3, add, cross, dot, len, qRotate, scale, sub } from "./vec";
import { poleOf } from "./pole";

/**
 * What a part can point at, and how it turns to do it. Nothing is remembered: where a piece stands follows from the
 * ship's place, attitude and the time, so it is the same for everyone who sees the ship, whether it is flown, left to
 * itself or looked back at. It runs on every thread.
 */

/** Where a ship is. r and v: about its body, not turning with it. */
export interface Where {
  body: Body;
  r: Vec3;
  v: Vec3;
  t: number;
  /** What the player has targeted, root frame (the star's), where that is known. */ target?: Vec3 | null;
}
/** The way to something, any length, in the same axes as r; null when there is no such thing now. Only from what it is given: no clock, no chance. */
export type Aim = (w: Where) => Vec3 | null;

const to =
  (b: Body): Aim =>
  (w) =>
    w.body === b
      ? scale(w.r, -1)
      : sub(sub(bodyPos(b, w.t), bodyPos(w.body, w.t)), w.r);
const back =
  (a: Aim): Aim =>
  (w) => {
    const d = a(w);
    return d && scale(d, -1);
  };
const normal: Aim = (w) => cross(w.r, w.v);
const down: Aim = (w) => scale(w.r, -1);
const prograde: Aim = (w) => w.v;

/** Everything there is to point at, by name: the game's, and plugins' as <plugin>.<name>. */
const AIMS = new Map<string, Aim>(
  Object.entries({
    sun: (w) => to(starOf(w.body))(w),
    home: to(TELLUS),
    body: down,
    up: (w) => w.r,
    north: (w) => poleOf(w.body),
    target: (w) =>
      w.target ? sub(sub(w.target, bodyPos(w.body, w.t)), w.r) : null,
    prograde,
    retrograde: back(prograde),
    normal,
    antinormal: back(normal),
  } satisfies Record<string, Aim>),
);
export const aimNames = () => [...AIMS.keys()];
export const hasAim = (name: string) => AIMS.has(name);
const broken = new Set<string>();
/** What a plugin's aim is told. Only what the sim knows too, so that power and picture agree. */
export interface AimFrom {
  body: Pick<Body, "id" | "name" | "radius" | "mu">;
  r: Vec3;
  v: Vec3;
  t: number;
}
export type PluginAim = (w: AimFrom) => Vec3 | null;
/** It gets copies: the ship's own numbers are not a plugin's to change. */
export const addAim = (plugin: string, name: string, aim: PluginAim) => {
  AIMS.set(
    `${plugin}.${name}`,
    ({ body: { id, name: called, radius, mu }, r, v, t }) =>
      aim({ body: { id, name: called, radius, mu }, r: [...r], v: [...v], t }),
  );
};
/** The way to it from a ship, any length. */
function aimRaw(name: string, w: Where): Vec3 | null {
  if (broken.has(name)) return null;
  try {
    return AIMS.get(name)?.(w) ?? null;
  } catch (e) {
    broken.add(name);
    console.error(`Pointing at "${name}" failed, and is off`, e);
    return null;
  }
}
/** The way to it from a ship, unit length. */
export function aimAt(name: string, w: Where): Vec3 | null {
  const d = aimRaw(name, w);
  const n = d ? len(d) : 0;
  return d && n > 1e-9 && Number.isFinite(n) ? scale(d, 1 / n) : null;
}

/** Where something is, as a module is told: its way in the ship's (or the part's) axes, how far, and whether the line to it is clear of planets. */
export interface Sight {
  dir: Vec3;
  distance: number | null;
  seen: boolean;
}
/** Things with a place, which have a distance (to their middle). The rest are only directions, or a plugin's own. */
const PLACES = new Set(["sun", "home", "body", "target"]);
const ALIAS: Record<string, string> = { velocity: "prograde" };
/** Is no planet in the way from the ship to d? A body aimed at itself doesn't count, and low ground is below its usual radius. */
function clear(w: Where, d: Vec3): boolean {
  const from = add(bodyPos(w.body, w.t), w.r);
  const end = add(from, d);
  const line = sub(end, from);
  const L = dot(line, line);
  return WORLDS.every((b) => {
    const c = bodyPos(b, w.t);
    if (len(sub(c, end)) < b.radius * 0.5) return true;
    const k = L > 0 ? Math.max(0, Math.min(1, dot(sub(c, from), line) / L)) : 0;
    return (
      len(sub(c, add(from, scale(line, k)))) >=
      Math.min(b.radius, len(sub(from, c)), len(sub(end, c))) * 0.999
    );
  });
}
/** What to ask a module's env: the sight of a named thing from a ship, in its axes, each worked out once. null: there is no such thing now. */
export function sightFrom(w: Where, q: Quat): (name: string) => Sight | null {
  const un: Quat = [-q[0], -q[1], -q[2], q[3]];
  const seen = new Map<string, Sight | null>();
  return (given) => {
    const name = ALIAS[given] ?? given;
    let s = seen.get(name);
    if (s === undefined) {
      const raw = aimRaw(name, w);
      const n = raw ? len(raw) : 0;
      s =
        raw && n > 1e-9 && Number.isFinite(n)
          ? {
              dir: qRotate(un, scale(raw, 1 / n)),
              distance: PLACES.has(name) ? n : null,
              seen: PLACES.has(name) ? clear(w, raw) : true,
            }
          : null;
      seen.set(name, s);
    }
    return s && { ...s, dir: [...s.dir] };
  };
}

/** A piece that turns about one axis, to face something as nearly as that lets it. axis and face: unit length, as it rests. range: degrees. */
export interface Turn {
  axis: Vec3;
  face: Vec3;
  at: string;
  range?: [number, number];
}
const about = (v: Vec3, k: Vec3, a: number): Vec3 => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  const d = dot(k, v) * (1 - c);
  const x = cross(k, v);
  return [
    v[0] * c + x[0] * s + k[0] * d,
    v[1] * c + x[1] * s + k[1] * d,
    v[2] * c + x[2] * s + k[2] * d,
  ];
};
/**
 * How far each turns, radians, each carried by the one before it. look: the way to something, in the axes they are given in.
 * into: that direction as the last of them sees it, as if it had not turned.
 */
export function solve(
  turns: readonly Turn[],
  look: (at: string) => Vec3 | null,
): { angles: number[]; into(d: Vec3): Vec3 } {
  const angles: number[] = [];
  const into = (d: Vec3) =>
    angles.reduce((v, a, i) => about(v, turns[i].axis, -a), d);
  for (const { axis, face, at, range } of turns) {
    const way = look(at);
    const d = way && into(way);
    let a = 0;
    if (d) {
      const flat = (v: Vec3) => sub(v, scale(axis, dot(axis, v)));
      const f = flat(face);
      const g = flat(d);
      if (len(f) > 1e-3 && len(g) > 1e-3)
        a = Math.atan2(dot(axis, cross(f, g)), dot(f, g)); // straight along its axis: no way is better
    }
    if (range) {
      const [lo, hi] = range.map((x) => (x * Math.PI) / 180);
      const full = 2 * Math.PI;
      const mid = (lo + hi) / 2;
      a = Math.max(lo, Math.min(hi, a - full * Math.round((a - mid) / full)));
    }
    angles.push(a);
  }
  return { angles, into };
}

/** Solar cells that face one way: W square on to the sun. In the ship's axes. */
export interface Panel {
  make: number;
  face: Vec3;
  turns?: Turn[];
}
/** The ways to things from a ship, in its own axes; each is worked out once. */
export function lookFrom(w: Where, q: Quat): (at: string) => Vec3 | null {
  const un: Quat = [-q[0], -q[1], -q[2], q[3]];
  const seen = new Map<string, Vec3 | null>();
  return (at) => {
    let d = seen.get(at);
    if (d === undefined) {
      const way = aimAt(at, w);
      seen.set(at, (d = way && qRotate(un, way)));
    }
    return d;
  };
}
/** How squarely it faces the sun, 0..1. */
export function facing(
  p: Pick<Panel, "face" | "turns">,
  look: (at: string) => Vec3 | null,
): number {
  const sun = look("sun");
  return sun
    ? Math.max(0, dot(p.face, solve(p.turns ?? [], look).into(sun)))
    : 0;
}

/** Add a part's cells to a ship's; those that stand and turn alike go together, so a ship of many panels keeps few. */
export function addPanel(
  to: Panel[],
  d: PartDef,
  make: number,
  turned: (v: Vec3) => Vec3,
) {
  const ax = (v: Vec3) =>
    turned(v).map((x) => Math.round(x * 1e3) / 1e3 + 0) as Vec3;
  const p: Panel = {
    make,
    face: ax(powerOf(d)!.face!),
    ...(d.point
      ? {
          turns: d.point.map(({ axis, face, at, range }) => ({
            axis: ax(axis),
            face: ax(face),
            at,
            ...(range ? { range } : {}),
          })),
        }
      : {}),
  };
  const key = JSON.stringify([p.face, p.turns]);
  const same = to.find((x) => JSON.stringify([x.face, x.turns]) === key);
  if (same) same.make += make;
  else to.push(p);
}
