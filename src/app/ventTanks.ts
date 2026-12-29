/** What the venting wisps and leak sprays need of the ship flown: where its vents and holes are, and what it is like outside. */
import { ATM, BODIES, atmospheres, surfaceVelocity } from "../sim/bodies";
import { atBody } from "../sim/axis";
import { sunlight } from "../sim/power";
import { temperatureAt } from "../sim/temperature";
import {
  type Quat,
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
import { attachedAt, orient } from "../vessel/craft";
import { snap, craft, rocket } from "./ctx";
import { lostIn } from "../sim/switches";

/** v turned by q, into `to`: asked every frame, so it makes nothing. */
function turned(q: Quat, v: Vec3, to: Vec3) {
  const [x, y, z, w] = q;
  const a = 2 * (y * v[2] - z * v[1]);
  const b = 2 * (z * v[0] - x * v[2]);
  const c = 2 * (x * v[1] - y * v[0]);
  to[0] = v[0] + w * a + y * c - z * b;
  to[1] = v[1] + w * b + z * a - x * c;
  to[2] = v[2] + w * c + x * b - y * a;
}
/** Of a vent or a hole: where it is from the middle of the ship and the way it faces, in the ship's own axes. */
interface Spot {
  at: Vec3;
  out: Vec3;
}
const point = ({ at, out }: Spot, q: Quat, to: Spot) => {
  turned(q, at, to.at);
  turned(q, out, to.out);
};
const nowhere = (): Spot => ({ at: [0, 0, 0], out: [0, 0, 0] });

/** The ship the lists below are of: as it stands (its joints bent, stages gone, parts torn off). */
const seen = {
  rocket: null as object | null,
  parts: null as object | null,
  pools: null as object | null,
  k: -1,
  torn: -1,
};
/** The tanks that breathe, and the vents of each. */
let breathes: { tank: VentTank; vents: Spot[] }[] = [];
let tanks: VentTank[] = [];
/** The holes of a leak, by what leaks. */
let sprays: { part: number; fuel?: string; holes: LeakHole[]; at: Spot[] }[] =
  [];
const holes: LeakHole[] = [];

const middleOf = (k: number) => (craft.top[k] + craft.bottom[k]) / 2;
/** (By the stage the sim has it in: the drawing drops its stages later in the frame.) */
const there = (i: number) =>
  !rocket.broken &&
  !lostIn(snap!.switches).has(i) &&
  attachedAt(craft, craft.parts[i].seg, snap!.stageIdx);

/** Another ship, or it has staged, bent or lost a part: the lists are made anew. */
function lookOver() {
  const k = snap!.stageIdx;
  const torn = lostIn(snap!.switches).size;
  // (a joint that moves gives the ship other parts: vessel/pose.ts)
  if (
    seen.rocket === rocket &&
    seen.parts === craft.parts &&
    seen.pools === craft.pools &&
    seen.k === k &&
    seen.torn === torn
  )
    return;
  const { parts, pools } = craft;
  Object.assign(seen, { rocket, parts, pools, k, torn });
  sprays = [];
  // The highest tank of each pool that has vents: those breathe for the pool.
  const top = new Map<number, number>();
  craft.parts.forEach((p, i) => {
    if (!there(i) || !partDef(p.def).prop) return;
    const was = top.get(p.pool);
    if (was === undefined || p.pos[1] > craft.parts[was].pos[1])
      top.set(p.pool, i);
  });
  breathes = [...top].flatMap(([pool, i]) => {
    const p = craft.parts[i];
    const fuel = craft.pools[pool]?.fuel ?? "";
    const vents = ventsOf(p, fuel);
    if (!vents.length) return [];
    const from: Vec3 = [p.pos[0], p.pos[1] - middleOf(k), p.pos[2]];
    return {
      tank: { pool, fuel, prop: 0, r: vents[0].r, valves: vents.map(nowhere) },
      vents: vents.map((v) => ({
        at: add(from, orient(p, v.at)),
        out: orient(p, v.out),
      })),
    };
  });
  tanks = breathes.map((b) => b.tank);
}

/** The same objects from frame to frame, as they stand now. */
export function ventTanks(): VentTank[] {
  lookOver();
  const { prop, q } = snap!;
  for (const { tank, vents } of breathes) {
    tank.prop = prop[tank.pool] ?? 0;
    vents.forEach((v, i) => point(v, q, tank.valves[i]));
  }
  return tanks;
}

/**
 * Where each leak comes out, from the middle of the ship, world axes. A tank of a mixture has a hole high up for the
 * oxidizer and one low down for the fuel. (The same objects from frame to frame.)
 */
export function leakHoles(): LeakHole[] {
  holes.length = 0;
  const s = snap!;
  if (!s.leaking) return holes;
  lookOver();
  const emptied = s.crew.helmets && s.crew.pumping === undefined;
  for (const { part, size, fuel } of s.leaking) {
    const p = craft.parts[part];
    // (nothing comes out of an empty tank or a cabin already pumped out)
    const dry = fuel ? (s.prop[p?.pool ?? 0] ?? 0) < 1 : emptied;
    if (!p || !there(part) || dry) continue;
    let x = sprays.find((y) => y.part === part && y.fuel === fuel);
    if (!x) sprays.push((x = sprayOf(part, fuel)));
    x.holes.forEach((h, i) => {
      h.size = size;
      point(x.at[i], s.q, h);
      holes.push(h);
    });
  }
  return holes;
}
function sprayOf(i: number, fuel?: string): (typeof sprays)[number] {
  const p = craft.parts[i];
  const d = partDef(p.def);
  const from: Vec3 = [p.pos[0], p.pos[1] - middleOf(snap!.stageIdx), p.pos[2]];
  // Which way round goes by the part; on one that stands off the middle, never into the middle.
  let a = i * 2.4;
  const way = (): Vec3 => [Math.cos(a), 0, Math.sin(a)];
  if (dot(orient(p, way()), [p.pos[0], 0, p.pos[2]]) < 0) a += Math.PI;
  const out = way();
  const hole = (high: number): Spot => {
    const r = d.rBot + (d.rTop - d.rBot) * high;
    const at: Vec3 = [out[0] * r, d.h * high, out[2] * r];
    return { at: add(from, orient(p, at)), out: orient(p, out) };
  };
  // (a ship from before the kinds of propellant were told apart burns kerosene and oxygen for all one can tell)
  const made = !fuel
    ? ["air"]
    : fuel === LEGACY_FUEL
      ? ["kerosene", "oxygen"]
      : Object.keys(PROPELLANTS[fuel]?.mix ?? { [fuel]: 1 });
  const high = (what: string) =>
    !fuel ? 0.55 : what === "oxygen" || what === "oxidizer" ? 0.78 : 0.22;
  return {
    part: i,
    fuel,
    holes: made.map((what) => ({
      key: `${i}:${what}`,
      what,
      size: 0,
      ...nowhere(),
    })),
    at: made.map((what) => hole(high(what))),
  };
}

export function ventAir(): VentAir {
  const s = snap!;
  const B = BODIES[s.body];
  const nose = qRotate(s.q, [0, 1, 0]);
  const up = norm(s.r);
  // What is loose falls against the ship as it is pushed: down where it stands, aft under thrust, not at all coasting.
  const landed = s.mode === "landed";
  const weight = landed ? B.mu / len(s.r) ** 2 : s.thrust / Math.max(1, s.mass);
  const down = landed ? up : nose;
  const alt = len(s.r) - B.radius;
  const pressed = atmospheres(B, alt);
  return {
    kPa: (ATM / 1000) * pressed,
    thick: Math.min(1, pressed),
    airT: temperatureAt({
      body: s.body,
      place: norm(atBody(B, s.t, s.r)),
      altitude: alt,
      time: s.t,
    }),
    skinT: Math.max(s.heat.top, s.heat.bot),
    light: Math.min(1, sunlight(B, s.r, s.t)),
    up,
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
