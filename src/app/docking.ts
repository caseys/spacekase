/** Docking (vessel/dock.ts), as the page has it. */
import { stopped } from "../gate/asks";
import { askedAbout } from "../gate/before";
import { lockedWhy } from "../gate/page";
import {
  type Quat,
  type Vec3,
  cross,
  len,
  dot,
  qAxisAngle,
  qNorm,
  scale,
  qmul,
  norm,
  qRotate,
  sub,
  add,
} from "../sim/vec";
import { type Vessel } from "../world/store";
import {
  idleRun,
  snap,
  appMode,
  changing,
  craft,
  live,
  flown,
  fleet,
  othersFleet,
  control,
  mapMode,
  rocket,
  others,
  browsing,
  autoDock,
  targetShip,
  deeds,
  targetPart,
  setMagnets,
  setGentle,
  magnets,
  caCur,
  gentle,
  setHeld,
  held,
  shots,
  simGen,
  setAutoDock,
} from "./ctx";
import { send, showMsg, refused, onFlight } from "./simLink";
import { online, type Mate, type Pair } from "./online";
import {
  cloneCraft,
  type Compiled,
  type CPort,
  orient,
  attachedAt,
  isAdrift,
} from "../vessel/craft";
import { BODIES, type Body, bodyPos, surfaceVelocity } from "../sim/bodies";
import { jetsOf } from "../sim/jets";
import {
  type Pushes,
  burnOf,
  byMain,
  closeIn,
  offOf,
  restBy,
} from "../sim/plan";
import type { Snapshot } from "../sim/protocol";
import { rcsDv } from "../sim/rcs";
import { PACE, STILL } from "../sim/steering";
import { RCS_POD } from "../config";
import { enginePush } from "./sink";
import { type Other } from "../world/others";
import { audio } from "../audio/engine";
import { setWarp } from "./viewState";
import { askPredictor } from "./targeting";
import { type Track, carryOn } from "../sim/idle";
import { landRefused, refuseFuel, SPARE } from "./autoBurn";
import { relW } from "./nodePanel";
import { crewed } from "../world/live";
import {
  freePorts,
  baseOf,
  type Side,
  unready,
  join,
  part as partShip,
  flyable,
  manned,
  holding,
  gripPort,
  grabbedPort,
  grounded,
  touched,
  CLUTCH,
  MAGNETIC,
  magnetic,
  rcsCap,
} from "../vessel/dock";
import { claws } from "../vessel/pointSize";
import { posed } from "../world/solid";
import { radiusOf } from "../sim/crowd";
import { stillOn } from "../sim/knock";
import { navPort, onShip, oreGoes, setOreGoes } from "./partMenus";
import { engineNow } from "./switched";
import { type ShipAim } from "../render/navball";
import { partDef } from "../vessel/catalog";
import { docks } from "../vessel/pointSize";
import { isMobile } from "../ui/mobile";
import { cantSeal, letPodGo } from "../vessel/lifepod";
import { isBeacon } from "../world/castaways";
import { shipName } from "./othersView";
import { resume } from "./switching";
import { alone, didntWork, pauseWorld } from "./openWorld";
import { steerTo, flownView } from "./controls";
import { marker } from "./frameHud";
import { v3 } from "./frameTools";

/** How close, how straight (rad) and how slow (m/s) two ports have to be for the latches to take hold. */
const CATCH = { gap: 0.4, tilt: 0.21, speed: 1 };

/** Another agency's port takes hold only once their game has answered: from a little further off, and slower. */
const THEIRS = { gap: 0.6, fast: 0.3, from: 1.5 };

/**
 * Just undocked from each other, or one couldn't dock with the other as it was: not again until out of reach, whichever
 * of them is flown. Each pair is kept on both ships (Vessel.letBe), so a reload doesn't forget it.
 */
export const letBe = (id: string) => !!live.active?.letBe?.includes(id);
function keepApart(id: string, on: boolean) {
  const me = live.active;
  if (!me) return;
  if (letBe(id) !== on) live.letsBe(me, id, on);
  const other = live.idle.get(id)?.v;
  if (other && !!other.letBe?.includes(me.id) !== on)
    live.letsBe(other, me.id, on);
}
export const setLetBeNow = (id: string) => keepApart(id, true);
function mateOf(id: string): Mate | null {
  const i = live.idle.get(id);
  if (i) {
    return i.craft
      ? {
          craft: i.craft,
          state: i.v.state,
          at: (t) => live.pose(i, t),
          free: i.v.state.dock ? [] : freePorts(i.craft, i.v.state),
        }
      : null;
  }
  return online?.dock.mate(id) ?? null;
}

/** Ships near enough to dock with, nearest first. */
export function matesNear() {
  return [
    ...fleet.inSight().map((s) => ({ id: s.i.v.id, dist: s.dist })),
    ...othersFleet
      .inSight()
      .flatMap((s) =>
        s.dist < 5000 &&
        !online?.dock.holds(s.i.key) &&
        online?.closeOf(s.i.news.a, s.i.news.id)
          ? [{ id: s.i.key, dist: s.dist }]
          : [],
      ),
  ].sort((a, b) => a.dist - b.dist);
}

/** The two free ports best placed to meet, of the ship being flown and another at the same planet: near, and ours in front of theirs. only: these two, however they lie. */
export function portPair(id: string, only?: [CPort, CPort]): Pair | null {
  const s = snap;
  if (
    !s ||
    browsing ||
    appMode !== "flight" ||
    (s.mode !== "rails" && s.mode !== "flight") ||
    (s.dock && !only)
  ) {
    return null;
  }
  const i = mateOf(id);
  const { t, r, v, q } = s;
  const o = i?.at(t); // both at the same moment: a frame apart, their speeds differ by gravity's pull
  if (!i || o?.body !== s.body || len(sub(o.r, r)) > 2500) return null;
  const b = baseOf(craft, s);
  const bo = baseOf(i.craft, i.state);
  const theirs = only ? [only[1]] : i.free;
  let best: Pair | null = null;
  let least = Infinity;
  let ours = only ? [only[0]] : freePorts(craft, s);
  if (!only && ours.some((x) => x.part === navPort))
    ours = ours.filter((x) => x.part === navPort);
  for (const mine of ours) {
    for (const p of theirs) {
      const a = add(r, qRotate(q, [mine.at[0], mine.at[1] - b, mine.at[2]]));
      const c = add(o.r, qRotate(o.q, [p.at[0], p.at[1] - bo, p.at[2]]));
      const d = sub(a, c);
      const gap = len(d);
      if (mine.size !== p.size) continue;
      const chosen = autoDock === id && autoPorts;
      if (only) {
        /* as asked */
      } else if (
        chosen
          ? chosen[0] !== mine || chosen[1] !== p
          : targetShip === id &&
            targetPart !== null &&
            i.craft.ports.some((x) => x.part === targetPart) &&
            p.part !== targetPart
      ) {
        continue;
      }
      const score = gap + (dot(d, qRotate(o.q, p.axis)) < 0.3 * gap ? 10 : 0);
      if (score >= least) continue;
      least = score;
      const rel = sub(v, o.v);
      best = {
        mine,
        theirs: p,
        d,
        axis: qRotate(o.q, p.axis),
        own: qRotate(q, mine.axis),
        gap,
        rel,
        speed: len(rel),
        rate: gap > 0.01 ? dot(rel, d) / gap : 0,
        at: c,
      };
    }
  }
  return best;
}

