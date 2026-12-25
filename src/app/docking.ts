/** Docking (vessel/dock.ts), as the page has it. */
import { stopped } from "../gate/asks";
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
  setAutoDock,
} from "./ctx";
import { send, showMsg, refused, onFlight } from "./simLink";
import { online, type Mate, type Pair } from "./online";
import {
  cloneCraft,
  type CPort,
  orient,
  attachedAt,
  isAdrift,
} from "../vessel/craft";
import { BODIES, bodyPos, surfaceVelocity } from "../sim/bodies";
import { type Other } from "../world/others";
import { audio } from "../audio/engine";
import { setWarp } from "./viewState";
import { askPredictor } from "./targeting";
import { type Track, carryOn } from "../sim/idle";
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
  holding,
  gripPort,
  grabbedPort,
  grounded,
  touched,
  CLUTCH,
  MAGNETIC,
  magnetic,
} from "../vessel/dock";
import { claws } from "../vessel/pointSize";
import { posed } from "../world/solid";
import { navPort, oreGoes, setOreGoes } from "./partMenus";
import { type ShipAim } from "../render/navball";
import { partDef } from "../vessel/catalog";
import { docks } from "../vessel/pointSize";
import { isMobile } from "../ui/mobile";
import { cantSeal, letPodGo } from "../vessel/lifepod";
import { isBeacon } from "../world/castaways";
import { shipName } from "./othersView";
import { resume } from "./switching";
import { alone, pauseWorld } from "./openWorld";
import { steerTo } from "./controls";
import { marker } from "./frameHud";
import { v3 } from "./frameTools";

/** How close, how straight (rad) and how slow (m/s) two ports have to be for the latches to take hold. */
const CATCH = { gap: 0.4, tilt: 0.21, speed: 1 };

/** Another agency's port takes hold only once their game has answered: from a little further off, and slower. */
const THEIRS = { gap: 0.6, fast: 0.3, from: 1.5 };

/** Just undocked from this ship, or it can't dock as it is: not again until it has been out of reach. */
export let letBe: string | null = null;
export const setLetBeNow = (v: typeof letBe) => (letBe = v);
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

/** What the nav ball shows of the targeted ship: up to 50 km off how to meet it, and by a port how to dock. */
export function shipAim():
  | (ShipAim & {
      speed: number;
      above: number;
      distance: number;
      closest: number | null;
    })
  | null {
  const s = snap;
  const own = live.idle.get(targetShip ?? "");
  const i = own ?? others.idle.get(targetShip ?? "");
  if (
    !s ||
    !i?.craft ||
    browsing ||
    mapMode ||
    (s.mode !== "rails" && s.mode !== "flight")
  )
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
  const far = len(d);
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
        align: qRotate(facing(p), nose0(s.q)),
        off: scale(sub(p.d, scale(p.axis, along)), -1),
        ...nums,
      };
    }
  }
  // Best way to meet it: toward it, faster the farther it is, less what you are doing already.
  const go = sub(scale(at, Math.min(60, Math.max(0.3, far / 60))), rel);
  return {
    at,
    drift,
    push:
      far > 20 && len(go) > 0.15 * Math.min(60, far / 60) + 0.1
        ? norm(go)
        : null,
    align: null,
    off: null,
    ...nums,
  };
}
const nose0 = (q: Quat) => qRotate(q, [0, 1, 0]);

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
/** What a grabber has refused or let go of, until it is clear of it or has been closed: "claw part id/ship id". */
const spurned = new Set<string>();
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
      for (const k of spurned) if (k.startsWith(key)) spurned.delete(k);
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
      const t = touched(
        { c: craft, s },
        i,
        { c, s: { ...o.v.state, r: at.r, v: at.v, q: at.q } },
        posed(c, o.v.state),
      );
      const k = key + o.v.id;
      if (!t || t.near > 0.5) spurned.delete(k);
      if (!t || spurned.has(k) || !t.verdict) continue;
      spurned.add(k);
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
function grab(
  id: string,
  claw: number,
  onto: number,
  normal: Vec3,
  off: number | null,
) {
  return alone(async () => {
    const mate = live.idle.get(id)?.v.name ?? "";
    const args = { ship: live.active?.name ?? "", with: mate, grabbed: true };
    const held = lockedWhy("dock_lock");
    if (held) return showMsg(held); // (and likewise)
    if (await stopped("before_dock", args)) return; // (left alone until it has been let go of: spurned)
    await pauseWorld();
    const v = live.active;
    const i = live.idle.get(id);
    if (!v || !i?.craft || i.v.state.dock) return setWarp(0);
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
    live.join(id, join(a, gripPort(a.c, claw), b, pb));
    resume(v, `Holding ${b.name}`, "dock", {
      with: { id: i.v.id, name: b.name },
      port: { mine: claw, theirs: onto },
    });
    audio.play("dock_latch", { bus: "ship", route: "hull" });
    void live.save();
  });
}

