import {
  airLoads,
  shareOut,
  stallsAt,
  wingOf,
  type Brake,
  type Surface,
} from "../sim/aero";
import { BODIES } from "../sim/bodies";
import { add, dot, type Vec3 } from "../sim/vec";
import { standsOn, stowed, wheelsOf } from "../sim/wheels";
import { setFlap } from "../modules/tuning";
import { lump } from "../sim/massItems";
import { massProps } from "../sim/massprops";
import { END_CANT, END_FLAP, folds, partDef } from "./catalog";
import { orient, type Compiled, type CPart } from "./craft";
import { inBays } from "./shell";

/** What the builder tells about a ship that flies on wings, as the flight model (sim/aero.ts, sim/flight.ts) will have it. Craft space. */
export interface PlaneFacts {
  /** It starts on its wheels. */
  wheels: boolean;
  /** Its center of mass, full and with its tanks empty, and the point its wings' lift grows at: that has to be behind (lower down the stack). */
  full: Vec3;
  dry: Vec3;
  lift: Vec3;
  /** m/s at home, sea level: the slowest it flies, full and empty. */
  stall: number;
  stallDry: number;
  /** m²: what its wings hold up, its tail trimming them, for each Pa of the air's push; full and empty. */
  holds: [number, number];
  /** Its lift is behind its mass. '': always; else when it isn't: only SAS keeps it straight then. */
  loose: "" | "full" | "empty" | "always";
  /** What will go wrong, the worst first ('': nothing). */
  warn: string;
}

const AIR = 1.225;
/** How far the rudder on a tailplane's tip turns, degrees. */
const END_TURN = 25;
/** Part i as a wing or fin, if it is one; and after it the fin on its tip, if it has that. */
export function surfacesOf(p: CPart, i: number): Surface[] {
  const d = partDef(p.def);
  if (!d.fin) return [];
  const { span, area, shape, steer, flap = steer ? 1 : 0, turn = 15 } = d.fin;
  const { tip, sweep } = d.fin;
  const grid = shape === "grid";
  const e = d.fin.ends;
  const main: Surface = {
    i,
    pos: add(p.pos, orient(p, [span * 0.45, d.h / 2, 0])),
    n: orient(p, [0, 0, 1]),
    area,
    steer: flap > 0,
    ...(grid ? {} : { chord: area / span }),
    ...wingOf(
      span,
      area,
      grid,
      flap,
      turn,
      grid ? 0 : (sweep + tip / 2 - d.h / 2) / span,
      d.fin.winglet ?? (e ? e.reach / span : 0),
    ),
  };
  if (!e) return [main];
  const own = (e.reach * (tip + e.tip)) / 2;
  const up = orient(p, [0, 0, 1])[2] >= -1e-6 ? -1 : 1; // (as it is drawn: render/winglet.ts upOf)
  const a = (END_CANT * Math.PI) / 180;
  return [
    main,
    {
      i,
      pos: add(
        p.pos,
        orient(p, [
          span + 0.25 * e.reach,
          d.h - sweep - (tip + e.sweep) / 2,
          up * 0.6 * e.reach,
        ]),
      ),
      n: orient(p, [Math.cos(a), 0, -up * Math.sin(a)]),
      area: own,
      steer: true,
      end: true,
      chord: own / e.reach,
      ...wingOf(e.reach, own, false, END_FLAP, END_TURN),
    },
  ];
}
/** Part i as a hull that lifts (a flat fuselage), if it is one: a very stubby wing. */
export function bodyOf(p: CPart, i: number): Surface | null {
  const d = partDef(p.def);
  if (!d.lift) return null;
  const a = ((d.lift.turn ?? 0) * Math.PI) / 180;
  return {
    i,
    pos: add(p.pos, orient(p, [0, d.h / 2, 0])),
    n: orient(p, [Math.sin(a), 0, Math.cos(a)]),
    area: d.lift.area,
    steer: false,
    body: true,
    ...wingOf(Math.sqrt(d.lift.area / 2), d.lift.area, false, 0, 0),
  };
}
/** Part i as an airbrake, if it is one: a wheel that folds away is one too, as far as it is unfolded. */
export function brakeOf(p: CPart, i: number): Brake | null {
  const d = partDef(p.def);
  if (!d.airbrake && d.tire && folds(d)) {
    const { radius, width, hub } = d.tire;
    const cdA = 0.8 * radius * width + 0.02;
    const pos = add(p.pos, orient(p, hub));
    return { i, pos, cdA, turn: 0, out: 0, gear: true };
  }
  if (!d.airbrake) return null;
  const turn = ((d.airbrake.turn ?? 70) * Math.PI) / 180;
  return {
    i,
    pos: add(p.pos, orient(p, [0, d.h / 2, 0])),
    cdA: 1.2 * d.airbrake.area * Math.sin(turn) ** 2,
    turn,
    out: 0,
  };
}
/** Is part i out of the air: in a fairing still on, or in a cargo bay with its doors shut (or none)? */
export const covered = (
  { housed, held }: Pick<ReturnType<typeof inAir>, "housed" | "held">,
  i: number,
  on: (seg: number) => boolean,
  openness: (part: number) => number,
) =>
  (housed.has(i) && on(housed.get(i)!)) ||
  (held.has(i) && openness(held.get(i)!) <= 0);
