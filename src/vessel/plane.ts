import {
  airLoads,
  dragOf,
  flapTo,
  shareOut,
  stallsAt,
  wingOf,
  type Brake,
  type Surface,
} from "../sim/aero";
import { BODIES } from "../sim/bodies";
import { add, dot, scale, type Vec3 } from "../sim/vec";
import { standsOn, stowed, wheelsOf } from "../sim/wheels";
import { setFlap } from "../modules/tuning";
import { asBuilt, lumpsOf } from "../sim/massItems";
import { massProps } from "../sim/massprops";
import { END_CANT, END_FLAP, folds, partDef, wingLimits } from "./catalog";
import { orient, type Compiled, type CPart } from "./craft";
import { HOME_AIR } from "./curve";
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

/** Times an ordinary flap's: the air's push a grid fin still turns all the way in. */
const GRID_HOLDS = 3;
/** How far the rudder on a tailplane's tip turns, degrees. */
const END_TURN = 25;
/**
 * A wing's dihedral: a point or a way of the part, in its own axes, as it is with the tip raised that far about the root (the
 * part's Y, where it is fixed). Which of its sides is up depends on which side of the ship it is on (as render/winglet.ts upOf).
 */
export function leanOf(p: CPart): (v: Vec3) => Vec3 {
  const deg = partDef(p.def).fin?.dihedral;
  if (!deg) return (v) => v;
  const up = orient(p, [0, 0, 1])[2] >= -1e-6 ? -1 : 1;
  const a = (up * deg * Math.PI) / 180;
  const [c, s] = [Math.cos(a), Math.sin(a)];
  return ([x, y, z]) => [x * c - z * s, y, x * s + z * c];
}
/** Part i as a wing or fin, if it is one; and after it the fin on its tip, if it has that. */
export function surfacesOf(p: CPart, i: number): Surface[] {
  const d = partDef(p.def);
  if (!d.fin) return [];
  const lean = leanOf(p);
  const { span, area, shape, steer, flap = steer ? 1 : 0, turn = 15 } = d.fin;
  const { tip, sweep } = d.fin;
  const grid = shape === "grid";
  const e = d.fin.ends;
  const rate = d.fin.speed ? { rate: d.fin.speed / Math.max(turn, 1) } : {};
  const main: Surface = {
    i,
    pos: add(p.pos, orient(p, lean([span * 0.45, d.h / 2, 0]))),
    n: orient(p, lean([0, 0, 1])),
    area,
    reach: span * 0.45,
    steer: flap > 0,
    ...(d.fin.axes
      ? { steers: d.fin.axes.map((x) => x > 0) as [boolean, boolean, boolean] }
      : {}),
    ...rate,
    // A grid fin's flaps are short from front to back: the air has little to turn them back with.
    ...(grid ? { strong: GRID_HOLDS } : { chord: area / span }),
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
        orient(
          p,
          lean([
            span + 0.25 * e.reach,
            d.h - sweep - (tip + e.sweep) / 2,
            up * 0.6 * e.reach,
          ]),
        ),
      ),
      n: orient(p, lean([Math.cos(a), 0, -up * Math.sin(a)])),
      area: own,
      reach: e.reach * 0.45,
      steer: true,
      end: true,
      ...rate,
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
    reach: 0,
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
/** out: how far each part's flap stands out, rad, as Surface.out (left out: as it is built). */
const wingsOf = (c: Compiled, out?: (i: number) => number) =>
  c.parts.flatMap((p, i) => {
    const wings = surfacesOf(p, i);
    for (const w of wings) {
      setFlap(w, p.mod);
      if (out && !w.end) flapTo(w, out(i));
    }
    return [wings, bodyOf(p, i) ?? []].flat();
  });

/** The parts whose flaps are put out to land: its wings, that lie flat, not its tail (which has no limit of its own). */
export const flapsOf = (c: Compiled) =>
  c.parts.flatMap((p, i) => {
    const [w] = surfacesOf(p, i);
    const wing = w?.steer && Math.abs(w.n[2]) > 0.7;
    return wing && wingLimits(partDef(p.def)).lift < Infinity ? [i] : [];
  });
/** It with those flaps put out by so many degrees, as if built so. */
export const withFlaps = (c: Compiled, angle: number): Compiled => {
  const all = new Set(flapsOf(c));
  return {
    ...c,
    parts: c.parts.map((p, i) =>
      all.has(i)
        ? {
            ...p,
            mod: { ...p.mod, flap: { ...p.mod?.flap, out: true, angle } },
          }
        : p,
    ),
  };
};

/** Where a ship's hull with what sticks out of it, as it leaves the ground, is pushed aside when it meets the air at an angle: how strongly, m² for each radian, and how high up. */
const hullPush = (c: Compiled): [number, number] => {
  const [S, Sy] = c.side[0]?.nose ?? [0, 0];
  const [B, By] = c.side[0]?.bits ?? [0, 0];
  const all = 2 * S + B;
  return [all, all ? (2 * Sy + By) / all : 0];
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
  const built = asBuilt(c);
  const com = (spent: boolean) =>
    massProps(
      lumpsOf(c, {
        ...built,
        prop: c.pools.map((q) => (spent && empties(q.seg) ? 0 : q.cap)),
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

/**
 * Times the slowest it leaves the ground at: where its nose is lifted to take off. 5%, the least that real rules leave between the
 * two: lifting the nose takes a second, in which the plane gathers some more.
 */
export const ROTATE = 1.05;
/** The speed to come in to land at, m/s, for a plane whose slowest is `stall`: a good third over it, in round figures, but never less than a quarter. */
export const approachSpeed = (stall: number) => {
  const near = Math.round((1.3 * stall) / 5) * 5;
  return near < 1.25 * stall ? near + 5 : near;
};

/** m it goes in still air for each that it sinks, at best, its nose held up by its tail: as it is built, its flaps too (withFlaps). 0: no angle it can be held at carries it. */
export function bestGlide(c: Compiled): number {
  const wings = wingsOf(c);
  const { brakes } = inAir(c);
  for (const b of brakes) b.out = +(!!b.gear && !stowed(c.parts[b.i]));
  const { com } = massProps(lumpsOf(c, asBuilt(c)));
  const hull = dragOf(BODIES[0], 0, 1, c.area[0] * c.cd[0], null, {
    rho: HOME_AIR,
  });
  const most = 0.85 * Math.min(...wings.filter((w) => !w.body).map(stallsAt));
  let best = 0;
  for (let k = 1; k <= 48; k++) {
    // In a wind of 1 m/s: how fast it is makes no difference to the share.
    const angle = (most * (k - 12)) / 36;
    const v: Vec3 = [0, Math.cos(angle), Math.sin(angle)];
    const L = airLoads(
      v,
      [0, 0, 0],
      com,
      HOME_AIR,
      0,
      c.side[0],
      1,
      wings,
      () => true,
      brakes,
    );
    const F: Vec3 = [...L.F];
    let left = L.tau[0];
    shareOut(L.flaps, scale(L.tau, -1)).forEach((t, i) => {
      const f = L.flaps[i];
      left += t * f.tau[0];
      for (const a of [0, 1, 2]) F[a] += t * f.F[a] + t * t * f.drag[a];
    });
    const can = L.flaps.reduce((s, f) => s + Math.abs(f.tau[0]), 0);
    if (Math.abs(left) > 0.02 * can + 1e-9) continue;
    const up = F[1] * v[2] - F[2] * v[1];
    best = Math.max(best, up / (hull * v[1] - dot(F, v)));
  }
  return best;
}

/** out: how far each part's flap stands out, as for wingsOf: in flight, as they are now (planeMode.ts factsOf). Left out: as it is built. */
export function planeFacts(
  c: Compiled,
  out?: (i: number) => number,
): PlaneFacts | null {
  const wings = wingsOf(c, out);
  const level = wings.filter((w) => !w.body && Math.abs(w.n[2]) > 0.7);
  const upright = wings.filter(
    (w) => !w.body && Math.abs(w.n[0]) > 0.4,
  ); /* a V tail too */
  const area = level.reduce((a, w) => a + w.area, 0);
  const built = asBuilt(c);
  const { m: full, com: cf } = massProps(lumpsOf(c, built));
  const { m: dry, com: cd } = massProps(
    lumpsOf(c, { ...built, prop: c.pools.map(() => 0) }),
  );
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
      HOME_AIR,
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
    HOME_AIR;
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
    holds: [hf / (0.5 * HOME_AIR), hd / (0.5 * HOME_AIR)],
    loose: ahead[0] ? (ahead[1] ? "always" : "full") : ahead[1] ? "empty" : "",
    warn,
  };
}
