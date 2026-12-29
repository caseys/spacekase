/** Auto burn: flying the next maneuver node, and a suborbital flight to the target (two maneuvers, leave and land). */
import {
  type Vec3,
  len,
  dot,
  scale,
  norm,
  qRotate,
  sub,
  add,
} from "../sim/vec";
import {
  snap,
  appMode,
  craft,
  live,
  setThrottleTarget,
  control,
  hopping,
  others,
  warpIdx,
  simGen,
  browsing,
  queue,
  autoExec,
  targetShip,
  setAutoExec,
  setHopping,
  BY_BASE,
  nodeEl,
  setNodeSummary,
  setAutoBurn,
  autoBurn,
} from "./ctx";
import {
  burnTime,
  addNode,
  removeNode,
  askPredictor,
  ableNow,
  phasesNow,
  remainingNow,
  willBurnNow,
  nextBurn,
  missed,
  turnFor,
  burnStart,
  refreshLines,
} from "./targeting";
import {
  burnName,
  editNode,
  nodeBuilt,
  queueView,
  setNodeBuilt,
} from "./nodePanel";
import { BODIES } from "../sim/bodies";
import { ranElsewhere, send, showMsg } from "./simLink";
import { uiHooks } from "../plugins/ui";
import { setWarp } from "./viewState";
import type { CutOrder, Snapshot } from "../sim/protocol";
import { atBody } from "../sim/axis";
import { surfaceVelocity } from "../sim/bodies";
import { regionOnGround } from "../world/regionNow";
import { cantPut, latLon } from "../world/sites";
import { clearDebrisAt, takesRoom } from "./wrecks";
import { easily, type Lander } from "../sim/landing";
import { fmtDist, fmtTime } from "../ui/hud";
import { happened } from "../plugins/commands";
import { setRung } from "./transferTab";
import { dropsMore } from "./nextStep";
import { onShip } from "./partMenus";
import { groundUnder } from "../terrain/height";
import { wontStage } from "../vessel/staging";
import {
  type Suborbital,
  type Order,
  type LandingPlan,
  order,
  legsDue,
  later,
  landable,
  withSpare,
  waits,
  HASTE,
} from "../sim/suborbital";
import { landerOf } from "../vessel/lander";
import { attachedAt } from "../vessel/craft";
import { partDef } from "../vessel/catalog";
import { lostIn } from "../sim/switches";
import { burnWarpIdx, capBurnWarp } from "../ui/autoBurnWarp";
import { STAGE_GAP } from "../sim/engines";
import { PHYSICS_WARP_MAX } from "../config";
import { groundAimed, shipWorld, shipName } from "./othersView";
import { html } from "./ownShips";
import { setHold } from "./controls";
import { rcsHas } from "./docking";
import { ownSites } from "./worldNow";

// ---- Auto burn: the state of flying the next maneuver node (the flying is further down: autoPilot) ----

/** The autopilot is flying a planned burn: the ship does that by itself, orders or no orders. */
export let flyingPlan = false;

/** The first burn is flown: the next takes its place, and all of them are worked out again from the path really flown. */
function burnDone() {
  const n = queue[0];
  if (!n) return;
  removeNode(n);
  happened("burnDone");
  uiHooks.emit("burnDone", {});
  setRung(null);
  // It was for these: left on, the press that is asked for at the next burn would turn it off.
  if (!queue.length) setAutoExec(false);
  showMsg(
    queue.length
      ? `Burn complete. Next: ${burnName(queue[0])}`
      : "Burn complete",
  );
}

// ---- A suborbital flight to the target (src/sim/suborbital.ts): two maneuvers, leave and land ----
let subBusy = false;

/** ms between two looks at whether one could go there. */
const LOOK = 250;
/** The last look: when, and of which flight to which ship. */
let looked = { at: -Infinity, gen: -1, to: null as string | null };

/** Where one could go from here: a free spot by the base aimed at, or a little short of the ship. Null: nowhere. */
function subPlace(s: Snapshot): { key: string; name: string; to: Vec3 } | null {
  const B = BODIES[s.body];
  const w =
    targetShip !== null && s.ground && !s.drive && !s.pad && !B.atmosphere
      ? shipWorld(targetShip, s.t)
      : null;
  if (!w || w.orbit || w.body !== s.body) return null;
  const R = B.radius;
  const me = atBody(B, s.t, s.r);
  const at = norm(atBody(B, s.t, w.r0));
  const far = len(sub(at, norm(me))) * R;
  if (far < 400) return null;
  const aim = groundAimed();
  if (aim && !aim.at) return null;
  const d = aim?.at ?? norm(add(at, scale(sub(norm(me), at), 60 / far)));
  const high = len(me) - R - groundUnder(s.body, me);
  return {
    key: `${simGen} ${targetShip}`,
    name: shipName(targetShip!) ?? "",
    to: scale(d, R + groundUnder(s.body, d) + high),
  };
}

/** What the stage it is in can burn now. */
const subCan = () => (snap && ableNow(snap)[0]) ?? null;
const subPush = () => {
  const p = subCan();
  return p && p.F > 0 ? { F: p.F, mdot: p.mdot, m0: p.m0 } : null;
};
let subOrd: { s: Snapshot; f: Suborbital; o: Order } | null = null;
export function subOrder(): Order | null {
  const s = snap;
  const f = hopping?.f;
  if (!s || !f) return null;
  if (subOrd?.s !== s || subOrd.f !== f) {
    // On the ground the plan waits for whoever flies it.
    const o = order(BODIES[s.body], f, {
      t: hopping!.on ? s.t : f.leave.t0,
      r: s.r,
      v: s.v,
      mass: s.mass,
      F: subPush()?.F ?? 1,
    });
    subOrd = {
      s,
      f,
      o: hopping!.on
        ? o
        : { ...o, dir: norm(s.r), throttle: 0, dv: f.leave.dv },
    };
  }
  return subOrd.o;
}

