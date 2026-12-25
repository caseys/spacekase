import { lands } from "../sim/difficulty";
import { fueled } from "./feed";
import { freeOf } from "./tanks";
import { RCS_POD } from "../config";
import type { Lander, LanderStage } from "../sim/landing";
import {
  REVIVES,
  SAFE_SPEED,
  SAFE_SPEED_LEGS,
  SAFE_SPEED_TOUGH,
} from "../sim/limits";
import type { Snapshot } from "../sim/protocol";
import type { Vec3 } from "../sim/vec";
import { footOf, isProbe, partDef } from "./catalog";
import { attachedAt, orient, phases, type Compiled } from "./craft";

/** Wheels with wings or motors to use them: it comes down, or drives, in ways nothing here judges yet. */
const flies = (c: Compiled, k: number) =>
  c.parts.some((p) => attachedAt(c, p.seg, k) && !!partDef(p.def).tire);

/**
 * What src/sim/landing.ts needs to know of a ship: now, and after each stage event still to come. Null: a plane or a rover.
 * gone: parts torn off.
 */
export function landerOf(
  c: Compiled,
  s: Pick<
    Snapshot,
    | "stageIdx"
    | "prop"
    | "tank"
    | "stores"
    | "chutes"
    | "heat"
    | "crew"
    | "computer"
    | "power"
    | "broken"
    | "rcs"
    | "mono"
    | "gear"
  >,
  gone: ReadonlySet<number>,
): Lander | null {
  if (flies(c, s.stageIdx)) return null;
  const on = (i: number, k: number) =>
    attachedAt(c, c.parts[i].seg, k) && !gone.has(i);
  const stages: LanderStage[] = [];
  const aboard = s.crew.aboard.length > 0;
  for (let k = s.stageIdx; k <= c.nStages; k++) {
    const ph = phases(c, k, s.prop, s.stores?.kg ?? {}, undefined, s.mono)[0];
    const all = c.engines.filter(
      (e) => e.stage >= 0 && e.stage < k && on(e.part, k) && !e.air,
    );
    const engines = all.filter((e) =>
      fueled(c, e, k, freeOf(c, s.prop, s.tank)),
    );
    const steady =
      engines.length > 0 &&
      engines.every((e) => e.throttleable && !(e.watts && s.power?.dead)) &&
      ph.F > 0; // a solid motor can't be stopped once lit
    let m = 0;
    let my = 0;
    let feet = 0;
    let foot = 0;
    let off = false;
    let turns: LanderStage["turns"] = engines.some((e) => e.gimbal > 0)
      ? "engine"
      : "none";
    c.parts.forEach((p, i) => {
      if (!attachedAt(c, p.seg, k)) return;
      const d = partDef(p.def);
      if (gone.has(i)) {
        if (d.kind === "leg") off = true;
        return;
      }
      const cap = c.pools[p.pool].cap;
      const w =
        d.mass +
        (p.kg ?? 0) +
        (s.tank?.[i] ?? (cap > 0 ? (s.prop[p.pool] * d.prop) / cap : 0));
      const at: Vec3 = orient(p, [0, d.h / 2, 0]);
      m += w;
      my += w * (p.pos[1] + at[1]);
      if (d.kind === "leg" && s.broken.includes(i)) off = true;
      else if (d.kind === "leg") {
        const f = orient(p, footOf(d).at);
        foot += Math.hypot(p.pos[0] + f[0], p.pos[2] + f[2]);
        feet++;
      }
      if (
        (d.wheel?.torque ?? 0) > 0 ||
        (s.rcs && s.rcs.frac > 0 && (d.rcs || RCS_POD[p.def])) ||
        d.fin?.steer ||
        d.fin?.flap
      ) {
        turns = "all";
      }
    });
    const leg = c.legs[k] && !off && c.bottom[k] < c.bottomStowed[k] - 0.05; // feet that reach below the rest of it
    const tail = c.parts[c.heatBot[k].id];
    const tall = Math.max(0.1, my / Math.max(m, 1) - c.bottom[k]);
    // How far from the middle the edge is that it would fall over: between two feet, or its own rim.
    const base =
      leg && feet
        ? (foot / feet) * Math.cos(Math.PI / Math.max(3, feet))
        : (tail ? partDef(tail.def).rBot : 0.5) * 0.92;
    const chutes = c.chutes.flatMap((x, i) =>
      on(x.part, k) && s.chutes[i] >= 0
        ? [{ cdA: x.cdA, maxQ: x.maxQ, open: s.chutes[i] }]
        : [],
    );
    const { limit, rn, shield } = c.heatBot[k];
    const pod =
      c.parts.length === 1 ? partDef(c.parts[0].def).survival : undefined;
    stages.push({
      k,
      mass: ph.m0,
      cdA: c.cd[k] * c.area[k] * c.back[k], // it comes down tail first
      wave: c.wave[k],
      engine: steady
        ? {
            F: ph.F,
            FSL: ph.dv > 0 ? (ph.F * ph.dvSL) / ph.dv : ph.F,
            mdot: ph.mdot,
            burn: ph.burn,
            dv: ph.dv,
          }
        : null,
      dry: !engines.length && all.some((e) => e.throttleable),
      chutes,
      torn: c.chutes.some((x, i) => attachedAt(c, x.seg, k) && s.chutes[i] < 0),
      top: { limit: c.heatTop[k].limit, rn: c.heatTop[k].rn },
      tail: { limit, rn, shield: !!shield },
      stands: leg ? "legs" : c.tough[k] ? "capsule" : "bare",
      safe: lands(
        pod?.speed ??
          (leg ? SAFE_SPEED_LEGS : c.tough[k] ? SAFE_SPEED_TOUGH : SAFE_SPEED),
      ),
      ...(pod && { soft: lands(pod.speed) }),
      tip: (Math.atan2(base, tall) * 180) / Math.PI,
      turns,
    });
  }
  // As the flight has it (Flight.piloted): a ship built with neither seats nor a computer manages on its own.
  const probe = c.parts.some(
    (p, i) =>
      isProbe(partDef(p.def)) && on(i, s.stageIdx) && !s.broken.includes(i),
  );
  const seats = c.parts.some(
    (p) => !!partDef(p.def).crew || isProbe(partDef(p.def)),
  );
  return {
    stages,
    hot: { top: s.heat.top, tail: s.heat.bot },
    crew: aboard,
    aboard: aboard || probe || ((!seats || !!s.crew.auto) && s.computer),
    sas: s.computer,
    gear: s.gear,
    power: s.power && {
      charge: s.power.charge,
      net: s.power.use - s.power.make,
      dead: s.power.dead,
      back:
        s.power.make > 0
          ? Math.max(0, REVIVES * s.power.cap - s.power.charge) / s.power.make
          : null,
    },
  };
}