/** Another ship's port, root frame. */
function portAt(id: string, p: CPort, t: number): Vec3 {
  const i = mateOf(id)!;
  const o = i.at(t) ?? i.at(snap!.t)!;
  return add(
    add(bodyPos(BODIES[o.body], t), o.r),
    qRotate(o.q, [p.at[0], p.at[1] - baseOf(i.craft, i.state), p.at[2]]),
  );
}
export const tiltOf = (p: Pair) =>
  Math.acos(Math.max(-1, Math.min(1, -dot(p.axis, p.own))));

/** Magnets in the ports, far stronger than real ones: within this many m they brake the ships, swing the ports face to face and draw them together. */
const MAGNET = { reach: 5, pull: 1.5, fast: 0.8 };
const keptOn = (key: string) => {
  let on = localStorage.getItem(key) !== "off";
  return {
    get on() {
      return on;
    },
    flip() {
      on = !on;
      localStorage.setItem(key, on ? "on" : "off");
    },
  };
};

/** The port the label is on. */
export let portShown: { id: string; part: number } | null = null;
let portLie = { t: -Infinity, gap: 0, rate: 0, aside: 0, tilt: 0 };
/** How the flown ship lies to the port it is coming in on: m to it, m/s (less than 0: closing), m off its line, rad. Null: none near. */
export const portNow = (t: number) =>
  Math.abs(t - portLie.t) < 0.5 ? portLie : null;

/** Near another ship the thrusters push softly. */
export const GENTLE = { within: 60, push: 0.3 };
export let gently = false;
function magnetPull(
  p: Pair,
  along: number,
  tilt: number,
  dt: number,
  foreign = false,
): boolean {
  const s = snap!;
  if (
    !magnets.on ||
    p.gap > MAGNET.reach ||
    along < 0 ||
    tilt > 1.2 ||
    p.speed > 4 ||
    s.thrust > 0 ||
    s.crew.out.length
  ) {
    return false;
  }
  if (tilt > 0.03 && control.sas !== "target") lineUp("", false, p);
  const to = sub(scale(p.axis, tilt > CATCH.tilt * 0.8 ? 1 : -0.1), p.d);
  const far = len(to); // not home before they face each other
  const want =
    foreign && online?.dock.busy
      ? ([0, 0, 0] as Vec3)
      : scale(
          to,
          Math.min(
            foreign && far < THEIRS.from ? THEIRS.fast : MAGNET.fast,
            0.15 + 0.5 * far,
          ) / Math.max(far, 1e-6),
        );
  const dv = sub(
    tilt > CATCH.tilt * 0.8 && far < 0.1 ? [0, 0, 0] : want,
    p.rel,
  );
  const n = len(dv);
  if (n > 1e-3) {
    send({
      type: "hit",
      dv: scale(dv, Math.min(0.3, (MAGNET.pull * dt) / n)),
      dw: [0, 0, 0],
      speed: 0,
      lost: [],
      dent: false,
      destroy: false,
    });
  }
  return true;
}

/** The targeted ship as this one sees it: where it is (from our middle to its, or to the port picked) and how big the two are. Null: nothing is known of it here. */
function targeted() {
  const s = snap;
  const own = live.idle.get(targetShip ?? "");
  const i = own ?? others.idle.get(targetShip ?? "");
  if (!s || !i?.craft || (s.mode !== "rails" && s.mode !== "flight"))
    return null;
  const o = own ? live.pose(own, s.t) : others.pose(i as Other, s.t);
  if (o?.body !== s.body) return null;
  const c = i.craft;
  const part = targetPart !== null && c.parts[targetPart] ? targetPart : null;
  const b = baseOf(c, i.v.state);
  const spot: Vec3 =
    part === null
      ? [0, (c.top[i.v.state.stageIdx] + b) / 2, 0]
      : add(
          c.parts[part].pos,
          orient(c.parts[part], [0, partDef(c.parts[part].def).h / 2, 0]),
        );
  const mine: Vec3 = [0, (craft.top[s.stageIdx] - baseOf(craft, s)) / 2, 0];
  const d = sub(
    add(o.r, qRotate(o.q, [spot[0], spot[1] - b, spot[2]])),
    add(s.r, qRotate(s.q, mine)),
  );
  const size = c.top[i.v.state.stageIdx] - b;
  const hull = (part === null ? size / 2 : size) + mine[1];
  const middle = add(s.r, qRotate(s.q, mine));
  return {
    s,
    o,
    c,
    part,
    d,
    far: len(d),
    hull,
    me: { r: middle, v: s.v },
    it: { r: add(middle, d), v: o.v },
  };
}

/** What the nav ball shows of the targeted ship: up to 50 km off how to meet it, and by a port how to dock. */
export function shipAim():
  | (ShipAim & {
      speed: number;
      above: number;
      distance: number;
      closest: number | null;
    })
  | null {
  const seen = browsing || mapMode ? null : targeted();
  if (!seen) return null;
  const { s, o, c, part, d, far, hull, me, it } = seen;
  const rel = sub(s.v, o.v);
  const speed = len(rel);
  if (far > 50_000) return null;
  // Straight lines will do for the next couple of minutes; further ahead, the closest approach of the two orbits.
  const soon = speed > 0.02 ? dot(d, rel) / (speed * speed) : -1;
  const later = caCur ? caCur.t - s.t : -1;
  const nums = {
    speed,
    above: len(o.r) - len(s.r),
    distance: far,
    closest:
      soon > 0 && soon < 120
        ? soon
        : later > 0
          ? later
          : soon > 0
            ? soon
            : null,
  };
  const at = scale(d, 1 / Math.max(far, 1e-6));
  const drift = speed > 0.03 ? scale(rel, 1 / speed) : null;
  const p =
    part !== null && docks(partDef(c.parts[part].def)) && far < 150
      ? portPair(targetShip!)
      : null;
  if (p?.theirs.part === part) {
    const along = dot(p.d, p.axis);
    if (along > 0) {
      return {
        at: null,
        drift,
        push: null,
        align: qRotate(facing(p), nose0(flownView(s.q))),
        off: scale(sub(p.d, scale(p.axis, along)), -1),
        ...nums,
      };
    }
  }
  const next = nextBurn(s, me, it, hull);
  // Too far for that: toward it, faster the farther it is, less what you are doing already.
  const go = sub(scale(at, Math.min(60, Math.max(0.3, far / PACE))), rel);
  return {
    at,
    drift,
    ...(next ?? {
      push:
        far > 20 && len(go) > 0.15 * Math.min(60, far / PACE) + 0.1
          ? norm(go)
          : null,
    }),
    align: null,
    off: null,
    ...nums,
  };
}
const nose0 = (q: Quat) => qRotate(q, [0, 1, 0]);