/** Plans it while the ship stands there, notices that it leaves, and plans its landing again once it coasts. */
function watchSub() {
  const s = snap;
  const now = performance.now();
  if (hopping?.gen === -1) {
    if (!s || appMode !== "flight") return;
    hopping.gen = simGen;
  } // as it was when the world was left
  if (
    !s ||
    browsing ||
    appMode !== "flight" ||
    s.mode === "destroyed" ||
    (hopping && hopping.gen !== simGen)
  ) {
    if (hopping?.on) setAutoExec(false);
    setHopping(null);
    return;
  }
  if (hopping?.on) {
    const f = hopping.f!;
    const me = hopping;
    if (!s.ground) me.up = true;
    else if (!me.up) {
      // nothing lifts it: it lies on its side, say
      if (s.t < f.leave.t0 + 8) return;
      if (autoExec) {
        control.throttle = 0;
        setThrottleTarget(null);
        control.sas = "stability";
        setAutoExec(false);
        showMsg("It doesn't lift off: Auto burn stopped");
      }
      setHopping(null);
      return;
    }
    // What it was planned with has gone since: nothing of it is flown. (Engines only switched off meanwhile have until the burn.)
    if (f.orbit && s.t < f.leave.t0) {
      const need = withSpare(f.dv);
      if (need > fuelIn("stage") && (subCan() || s.t > f.leave.t0 - 5)) {
        dropLand();
        refuseFuel(need, "stage");
        return;
      }
      if (aimMoved(s, f)) return;
    }
    // By hand, time warp stops before each burn of a landing.
    if (f.orbit && s.effWarp > 1 && !autoExec) {
      const left = (s.t < f.leave.t0 ? f.leave.t0 : f.land.t0) - s.t;
      if (left > 0 && left < 20 + 0.2 * s.effWarp) setWarp(0);
    }
    if (s.ground && s.t > f.land.t0) {
      if (autoExec) {
        control.throttle = 0;
        setThrottleTarget(null);
        control.sas = "stability";
        setAutoExec(false);
      }
      showMsg(`Landed at ${hopping.name}`);
      setHopping(null);
      return;
    }
    if (
      s.thrust > 0 ||
      s.t < f.leave.t1 + 1 ||
      s.t > f.land.t0 - 2 ||
      subBusy ||
      (hopping.again && !(hopping.again === 1 && s.t > f.land.t0 - 20))
    ) {
      return;
    }
    const push = subPush();
    if (!push) return;
    subBusy = true;
    hopping.again++;
    void askPredictor<Suborbital | null>({
      kind: "landAgain",
      body: s.body,
      f,
      s: { t: s.t, r: s.r, v: s.v },
      to: hopping.to,
      push,
    })
      .then((got) => {
        if (hopping !== me) return;
        if (got) {
          me.f = got;
          return;
        }
        if (me.again > 1) return; // the first one still holds
        setHopping(null);
        setAutoExec(false);
        control.sas = "stability";
        showMsg(`The path no longer comes down at ${me.name}: land by hand`);
      })
      .finally(() => {
        subBusy = false;
      });
    return;
  }
  // By hand it begins when the ship lifts off.
  if (hopping?.f && (!s.ground || (s.thrust > 0 && !autoExec))) {
    leaveSub(s.t);
    return;
  }
  if (!s.ground) {
    setHopping(null);
    return;
  }
  if (
    hopping &&
    now - hopping.asked < 3000 &&
    hopping.key === `${simGen} ${targetShip}`
  )
    return;
  if (
    now - looked.at < LOOK &&
    looked.gen === simGen &&
    looked.to === targetShip
  )
    return;
  looked = { at: now, gen: simGen, to: targetShip };
  const at = subPlace(s);
  if (!at) {
    if (hopping && autoExec) setAutoExec(false);
    setHopping(null);
    return;
  }
  if (hopping?.key !== at.key) {
    setHopping({
      ...at,
      from:
        ownSites()
          .map((x) => ({
            x,
            d:
              len(sub(norm(x.dir), norm(atBody(BODIES[s.body], s.t, s.r)))) *
              BODIES[s.body].radius,
          }))
          .filter((x) => x.d < BY_BASE && BODIES[s.body].id === x.x.body)
          .sort((a, b) => a.d - b.d)[0]?.x.name ?? "",
      f: null,
      why: "Working it out",
      on: false,
      up: false,
      again: 0,
      asked: 0,
      gen: simGen,
    });
  }
  if (subBusy) return;
  const me = hopping!;
  const push = subPush();
  me.asked = now;
  me.to = at.to;
  if (!push) {
    me.f = null;
    me.why =
      s.stageIdx > 0
        ? "No engine that works is lit, on and has fuel"
        : "Light an engine first";
    return;
  }
  if (dot(qRotate(s.q, [0, 1, 0]), norm(s.r)) < 0.85) {
    me.f = null;
    me.why = "It has to stand upright";
    return;
  }
  subBusy = true;
  void askPredictor<Suborbital | string>({
    kind: "suborbital",
    body: s.body,
    from: atBody(BODIES[s.body], s.t, s.r),
    to: at.to,
    t: s.t,
    push,
  })
    .then((got) => {
      if (hopping !== me || me.on) return;
      me.f = typeof got === "string" ? null : got;
      me.why = typeof got === "string" ? got : "";
      refreshLines();
    })
    .finally(() => {
      subBusy = false;
    });
}
// ---- A landing from orbit (suborbital.ts fromOrbit): flown, saved and planned again as the flights above ----

/** s from asking for a landing to its first burn: time to turn the ship. */
const TURN = 60;
let landBusy = false;
/** Land has to be told to fly where a place takes more over a landing anywhere than both this much of that one's cost and HASTE. */
const DEAR = 0.25;
/** Which fuel an autopilot goes by: of the stage it is in, or of every stage it will fire, for one that fires them itself (willBurn). */
export type FuelFrom = "stage" | "ship" | "rcs";
/** m/s in it now. */
const fuelIn = (from: FuelFrom): number =>
  from === "rcs"
    ? snap
      ? rcsHas(snap)
      : 0
    : from === "stage"
      ? (subCan()?.dv ?? 0)
      : snap
        ? willBurnNow(snap)
        : 0;
/** The burns planned, as the player has them: another once one is added, changed, flown or deleted. */
const queueKey = () => queue.map((n) => `${n.id}:${n.ver}`).join();
/**
 * Why an autopilot refuses: said until what it goes by has changed (fuel enough, a stage fired, other burns planned, another
 * target, landed or lifted off) or a plan is flown. short: it is the fuel, how much it takes and of which; dv: m/s the stage had then.
 */
