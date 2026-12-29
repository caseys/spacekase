import type { Body } from "../sim/bodies";
import {
  Vec3,
  add,
  cross,
  dot,
  len,
  norm,
  qFromBasis,
  scale,
  sub,
  type Quat,
} from "../sim/vec";
import { groundHeight } from "../terrain/height";
import { ICE_LEVEL, VOLCANOES } from "../terrain/vents";

/**
 * Landed ships of a KSP save, moved as settlements onto our ground: ships within
 * 1.5 km of each other are one settlement; it goes, layout kept, to the nearest ground that is flat enough for all of it and
 * of its kind (dry; or afloat for a ship that was splashed, if the body has a sea).
 */
export interface Lander {
  lat: number;
  lon: number;
  /** Radius of the KSP body, m. */
  radius: number;
  /** It was afloat. */
  wet: boolean;
  /** A plane (built in the SPH): it lies as a plane stands, wheels down, on a long level strip. */
  plane?: boolean;
  /** The KSP body is icy: ice ground of ours is wanted. */
  icy?: boolean;
}
/** Where one of them stands on our body. d: unit direction in the body's own frame; h: ground height there. */
export interface Spot {
  d: Vec3;
  h: number;
  /** Degrees, at the ship. */
  slope: number;
  /** How far the settlement went from where it was, m. */
  moved: number;
  /** False: nothing flat enough was found, this is the gentlest ground seen. */
  flat: boolean;
  /** Ships in its settlement. */
  size: number;
  /** A plane: lay it with lieQuat. */
  plane: boolean;
  /** Unit, along the ground: where its nose points. */
  ahead: Vec3;
  /** True: on ice ground (the body's ground is all ice) when ice was wanted; undefined: not asked, or the body's ground can't say. */
  ice?: boolean;
}

const RAD = Math.PI / 180;
const TOGETHER = 1_500;
const STEP = 20;
const MOST_SAMPLES = 450;
/** Planes: the steepest ground, degrees, and how far the level strip runs each side of the middle, m. */
const PLANE_SLOPE = 3;
const STRIP = 150;
const UP: Vec3 = [0, 1, 0];

const unit = (lat: number, lon: number): Vec3 => [
  Math.cos(lat * RAD) * Math.cos(lon * RAD),
  Math.sin(lat * RAD),
  -Math.cos(lat * RAD) * Math.sin(lon * RAD),
];
/** East and north at a direction on a sphere. */
function tangents(d: Vec3): [Vec3, Vec3] {
  const e = norm(cross(Math.abs(d[1]) > 0.999 ? [1, 0, 0] : UP, d));
  return [e, cross(d, e)];
}
/** The direction m east and m north of d, on a sphere of radius R. */
const toward = (d: Vec3, e: Vec3, n: Vec3, E: number, N: number, R: number) =>
  norm(add(d, add(scale(e, E / R), scale(n, N / R))));

/** Groups of ships (their indexes) within TOGETHER of one another, chained. */
function groups(ships: Lander[]): number[][] {
  const us = ships.map((s) => scale(unit(s.lat, s.lon), s.radius));
  const root = ships.map((_, i) => i);
  const find = (i: number): number =>
    root[i] === i ? i : (root[i] = find(root[i]));
  for (let i = 0; i < ships.length; i++)
    for (let j = 0; j < i; j++)
      if (len(sub(us[i], us[j])) < TOGETHER) root[find(i)] = find(j);
  const all = new Map<number, number[]>();
  ships.forEach((_, i) => all.set(find(i), [...(all.get(find(i)) ?? []), i]));
  return [...all.values()];
}

/** The ground's slope at d, degrees, from two steps. */
function slopeAt(B: Body, d: Vec3, h: number): number {
  const [e, n] = tangents(d);
  const f = (x: Vec3) => (groundHeight(B.id, x, B.radius) - h) / STEP;
  const a = f(toward(d, e, n, STEP, 0, B.radius));
  const b = f(toward(d, e, n, 0, STEP, B.radius));
  return Math.atan(Math.hypot(a, b)) / RAD;
}

/** Offsets (E, N) m of the ships from their middle, on the KSP body, and the middle's direction there. */
function layout(ships: Lander[], ids: number[]) {
  const R = ships[ids[0]].radius;
  const mid = norm(
    ids.reduce<Vec3>(
      (s, i) => add(s, unit(ships[i].lat, ships[i].lon)),
      [0, 0, 0],
    ),
  );
  const [e, n] = tangents(mid);
  const off = ids.map((i) => {
    const u = sub(unit(ships[i].lat, ships[i].lon), mid);
    return [dot(u, e) * R, dot(u, n) * R] as [number, number];
  });
  const [lat, lon] = [
    Math.asin(mid[1]) / RAD,
    Math.atan2(-mid[2], mid[0]) / RAD,
  ];
  return { off, lat, lon };
}