/** ms of real time from one look at the way to the targeted ship to the next. */
const LOOK = 250;
/** m: so far off the place aimed at it may pass once the first burn is done; from twice that on it is made good. */
const MISS = 10;
/** m/s: less than this for both burns is not worth making. */
const LITTLE = 3 * STILL;
/** What was found last, for which ship. on: when and where it is to stop, once it is on its way; mending: that has to be put right; stopping: that burn has begun; short: its thrusters have too little left for it (until it has stopped). */
let way: {
  key: string;
  at: number;
  on: { there: number; aim: Vec3 } | null;
  mending: boolean;
  stopping: boolean;
  short: boolean;
  show: Way | null;
} | null = null;
/** What the arrow shows, and what an order is told besides: the whole change the arrow is the way of, m/s; there; too little to get there with. */
type Way = Pick<ShipAim, "push" | "wait"> & {
  dv?: Vec3;
  done?: boolean;
  short?: boolean;
  cost?: ClosingIn["cost"];
};
/** closeIn's cost, told as the engine's and the thrusters'. */
const split = (p: { cost: number; rcs: number }) => ({
  main: p.cost - p.rcs,
  rcs: p.rcs,
});

/** m/s that its thrusters have propellant for. */
export const rcsHas = (s: Snapshot) =>
  rcsDv((s.rcs?.frac ?? 0) * rcsCap(craft, onShip), s.mass);
/** N its thrusters push with along one of its own axes (0 to 2), the way `to` (1 or -1). */
function thrusters() {
  const pods = craft.parts.reduce(
    (f, p, i) => f + (onShip(i) ? (RCS_POD[p.def]?.F ?? 0) : 0),
    0,
  );
  const jets = jetsOf(craft).filter((j) => onShip(j.i));
  return (a: number, to: number) =>
    jets.reduce((f, j) => f + Math.max(0, to * j.dir[a]) * j.F, pods);
}
/** m/s² its thrusters push it with, the way they do least, and its main engine. */
function pushesNow(s: Snapshot): Pushes {
  const push = thrusters();
  const least = Math.min(
    ...[0, 1, 2].flatMap((a) => [1, -1].map((to) => push(a, to))),
  );
  return {
    rcs: s.rcs && s.rcs.frac > 0 ? least / s.mass : 0,
    main: enginePush(s) / s.mass,
  };
}
/** Which way to push for the next burn of the cheapest way to a stop beside the targeted ship (closeIn). Null: there is none from here. */
function nextBurn(
  s: Snapshot,
  me: { r: Vec3; v: Vec3 },
  it: { r: Vec3; v: Vec3 },
  hull: number,
) {
  const key = `${simGen}/${s.body}/${targetShip}/${targetPart}`;
  const now = performance.now();
  if (way?.key !== key)
    way = {
      key,
      at: -Infinity,
      on: null,
      mending: false,
      stopping: false,
      short: false,
      show: null,
    };
  if (now - way.at < LOOK) return way.show;
  way.at = now;
  const has = rcsHas(s);
  return (way.show = seek(
    way,
    BODIES[s.body],
    s.t,
    me,
    it,
    { ...pushesNow(s), has },
    hull,
  ));
}
/** has: m/s that the thrusters have propellant for. Without enough of it the main engine makes both burns; with no such engine lit, there is nothing to show. */
function seek(
  w: NonNullable<typeof way>,
  b: Body,
  t: number,
  me: { r: Vec3; v: Vec3 },
  it: { r: Vec3; v: Vec3 },
  all: Pushes & { has: number },
  hull: number,
): Way | null {
  if (!all.rcs && !all.main) return null;
  if (w.short && !all.main && !w.stopping) {
    // (still told what it would take, so that it can be refused as any shortage is)
    const p = closeIn(b, me, it, all, hull);
    return { push: null, short: true, cost: p ? split(p) : undefined };
  }
  const push = w.short ? { ...all, rcs: 0 } : all;
  const again = () => seek(w, b, t, me, it, all, hull);
  const dear = (p: { rcs: number }) => (w.short = p.rcs > all.has);
  if (w.stopping) {
    const off = sub(me.r, it.r);
    const dv = sub(add(it.v, restBy(it.r, it.v, off)), me.v);
    if (len(dv) > STILL) {
      const size = len(dv);
      const rcs = byMain(size, push) ? 0 : size;
      return { push: norm(dv), dv, cost: split({ cost: size, rcs }) };
    }
    w.stopping = w.short = false;
    w.on = null;
    return again();
  }
  const free = () => closeIn(b, me, it, push, hull);
  if (w.on) {
    const left = w.on.there - t;
    const p =
      left > 1 ? closeIn(b, me, it, push, hull, { left, aim: w.on.aim }) : null;
    const wait = p ? left - burnOf(len(p.stop), push) / 2 : 0;
    if (left <= 1 || (p && wait <= 0)) {
      w.stopping = true;
      return again();
    }
    if (p) {
      const k = w.mending ? 1 : 2;
      w.mending = len(p.go) > k * Math.max(STILL, MISS / left);
      if (!w.mending) {
        // (on its way with no other engine: what there is goes into the stop)
        if (!w.short && all.main && dear(p)) return again();
        return { push: norm(p.stop), wait, dv: p.stop, cost: split(p) };
      }
      const other = free();
      if (!other || p.cost < other.cost + LITTLE)
        return { push: norm(p.go), dv: p.go, cost: split(p) };
    }
    w.on = null;
  }
  // Nearer than that place already, and no faster than one comes in to dock: that is flown by hand.
  const off = sub(me.r, it.r);
  if (len(off) < hull + offOf(push)) {
    const fast = len(sub(sub(me.v, it.v), restBy(it.r, it.v, off)));
    w.stopping = fast > Math.max(LITTLE, len(off) / PACE);
    return w.stopping ? again() : { push: null, done: true };
  }
  const p = free();
  if (!p) return null;
  if (p.cost < LITTLE) return { push: null, done: true };
  if (!w.short && dear(p)) return again();
  if (len(p.go) > Math.max(STILL, MISS / p.left))
    return { push: norm(p.go), dv: p.go, cost: split(p) };
  w.on = { there: t + p.left, aim: p.aim };
  w.mending = false;
  return { push: norm(p.stop), wait: p.left, dv: p.stop, cost: split(p) };
}