let refusal: {
  text: string;
  short: { need: number; from: FuelFrom } | null;
  queue: string;
  at: number;
  gen: number;
  stage: number;
  body: number;
  ground: boolean;
  to: string | null;
  dv: number;
} | null = null;
const refusing = () => {
  const s = snap;
  if (
    refusal &&
    (!s ||
      hopping?.on ||
      !!s.ground !== refusal.ground ||
      targetShip !== refusal.to ||
      refusal.gen !== simGen ||
      refusal.stage !== s.stageIdx ||
      refusal.body !== s.body ||
      refusal.queue !== queueKey() ||
      (refusal.short
        ? fuelIn(refusal.short.from) >= refusal.short.need
        : fuelIn("stage") > refusal.dv + 1))
  )
    refusal = null;
  return refusal;
};
/** For the cards: why it is refused; empty when it is not. */
export const landRefused = () => refusing()?.text ?? "";
/** ms that the cockpit's fuel light flashes when it is the fuel. */
const FLASHES = 10_000;
export const landShort = () => {
  const r = refusing();
  return !!r?.short && performance.now() - r.at < FLASHES;
};
function refuse(
  s: Snapshot,
  text: string,
  short: NonNullable<typeof refusal>["short"] = null,
) {
  refusal = {
    text,
    short,
    queue: queueKey(),
    at: performance.now(),
    gen: simGen,
    stage: s.stageIdx,
    body: s.body,
    ground: !!s.ground,
    to: targetShip,
    dv: fuelIn("stage"),
  };
  showMsg(text);
}
/**
 * Would it get further without something it carries along? What it is docked with; and off the ground, a stage: on the pad it
 * stands on the one it climbs with, and with every stage counted firing one adds nothing.
 */
const tooMuch = (s: Snapshot, from: FuelFrom) =>
  !!s.dock ||
  craft.joints.some((j) => onShip(j.part)) ||
  (from === "stage" && !s.ground && dropsMore(s));
/** What is said where there isn't the fuel for it, and what may be done about it; "" where there is. */
export function shortOf(need: number, from: FuelFrom): string {
  const by = need - fuelIn(from);
  if (!snap || by <= 0) return "";
  const short = `Short by ${Math.ceil(by)} m/s`;
  if (from === "rcs") return `${short} of RCS fuel`;
  return tooMuch(snap, from)
    ? `${short}. Do you need to undock or stage?`
    : short;
}
/**
 * Every autopilot asks this before it flies: is there the fuel for it? True: refused, and the card, the cockpit's screen and its
 * fuel light say so. need: m/s, with whatever the caller wants to spare.
 */
export function refuseFuel(need: number, from: FuelFrom): boolean {
  const text = shortOf(need, from);
  if (!snap || !text) return false;
  refuse(snap, text, { need, from });
  return true;
}
/** What Auto burn wants of the fuel, over what all the burns planned take; and so a launch to the target, over its climb. */
export const SPARE = 1.05;
/** Auto burn asks for all the burns planned, of every stage that it will fire itself (stageOn). True: refused. */
export const refuseBurns = () =>
  !!nextBurn() && refuseFuel(queueView().total * SPARE, "ship");
/** s later than the soonest that the burn has been put, with Earlier and Later, where no place is aimed at. */
let slid = 0;
/**
 * The landing planned last, until its first burn. target: aimed at then, and was it a place on the ground. until: the latest
 * burn that is offered; earlier, later: is there another pass; extra: m/s over a landing anywhere (null: not known).
 */
let planned: {
  f: Suborbital;
  target: string | null;
  aimed: boolean;
  until: number;
  extra: number | null;
  earlier: boolean;
  later: boolean;
} | null = null;
const planOf = (s: Snapshot, f: Suborbital) => {
  // (one that came with a saved world is as it was planned)
  if (planned?.f !== f)
    planned = {
      f,
      target: targetShip,
      aimed: !!placeAimed(s),
      until: s.t + TURN + waits(BODIES[s.body]),
      extra: null,
      earlier: true,
      later: true,
    };
  return planned;
};
/** The place aimed at, if Land goes there from here: on this world, and through air only a base yet. */
function placeAimed(s: Snapshot) {
  const aim = groundAimed();
  return aim?.body === s.body && (aim.base || !BODIES[s.body].atmosphere)
    ? aim
    : null;
}
/** Gives the landing up, and Auto burn with it. */
function dropLand() {
  if (autoExec) {
    control.sas = "stability";
    setAutoExec(false);
  }
  setHopping(null);
}
let checked = -Infinity;
/**
 * Until its first burn a landing goes by what is aimed at: another place, or its own by the base taken meanwhile, and it is
 * planned again; none any more, or no room left there, and it is given up. After that burn it keeps its place.
 */
function aimMoved(s: Snapshot, f: Suborbital): boolean {
  const p = planOf(s, f);
  const other = targetShip !== p.target;
  const now = performance.now();
  if (landBusy || (!other && now - checked < 1000)) return false;
  checked = now;
  const aim = placeAimed(s);
  if (!aim) {
    if (p.aimed) dropLand();
    p.target = targetShip;
    return p.aimed;
  }
  // (a metre: it is that very place)
  const to = norm(hopping!.to);
  const still = aim.free.some(
    (x) => len(sub(x, to)) * BODIES[s.body].radius < 1,
  );
  if (!other && still && (aim.base || !crowded(s, to))) return false;
  if (warpIdx > 0) setWarp(0);
  setHopping(null);
  pressLand();
  return true;
}