/** Each frame: how the nearest port lies, and whether it has hold of ours. */
export function approach(t: number, dt: number) {
  if (changing || browsing || !snap || snap.effWarp > 4 || snap.effWarp <= 0) {
    nudge = [0, 0, 0];
    return;
  }
  touch();
  let best: { id: string; p: Pair } | null = null;
  const near = matesNear();
  for (const s of near) {
    if (s.dist > 300) break;
    const p = portPair(s.id);
    if (p && (!best || p.gap < best.p.gap)) best = { id: s.id, p };
  }
  gently = gentle.on && (near[0]?.dist ?? Infinity) < GENTLE.within;
  if (letBe && (best?.id !== letBe || best.p.gap > MAGNET.reach + 2))
    letBe = null;
  if (autoDock) flyIn();
  if (!best || best.p.gap > 150) {
    setHeld(false);
    return;
  }
  // Somebody else's: only by their leave.
  const foreign = best.id.includes("/");
  const may = !foreign || online?.dock.coming === best.id;
  if (!may) online?.dock.offer(best.id, best.p);
  const { p, id } = best;
  const q = snap.q;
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
  const pulls = may && letBe !== id && magnetPull(p, along, tilt, dt, foreign);
  if (pulls) nudge = [0, 0, 0];
  if (pulls && !held) {
    showMsg("The port magnets have it");
    shots.caught(v3(relW(portAt(id, p.theirs, t))), v3(p.axis));
  }
  setHeld(pulls);
  if (
    !may ||
    p.gap > (foreign ? THEIRS.gap : CATCH.gap) ||
    tilt > CATCH.tilt ||
    letBe === id
  )
    return;
  if (p.speed > CATCH.speed) {
    letBe = id;
    return showMsg(
      `Too fast to dock: ${p.speed.toFixed(1)} m/s, it takes ${CATCH.speed} m/s or less`,
    );
  }
  if (foreign) online?.dock.latch(id, p.mine, p.theirs);
  else void dock(id);
}

// Docking by itself: the ship it is going to, and the push it wants from the thrusters now (body axes, -1..1).
let autoPorts: [CPort, CPort] | null = null;
export let nudge: Vec3 = [0, 0, 0];
let onLine = false;
let correcting = false;
/** What of it runs once, as the page loads: main.ts calls it. */
export function startDockingPiece() {
  onFlight(() => stopDocking(), "here");
}
export function stopDocking(say?: string) {
  setAutoDock((autoPorts = null));
  nudge = [0, 0, 0];
  if (say) showMsg(say);
}
/** Why it can't dock with that ship by itself, or null. */
export function noDocking(id: string): string | null {
  const s = snap;
  if (!s?.rcs || s.rcs.frac <= 0)
    return "It takes RCS thrusters with monopropellant";
  if (s.thrust > 0) return "Cut the engines first";
  return portPair(id)
    ? null
    : "No free docking port of the same size on both ships";
}
export function startDocking(id: string) {
  const s = snap;
  if (!s || refused()) return;
  const why = noDocking(id);
  const p = portPair(id);
  if (why !== null || !p) return showMsg(why ?? "");
  if (!s.rcs?.on) send({ type: "rcs" });
  if (id.includes("/") && online?.dock.coming !== id)
    return online?.dock.askAndFly(id);
  letBe = null;
  setAutoDock(id);
  autoPorts = [p.mine, p.theirs];
  lineUp(id);
  showMsg(`Docking with ${shipName(id)}. Any control stops it`);
}