/** What the order `close_in` answers: the arrow's own answer, in numbers. */
export interface ClosingIn {
  /** Beside it and near enough to still: nothing is left to close. */
  done: boolean;
  /** The change of velocity that is next, m/s, world axes: to make now where wait is null. null: none. */
  burn: number[] | null;
  /** s until that one is to begin, coasting meanwhile; null: now. */
  wait: number | null;
  /** The main engine makes it, else the RCS thrusters; and how far to open the main engine for it, 0 to 1. */
  main: boolean;
  throttle: number;
  /** m from this ship to the middle of that one. */
  distance: number;
  /** m/s that the burns still to be made take, both of them: of the main engine, and of the RCS thrusters. */
  cost: { main: number; rcs: number };
  /** Too little RCS propellant for it, and no engine is lit: nothing to fly. */
  short: boolean;
}
/** How to close in on the targeted ship from here (closeIn, as the arrow on the ball says it); thrown: why that can't be told. */
export function closeInNow(): ClosingIn {
  const seen = targeted();
  if (!seen) throw new Error("Choose a ship near by as the target");
  const { s, far, hull, me, it } = seen;
  const way = nextBurn(s, me, it, hull);
  if (!way)
    throw new Error(
      "No way to close in from here: come within 10 km of a ship in orbit round this world, with RCS or a lit engine",
    );
  if (way.short && !way.cost)
    throw new Error("Not enough RCS propellant, and no engine is lit");
  const push = pushesNow(s);
  const size = way.dv ? len(way.dv) : 0;
  const main = !!way.dv && byMain(size, push);
  return {
    done: !!way.done,
    burn: way.dv ?? null,
    wait: way.wait ?? null,
    main,
    throttle: main && push.main ? Math.min(1, size / push.main) : 0,
    distance: far,
    cost: way.cost ?? { main: 0, rcs: 0 },
    short: !!way.short,
  };
}