/** May this ship be offered a landing from where it is: in an orbit round a world without air, on engines, with legs. */
export function canLand(s: Snapshot) {
  const B = BODIES[s.body];
  // Without air it stands on legs; with air a canopy will do.
  const can =
    craft.legs[s.stageIdx] || (!!B.atmosphere && craft.chutes.length > 0);
  return landable(B.id) && !s.ground && !s.drive && can && !hopping;
}
const periodNow = (s: Snapshot) => {
  const mu = BODIES[s.body].mu;
  const a = 1 / (2 / len(s.r) - dot(s.v, s.v) / mu);
  return a > 0 ? 2 * Math.PI * Math.sqrt(a ** 3 / mu) : 0;
};
/** Why it can't stand at the place picked, on ground no steeper than that; null: it can. */
function crowded(s: Snapshot, at: Vec3, slope = Infinity): string | null {
  const B = BODIES[s.body];
  const all = [...live.idle.keys(), ...others.idle.keys()];
  const down = all.filter(takesRoom).flatMap((id) => {
    const o = shipWorld(id, s.t);
    return o && !o.orbit && o.body === s.body
      ? [norm(atBody(B, s.t, o.r0))]
      : [];
  });
  return cantPut(s.body, at, down, false, slope);
}
const cantStand = (s: Snapshot, at: Vec3, ship: Lander) =>
  crowded(s, at, Math.tan((easily(ship.stages[0]) * Math.PI) / 180));
/** Plans a landing from this orbit, at the place aimed at if there is one on this world; again, a step earlier or later along it: to come down elsewhere, or there but another time round. */
export function planLanding(step = 0): Promise<string | void> {
  const s = snap;
  const ship = s && landerOf(craft, s, lostIn(s.switches));
  if (!s || !landable(s.body) || landBusy || !ship) return Promise.resolve();
  const aim = placeAimed(s);
  const target = targetShip;
  // To a place: the next pass over it, or the one before. Without: a step along the orbit.
  const was = step ? (hopping?.f ?? null) : null;
  const old = was && planOf(s, was);
  const no = (text: string, by?: number) => {
    if (!was) dropLand();
    if (by === undefined) refuse(snap ?? s, text);
    else refuseFuel(fuelIn("stage") + by, "stage");
  };
  if (aim && !was) {
    const why = !aim.at
      ? "Too close to another ship"
      : aim.base
        ? null
        : cantStand(s, aim.at, ship);
    if (why) return Promise.resolve(no(why));
  }
  slid = was ? Math.max(0, slid + (step * periodNow(s)) / 36) : 0;
  const td = s.t + TURN + (aim ? 0 : slid);
  landBusy = true;
  refusal = null;
  const gen = simGen;
  let moved = false;
  return askPredictor<LandingPlan | string>({
    kind: "landPlan",
    body: s.body,
    s: { t: s.t, r: s.r, v: s.v },
    td,
    ship,
    to: aim?.at ?? undefined,
    until: old?.until,
    other: was && aim ? { than: was.leave.t, step } : undefined,
  })
    .then((got) => {
      if (gen !== simGen) return;
      const now = snap ?? s;
      // Given up, or its burn has begun, while another pass was looked for.
      if (was && (hopping?.f !== was || now.t >= was.leave.t0)) return;
      if (!was && target !== targetShip) {
        moved = true;
        return;
      }
      if (old && aim && (typeof got === "string" || got.kind === "short")) {
        // The one it has stands, and that way there is no other.
        old[step > 0 ? "later" : "earlier"] = false;
        return;
      }
      if (typeof got === "string") return no(got);
      if (got.kind === "short") return no("", got.by);
      if (got.kind === "air") return planIntoAir(got, s.stageIdx);
      const f = got.flight;
      const { extra, until, earlier, later } = got;
      clearDebrisAt(s.body, norm(f.to));
      planned = { f, target, aimed: !!aim, until, extra, earlier, later };
      // So much more than it needs is spent only when the player says so. (Another pass costs about what the one before did.)
      if (
        aim &&
        !was &&
        (extra === null || (extra > HASTE && extra > DEAR * (f.dv - extra)))
      )
        setAutoExec(false);
      setHopping({
        key: "land",
        from: "",
        name:
          aim?.name ??
          regionOnGround(s.body, norm(f.to)) ??
          BODIES[s.body].name,
        to: f.to,
        f,
        why: "",
        on: true,
        up: true,
        again: 0,
        asked: 0,
        gen: simGen,
      });
      refreshLines(true);
    })
    .finally(() => {
      landBusy = false;
      return moved ? planLanding() : undefined;
    });
}
/** planLanding where nobody waits for it: a predictor that fails is said on the screen. */
export function pressLand(step = 0): void {
  planLanding(step).catch((e: Error) => showMsg(e.message));
}
/** What an order is told of the landing planned. */
function landSays(s: Snapshot): string {
  const { name, f } = hopping!;
  const extra = planned?.f === f ? planned.extra : null;
  return [
    `Landing at ${name}: the first burn in ${fmtTime(Math.max(0, f!.leave.t0 - s.t))}, ${Math.round(f!.dv)} m/s in all`,
    extra !== null && extra > 1
      ? `${Math.round(extra)} m/s of that over a landing anywhere`
      : "",
    autoExec
      ? 'Auto burn flies it: wait for "touchdown"'
      : 'Not flown yet: auto_burn flies it, then wait for "touchdown"',
  ]
    .filter(Boolean)
    .join(". ");
}
/** The order `plan_land`: the panel's Land, waited for. step: the pass after (1) or before (-1) the one planned. Thrown: why not. */
export async function landOrder(step: number): Promise<string> {
  const s = snap!;
  if (!landable(s.body)) throw new Error("There is no ground to land on here");
  if (landBusy) throw new Error("A landing is still being worked out");
  const had = hopping?.key === "land" ? hopping.f : null;
  if (had && !step) return landSays(s);
  if (!had) {
    if (step) throw new Error("No landing is planned to move");
    if (queue.length) throw new Error("Delete the planned burns first");
    if (!canLand(s))
      throw new Error(
        "Land from an orbit, with landing legs (or parachutes where there is air)",
      );
  }
  const said = await planLanding(step);
  const no = landRefused();
  if (no) throw new Error(no);
  if (said) return said;
  const now = snap;
  if (!now || hopping?.key !== "land" || !hopping.f)
    throw new Error("No landing could be planned from here");
  if (step && hopping.f === had)
    throw new Error(`There is no ${step > 0 ? "later" : "earlier"} pass`);
  return landSays(now);
}
/** With air: the one burn is planned like any other, and what comes after is said (the card shows the forecast from then on). */
function planIntoAir(
  got: Extract<LandingPlan, { kind: "air" }>,
  stage: number,
): string {
  addNode(got.t);
  editNode((n) => {
    n.pg = -got.dv;
  });
  const v = got.verdict;
  const chute = v.margins.chute;
  const said = [
    "After the burn: tail first into the air",
    v.stage > stage ? "drop the stage below the heat shield (Space)" : "",
    chute !== null ? `parachutes from ${fmtDist(chute)} up` : "",
    v.kind === "tight" && v.why ? `tight: ${v.why}` : "",
  ]
    .filter(Boolean)
    .join(", ");
  showMsg(said);
  return said;
}
/** World time to warp to: just before the next of its burns. null: it is on one, or past them. */
export function subWarpTo(): number | null {
  const s = snap;
  const f = hopping?.on ? hopping.f : null;
  if (!s || !f) return null;
  const t = f.orbit && s.t < f.leave.t0 - 30 ? f.leave.t0 : f.land.t0;
  return s.t < t - 30 ? t - 30 : null;
}
/** The speed over the ground the plan has at these heights on the way down, m and m/s. */
const HEIGHTS = [5_000, 2_000, 1_000, 500, 100];
let speeds: { f: Suborbital; rows: { h: number; v: number }[] } | null = null;
function speedsAt(body: number, f: Suborbital) {
  if (speeds?.f === f) return speeds.rows;
  const B = BODIES[body];
  const rows: { h: number; v: number }[] = [];
  let above = Infinity;
  for (const x of f.at) {
    if (x.t < f.land.t0) continue;
    const pf = atBody(B, x.t, x.r);
    const h = len(pf) - B.radius - groundUnder(body, norm(pf));
    for (const at of HEIGHTS)
      if (above > at && h <= at && !rows.some((r) => r.h === at))
        rows.push({ h: at, v: len(sub(x.v, surfaceVelocity(B, x.r))) });
    above = h;
  }
  speeds = { f, rows };
  return rows;
}
/** The panel's lines that only a landing has: where, and how fast to be at each height. */
function drawDown(f: Suborbital, text: (sel: string, v: string) => void) {
  const s = snap!;
  const B = BODIES[s.body];
  text(".nd-place", `${hopping!.name} · ${latLon(norm(hopping!.to))}`);
  text(
    ".nd-speeds",
    speedsAt(s.body, f)
      .map((r) => `${fmtDist(r.h)} at ${Math.round(r.v)} m/s`)
      .join("\n"),
  );
  const pf = atBody(B, s.t, s.r);
  const h = len(pf) - B.radius - groundUnder(s.body, norm(pf));
  const next = speedsAt(s.body, f).find((r) => r.h < h);
  text(
    ".nd-nowv",
    s.t >= f.land.t0 && next
      ? `Now ${Math.round(len(sub(s.v, surfaceVelocity(B, s.r))))} m/s · ${Math.round(next.v)} by ${fmtDist(next.h)}`
      : "",
  );
  for (const b of nodeEl.querySelectorAll<HTMLButtonElement>(
    "[data-act=earlier], [data-act=later]",
  ))
    b.disabled =
      s.t > f.leave.t0 - 5 ||
      !planOf(s, f)[b.dataset.act as "earlier" | "later"];
}