/** What the air works on besides the hull: wings and fins, after them hulls that lift, and airbrakes. housed: every part in a fairing, and whose it is. held: those in a cargo bay, and which. */
export function inAir(c: Compiled) {
  const of = <T>(f: (p: CPart, i: number) => T | T[] | null) =>
    c.parts.flatMap((p, i) => f(p, i) ?? []);
  const fins = [...of(surfacesOf), ...of(bodyOf)];
  const brakes = of(brakeOf);
  const housed = new Map<number, number>();
  // (every part, not only the wings: air that eats or heats reaches them all alike)
  c.parts.forEach((p, i) => {
    const mid = add(p.pos, orient(p, [0, partDef(p.def).h / 2, 0]));
    const under = c.fairings.find(
      (f) =>
        mid[1] > f.y0 &&
        mid[1] < f.y1 + f.nose &&
        Math.hypot(mid[0] - f.x, mid[2] - f.z) < f.r,
    ); // by its root: it may reach past a fairing sized for the rest
    if (under) housed.set(i, under.seg);
  });
  return { fins, brakes, housed, held: inBays(c.parts) };
}
const wingsOf = (c: Compiled) =>
  c.parts.flatMap((p, i) => {
    const wings = surfacesOf(p, i);
    for (const w of wings) setFlap(w, p.mod);
    return [wings, bodyOf(p, i) ?? []].flat();
  });

/** Where a ship's hull, as it leaves the ground, is pushed aside when it meets the air at an angle: how strongly, m² for each radian, and how high up. */
const hullPush = (c: Compiled): [number, number] => {
  const [S, Sy] = c.side[0]?.nose ?? [0, 0];
  return [2 * S, S ? Sy / S : 0];
};
/**
 * Does a rocket keep its nose ahead by itself? The air pushes on its fins and where its hull widens; where those together are above
 * its mass, it swaps ends unless something steers it. '': always steady; else when it isn't. null: no air pushes on it to speak of.
 */
