import { PHYSICS_WARP_MAX, WARP_LEVELS } from "../config";
import { isPerson } from "../vessel/craft";
import { atBody } from "./axis";
import {
  BODIES,
  childrenOf,
  mayChangeSoi,
  reframe,
  starOf,
  surfaceVelocity,
  type Body,
} from "./bodies";
import { elements, timeToAnomaly, timeToPeAp, timeToRadius } from "./kepler";
import { isRadial } from "./radial";
import { dot, len, norm, sub, type Vec3 } from "./vec";
import { isOut } from "./chutes";
import { warpMost } from "./values";
import { groundHeight } from "../terrain/height";
import type { Flight } from "./flight";

/**
 * The most time warp for a ship that nothing pushes: on its path, or at rest. One rule for every world, those of mods too: a
 * tick covers at most SHARE of what goes on. That is the orbit, once round, in time and in angle, so a long thin one slows
 * down for its low pass, and not past the reach of a moon it is closing on; on a path that does not close, also the time until something comes of it; at rest, the world's
 * day. So a low orbit goes slower than a high one, a transfer faster than both, and no sunrise is stepped over. On the way
 * to a time (warpTo) a tick may be longer where nothing can be missed in it (warpCap). What is
 * flown in small steps has its own limits (flight.ts airWarp, burnWarp.ts).
 */
const SHARE = 1 / 50;
const TICK = 1 / 60; // s of real time (worker.ts)
/** Of the radius of a world's reach: a tick near it goes no further. */
const THROUGH = 0.35;

export interface WarpCap {
  most: number;
  /** What holds it there, as the player is told. */
  why: string;
}

/** The highest level at which a tick is no more than its share of `span` s. */
const levelFor = (span: number) =>
  Math.max(
    PHYSICS_WARP_MAX,
    ...WARP_LEVELS.filter((w) => w * TICK <= span * SHARE),
  );
/** s once round, as low as an orbit there holds. */
const lowPeriod = (b: Body) =>
  2 * Math.PI * Math.sqrt((b.radius + b.railsFloor) ** 3 / b.mu);

/** At rest on it. One that does not turn goes by its low orbit. */
function restWarp(b: Body): WarpCap {
  const day = Math.abs(b.rotationPeriod);
  return {
    most: levelFor(day > 0 && isFinite(day) ? day : lowPeriod(b)),
    why: `at rest on ${b.name}`,
  };
}

/** s until a path that goes out past the edge of its reach gets there. */
function leavesIn(b: Body, r: Vec3, v: Vec3): number {
  if (!isFinite(b.soi)) return Infinity;
  if (isRadial(r, v, b.mu))
    // (no angle to go by; it slows on the way out, so it is never sooner than this)
    return dot(r, v) > 0 ? Math.max(0, b.soi - len(r)) / len(v) : Infinity;
  const { p, e } = elements(r, v, b.mu);
  const out = Math.acos(Math.max(-1, Math.min(1, (p / b.soi - 1) / e)));
  return ahead(timeTo(b, r, v, out));
}

/** s until it is `nu` rad past the low point (NaN or less than 0: it never is, or has been). A path that only just leaves, or only just doesn't, has no pace of its own to go by (kepler.ts), and goes as a parabola. */
function timeTo(b: Body, r: Vec3, v: Vec3, nu: number): number {
  const { p, e, P, Q } = elements(r, v, b.mu);
  if (Math.abs(e - 1) > 1e-6) return timeToAnomaly(r, v, b.mu, nu);
  const at = (x: number) => {
    const D = Math.tan(x / 2);
    return (Math.sqrt(p ** 3 / b.mu) / 2) * (D + D ** 3 / 3);
  };
  return at(nu) - at(Math.atan2(dot(r, Q), dot(r, P)));
}
/** A time to come, or Infinity: never. */
const ahead = (s: number | null) => (s !== null && s >= 0 ? s : Infinity);

/** s it would take once round, at the pace it goes through the next SHARE of the angle (the low pass of a thin orbit: far less than its period). */
function roundIn(b: Body, r: Vec3, v: Vec3): number {
  if (isRadial(r, v, b.mu)) return Infinity; // (it falls or climbs: its time to the ground or the edge holds it)
  const { P, Q, e } = elements(r, v, b.mu);
  const to = Math.atan2(dot(r, Q), dot(r, P)) + 2 * Math.PI * SHARE;
  // (out along its last straight it never gets round that far)
  if (e >= 1 - 1e-6 && to >= Math.acos(Math.max(-1, -1 / e))) return Infinity;
  return ahead(timeTo(b, r, v, to)) / SHARE;
}
/** s until it could be in the reach of a world it is closing on, as they go now; near one, the time to go a part of the way through. */
function nearsIn(b: Body, r: Vec3, v: Vec3, t: number): number {
  let soon = Infinity;
  for (const c of childrenOf(b)) {
    const on = reframe(b, c, t, r, v);
    const far = len(on.r);
    const fast = len(on.v);
    const closing = -dot(on.r, on.v) / far;
    if (closing > 0)
      soon = Math.min(
        soon,
        Math.max((far - c.soi) / closing, (THROUGH * c.soi) / fast),
      );
  }
  return soon;
}