function leaveSub(t: number) {
  const f = hopping!.f!;
  hopping!.f = later(BODIES[snap!.body], f, t - f.leave.t0);
  hopping!.on = true;
  hopping!.up = false;
  hopping!.again = 0;
}

/** The flight it has lowered the legs on: once. Folded again by hand after that, they stay as the player wants them. */
let lowered: typeof hopping = null;
/** Auto burn is the pilot, so it lowers the legs too: only ever down, and only those that are up. */
function lowerLegs(s: Snapshot, f: Suborbital) {
  if (s.gear || s.ground || lowered === hopping || !craft.legs[s.stageIdx])
    return;
  const takes = craft.parts.map((p) => {
    const d = partDef(p.def).modules?.deploy;
    return d?.group === "gear" && attachedAt(craft, p.seg, s.stageIdx)
      ? (d.seconds ?? 0)
      : 0;
  });
  if (!legsDue(f, s.t, Math.max(...takes))) return;
  lowered = hopping;
  send({ type: "gear" });
}

/** Auto burn on it, from the ground to the ground. */
function flySub() {
  const s = snap;
  const f = hopping!.f;
  if (!s || !autoExec) return;
  if (!f) {
    setAutoExec(false);
    return showMsg(hopping!.why || "Not worked out yet");
  }
  if (!hopping!.on) {
    if (refuseFuel(f.dv + 40, "stage")) return setAutoExec(false);
    setWarp(0);
    leaveSub(s.t + 2);
  }
  const o = subOrder()!;
  const wait = s.t < hopping!.f!.leave.t0;
  flyingPlan = true;
  setThrottleTarget(null);
  setHold(false);
  control.sas = "maneuver";
  // As before a planned burn: warp comes down with the time that is left, so no frame steps over it.
  const { leave, land } = hopping!.f!;
  const next = wait ? leave.t0 : land.t0;
  if (s.t < next && !(s.warpTarget !== null && s.warpTarget < next))
    capBurnWarp(
      Math.max(next - TURN - s.t, 2 * PHYSICS_WARP_MAX),
      0.5,
      warpIdx,
      setWarp,
    );
  if (
    (o.leg !== "coast" || s.t > hopping!.f!.land.t0 - 25) &&
    !(hopping!.f!.orbit && s.t < hopping!.f!.leave.t0 - 15)
  ) {
    if (warpIdx > 0) setWarp(0);
  }
  if (!wait && o.leg === "land" && !subPush()) {
    setAutoExec(false);
    control.throttle = 0;
    return showMsg("Auto burn stopped: no engine with fuel");
  }
  lowerLegs(s, hopping!.f!);
  control.throttle =
    wait || dot(qRotate(s.q, [0, 1, 0]), o.dir) < 0.8 ? 0 : o.throttle;
}