/** The turn (world) that brings our port face to face with theirs. */
function facing(p: Pair): Quat {
  const to = scale(p.axis, -1);
  const ax = cross(p.own, to);
  const s = len(ax);
  const side =
    s > 1e-6
      ? scale(ax, 1 / s)
      : norm(cross(p.own, Math.abs(p.own[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]));
  return qAxisAngle(side, Math.atan2(s, dot(p.own, to)));
}

// ---- Grabbers: they need no port on the other side, only something to touch ---------------------------------------
/**
 * What a grabber has refused or let go of, until it is clear of it or has been closed: "claw part id/ship id". Kept on the
 * ship among its letBe, so a reload doesn't forget it; no ship's id begins as these do.
 */
const SPURNED = "claw:";
const spurned = (k: string) => letBe(SPURNED + k);
function spurn(k: string, on: boolean) {
  const me = live.active;
  if (me && spurned(k) !== on) live.letsBe(me, SPURNED + k, on);
}
/** Magnets already told to let go, by part, until they have. */
const dropping = new Set<number>();

/** Each frame: has an open grabber of this ship touched one of one's own? Nobody else's is ever looked at. */
function touch() {
  const s = snap!;
  if (changing || appMode !== "flight" || s.mode === "destroyed") return;
  craft.parts.forEach((p, i) => {
    if (!claws(partDef(p.def))) return;
    const key = `${flown.parts[i]?.id}/`;
    const state = s.mods?.[i]?.deploy;
    const magnet = magnetic(craft, s.mods, i);
    const held = magnet && holding(craft, i);
    if (held) {
      if (state?.open && !s.power?.dead) dropping.delete(i);
      else if (!dropping.has(i)) {
        dropping.add(i);
        void undock(held.part);
      }
      return;
    }
    dropping.delete(i);
    if (!state?.open) {
      for (const k of live.active?.letBe ?? [])
        if (k.startsWith(SPURNED + key)) spurn(k.slice(SPURNED.length), false);
      return;
    }
    if (
      state.at < 0.999 ||
      (magnet && !state.working) ||
      live.active?.state.lost.includes(i) ||
      live.active?.state.broken?.includes(i) ||
      !attachedAt(craft, p.seg, s.stageIdx) ||
      holding(craft, i)
    )
      return;
    for (const { i: o, at } of nearShips()) {
      const c = o.craft!;
      const t = clawTo(i, o, at);
      const k = key + o.v.id;
      if (!t || t.near > 0.5) spurn(k, false);
      if (!t || spurned(k) || !t.verdict) continue;
      spurn(k, true);
      if (t.verdict === "grab")
        return void grab(o.v.id, i, t.part, t.normal, magnet ? t.gap : null);
      showMsg(
        t.verdict === "fast"
          ? `Too fast to grab: ${t.speed.toFixed(1)} m/s, it takes ${(magnet ? MAGNETIC : CLUTCH).speed} m/s or less`
          : "Can't grab: meet it more face on",
      );
    }
  });
}
/** How the open grabber in part `claw` stands to one of those. */
function clawTo(
  claw: number,
  o: ReturnType<typeof nearShips>[number]["i"],
  at: ReturnType<typeof nearShips>[number]["at"],
) {
  const c = o.craft!;
  return touched(
    { c: craft, s: snap! },
    claw,
    { c, s: { ...o.v.state, r: at.r, v: at.v, q: at.q } },
    posed(c, o.v.state),
  );
}
/** The mods are being asked about a grab or a docking: no other is begun meanwhile. */
let asking = false;
/**
 * Asks the mods before two ships join. Not inside `alone`: a mod may take as long as it likes, and nothing else is to
 * wait for it, nor go unsaved. The clock stands, so that a slow answer finds the two as they met. False: refused, not
 * to be had, or the flight is another by now (which is left alone).
 */
async function mayDock(args: Record<string, unknown>) {
  asking = true;
  const gen = simGen;
  try {
    await pauseWorld();
    if (!(await stopped("before_dock", args))) return gen === simGen;
  } catch (e) {
    console.error(e);
    didntWork(e);
  } finally {
    asking = false;
  }
  if (gen === simGen) setWarp(0);
  return false;
}
/** One's own ships a grabber could reach: not one lent to or docked with another agency, nor people adrift. */
function nearShips() {
  const s = snap!;
  return [...live.idle.values()].flatMap((i) => {
    const c = i.craft;
    if (
      !c ||
      i.failed ||
      i.v.auto ||
      i.v.state.dock ||
      online?.dock.holds(i.v.id) ||
      isAdrift(c.parts[0]?.def)
    )
      return [];
    const at = live.pose(i, s.t);
    return at.body === s.body && len(sub(at.r, s.r)) < 200 ? [{ i, at }] : [];
  });
}
/** off: by its magnet, from so far (m); null: by its fingers. */
async function grab(
  id: string,
  claw: number,
  onto: number,
  normal: Vec3,
  off: number | null,
) {
  if (changing || asking) return;
  const held = lockedWhy("dock_lock");
  if (held) return showMsg(held); // (and likewise)
  const mate = live.idle.get(id)?.v.name ?? "";
  const args = { ship: live.active?.name ?? "", with: mate, grabbed: true };
  const asks = askedAbout("before_dock") > 0;
  // (refused: left alone until it has been let go of, spurned)
  if (asks && !(await mayDock(args))) return;
  return alone(async () => {
    await pauseWorld();
    const v = live.active;
    const i = live.idle.get(id);
    if (!v || !i?.craft || i.v.state.dock) return setWarp(0);
    // Looked at again after the mods' answer: the two may have come apart in the wait.
    if (asks) {
      const o = nearShips().find((x) => x.i.v.id === id);
      const t =
        o &&
        snap!.mods?.[claw]?.deploy?.open &&
        !holding(craft, claw) &&
        clawTo(claw, o.i, o.at);
      const most = (off !== null ? MAGNETIC : CLUTCH).speed;
      if (!t || t.near > 0.5 || t.speed > most) return setWarp(0);
      onto = t.part;
      normal = t.normal;
      if (off !== null) off = t.gap;
    }
    const a = flownSide(v);
    const b: Side = {
      name: i.v.name,
      craft: live.craftOf(i.v)!,
      c: i.craft,
      s: carryOn(
        i.v.state,
        i.track ??
          (await askPredictor<Track>({ kind: "track", save: i.v.state })),
        live.world.t,
      ),
    };
    const why = unready(a) ?? unready(b) ?? online?.cantJoin(a.craft, b.craft);
    if (why) {
      showMsg(`Can't grab: ${why}`);
      return setWarp(0);
    }
    // The fingers stop on a flat face; on the side of a tank no wider than them they reach a little further round.
    const p = b.c.parts[onto];
    const d = partDef(p.def);
    const round =
      !d.box &&
      d.rTop <= 1.6 * partDef(a.c.parts[claw].def).rTop &&
      Math.abs(dot(qRotate(b.s.q, orient(p, [0, 1, 0])), normal)) < 0.7;
    const pb = grabbedPort(
      a,
      claw,
      b,
      onto,
      normal,
      off !== null ? 1 : round ? 0.4 : 0.55,
      off ?? 0,
    );
    const gripAt = partAt(claw);
    live.join(id, join(a, gripPort(a.c, claw), b, pb));
    resume(v, `Holding ${b.name}`, "dock", {
      with: { id: i.v.id, name: b.name },
      port: { mine: claw, theirs: onto },
    });
    audio.play("dock_latch", { bus: "ship", route: "hull", at: gripAt });
    void live.save();
  });
}

/** Each frame: how the nearest port lies, and whether it has hold of ours. */
export function approach(t: number, dt: number) {
  if (changing || browsing || !snap || snap.effWarp > 4 || snap.effWarp <= 0)
    return;
  touch();
  let best: { id: string; p: Pair } | null = null;
  const near = matesNear();
  for (const s of near) {
    if (s.dist > 300) break;
    const p = portPair(s.id);
    if (p && (!best || p.gap < best.p.gap)) best = { id: s.id, p };
  }
  gently = gentle.on && (near[0]?.dist ?? Infinity) < GENTLE.within;
  // Asked of those ships themselves: until one is drawn (just undocked) it is among none of those near.
  for (const id of live.active?.letBe ?? []) {
    const apart = portPair(id);
    if (apart && apart.gap > MAGNET.reach + 2) keepApart(id, false);
  }
  if (!best || best.p.gap > 150) {
    setHeld(false);
    return;
  }
  // Somebody else's: only by their leave.
  const foreign = best.id.includes("/");
  const may = !foreign || online?.dock.coming === best.id;
  if (!may) online?.dock.offer(best.id, best.p);
  const { p, id } = best;
  const q = flownView(snap.q);
  const along = dot(p.d, p.axis);
  const side = sub(p.d, scale(p.axis, along));
  const aside = len(side);
  const tilt = tiltOf(p);
  // Which thrusters would bring it onto the line: the keys, largest first.
  const go = qRotate([-q[0], -q[1], -q[2], q[3]], scale(side, -1));
  const keys = (
    [
      ["L", "J"],
      ["H", "N"],
      ["I", "K"],
    ] as const
  )
    .map(([a, b], n) => ({ key: go[n] > 0 ? a : b, m: Math.abs(go[n]) }))
    .filter((x) => x.m > 0.1)
    .sort((a, b) => b.m - a.m);
  portShown = { id, part: p.theirs.part };
  portLie = { t, gap: p.gap, rate: p.rate, aside, tilt };
  if (!mapMode) {
    // (a phone has these figures in its dock)
    const lie = isMobile()
      ? along < 0
        ? "<br>Behind it"
        : ""
      : ` ${p.gap.toFixed(1)} m · ${p.rate <= 0 ? "closing" : "opening"} ${Math.abs(p.rate).toFixed(2)} m/s<br>${along < 0 ? "behind it" : `${aside.toFixed(1)} m off line${autoDock || !keys.length ? "" : ` (${keys.map((x) => x.key).join(" ")})`}`} · ${Math.round((tilt * 180) / Math.PI)}° off`;
    marker(
      "dockport",
      "ship near tgt",
      `<i></i><span>Port${lie}${held ? "<br>Magnets pulling" : gently && snap.rcs?.on && !autoDock ? "<br>Gentle thrusters" : ""}${may ? "" : online?.dock.expects(id) ? "<br>It is coming in: hold still" : online?.dock.waiting(id) ? "<br>Asked to dock" : "<br>Ask to dock first"}</span>`,
      relW(portAt(id, p.theirs, t)),
      true,
    );
  }
  const pulls = may && !letBe(id) && magnetPull(p, along, tilt, dt, foreign);
  if (pulls && !held) {
    showMsg("The port magnets have it");
    shots.caught(v3(relW(portAt(id, p.theirs, t))), v3(p.axis));
  }
  setHeld(pulls);
  if (
    !may ||
    p.gap > (foreign ? THEIRS.gap : CATCH.gap) ||
    tilt > CATCH.tilt ||
    letBe(id)
  )
    return;
  if (p.speed > CATCH.speed) {
    setLetBeNow(id);
    return showMsg(
      `Too fast to dock: ${p.speed.toFixed(1)} m/s, it takes ${CATCH.speed} m/s or less`,
    );
  }
  if (foreign) online?.dock.latch(id, p.mine, p.theirs);
  else void dock(id);
}

// Docking by itself: the ship it is going to, and the push it wants from the thrusters now (body axes, -1..1).
let autoPorts: [CPort, CPort] | null = null;
let nudge: Vec3 = [0, 0, 0];
/** The ship's time nudge was worked out at. */
let nudgedAt = 0;
/** s of the ship's time: two looks are never counted as closer than this. */
const BEAT = 0.1;
/** So much of the speed that is missing is to be made good from one look to the next: a push is held until the next, however long that is. */
const GAIN = 0.5;
/** Using this many times the RCS fuel the way takes (dockCost), and FREE m/s more, it isn't getting there: it stops. */
const FAR_OVER = 3;
const FREE = 2;
/** It stops too at this share of the tank it began with, unless the way itself takes it below that. */
const LEFT = 0.2;
/** m/s of RCS fuel (rcsHas): with less than this left it stops. */
let keep = 0;
let onLine = false;
let correcting = false;
/** m kept between the two hulls, however either is turned, on the way round to the side the port faces. */
const CLEAR = 10;
/** m it may drift in off the way round, and is still outside. */
const DRIFT = 1;
/** rad of the way round that is aimed at at once. */
const LEG = 0.5;
/** The balls about the hulls of the two (ballOf), as they were when it began: ours, theirs. */
let balls: [Ball, Ball] | null = null;
interface Ball {
  mid: Vec3;
  r: number;
}
/** What of it runs once, as the page loads: main.ts calls it. */
export function startDockingPiece() {
  onFlight(() => stopDocking(), "here");
}
export function stopDocking(say?: string) {
  setAutoDock((autoPorts = null));
  nudge = [0, 0, 0];
  if (say) showMsg(say);
}
/** Why it can't dock with that ship by itself, or null. Too little RCS fuel for it is refused as any shortage is (refuseFuel). */
export function noDocking(id: string): string | null {
  const s = snap;
  if (!s?.rcs || s.rcs.frac <= 0)
    return "It takes RCS thrusters with monopropellant";
  const p = portPair(id);
  if (!p) return "No free docking port of the same size on both ships";
  return refuseFuel(dockCost(id, p) * SPARE, "rcs") ? landRefused() : null;
}
export function startDocking(id: string) {
  const s = snap;
  if (!s || refused()) return;
  const why = noDocking(id);
  const p = portPair(id);
  if (why !== null || !p) return showMsg(why ?? "");
  // Its main engines off, as a part's menu has it: the throttle stays the player's. A lit solid motor has no off.
  for (const e of craft.engines)
    if (
      e.throttleable &&
      e.stage >= 0 &&
      e.stage < s.stageIdx &&
      onShip(e.part) &&
      engineNow(e.part).on
    )
      send({ type: "engine", part: e.part, on: false });
  if (!s.rcs?.on) send({ type: "rcs" });
  if (id.includes("/") && online?.dock.coming !== id)
    return online?.dock.askAndFly(id);
  keepApart(id, false);
  const has = rcsHas(s);
  const cost = dockCost(id, p);
  keep = Math.max(
    has - (FAR_OVER * cost + FREE),
    Math.min(has * LEFT, has - cost * SPARE),
  );
  nudge = [0, 0, 0];
  nudgedAt = s.t - 1;
  setAutoDock(id);
  autoPorts = [p.mine, p.theirs];
  balls = ballsOf(id);
  lineUp(id);
  showMsg(`Docking with ${shipName(id)}. Any control stops it`);
}

/** Dock with the port ahead, or stop that. */
export function dockAhead() {
  if (autoDock) stopDocking("Docking stopped");
  else if (portShown) startDocking(portShown.id);
}

/** The middle of what is solid of a ship, craft space, and how far that reaches from it. */
function ballOf(
  c: Compiled,
  s: Parameters<typeof posed>[1],
  on: (part: number) => boolean,
): Ball {
  const hulls = posed(c, s);
  const pts = hulls.flatMap((h) => (h.part < 0 || on(h.part) ? h.pts : []));
  const mid = [0, 1, 2].map((a) => {
    let [lo, hi] = [Infinity, -Infinity];
    for (const p of pts) {
      lo = Math.min(lo, p[a]);
      hi = Math.max(hi, p[a]);
    }
    return pts.length ? (lo + hi) / 2 : 0;
  }) as Vec3;
  return { mid, r: radiusOf(hulls, mid, on) };
}
function ballsOf(id: string): [Ball, Ball] {
  const { craft: c, state: o } = mateOf(id)!;
  return [
    ballOf(craft, snap!, onShip),
    ballOf(c, o, stillOn(c, o.stageIdx, o.lost ?? [])),
  ];
}

/** How the two lie, all from the target: d: from its port to ours; faced: the same once ours faces it; c: from its middle to ours; clear: m between the middles at which the hulls are sure to be CLEAR apart, and DRIFT over. */
interface Lie {
  d: Vec3;
  faced: Vec3;
  axis: Vec3;
  c: Vec3;
  clear: number;
}
/**
 * Which way to go now, and m to where it is to have slowed down. Outside the clear ball: to the port's line where that comes out
 * of it, or further out, and round the ball if it is in the way. Inside it: on, if it is before the port (the line may well
 * graze the hull there), else straight out first.
 */
function heading(l: Lie, on: boolean): { to: Vec3; far: number } {
  const { d, faced, axis, c, clear } = l;
  const off = len(c);
  const height = dot(faced, axis);
  const aside = len(sub(faced, scale(axis, height)));
  if (on || (off < clear && aside < 1 + height / 2)) {
    const out = on ? -0.1 : Math.max(3, dot(d, axis)); // off the line: hold off until it is on it
    const to = sub(scale(axis, out), d);
    return { to, far: len(to) };
  }
  if (off < clear - DRIFT) {
    const to = scale(off > 1e-6 ? c : axis, clear / Math.max(off, 1e-6) - 1);
    return { to, far: clear - off };
  }
  const home = sub(c, faced); // our middle, once docked
  const k = dot(home, axis);
  const gate =
    Math.sqrt(Math.max(0, k * k - dot(home, home) + clear * clear)) - k;
  return round(c, add(home, scale(axis, Math.max(gate, height))), clear);
}
/** From c to the place `to`, both from the middle of a ball of radius r and outside it: straight, or along the ball while it is in the way. */
function round(c: Vec3, to: Vec3, r: number): { to: Vec3; far: number } {
  const way = sub(to, c);
  const k = Math.min(1, -dot(c, way) / Math.max(dot(way, way), 1e-9));
  if (k <= 0 || len(add(c, scale(way, k))) > r - 0.01)
    return { to: way, far: len(way) };
  const u = norm(c);
  let n = cross(u, to);
  if (len(n) < 1e-3 * len(to))
    n = cross(u, Math.abs(u[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]); // right behind it: any way round is as long
  const touch = Math.acos(Math.min(1, r / len(c)));
  const leave = Math.acos(Math.min(1, r / len(to)));
  const all = Math.atan2(len(cross(u, to)), dot(u, to));
  const left =
    r * (Math.tan(touch) + Math.max(0, all - touch - leave) + Math.tan(leave));
  // A corner a leg on, so far out that the way there only touches the ball.
  const a = touch + LEG;
  const corner = scale(
    add(scale(u, Math.cos(a)), scale(cross(norm(n), u), Math.sin(a))),
    r / Math.cos(LEG),
  );
  const leg = sub(corner, c);
  return { to: leg, far: Math.min(left, len(leg)) };
}
function lieOf(id: string, p: Pair, [mine, its]: [Ball, Ball]): Lie {
  const s = snap!;
  const o = mateOf(id)!.at(s.t)!; // (portPair has had it)
  const own = qRotate(s.q, sub(mine.mid, p.mine.at)); // from our port to our middle
  const theirs = qRotate(o.q, sub(its.mid, p.theirs.at));
  return {
    d: p.d,
    faced: add(sub(p.d, qRotate(facing(p), own)), own),
    axis: p.axis,
    c: sub(add(p.d, own), theirs),
    clear: mine.r + its.r + CLEAR + DRIFT,
  };
}

/** m/s: how what is fixed to the other ship moves where ours is, as that one turns. */
function turningBy(id: string): Vec3 {
  const { t, r } = snap!;
  const o = mateOf(id)!;
  const now = o.at(t)!;
  const was = o.at(t - 1);
  if (!was) return [0, 0, 0];
  const [x, y, z, w] = now.q;
  const off = sub(r, now.r);
  return sub(off, qRotate(was.q, qRotate([-x, -y, -z, w], off)));
}

/** Is it on the port's line, facing it: may it go in? was: it was. */
function lined({ d, axis }: Lie, tilt: number, was: boolean) {
  const along = dot(d, axis);
  const aside = len(sub(d, scale(axis, along)));
  return (
    tilt < 0.15 &&
    along > -1 && // (its line goes on behind the port, through the ship)
    aside < (was ? 0.35 + 0.1 * Math.max(0, along) : 0.15)
  );
}
/** m/s against the other ship that it is to go at now. beat: s of the ship's time till it is looked at again. */
function speedFor(l: Lie, on: boolean, beat = BEAT): Vec3 {
  const { to, far } = heading(l, on);
  if (!on && far < 0.1) return [0, 0, 0]; // off the line and there: it waits, for its turn to be done
  // (and not so fast that it is past the place before the next look)
  const fast = Math.min(
    2,
    Math.max(0.05, Math.min(0.6 * Math.sqrt(0.05 * far), far / (2 * beat))),
  );
  return scale(to, fast / Math.max(len(to), 1e-6));
}
/** A correction once begun is finished; then it coasts until it is needed again. */
const corrects = (dv: Vec3, was: boolean) => len(dv) > (was ? 0.01 : 0.04);

/** s of one step of the way as dockCost goes through it, and the most of them. */
const PACES = { step: 0.5, most: 4000 };
/** m/s over the sum of the way: the thrusters don't bring it to rest at once (up to 0.2 in flights measured), and they burn for the turn to face the port too (0.01). */
const SETTLES = 0.25;
/** m/s of RCS fuel, as rcsHas counts them, that docking by itself takes from here: flyIn's own way, gone through ahead, with no help from the magnets. */
function dockCost(id: string, p: Pair): number {
  const start = lieOf(id, p, ballsOf(id));
  // (as it lies once it has turned)
  let l = { ...start, d: start.faced };
  const q = qmul(facing(p), snap!.q);
  let v = sub(p.rel, turningBy(id));
  let used = SETTLES;
  let on = false;
  let busy = false;
  for (let i = 0; i < PACES.most && len(l.d) > CATCH.gap; i++) {
    on = lined(l, 0, on);
    const dv = sub(speedFor(l, on), v);
    if ((busy = corrects(dv, busy))) {
      v = add(v, dv);
      // Along each of its own axes by itself, as the thrusters push; the first while it turns, however it lies then.
      const [x, y, z] = qRotate([-q[0], -q[1], -q[2], q[3]], dv);
      used += i
        ? (Math.abs(x) + Math.abs(y) + Math.abs(z)) / Math.sqrt(3)
        : len(dv);
    }
    const by = scale(v, PACES.step);
    const d = add(l.d, by);
    l = { ...l, d, faced: d, c: add(l.c, by) };
  }
  return used;
}

/**
 * The push for the thrusters now, asked at every reading of the controls: also while no picture is drawn (the map at rest,
 * another tab), or a push would stay on. Worked out anew for each state of the flight.
 */
export function dockPush(): Vec3 {
  const s = snap;
  if (changing || browsing || !s || s.effWarp > 4 || s.effWarp <= 0)
    return [0, 0, 0];
  if (s.t !== nudgedAt) flyIn(s);
  return held ? [0, 0, 0] : nudge;
}

/** Round to the side the port faces, onto its line some way out, then straight in: never faster than the thrusters can stop. */
function flyIn(s: Snapshot) {
  const beat = Math.max(BEAT, s.t - nudgedAt);
  nudgedAt = s.t;
  const p = portPair(autoDock!);
  const q = s.q;
  if (!p || p.gap > 400)
    return stopDocking("Docking stopped: the port is out of reach");
  if (s.rcs && s.rcs.frac <= 0)
    return stopDocking("Docking stopped: out of monopropellant");
  if (rcsHas(s) < keep)
    return stopDocking(
      "Docking stopped: it was using far too much RCS fuel, so the rest is kept",
    );
  const tilt = tiltOf(p);
  if (tilt > 0.02 && control.sas !== "target") lineUp(autoDock!, false);
  const l = lieOf(autoDock!, p, balls!);
  onLine = lined(l, tilt, onLine);
  const dv = sub(add(speedFor(l, onLine, beat), turningBy(autoDock!)), p.rel);
  correcting = corrects(dv, correcting);
  if (!correcting) return void (nudge = [0, 0, 0]);
  // As hard as it takes to get there by the next look, and no harder: full thrust until then overshoots, to and fro, till the tank is dry.
  const push = thrusters();
  nudge = qRotate([-q[0], -q[1], -q[2], q[3]], dv).map((x, a) => {
    const can = (push(a, Math.sign(x)) / s.mass) * beat;
    const share = can > 0 ? (GAIN * x) / can : Math.sign(x);
    return Math.max(-1, Math.min(1, Math.round(share * 20) / 20));
  }) as Vec3;
}

/** Turn our port to face theirs. */
export function lineUp(id: string, say = true, p = portPair(id)) {
  if (!p || refused()) return;
  steerTo(qmul(facing(p), snap!.q));
  if (say) showMsg("Turning to face the port. Move with the RCS thrusters");
}
export const flownSide = (v: Vessel): Side => ({
  name: v.name,
  craft: cloneCraft(flown),
  c: craft,
  s: v.state,
});
/** Moves a, as it is, so that its port lies on b's and looks into it: turned the shortest way, so it stays as upright as it was. */
function seat(a: Side, pa: CPort, b: Side, pb: CPort) {
  const at = (x: Side, p: CPort, q = x.s.q) =>
    qRotate(q, [p.at[0], p.at[1] - baseOf(x.c, x.s), p.at[2]]);
  const from = qRotate(a.s.q, pa.axis);
  const to = scale(qRotate(b.s.q, pb.axis), -1);
  const axis = cross(from, to);
  const sin = len(axis);
  const turn =
    sin > 1e-6
      ? qAxisAngle(scale(axis, 1 / sin), Math.atan2(sin, dot(from, to)))
      : null;
  if (turn) a.s.q = qNorm(qmul(turn, a.s.q));
  a.s.r = sub(add(b.s.r, at(b, pb)), at(a, pa));
  a.s.v = surfaceVelocity(BODIES[a.s.body], a.s.r);
}

async function dock(id: string) {
  if (changing || asking) return;
  const held = lockedWhy("dock_lock");
  const mate = live.idle.get(id)?.v.name ?? "";
  const args = { ship: live.active?.name ?? "", with: mate, grabbed: false };
  const gen = simGen;
  if (held || (askedAbout("before_dock") > 0 && !(await mayDock(args)))) {
    if (gen !== simGen) return;
    setLetBeNow(id);
    return stopDocking(held ?? undefined);
  }
  return alone(async () => {
    await pauseWorld();
    const v = live.active;
    const i = live.idle.get(id);
    const stay = (why: string) => {
      setLetBeNow(id);
      showMsg(why);
      setWarp(0);
    };
    if (!v || !i?.craft) return setWarp(0);
    const p = portPair(id);
    const a = flownSide(v);
    const b: Side = {
      name: i.v.name,
      craft: live.craftOf(i.v)!,
      c: i.craft,
      s: carryOn(
        i.v.state,
        i.track ??
          (await askPredictor<Track>({ kind: "track", save: i.v.state })),
        live.world.t,
      ),
    };
    const why = unready(a) ?? unready(b);
    if (why) return stay(`Can't dock: ${why}`);
    const no = online?.cantJoin(a.craft, b.craft);
    if (no) return stay(`Can't dock: together that is ${no}`);
    const pa =
      p &&
      freePorts(a.c, a.s).find(
        (x) => x.part === p.mine.part && x.end === p.mine.end,
      );
    // (out of the magnets' reach: it went its way while the mods were asked)
    if (!p || !pa || p.gap > MAGNET.reach || a.s.body !== b.s.body)
      return stay("Lost hold of the port");
    // One that stands on the ground stays as it stands: the one that came is set against its port, and the two are down together.
    if (b.s.mode === "landed" && !snap?.ground)
      return stay(`Set down first: ${b.name} stands on the ground`);
    const down = b.s.mode === "landed";
    if (down) seat(a, pa, b, p.theirs);
    const both = join(a, pa, b, p.theirs);
    if (down) {
      both.s.mode = "landed";
      grounded(both.s);
    }
    deeds.docked(v, i.v);
    const portAt = partAt(p.mine.part);
    live.join(id, both);
    resume(v, `Docked with ${b.name}`, "dock", {
      with: { id: i.v.id, name: b.name },
      port: { mine: p.mine.part, theirs: p.theirs.part },
    });
    audio.play("dock_latch", { bus: "ship", route: "hull", at: portAt });
    void live.save();
  });
}

export function undock(at: number) {
  if (refused()) return;
  // A grabber lets go anywhere: in the air, coasting, or standing on its wheels.
  const joint = craft.joints.find((j) => j.part === at);
  const claw = joint?.claw;
  const stands =
    snap?.mode === "landed" || (snap?.mode === "flight" && !!snap.ground);
  if (claw === undefined && snap?.mode !== "rails" && !stands)
    return showMsg(
      "Undock while coasting above the air, engines and thrusters quiet, or standing on the ground",
    );
  return alone(async () => {
    await pauseWorld();
    const v = live.active;
    const x = v && flownSide(v);
    const why = x && unready(x);
    if (!x || why) {
      if (why) showMsg(`Can't undock: ${why}`);
      return setWarp(0);
    }
    // On the ground both stay where they stand: rolling, they would be left in the middle of it.
    const down =
      x.s.mode === "landed" || (x.s.mode === "flight" && !!snap?.ground);
    if (down && len(sub(x.s.v, surfaceVelocity(BODIES[x.s.body], x.s.r))) > 1) {
      showMsg("Stop before letting go");
      return setWarp(0);
    }
    const { rest, other } = partShip(x, at, oreGoes);
    if (down) {
      for (const half of [other, rest]) {
        half.s.mode = "landed";
        grounded(half.s);
        // One that stood on the other, not on the ground, comes down by itself.
        const up = len(half.s.pf!) - BODIES[half.s.body].radius - half.s.gh!;
        if (up > 1) {
          half.s.mode = "flight";
          delete half.s.pf;
          delete half.s.qpf;
          delete half.s.gh;
        }
      }
    }
    // Control leaves a half with nobody and nothing to fly it, also one with an empty seat, for one that has.
    const over =
      (!manned(rest) && manned(other)) || (!flyable(rest) && flyable(other));
    const [mine, gone] = over ? [other, rest] : [rest, other];
    // What it uses and makes by itself from now on.
    gone.s =
      (
        await idleRun({
          craft: crewed(gone.c, gone.s),
          save: gone.s,
          settle: true,
        })
      ).save ?? gone.s;
    const portAt = partAt(at);
    const o = live.part(mine, gone);
    setLetBeNow(o.id);
    if (claw !== undefined) spurn(`${x.craft.parts[claw].id}/${o.id}`, true);
    setOreGoes("both");
    resume(
      v,
      `${claw === undefined ? "Undocked from" : "Let go of"} ${o.name}`,
      "undock",
      {
        with: { id: o.id, name: o.name },
        port: { mine: at },
      },
    );
    audio.play("dock_release", { bus: "ship", route: "hull", at: portAt });
    void live.save();
  });
}

/** Where a part of the ship flown is in the scene, for a sound made there. In the map, nowhere. */
function partAt(i: number) {
  const p = craft.parts[i];
  if (!p || mapMode) return undefined;
  return rocket
    .inGroup(p.pos)
    .applyQuaternion(rocket.group.quaternion)
    .add(rocket.group.position);
}

/** The pod seals round whoever is in it and goes off: it is a ship of its own from now on, and the one being flown. */
export function sealPod(at: number) {
  if (refused()) return;
  return alone(async () => {
    await pauseWorld();
    const v = live.active;
    const x = v && flownSide(v);
    const why = x ? cantSeal(x, at) : "It is gone";
    if (!v || !x || why) {
      showMsg(why!);
      return setWarp(0);
    }
    const sealAt = partAt(at);
    const { pod, rest } = letPodGo(x, at);
    if (rest) {
      // What it uses and makes by itself from now on. (One coming down is flown on by the world, like any other left to itself.)
      if (rest.s.mode === "rails") {
        rest.s =
          (
            await idleRun({
              craft: crewed(rest.c, rest.s),
              save: rest.s,
              settle: true,
            })
          ).save ?? rest.s;
      }
      live.part(pod, rest);
    } else live.refit(v, pod);
    resume(
      v,
      isBeacon(pod.craft) ? "The raft is away" : "The pod is sealed and away",
      "undock",
    );
    audio.play("pod_seal", { bus: "ship", route: "hull", at: sealAt });
    void live.save();
  });
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function setUpDocking() {
  setMagnets(keptOn("spacerace.magnets"));
  setGentle(keptOn("spacerace.gentleRcs"));
}