export function steadiness(c: Compiled): {
  push: number;
  full: number;
  dry: number;
  loose: PlaneFacts["loose"];
} | null {
  const [hull, at] = hullPush(c);
  // Seen from the belly and from the side: the worse of the two.
  const sides = [2, 0].map((a) => {
    const f = wingsOf(c).map((w) => ({
      k: w.slope * w.area * w.n[a] ** 2,
      y: w.pos[1],
    }));
    const all = hull + f.reduce((s, x) => s + x.k, 0);
    return all > 0
      ? (hull * at + f.reduce((s, x) => s + x.k * x.y, 0)) / all
      : null;
  });
  if (sides[0] === null || sides[1] === null) return null;
  const push = Math.max(sides[0], sides[1]);
  // Its first stage is what empties while the air is thick.
  const drops = c.segments.map((s, i) =>
    s.detach >= 0 && c.parts.some((p) => p.seg === i && partDef(p.def).prop > 0)
      ? s.detach
      : Infinity,
  );
  const first = Math.min(...drops);
  const empties = (seg: number) =>
    first < Infinity ? drops[seg] === first : seg === 0;
  const com = (spent: boolean) =>
    massProps(
      c.parts.map((p) => {
        const d = partDef(p.def);
        return lump(
          p,
          d.mass + (p.kg ?? 0) + (spent && empties(p.seg) ? 0 : d.prop),
        );
      }),
    ).com[1];
  const [full, low] = [com(false), com(true)];
  const ahead = [push > full, push > low];
  return {
    push,
    full,
    dry: low,
    loose: ahead[0] ? (ahead[1] ? "always" : "full") : ahead[1] ? "empty" : "",
  };
}