/** The spot for a settlement round d0 with these offsets: the nearest candidate on a widening spiral that passes. icy: only on ice flats. */
function search(
  B: Body,
  d0: Vec3,
  off: [number, number][],
  wet: boolean,
  plane: boolean,
  icy = false,
) {
  const LEVEL = plane ? PLANE_SLOPE : 8;
  const R = B.radius;
  const reach = Math.max(...off.map(([E, N]) => Math.hypot(E, N))) + 20;
  const [e0, n0] = tangents(d0);
  let samples = 0;
  const h = (d: Vec3) => (samples++, groundHeight(B.id, d, R));
  // Cinder's lava runs down the volcanoes' upper slopes and fills their craters: never there.
  const fire = B.terrain.recipe === "icefire";
  const hot = (d: Vec3) =>
    fire && VOLCANOES.some((v) => len(sub(d, v.at)) * R < v.foot * 0.6);
  const kind = (x: number, d: Vec3) =>
    (wet ? x <= 0 : !B.ocean || x > 0.3) &&
    (!icy || x < ICE_LEVEL + 1) &&
    !hot(d);
  let best: { d: Vec3; worst: number } | undefined;
  for (let k = 0; k < 400 && samples < MOST_SAMPLES; k++) {
    const r = k ? 60 * 1.07 ** k : 0;
    const a = k * 2.39996;
    const d = toward(d0, e0, n0, r * Math.cos(a), r * Math.sin(a), R);
    const h0 = h(d);
    if (!kind(h0, d)) continue;
    const [e, n] = tangents(d);
    const flat0 = wet ? 0 : slopeAt(B, d, h0);
    if (!wet) samples += 2;
    if (!wet && best && flat0 > LEVEL && flat0 > best.worst) continue;
    let worst = flat0;
    for (let j = 0; j < 8 && (wet || worst < LEVEL); j++) {
      const t = (j * Math.PI) / 4;
      const at = toward(d, e, n, reach * Math.cos(t), reach * Math.sin(t), R);
      const x = h(at);
      if (!kind(x, at)) worst = 90;
      else if (!wet)
        worst = Math.max(worst, Math.atan(Math.abs(x - h0) / reach) / RAD);
    }
    // A plane's strip: level along its length (east), both ways, too.
    for (const sgn of plane && worst < LEVEL ? [-1, 1] : []) {
      const at = toward(d, e, n, sgn * STRIP, 0, R);
      const x = h(at);
      if (!kind(x, at)) worst = 90;
      else worst = Math.max(worst, Math.atan(Math.abs(x - h0) / STRIP) / RAD);
    }
    if (!best || worst < best.worst) best = { d, worst };
    if (worst < LEVEL) break;
  }
  return best && { ...best, flat: best.worst < LEVEL };
}

/** Where each of these landed ships stands on body B, or undefined for one that could not be placed. */
export function settle(
  ships: Lander[],
  bodyOf: (i: number) => Body | undefined,
) {
  const out: (Spot | undefined)[] = ships.map(() => undefined);
  for (const ids of groups(ships)) {
    const B = bodyOf(ids[0]);
    if (!B) continue;
    const { off, lat, lon } = layout(ships, ids);
    const d0 = unit(lat, lon);
    const wet = ships[ids[0]].wet && B.ocean;
    const plane = ids.some((i) => ships[i].plane);
    // Where the ground has ice flats (Cinder, as Minmus has its flats), bases go on the ice.
    const ice =
      B.terrain.recipe === "icefire"
        ? search(B, d0, off, false, plane, true)
        : undefined;
    const got =
      (ice?.flat ? ice : undefined) ??
      search(B, d0, off, wet, plane) ??
      (wet ? search(B, d0, off, false, plane) : undefined);
    if (!got) continue;
    const moved = Math.acos(Math.min(1, dot(d0, got.d))) * B.radius;
    const [e, n] = tangents(got.d);
    ids.forEach((i, j) => {
      const d = toward(got.d, e, n, off[j][0], off[j][1], B.radius);
      const h = groundHeight(B.id, d, B.radius);
      out[i] = {
        d,
        h,
        slope: slopeAt(B, d, h),
        moved,
        flat: got.flat,
        size: ids.length,
        plane: !!ships[i].plane,
        ahead: e,
        ice:
          ships[i].icy && B.terrain.recipe.startsWith("ice") ? true : undefined,
      };
    });
  }
  return out;
}

/** A plane lying as one stands at a spot: wheels down, nose along the ground (craft axes: nose +y, belly +z, as "Lying on its belly"). */
export function lieQuat(sp: Spot): Quat {
  const down = scale(sp.d, -1);
  return qFromBasis(cross(sp.ahead, down), sp.ahead, down);
}