/** The maneuver panel with its two burns. */
export function drawSub() {
  const s = snap!;
  const { f, name, from, why, on } = hopping!;
  const o = subOrder();
  const land = !!f?.orbit;
  const key = `sub ${name} ${from} ${!!f} ${on} ${land}`;
  const left = subCan()?.dv ?? 0;
  nodeEl.style.display = "";
  const burnIn = f
    ? (s.t < f.leave.t0 ? f.leave.t0 : f.land.t0) - (on ? s.t : f.leave.t0)
    : 0;
  setNodeSummary(
    land
      ? burnIn > 0
        ? `${s.t < f.leave.t0 ? "Burn" : "Brake"} in ${fmtTime(burnIn)}`
        : `Braking · ${(o?.dv ?? 0).toFixed(0)} m/s`
      : f
        ? `${o?.leg === "leave" ? "Leave" : "Land"} · ${(o?.dv ?? 0).toFixed(0)} m/s`
        : `Suborbital to ${name}`,
  );
  if (nodeBuilt !== key) {
    setNodeBuilt(key);
    const tile = (k: string, c: string) =>
      `<div><span class="lbl">${k}</span><span class="num ${c}"></span></div>`;
    const row = (i: number, text: string) =>
      `<div class="nd-burn" data-leg="${i}"><span class="num">${i}</span><span class="nd-name">${html(text)}</span><span class="nd-val num"></span></div>`;
    nodeEl.innerHTML =
      `<div class="pal-hd"><span class="pal-title">${land ? "Landing" : "Suborbital"}</span>${on ? '<button class="nd-x" data-act="del" title="Give it up: you fly on by hand">✕</button>' : ""}</div>` +
      (f
        ? (land
            ? `<div class="nd-why nd-place"></div><div class="row nd-foot"><button data-act="earlier" title="Put the place earlier along the orbit">◂ Earlier</button><button data-act="later" title="Put the place later along the orbit">Later ▸</button></div>`
            : "") +
          `<div class="nd-list">${row(1, land ? "Lower the orbit" : `Leave${from ? ` ${from}` : ""}`)}${row(2, land ? "Brake and land" : `Land at ${name}`)}</div><div class="nd-total"><span>Total</span><span class="num"></span></div><div class="nd-stats">${tile("Δv", "nd-dv")}${tile("THROTTLE", "nd-bt")}${tile(land ? "" : on ? "LAND IN" : "TAKES", "nd-in")}</div>` +
          (land
            ? `<div class="lbl nd-now">SPEED BY HEIGHT</div><div class="nd-why nd-speeds"></div><div class="nd-why nd-nowv"></div>`
            : "") +
          `<div class="nd-why nd-noland"></div><div class="row nd-foot"><button data-act="warp" title="Warp to just before the next burn">» Warp</button><button data-act="auto" title="Fly it automatically, from here until it stands there. By hand: follow the maneuver mark on the nav ball">Auto burn</button></div>`
        : `<div class="nd-why">To ${html(name)}</div><div class="nd-why nd-say"></div>`);
  }
  const text = (sel: string, v: string) => {
    const e = nodeEl.querySelector(sel);
    if (e && e.textContent !== v) e.textContent = v;
  };
  if (!f || !o) return text(".nd-say", why);
  const need =
    o.leg === "leave" ? o.dv + f.land.dv : o.leg === "coast" ? f.land.dv : o.dv;
  for (const i of [1, 2]) {
    nodeEl
      .querySelector(`[data-leg="${i}"]`)!
      .classList.toggle("on", (o.leg === "leave") === (i === 1));
  }
  text('[data-leg="1"] .nd-val', o.leg === "leave" ? o.dv.toFixed(0) : "✓");
  text(
    '[data-leg="2"] .nd-val',
    (o.leg === "land" ? o.dv : f.land.dv).toFixed(0),
  );
  nodeEl
    .querySelector(".nd-total")!
    .classList.toggle("short", left < (land ? withSpare(need) : need + 40));
  // Of it, what this place takes over a landing anywhere.
  const extra =
    land && s.t < f.leave.t0 ? Math.round(planOf(s, f).extra ?? 0) : 0;
  text(
    ".nd-total .num",
    `${Math.round(need).toLocaleString("en-US")}${extra > 0 ? ` (+${extra.toLocaleString("en-US")})` : ""} / ${Math.round(left).toLocaleString("en-US")} m/s`,
  );
  text(".nd-noland", landRefused());
  text(".nd-dv", `${o.dv.toFixed(0)} m/s`);
  text(
    ".nd-bt",
    `${Math.round((on && s.t >= f.leave.t0 ? o.throttle : 0) * 100)}%`,
  );
  if (land) {
    text(
      ".nd-stats > :last-child .lbl",
      s.t < f.leave.t0 ? "BURN IN" : s.t < f.land.t0 ? "BRAKE IN" : "DOWN IN",
    );
    text(".nd-in", fmtTime(Math.max(0, burnIn > 0 ? burnIn : f.arrive - s.t)));
    drawDown(f, text);
  } else
    text(".nd-in", fmtTime(Math.max(0, f.arrive - (on ? s.t : f.leave.t0))));
  nodeEl.querySelector<HTMLButtonElement>("[data-act=warp]")!.disabled =
    !land && o.leg !== "coast"
      ? true
      : land
        ? subWarpTo() === null
        : f.land.t0 - 30 <= s.t;
  nodeEl.querySelector("[data-act=auto]")!.classList.toggle("on", autoExec);
}

// ---- Auto burn, continued: watching the burn and flying it (watchBurn, autoPilot) ----

/** Since when (s) the engine has been off with next to nothing left to burn. */
let restSince: number | null = null;