export function planeFacts(c: Compiled): PlaneFacts | null {
  const wings = wingsOf(c);
  const level = wings.filter((w) => !w.body && Math.abs(w.n[2]) > 0.7);
  const upright = wings.filter(
    (w) => !w.body && Math.abs(w.n[0]) > 0.4,
  ); /* a V tail too */
  const area = level.reduce((a, w) => a + w.area, 0);
  let full = 0;
  let dry = 0;
  const cf: Vec3 = [0, 0, 0];
  const cd: Vec3 = [0, 0, 0];
  for (const p of c.parts) {
    const d = partDef(p.def);
    const own =
      d.mass +
      (p.kg ?? 0) +
      Object.values(d.carries ?? {}).reduce((m, kg) => m + kg, 0);
    const at = add(p.pos, orient(p, [0, d.h / 2, 0]));
    full += own + d.prop;
    dry += own;
    for (let a = 0; a < 3; a++) {
      cf[a] += (own + d.prop) * at[a];
      cd[a] += own * at[a];
    }
  }
  if (!area || full >= 1000 * area) return null; // as Flight.winged
  const W = wheelsOf(c.parts);
  if (W) W.list = W.list.filter((w) => !stowed(c.parts[w.part]));
  const wheels = standsOn(W, c.parts, () => true);
  if (
    !wheels &&
    area <
      1.5 * wings.reduce((a, w) => a + (Math.abs(w.n[0]) > 0.7 ? w.area : 0), 0)
  )
    return null; // fins all round: a rocket
  for (let a = 0; a < 3; a++) {
    cf[a] /= full;
    cd[a] /= dry;
  }
  const middle = (ws: typeof wings): Vec3 => {
    const all = ws.reduce((s, w) => s + w.slope * w.area, 0);
    return [0, 1, 2].map(
      (a) => ws.reduce((s, w) => s + w.slope * w.area * w.pos[a], 0) / all,
    ) as Vec3;
  };
  const lifts = wings.filter((w) => Math.abs(w.n[2]) > 0.7); // flat hulls too
  const wide = lifts.reduce((s, w) => s + w.slope * w.area, 0);
  const [hull, hullAt] = hullPush(c); // the hull pushes too, far ahead
  const lift = middle(lifts);
  lift[1] = (lift[1] * wide + hullAt * hull) / (wide + hull);
  const most = 0.85 * Math.min(...level.map(stallsAt));
  const g = BODIES[0].mu / BODIES[0].radius ** 2; // plane mode goes no nearer to the stall
  /** In a wind of 1 m/s at this angle, turned as far as `nose` asks (N·m; 0: steady): what it lifts, N, and what of the turning is left over. */
  const air = (com: Vec3, angle: number, nose = 0) => {
    const L = airLoads(
      [0, Math.cos(angle), Math.sin(angle)],
      [0, 0, 0],
      com,
      AIR,
      0,
      c.side[0],
      1,
      wings,
      () => true,
    );
    const want = nose - L.tau[0];
    let up = -L.F[2];
    let left = -want;
    shareOut(L.flaps, [want, -L.tau[1], -L.tau[2]]).forEach((t, k) => {
      up -= t * L.flaps[k].F[2];
      left += t * L.flaps[k].tau[0];
    });
    return {
      up,
      left,
      can: L.flaps.reduce((s, f) => s + Math.abs(f.tau[0]), 0),
    };
  };
  /** The most it lifts at an angle its tail can hold it at. */
  const held = (com: Vec3) => {
    let best = 0;
    for (let k = 1; k <= 24; k++) {
      const angle = (most * k) / 24;
      const a = air(com, angle);
      if (Math.abs(a.left) <= 0.02 * a.can + 1e-9) best = Math.max(best, a.up);
    }
    return best;
  };
  const slowest = (m: number, up: number) =>
    up > 0 ? Math.sqrt((m * g) / up) : Infinity;
  const hf = held(cf);
  const hd = held(cd);
  const stall = slowest(full, hf);
  const both = (a: boolean, b: boolean) =>
    a && b ? "" : a ? " when full" : b ? " with its tanks empty" : null;
  const side = upright.length ? middle(upright) : null;
  const ahead = [cf, cd].map((com) => lift[1] > com[1] + 0.05);
  // Less than a third of what its wings could carry, if its tail could hold them up to the wind.
  const could =
    level.reduce((s, w) => s + w.slope * w.area, 0) *
    Math.sin(most) *
    0.5 *
    AIR;
  const heavy = both(hf < could / 3, hd < could / 3);
  let warn = "";
  if (ahead[0] && ahead[1]) {
    warn =
      "Its lift is ahead of its mass: without SAS it flips. Move the wings back, or weight forward";
  } else if (!side || side[1] > Math.min(cf[1], cd[1])) {
    warn = "Nothing keeps its nose straight: put a tail fin at the back";
  } else if (!level.some((w) => w.steer))
    warn = "Nothing lifts or lowers its nose: use a tail with flaps that turn";
  else if (heavy !== null) {
    warn = `Heavy in the nose${heavy}: its tail can hardly lift it. Move the wings forward, or use a bigger tail`;
  }
  if (wheels && W && !warn) {
    const at = W.list.map((w) => dot(w.hub, W.fwd));
    const back = Math.min(...at);
    const front = Math.max(...at);
    const y = [cf, cd].map((com) => dot(com, W.fwd));
    const low = Math.min(
      ...W.list.map((w) => dot(w.hub, W.up) - w.tire.radius),
    );
    const room = 0.12 * (dot(cf, W.up) - low); // the higher it stands, the sooner a bump tips it
    const sits = both(y[0] < back + room, y[1] < back + room);
    const falls = both(y[0] > front - room, y[1] > front - room);
    if (sits !== null)
      warn = `It sits back on its tail${sits}: move the main wheels back`;
    else if (falls !== null)
      warn = `It tips onto its nose${falls}: move the front wheel forward`;
    // Half as fast again as it needs, the tail has to lift the nose, about the main wheels (with a single wheel at the back it needn't).
    else if (
      isFinite(stall) &&
      at.filter((y) => y < back + 0.3).length > 1 &&
      air(cf, 0, -1e9).left - 1e9 >
        (-(y[0] - back) * full * g) / (1.5 * stall) ** 2
    ) {
      warn =
        "Its tail can't lift the nose off the runway: move the main wheels forward";
    }
  }
  return {
    wheels,
    full: cf,
    dry: cd,
    lift,
    stall,
    stallDry: slowest(dry, hd),
    holds: [hf / (0.5 * AIR), hd / (0.5 * AIR)],
    loose: ahead[0] ? (ahead[1] ? "always" : "full") : ahead[1] ? "empty" : "",
    warn,
  };
}
