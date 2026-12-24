/** What the venting wisps and leak sprays need of the ship flown: where its vents and holes are, and what it is like outside. */
import { BODIES, density, soundSpeed, surfaceVelocity } from "../sim/bodies";
import { sunlight } from "../sim/power";
import {
  type Vec3,
  add,
  norm,
  len,
  dot,
  qRotate,
  scale,
  sub,
} from "../sim/vec";
import { partDef } from "../vessel/catalog";
import { ventsOf } from "../sim/boiloff";
import type { VentAir, VentTank } from "../render/venting";
import type { LeakHole } from "../render/leakSpray";
import { LEGACY_FUEL, PROPELLANTS } from "../vessel/propellants";
import { orient } from "../vessel/craft";
import { snap, craft, rocket } from "./ctx";

/** kPa at the sea of Tellus, its density there, and what turns a speed of sound into the air's temperature. */
const SEA_KPA = 101.3;
const SEA_RHO = 1.225;
const SOUND2_PER_K = 402;

export function ventTanks(): VentTank[] {
  const s = snap!;
  const middle = (craft.top[s.stageIdx] + craft.bottom[s.stageIdx]) / 2;
  // The highest tank of each pool that has vents: those breathe for the pool.
  const top = new Map<number, number>();
  craft.parts.forEach((p, i) => {
    if (!rocket.fitted(i) || !partDef(p.def).prop) return;
    const was = top.get(p.pool);
    if (was === undefined || p.pos[1] > craft.parts[was].pos[1])
      top.set(p.pool, i);
  });
  return [...top].flatMap(([pool, i]) => {
    const p = craft.parts[i];
    const fuel = craft.pools[pool]?.fuel ?? "";
    const vents = ventsOf(p, fuel);
    if (!vents.length) return [];
    const from: Vec3 = [p.pos[0], p.pos[1] - middle, p.pos[2]];
    return {
      pool,
      fuel,
      prop: s.prop[pool] ?? 0,
      r: vents[0].r,
      valves: vents.map((v) => ({
        at: qRotate(s.q, add(from, orient(p, v.at))),
        out: qRotate(s.q, orient(p, v.out)),
      })),
    };
  });
}

/**
 * Where each leak comes out, from the middle of the ship, world axes. A tank of a mixture has a hole high up for the
 * oxidizer and one low down for the fuel.
 */
export function leakHoles(): LeakHole[] {
  const s = snap!;
  const middle = (craft.top[s.stageIdx] + craft.bottom[s.stageIdx]) / 2;
  const emptied = s.crew.helmets && s.crew.pumping === undefined;
  return (s.leaking ?? []).flatMap(({ part: i, size, fuel }) => {
    const p = craft.parts[i];
    // (nothing comes out of an empty tank or a cabin already pumped out)
    const dry = fuel ? (s.prop[p?.pool ?? 0] ?? 0) < 1 : emptied;
    if (!p || !rocket.fitted(i) || dry) return [];
    const d = partDef(p.def);
    const from: Vec3 = [p.pos[0], p.pos[1] - middle, p.pos[2]];
    // Which way round goes by the part; on one that stands off the middle, never into the middle.
    let a = i * 2.4;
    const way = (): Vec3 => [Math.cos(a), 0, Math.sin(a)];
    if (dot(orient(p, way()), [p.pos[0], 0, p.pos[2]]) < 0) a += Math.PI;
    const hole = (what: string, high: number): LeakHole => {
      const out = way();
      const r = d.rBot + (d.rTop - d.rBot) * high;
      const at: Vec3 = [out[0] * r, d.h * high, out[2] * r];
      return {
        key: `${i}:${what}`,
        what,
        size,
        at: qRotate(s.q, add(from, orient(p, at))),
        out: qRotate(s.q, orient(p, out)),
      };
    };
    if (!fuel) return [hole("air", 0.55)];
    // (a ship from before the kinds of propellant were told apart burns kerosene and oxygen for all one can tell)
    const made =
      fuel === LEGACY_FUEL
        ? ["kerosene", "oxygen"]
        : Object.keys(PROPELLANTS[fuel]?.mix ?? { [fuel]: 1 });
    return made.map((what) =>
      hole(what, what === "oxygen" || what === "oxidizer" ? 0.78 : 0.22),
    );
  });
}

export function ventAir(): VentAir {
  const s = snap!;
  const B = BODIES[s.body];
  const nose = qRotate(s.q, [0, 1, 0]);
  // What is loose falls against the ship as it is pushed: down where it stands, aft under thrust, not at all coasting.
  const landed = s.mode === "landed";
  const weight = landed ? B.mu / len(s.r) ** 2 : s.thrust / Math.max(1, s.mass);
  const down = landed ? norm(s.r) : nose;
  const alt = len(s.r) - B.radius;
  const rho = density(B, alt);
  return {
    kPa: (SEA_KPA * rho) / SEA_RHO,
    thick: Math.min(1, rho / SEA_RHO),
    airT: soundSpeed(B, alt) ** 2 / SOUND2_PER_K,
    skinT: Math.max(s.heat.top, s.heat.bot),
    light: Math.min(1, sunlight(B, s.r, s.t)),
    up: norm(s.r),
    mach: s.mach,
    nose,
    fall: scale(down, -weight),
    weight,
    stands: landed,
    dv: s.thrustDv,
    spin: qRotate(s.q, s.w ?? [0, 0, 0]),
    stream: landed ? [0, 0, 0] : sub(surfaceVelocity(B, s.r), s.v),
    pad: !s.pad
      ? null
      : s.pad.vent
        ? "topping"
        : s.pad.seq >= 0
          ? "shut"
          : null,
  };
}