/** Coasting where the air presses on it with less than this, Pa, and over the highest ground: as much faster as that, in the same steps. */
export const THIN = 100;
export const THIN_WARP = 10;
/** The most warp for who coasts in air of `rho` kg/m³, unpowered. */
export const thinWarp = (b: Body, r: Vec3, v: Vec3, rho: number) => {
  const over = sub(v, surfaceVelocity(b, r));
  return rho > 0 &&
    0.5 * rho * dot(over, over) < THIN &&
    len(r) > b.radius + b.terrain.maxHeight
    ? THIN_WARP
    : PHYSICS_WARP_MAX;
};

/** Nothing comes of this path, ever: it closes, clear of air, ground and the reach of any other world, and time goes the same all along it. */
function clearPath(b: Body, r: Vec3, v: Vec3): boolean {
  const { period, periapsis, apoapsis } = elements(r, v, b.mu);
  return (
    isFinite(period) &&
    periapsis > b.radius + b.railsFloor &&
    !mayChangeSoi(b, periapsis, apoapsis) &&
    !starOf(b).hole
  );
}
/** Nor of standing there: no air or sea that eats at the ship. */
const clearRest = (b: Body) =>
  !b.atmosphere?.hazard && !b.sea?.hazard && !starOf(b).hole;

/** On its path round b at time t, at r going v (from its centre). */
export function pathWarp(b: Body, r: Vec3, v: Vec3, t: number): WarpCap {
  const low = lowPeriod(b);
  const { period, apoapsis } = elements(r, v, b.mu);
  const turn = Math.min(roundIn(b, r, v), nearsIn(b, r, v, t) / SHARE);
  if (isFinite(period) && apoapsis < b.soi) {
    return {
      most: levelFor(Math.min(period, turn)),
      why:
        levelFor(period) <= levelFor(low)
          ? "low orbit"
          : `in orbit round ${b.name}`,
    };
  }
  const down = ahead(timeToRadius(r, v, b.mu, b.radius + b.railsFloor));
  const leaves = leavesIn(b, r, v);
  const past = ahead(
    isRadial(r, v, b.mu) ? timeToPeAp(r, v, b.mu).toPe : timeTo(b, r, v, 0),
  );
  const next = Math.min(down, leaves, past);
  return {
    most: levelFor(Math.min(Math.max(low, next), turn)),
    why:
      next === leaves
        ? `leaving ${b.name}'s reach`
        : next === down
          ? `coming down to ${b.name}`
          : `on the way past ${b.name}`,
  };
}

/** The most for a ship that coasts. Null: on the way to a time, where nothing comes of its path or place, there is none: what goes on aboard is worked out inside a long tick too, and the battery cuts it (electric.ts until). minds: a part aboard goes by the moment. */
export function warpCap(
  f: Pick<Flight, "mode" | "body" | "r" | "v" | "t" | "warpTarget" | "crew">,
  minds: () => boolean,
): WarpCap | null {
  const { body: b, r, v } = f;
  const rest = f.mode === "landed";
  const cap = rest ? restWarp(b) : pathWarp(b, r, v, f.t);
  if (f.warpTarget === null || !(rest ? clearRest(b) : clearPath(b, r, v)))
    return cap;
  // (a suit heats and chills by the sun of the moment)
  if (f.crew.out.length)
    return { ...cap, why: `${f.crew.out[0].name} is outside` };
  return minds() ? { ...cap, why: "a part aboard goes by the moment" } : null;
}

/** Says what holds the warp, once: again only for another reason, by another world, or when another warp was asked for. */
export class Held {
  private last = "";
  private asked = 0;
  tell(
    f: Pick<Flight, "warp" | "body" | "say">,
    why: string | null | undefined,
    most: number,
  ) {
    if (f.warp !== this.asked) this.last = "";
    this.asked = f.warp;
    const now = `${f.body.id} ${why}`;
    if (!why || now === this.last) return;
    this.last = now;
    f.say(`Time warp held at ${most.toLocaleString("en")}×: ${why}`);
  }
}

