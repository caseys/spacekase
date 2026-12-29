import { lands } from "../sim/difficulty";
import { fueled } from "./feed";
import { freeOf } from "./tanks";
import { RCS_POD } from "../config";
import type { Lander, LanderStage } from "../sim/landing";
import { BODIES } from "../sim/bodies";
import {
  bellyTakes,
  shipTakes,
  splashLimits,
  withPilot,
} from "../sim/landingLimits";
import { asPilot, atControls, pilotEdge } from "../crew/skill";
import { isOnline } from "../plugins/choices";
import { steers } from "../sim/players";
import { asFit } from "../sim/unwell";
import { REVIVES, SAFE_SPEED, SAFE_SPEED_LEGS } from "../sim/limits";
import type { Snapshot } from "../sim/protocol";
import { flownAs } from "../sim/switches";
import { ablatorLeft, coverOf } from "../sim/skin";
import { partsAboard, shells } from "../sim/massItems";
import { massProps } from "../sim/massprops";
import { crashOf, fliesAlone, footOf, isProbe, partDef } from "./catalog";
import { able, asItIs, attachedAt, orient, type Compiled } from "./craft";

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
    | "body"
    | "stageIdx"
    | "prop"
    | "tank"
    | "stores"
    | "chutes"
    | "heat"
    | "worn"
    | "inv"
    | "crew"
    | "sick"
    | "computer"
    | "power"
    | "broken"
    | "rcs"
    | "mono"
    | "gear"
    | "switches"
    | "engStarts"
    | "engLevel"
  >,
  gone: ReadonlySet<number>,
): Lander | null {
  if (flies(c, s.stageIdx)) return null;
  const on = (i: number, k: number) =>
    attachedAt(c, c.parts[i].seg, k) && !gone.has(i);
  const { mu, radius } = BODIES[s.body];
  const stages: LanderStage[] = [];
  const aboard = s.crew.aboard.length > 0;
  const now = {
    rcsProp: s.mono,
    lost: [...gone],
    inv: s.inv,
    worn: s.worn,
  };
  const parts = partsAboard(
    c,
    { ...now, prop: s.prop, tank: s.tank, stores: s.stores?.kg },
    (i) => on(i, s.stageIdx),
  );
  const as = flownAs(c, s);
  const run = asItIs(c, as).engines; // (one that is off brakes nothing)
  for (let k = s.stageIdx; k <= c.nStages; k++) {
    const ph = able(c, { ...as, stageIdx: k })[0];
    const all = run.filter(
      (e) => e.stage >= 0 && e.stage < k && on(e.part, k) && !e.air,
    );
    const engines = all.filter((e) =>
      fueled(c, e, k, freeOf(c, s.prop, s.tank)),
    );
    const steady =
      engines.length > 0 && engines.every((e) => e.throttleable) && ph.F > 0; // a solid motor can't be stopped once lit
    // What the pilot still aboard then adds, as the flight has it (aboard.ts).
    const edge = atControls(
      s.crew.aboard,
      (c) => {
        if (!steers(c.id) || !on(c.part, k)) return null;
        const who = asPilot(c, isOnline());
        const stage = s.sick?.[c.id]?.stage ?? 0;
        return asFit(who, stage, stage);
      },
      pilotEdge,
    );
    // What goes with a stage takes its share of all that is aboard along.
    const { m, com } = massProps([
      ...parts.flatMap((x) => (on(x.part, k) ? [x.at] : [])),
      ...shells(c, (seg) => attachedAt(c, seg, k)),
    ]);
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
    // What it comes down on: its legs, or the part at its tail (as landingLimits.ts has it for the point that touches).
    const bare = tail ? crashOf(partDef(tail.def)) : SAFE_SPEED;
    // (level, on all of them at once)
    const legs = c.parts.flatMap((p, i) => {
      const d = partDef(p.def);
      return on(i, k) && d.kind === "leg" ? [d] : [];
    });
    const onLegs =
      leg && legs.length
        ? shipTakes(
            legs.map((d) => ({ d, mass: m / legs.length })),
            mu / radius ** 2,
            edge,
          )
        : null;
    const hull = Math.max(bellyTakes(tail && partDef(tail.def)), c.home[k]);
    const own = Math.max(hull, leg ? SAFE_SPEED_LEGS : 0);
    // (legs that can bear it are no worse than none: landingLimits.ts, against)
    const safe = onLegs
      ? Math.max(onLegs, withPilot(lands(hull), edge))
      : onLegs;
    const tall = Math.max(0.1, com[1] - c.bottom[k]);
    // How far from the middle the edge is that it would fall over: between two feet, or its own rim.
    const base =
      leg && feet
        ? (foot / feet) * Math.cos(Math.PI / Math.max(3, feet))
        : (tail ? partDef(tail.def).rBot : 0.5) * 0.92;
    const chutes = c.chutes.flatMap((x, i) =>
      on(x.part, k) && s.chutes[i] >= 0
        ? [
            {
              cdA: x.cdA,
              maxQ: x.maxQ,
              open: s.chutes[i],
              half: x.half,
              fullAt: x.fullAt,
            },
          ]
        : [],
    );
    // (where one shield covers the ship, the forecast takes it for what comes down first: skin.ts)
    const tailFace =
      coverOf(s.worn ?? {}, c.heatBot[k], c.parts, (i) => on(i, k)) ??
      c.heatBot[k];
    const { limit, rn, shield } = tailFace;
    const pod =
      c.parts.length === 1 ? partDef(c.parts[0].def).survival : undefined;
    stages.push({
      k,
      mass: m,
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
      tail: {
        limit,
        rn,
        shield: !!shield,
        ...(tailFace.ablator && {
          left: ablatorLeft(s.worn ?? {}, tailFace),
          full: tailFace.ablator,
          bare: tailFace.bare,
        }),
      },
      stands: leg ? "legs" : c.tough[k] ? "capsule" : "bare",
      safe: safe ?? withPilot(lands(pod?.speed ?? own), edge),
      own: safe ?? withPilot(own, edge),
      water: {
        ...splashLimits(
          gone.has(c.heatBot[k].id) ? SAFE_SPEED : bare,
          c.home[k],
        ),
        edge,
      },
      ...(pod && { soft: withPilot(lands(pod.speed), edge) }),
      tip: (Math.atan2(base, tall) * 180) / Math.PI,
      turns,
    });
  }
  // As the flight has it (Flight.piloted): a ship built with neither seats nor a computer manages on its own.
  const probe = c.parts.some(
    (p, i) =>
      fliesAlone(partDef(p.def)) && on(i, s.stageIdx) && !s.broken.includes(i),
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