/** Has the first burn begun, stopped, or been flown (by hand)? */
function watchBurn() {
  const n = nextBurn();
  const rem = n && snap ? remainingNow() : null;
  if (!n || !snap || !rem || n.fresh) {
    restSince = null;
    return;
  }
  const opens = n.t - burnTime(len(n.D)) / 2 - 10;
  const off = snap.thrust <= 0;
  if (!n.begun) {
    if (
      !off &&
      snap.t > opens &&
      dot(qRotate(snap.q, [0, 1, 0]), norm(rem)) > 0.87
    ) {
      n.begun = true;
      n.lit = snap.t;
      n.ver++;
    }
    return;
  }
  // Stopped before its time, so it was another burn.
  if (off && !autoBurn && snap.t < opens) {
    n.begun = false;
    return;
  }
  if (!off || len(rem) > Math.max(1, 0.02 * len(n.D))) {
    restSince = null;
    return;
  }
  restSince ??= snap.t;
  if (snap.t - restSince >= 5) {
    restSince = null;
    burnDone();
  }
}
/** The burn stays planned, to see what is left of it. */
function stopBurn(why: string) {
  control.throttle = 0;
  setThrottleTarget(null);
  setAutoExec(false);
  setAutoBurn(null);
  control.sas = "stability";
  showMsg(`Auto burn stopped: ${why}`);
}
/** s without a push before the player is told, though there is fuel; and until a stage asked for has fired, a hot one too. */
const SURE = 1;
const TAKES = 2;
/**
 * Auto burn fires the next stage as soon as this one is spent: nothing in it burns any more, or what it drops is empty while
 * the rest burns on. The throttle stays as the burn wants it: when the new engine lights is the flight's to say (sim/engines.ts).
 * Not while an engine has fuel it could burn (one switched off, broken or out of starts), nor if that would lose something
 * (wontStage). True: the burn is over.
 */
function stageOn(s: Snapshot, spent: boolean): boolean {
  const b = autoBurn!;
  const { staged, dryT } = b;
  const dry = dryT !== null;
  const asked = staged?.from === s.stageIdx;
  // Counted from when it has gone, or while it hasn't, from when warp was down: until the order for that gets there, one step is longer than TAKES.
  if (staged && !staged.gone && (!asked || s.effWarp > 1)) {
    staged.t = s.t;
    staged.gone = !asked;
    if (asked) setWarp(0);
  }
  if (asked && s.t < staged.t + TAKES) return false;
  if (!spent) {
    if (dry && s.t - dryT > SURE && !b.told) {
      showMsg("Auto burn waits: the engine gives no thrust");
      b.told = true;
    }
    return false;
  }
  if (!dry && s.thrust <= 0) return false;
  // An engine lit by a press of its own waits as one lit with its decoupler does: what was dropped has to get clear.
  if (
    staged &&
    craft.detaches[staged.from] &&
    !craft.detaches[s.stageIdx] &&
    s.t < staged.t + STAGE_GAP
  )
    return false;
  const why = asked
    ? "the next stage doesn't fire"
    : wontStage(craft, s.stageIdx, s.prop);
  if (why) {
    if (dry) stopBurn(why);
    return dry; // (still burning: what is empty comes along)
  }
  const was = b.eased?.to === warpIdx ? b.eased.from : warpIdx;
  const warp = Math.max(was, staged?.warp ?? 0);
  b.eased = null;
  if (warpIdx > 0 || s.effWarp > 1) setWarp(0);
  b.staged = { t: s.t, from: s.stageIdx, gone: false, warp };
  send({ type: "stage", auto: true });
  return false;
}
/** What Auto burn last asked about the fuel for: it asks again once other burns are planned, a stage is gone, or a burn is to start. */
let askedFor = "";
/** The burn last warned of, by its time. */
let warned = NaN;
/**
 * A planned burn must not come and go unsaid with nothing to fly it. Each frame, and as a command is answered: a jump in
 * time may leave it near before a frame is drawn.
 */