/** Hanging under open parachutes, high enough: as much faster as this, in the same steps (flight.ts airWarp). */
export const CHUTE_WARP = 50;
/** The warp that starts by itself under a parachute: from over this height (m over the ground or sea), slower down than this (m/s), to this height. */
const UNDER_FROM = 150;
const UNDER_FALL = 10;
const UNDER_TO = 100;

/** A canopy that is out over whoever is flown: the ship's, or those of somebody outside. */
interface Canopy {
  /** Who: their id, or "" for the ship. */
  of: string;
  full: boolean;
  /** m over the ground or sea, and m/s down. */
  height: number;
  fall: number;
}

function canopy(f: Flight, flown: string | null): Canopy | null {
  const alone = isPerson(f.def.parts[0]?.def);
  const o = f.crew.out.find(
    (x) => x.id === (flown ?? (alone ? f.crew.out[0]?.id : null)),
  );
  let at: { body: typeof f.body; r: Vec3; v: Vec3 } = f;
  let full: boolean;
  if (o) {
    if (o.chute < 0 || o.torn || o.hull || o.mode !== "free") return null;
    at = { body: BODIES[o.body], r: o.r, v: o.v };
    full = o.chute >= 2.5; // (as evaChute.ts airOn fills it)
  } else {
    if (alone || f.mode !== "flight" || !f.chutes.chuteT.some(isOut))
      return null;
    const open = f.def.chutes
      .map((_, i) => f.chutes.chuteFrac(i))
      .filter((x) => x > 0);
    if (!open.length) return null;
    full = open.every((x) => x === 1);
  }
  const { body: b, r, v } = at;
  return {
    of: o?.id ?? "",
    full,
    height:
      len(r) - b.radius - groundHeight(b.id, norm(atBody(b, f.t, r)), b.radius),
    fall: -dot(sub(v, surfaceVelocity(b, r)), norm(r)),
  };
}

/**
 * Time warp that starts by itself on the way down under a parachute, once a descent, and ends over the ground. What the
 * player chooses or steers ends it for that descent. Only for the flight its player is at (worker.ts).
 */
export class ChuteWarp {
  /** Who outside the page flies. Null: the ship, or a person on their own. */
  flown: string | null = null;
  private flight: Flight | null = null;
  private of = "";
  private state: "ready" | "on" | "done" = "ready";
  /** The warp it asked for, and the one before a pause. */
  private rate = 0;
  private before = 1;

  /** The player asked for a warp. A pause, and going on as before, are no choice. */
  chose(f: Flight, rate: number) {
    if (!rate) this.before = f.warp || this.before;
    else if (rate !== (f.warp || this.before)) this.state = "done";
  }
  /** The player steered: the ship (""), or somebody outside. */
  steered(of: string) {
    if (of === this.of) this.state = "done";
  }
  private stop(f: Flight) {
    if (this.state === "on" && f.warp === this.rate) f.warp = 1;
  }
  /** Before each tick, of `realDt` s. */
  step(f: Flight, realDt: number) {
    if (f !== this.flight) {
      this.flight = f;
      this.state = "ready";
    }
    if (!f.warp) return; // (paused)
    const c = canopy(f, this.flown);
    if (!c || c.of !== this.of) {
      this.stop(f);
      this.state = "ready";
      this.of = c?.of ?? this.of;
      if (!c) return;
    }
    if (this.state === "on") {
      // (twice a tick's fall: the ground under them may rise)
      const next = 2 * Math.max(0, c.fall) * realDt * f.effWarp;
      if (f.thrusting || c.fall >= UNDER_FALL || c.height - next <= UNDER_TO) {
        this.stop(f);
        this.state = "done";
        return;
      }
      // (the game itself brought it down, for something that happened: it may go again)
      if (f.warp !== this.rate) this.state = "ready";
    }
    if (this.state !== "ready") return;
    if (f.warp !== 1 || f.warpTarget !== null) {
      this.state = "done"; // (warping by the player's own choice)
      return;
    }
    if (
      !c.full ||
      !(c.fall > 0 && c.fall < UNDER_FALL && c.height > UNDER_FROM) ||
      f.thrusting ||
      f.meeting.engaged ||
      f.crowd.busy
    )
      return;
    const most = warpMost()?.most ?? Infinity; // (a mod's limit)
    this.rate = Math.max(
      1,
      ...WARP_LEVELS.filter((w) => w <= most && w <= CHUTE_WARP),
    );
    if (this.rate === 1) return;
    f.warp = this.rate;
    this.state = "on";
  }
}
