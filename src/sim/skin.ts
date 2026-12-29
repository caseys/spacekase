import { stoppedAt, type Body } from "./bodies";
import { ablatorOf, faceArea, partDef, tempLimit } from "../vessel/catalog";
import type { CHeat } from "../vessel/craft";
import { difficulty } from "./difficulty";
import { ablated, CHAR_C, skinAfter, T_AMBIENT } from "./limits";
import { around } from "./temperature";
import type { Vec3 } from "./vec";

/** The skin of a ship: its two ends' temperatures, which end meets the air, and how much hotter than a cold day the air is. */
export interface Skin {
  tTop: number;
  tBot: number;
  heatLead: number;
  hot: number;
  /** Where it is, for how warm it is there. */
  body: Body;
  r: Vec3;
  t: number;
  /** kg/m² of ablator gone from the underside of each part that has lost any, by part number. It stays gone. */
  worn: Record<number, number>;
}
/** The quarters round a ship, by the way each faces in its own axes: +x, +z, −x, −z. */
const QUARTERS = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const;
/** The quarter that what is mounted at x, z is on. */
export const quarterOf = (x: number, z: number) =>
  (Math.round(Math.atan2(z, x) / (Math.PI / 2)) + 4) % 4;
/** What surrounds it, K: air that does harm by its heat (hazard.ts) is at least that hot. */
export const surround = (f: Skin) =>
  Math.max(around(f.body, f.r, f.t).K, f.hot ? T_AMBIENT + f.hot : 0);

/** How squarely a quarter meets wind that comes from lat (heatSides): 0 if it is turned away. */
export const facing = (quarter: number, lat: readonly [number, number]) =>
  Math.max(0, QUARTERS[quarter][0] * lat[0] + QUARTERS[quarter][1] * lat[1]);

/**
 * The skin of the four sides over dt. Each takes q as squarely as it faces the wind, and `base`, what the whole hull gets. lat:
 * where the wind comes from across the ship, in its own axes, as long as the sine of the angle. A ship that rolls turns each
 * quarter into the wind and out again, and the skin cools while it is out.
 */
export function heatSides(
  f: Skin,
  sides: number[],
  dt: number,
  q: number,
  base: number,
  lat: readonly [number, number],
  mach: number,
) {
  const K = surround(f);
  const stopped = stoppedAt(f.body, K, mach);
  if (dt > 30 && !q && !base && !f.hot) {
    sides.fill(K);
    return;
  }
  sides.forEach((T, i) => {
    sides[i] = skinAfter(T, base + q * facing(i, lat), stopped, dt, K);
  });
}
/** kg/m² of ablator still on a face (0: it has none, or none left). */
export const ablatorLeft = (worn: Record<number, number>, face?: CHeat) =>
  face?.ablator ? Math.max(0, face.ablator - (worn[face.id] ?? 0)) : 0;
/** What a face takes now: once its ablator is gone, only what is behind it does. */
export const faceLimit = (worn: Record<number, number>, face: CHeat) =>
  face.ablator && !ablatorLeft(worn, face) ? face.bare! : face.limit;

const shields = new WeakMap<readonly { def: string }[], number[]>();
/** Which parts are heat shields, in their order. */
function shieldsOf(parts: readonly { def: string }[]) {
  let kept = shields.get(parts);
  if (!kept)
    shields.set(
      parts,
      (kept = parts.flatMap((p, i) =>
        partDef(p.def).kind === "shield" ? [i] : [],
      )),
    );
  return kept;
}

/**
 * The heat shield that covers the whole ship in this world (difficulty.ts, shieldAll: on Easy), wherever it is on it and whichever
 * way the ship points, while it has ablator: the one at the tail if that is one, or else the first. None: each end takes its own.
 */
export function coverOf(
  worn: Record<number, number>,
  tail: CHeat,
  parts: readonly { def: string }[],
  on: (part: number) => boolean,
): CHeat | undefined {
  if (!difficulty().shieldAll) return;
  for (const i of [tail.id, ...shieldsOf(parts)]) {
    if (i < 0 || !parts[i] || !on(i)) continue;
    const d = partDef(parts[i].def);
    if (d.kind !== "shield") continue;
    const face = {
      name: d.short,
      limit: tempLimit(d, "bottom"),
      rn: Math.max(0.25, d.rBot),
      id: i,
      shield: true,
      ablator: ablatorOf(d),
      bare: tempLimit(d, "bottom", true),
    };
    if (ablatorLeft(worn, face) > 0) return face;
  }
}

/**
 * Lumped skin of both ends over dt: flux q on the leading end (scaled by how square it meets the flow). tail: the face of its
 * tail. While that has ablator, its charred face takes the flux and the ablator is used up by it (limits.ts). cover: a shield
 * that covers the ship (coverOf): it is the one used up, by whichever end leads.
 */
export function heatSkin(
  f: Skin,
  dt: number,
  q: number,
  align: number,
  spill: number,
  mach: number,
  tail?: CHeat,
  cover?: CHeat,
) {
  const K = surround(f);
  const stopped = stoppedAt(f.body, K, mach);
  if (dt > 30 && q === 0 && !f.hot) {
    // long coasts (time warp): fully cooled
    f.tTop = f.tBot = K;
    return;
  }
  const lead = q * (0.15 + 0.85 * align);
  const side = q * 0.05;
  const qTop = Math.max(f.heatLead > 0 ? lead : side, q * spill);
  const qBot = f.heatLead > 0 ? side : lead;
  const face = cover ?? tail;
  const left = ablatorLeft(f.worn, face);
  const nose = !!cover && f.heatLead > 0;
  const char = left ? CHAR_C : undefined;
  f.tTop = skinAfter(f.tTop, qTop, stopped, dt, K, nose ? char : undefined);
  f.tBot = skinAfter(f.tBot, qBot, stopped, dt, K, nose ? undefined : char);
  const gone = !left
    ? 0
    : nose
      ? ablated(f.tTop, qTop, dt)
      : ablated(f.tBot, qBot, dt);
  if (gone > 0)
    f.worn[face!.id] = Math.min(face!.ablator!, (f.worn[face!.id] ?? 0) + gone);
}
/** kg of ablator gone from the parts that are still on. */
export function wornKg(
  worn: Record<number, number>,
  parts: readonly { def: string }[],
  on: (part: number) => boolean,
) {
  let kg = 0;
  for (const i in worn)
    if (parts[i] && on(+i)) kg += worn[i] * faceArea(partDef(parts[i].def));
  return kg;
}