/** Dock with the port ahead, or stop that. */
export function dockAhead() {
  if (autoDock) stopDocking("Docking stopped");
  else if (portShown) startDocking(portShown.id);
}

/** Onto the port's line first, some way out, then straight in: never faster than the thrusters can stop. */
function flyIn() {
  const p = portPair(autoDock!);
  const q = snap!.q;
  if (!p || p.gap > 400)
    return stopDocking("Docking stopped: the port is out of reach");
  if (snap!.rcs && snap!.rcs.frac <= 0)
    return stopDocking("Docking stopped: out of monopropellant");
  const along = dot(p.d, p.axis);
  const aside = len(sub(p.d, scale(p.axis, along)));
  const tilt = tiltOf(p);
  if (tilt > 0.02 && control.sas !== "target") lineUp(autoDock!, false);
  onLine =
    tilt < 0.15 && aside < (onLine ? 0.35 + 0.1 * Math.max(0, along) : 0.15);
  const out = onLine ? -0.1 : Math.max(3, along); // off the line: hold off until it is on it
  const to = sub(scale(p.axis, out), p.d);
  const far = len(to);
  const fast = Math.min(2, Math.max(0.05, 0.6 * Math.sqrt(0.05 * far)));
  const dv = sub(scale(to, fast / Math.max(far, 1e-6)), p.rel);
  // A correction once begun is finished; then it coasts until it is needed again.
  correcting = len(dv) > (correcting ? 0.01 : 0.04);
  nudge = !correcting
    ? [0, 0, 0]
    : (qRotate([-q[0], -q[1], -q[2], q[3]], dv).map((x) =>
        Math.max(-1, Math.min(1, Math.round(x * 1200) / 20)),
      ) as Vec3);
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

function dock(id: string) {
  return alone(async () => {
    const mate = live.idle.get(id)?.v.name ?? "";
    const args = { ship: live.active?.name ?? "", with: mate, grabbed: false };
    const held = lockedWhy("dock_lock");
    if (held || (await stopped("before_dock", args))) {
      letBe = id;
      return stopDocking(held ?? undefined);
    }
    await pauseWorld();
    const v = live.active;
    const i = live.idle.get(id);
    const stay = (why: string) => {
      letBe = id;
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
    if (!p || !pa || a.s.body !== b.s.body)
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
    live.join(id, both);
    resume(v, `Docked with ${b.name}`, "dock", {
      with: { id: i.v.id, name: b.name },
      port: { mine: p.mine.part, theirs: p.theirs.part },
    });
    audio.play("dock_latch", { bus: "ship", route: "hull" });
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
    const [mine, gone] =
      !flyable(rest) && flyable(other) ? [other, rest] : [rest, other];
    // What it uses and makes by itself from now on.
    gone.s =
      (
        await idleRun({
          craft: crewed(gone.c, gone.s),
          save: gone.s,
          settle: true,
        })
      ).save ?? gone.s;
    const o = live.part(mine, gone);
    letBe = o.id;
    if (claw !== undefined) spurned.add(`${x.craft.parts[claw].id}/${o.id}`);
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
    audio.play("dock_release", { bus: "ship", route: "hull" });
    void live.save();
  });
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
    audio.play("pod_seal", { bus: "ship", route: "hull" });
    void live.save();
  });
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function setUpDocking() {
  setMagnets(keptOn("spacerace.magnets"));
  setGentle(keptOn("spacerace.gentleRcs"));
}