export function warnOff() {
  const node = nextBurn();
  if (autoExec || !node || !snap || snap.ground) return;
  const ahead = node.t - burnTime(len(node.D)) / 2 - snap.t;
  if (ahead > 60 || ahead < 0 || warned === Math.round(node.t)) return;
  warned = Math.round(node.t);
  showMsg(`Auto burn is off: burn in ${Math.ceil(ahead)} s`);
}
/** The sim cuts the engines by itself, however late this page is: the order it has now, the snapshot that was reckoned from, and whether the throttle has been seen open since the first for this burn. */
let cut: { order: CutOrder; s: Snapshot; ran: boolean } | null = null;
let cuts = 0;
/** m/s to cut them after, as this frame has it (null: nothing to cut). */
let cutIn: number | null = null;
/** Said anew with every snapshot, as what is left of the burn is worked out anew. (To this page's own sim only: another player's has its own pilot.) */
function orderCut() {
  if (cutIn === null || !snap || ranElsewhere()) {
    if (cut) send({ type: "cut", order: null });
    cut = null;
    return;
  }
  if (cut?.s === snap) return;
  const order = {
    n: cut?.order.n ?? ++cuts,
    from: snap.thrustDv,
    dv: cutIn,
  };
  cut = { order, s: snap, ran: cut?.ran ?? false };
  send({ type: "cut", order });
}
/** It has done so: its throttle is at zero, and this page did not put it there. */
function cutBySim(s: Snapshot) {
  if (!cut) return false;
  if (s.throttle > 0) cut.ran = true;
  const { from, dv } = cut.order;
  return (
    s.throttle === 0 && (cut.ran || len(sub(s.thrustDv, from)) > dv - 1e-3)
  );
}
export function autoPilot(_dt: number) {
  cutIn = null;
  flyBurn();
  orderCut();
}
function flyBurn() {
  warnOff();
  watchBurn();
  flyingPlan = false;
  watchSub();
  if (hopping && (hopping.on || autoExec)) return flySub();
  if (autoExec && missed(queue[0])) return stopBurn("the burn has gone by");
  const node = nextBurn();
  if (
    !autoExec ||
    !node ||
    !snap ||
    snap.mode === "landed" ||
    snap.mode === "destroyed"
  ) {
    setAutoBurn(null);
    return;
  }
  const rem = remainingNow();
  if (!rem) return;
  const dv = len(rem);
  const tStart = burnStart(node);
  if (!autoBurn) {
    const ask = `${simGen} ${snap.stageIdx} ${snap.t >= tStart} ${node.fresh} ${queueKey()}`;
    if (ask !== askedFor && refuseBurns()) {
      setAutoExec(false);
      if (control.sas === "maneuver") control.sas = "stability";
      return;
    }
    askedFor = ask;
  }
  const turn = turnFor(rem);
  flyingPlan = snap.t > tStart - Math.max(60, turn + 12);
  if (flyingPlan && control.sas !== "maneuver") control.sas = "maneuver";
  if (snap.t > tStart - 8 && warpIdx > 0 && !autoBurn) setWarp(0);
  // It doesn't turn at more than PHYSICS_WARP_MAX: warp comes down to that for the turn, and never steps over it. (One to a time before the burn stops by itself.)
  if (!autoBurn && !(snap.warpTarget !== null && snap.warpTarget < tStart)) {
    const free = tStart - (turn > 0 ? Math.max(60, turn + 12) : 8) - snap.t;
    capBurnWarp(Math.max(free, 2 * PHYSICS_WARP_MAX), 0.5, warpIdx, setWarp);
  }
  // (once begun it goes on: a stronger stage burns shorter, and that start would be still to come)
  if (snap.t < tStart && !autoBurn) return;
  // Whether a stage is spent goes by its tanks: one whose engines are off isn't let go of. How hard it pushes, by those that run.
  const full = phasesNow(snap, true).find((p) => p.mdot > 0);
  const ph =
    ableNow(snap, true).find((p) => p.k === full?.k && p.mdot > 0) ?? full;
  const acc = ph ? ph.F / snap.mass : 0;
  const nose = qRotate(snap.q, [0, 1, 0]);
  const aligned = dot(nose, norm(rem));
  setAutoBurn(
    autoBurn ?? {
      minDv: dv,
      lit: false,
      dryT: null,
      staged: null,
      told: false,
      eased: null,
      by: null,
    },
  );
  if (!autoBurn) return; // (never: it was set on the line above. An assignment told the compiler so; a setter doesn't.)
  autoBurn.minDv = Math.min(autoBurn.minDv, dv);
  if (cutBySim(snap)) {
    control.throttle = 0;
    setThrottleTarget(null);
    // More than that is left if the page was away while the burn turned: it goes on, by a new order.
    if (dv >= 0.5) return;
    control.sas = "stability";
    burnDone();
    return;
  }
  if (!ph) return stopBurn("no engine with fuel");
  // The last seconds of the burn run at 1×, and those of a stage: dry, the ship would coast on at the warp asked for till the next one is fired.
  const stage = ph.k > snap.stageIdx ? Infinity : ph.burn * acc;
  const most = burnWarpIdx(Math.min(dv, stage), acc);
  if (warpIdx > most) {
    const { eased } = autoBurn;
    const from = eased?.to === warpIdx ? eased.from : warpIdx;
    setWarp(most);
    autoBurn.eased = stage < dv ? { from, to: warpIdx } : null;
  }
  // The stage ran dry, or was never lit: the rest of the burn waits for the next one to be lit.
  const dry =
    autoBurn.lit &&
    snap.thrust <= 0 &&
    (control.throttle > 0 || autoBurn.dryT !== null);
  autoBurn.dryT = dry ? (autoBurn.dryT ?? snap.t) : null;
  if (dry) autoBurn.minDv = dv;
  const spent = ph.k > snap.stageIdx;
  if (stageOn(snap, spent)) return;
  // The next engine burns: back to the warp from before the staging, unless the player has chosen one since.
  const { staged } = autoBurn;
  if (staged?.gone && staged.warp && !spent && snap.thrust > 0) {
    if (!warpIdx) setWarp(Math.min(staged.warp, most));
    staged.warp = 0;
  }
  // Wait until pointed within ~5° before lighting; once lit, keep burning unless it swings far off.
  // The last of it, with the sim to cut it: the way it points no longer says much, so the nose stays, for as long as pushing that way still helps. (Some seconds of it at most: a weak engine takes long over half a m/s.)
  const last = !!cut && autoBurn.lit && dv < Math.min(0.5, 5 * acc);
  if (last) control.sas = "stability";
  const ok = last
    ? aligned > 0
    : autoBurn.lit
      ? aligned > Math.cos((25 * Math.PI) / 180)
      : aligned > Math.cos((5 * Math.PI) / 180);
  if (ok) autoBurn.by = null;
  else {
    autoBurn.by ??= snap.t + (turn > 0 ? Math.max(300, 2 * turn) : 60);
    // (it turns no faster than that, and stands still above it)
    const slow = burnWarpIdx(4 * PHYSICS_WARP_MAX, 1);
    if (warpIdx > slow || snap.effWarp > PHYSICS_WARP_MAX)
      setWarp(Math.min(warpIdx, slow));
  }
  const { engLevel, engStarts } = snap;
  const running = craft.engines
    .map((e, i) => ({ e, starts: engStarts?.[i] ?? -1, at: engLevel?.[i] }))
    .filter((x) => x.at);
  // The sim cuts it to the point. With no such order the page does, a moment sooner: more so an engine that can't ease off. So it does with a jet, which pushes on while it runs down.
  const near =
    cut && !running.some((x) => x.e.air)
      ? 0.01
      : Math.max(0.15, 0.04 * (snap.thrust / snap.mass));
  // More left than there was is an overshoot only in the burn's last second. Before that it is the ship falling faster than it
  // pushes: while it turns, between two stages, or on a weak engine.
  const over = dv > autoBurn.minDv + 0.5 && autoBurn.minDv < Math.max(1, acc);
  // The last of it lies across the nose: turning after so little would only stop and start the engine.
  const across = !ok && dv < 0.5;
  if (dv < near || (autoBurn.lit && (over || across))) {
    control.throttle = 0;
    setThrottleTarget(null);
    control.sas = "stability";
    burnDone();
    return;
  }
  if (!autoBurn.lit) {
    const late = snap.t - tStart;
    if (ok && late > 5) showMsg(`Auto burn started ${Math.round(late)} s late`);
    autoBurn.lit = ok;
  }
  // (nothing aboard that turns it, or something that keeps it from getting there, or from staying)
  if (autoBurn.by !== null && snap.t > autoBurn.by)
    return stopBurn("the ship doesn't turn to the burn");
  setHold(false);
  control.throttle = ok
    ? Math.max(0.03, Math.min(1, acc > 0 ? dv / acc : 1))
    : 0;
  // What lies across the nose no thrust along it takes away. But cut short of the whole, it has to be lit again for the rest: not with engines that can't be.
  const again =
    !running.length || running.some((x) => x.e.throttleable && x.starts !== 0);
  if (ok) cutIn = again ? dv * aligned : dv;
}
