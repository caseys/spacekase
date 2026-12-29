import type { EngineAir } from "./catalog";
import { along, badCurve } from "./curve";

/** How much of its thrust an engine has at this speed (Mach) in air this dense (1 at home, sea level). */
export const airShare = (a: EngineAir, mach: number, air: number) =>
  Math.min(
    a.most ?? Infinity,
    Math.max(0, along(a.mach, mach)) * Math.max(0, along(a.density, air)),
  );

/**
 * m/s: the least speed air goes into an intake at, for a running engine sucks it in. The speed through the air counts only
 * above this.
 */
const SUCK = 240;
/** The share of its pressure an intake keeps at this speed (Mach): the usual standard for inlets. */
const recovery = (mach: number) =>
  mach <= 1 ? 1 : Math.max(0, 1 - 0.075 * (mach - 1) ** 1.35);
/** kg/s an intake this large (m²) takes in, straight into air this dense (kg/m³) at this speed. */
export const intakeAir = (
  area: number,
  rho: number,
  speed: number,
  mach: number,
) => area * rho * Math.max(speed, SUCK) * recovery(mach);
const FULL = Math.cos((35 * Math.PI) / 180);
const NONE = Math.cos((45 * Math.PI) / 180);
/** The share of that it takes with the wind at an angle to its mouth (its cosine): none past about 40°, fading out so that nothing flutters. */
export const facing = (cos: number) =>
  cos * Math.max(0, Math.min(1, (cos - NONE) / (FULL - NONE)));

/** The share of its push at home below which an engine that changes by itself leaves the air. */
export const AIR_OUT = 0.1;
/** How far a rocket engine is on its way to what is asked of it: it takes a moment to build up, and stops at once. */
export const buildUp = (at: number, to: number, dt: number, spool = 0) =>
  spool > 0 ? Math.min(to, at + dt / spool) : to;
/** From at to `to`, by at most this much. */
export const toward = (at: number, to: number, most: number) =>
  at + Math.max(-most, Math.min(most, to - at));

const num = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
/** What is wrong with a part file's engine.air (undefined: nothing). */
export function badAir(v: any): string | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v))
    return "must be { mach, density, ... }";
  for (const k of Object.keys(v)) {
    if (
      !["oxygen", "fuel", "mach", "density", "spool", "most", "flow"].includes(
        k,
      )
    )
      return `has an unknown field "${k}"`;
  }
  for (const k of ["oxygen", "fuel"]) {
    if (v[k] !== undefined && typeof v[k] !== "boolean")
      return `"${k}" must be true or false`;
  }
  for (const k of ["mach", "density"]) {
    const bad = badCurve(v[k], 100);
    if (bad) return `"${k}" ${bad}`;
  }
  if (v.most !== undefined && !(num(v.most) && v.most > 0 && v.most <= 100))
    return '"most" must be more than 0, up to 100';
  if (v.flow !== undefined && !(num(v.flow) && v.flow > 0 && v.flow <= 1e6))
    return '"flow" must be more than 0, up to 1e6 kg/s';
  return v.spool === undefined ||
    (num(v.spool) && v.spool >= 0 && v.spool <= 60)
    ? undefined
    : '"spool" must be 0 to 60 seconds';
}
