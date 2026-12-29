/** The phases of a frame for other ships, the crew, sound, wrecks and shadows. */
import { hurtNow, runwayLately } from "./landed";
import { baseOf } from "../vessel/dock";
import {
  alike,
  conj,
  type Quat,
  type Vec3,
  cross,
  len,
  dot,
  scale,
  norm,
  add,
  sub,
  qRotate,
} from "../sim/vec";
import * as THREE from "three/webgpu";
import { metreFor, weigh } from "../render/detail";
import { trisOf } from "../render/merge";
import { tally } from "../render/fleet";
import { arriving, stepArrivals } from "../render/beam";
import { Q } from "../quality";
import {
  walk,
  onFoot,
  dust,
  winchCable,
  skyLight,
  smoke,
  bubbles,
  clashes,
  solid,
  stageWreck,
  SHADOW_LAYERS,
  beltGlow,
  sentTarget,
  setSentTarget,
  snap,
  intro,
  evaId,
  float,
  vr,
  rocket,
  setStayInside,
  cockpit,
  menu,
  sun,
  appMode,
  changing,
  craft,
  padSite,
  live,
  sunDir,
  camera,
  crewView,
  footmarks,
  wreck,
  fleet,
  othersFleet,
  sparks,
  venting,
  leakSpray,
  debris,
  sepEvents,
  dropping,
  control,
  wearer,
  welder,
  chase,
  cutScenes,
  others,
  padAt,
  setSepEvents,
  setFuelAtLaunch,
  browsing,
  mapMode,
  targetShip,
  radiation,
  target,
  evaShown,
  fuelAtLaunch,
  patches,
  verdict,
  queue,
  autoExec,
  infraOn,
  stayInside,
  jolt,
  setJolt,
  renderT,
} from "./ctx";
import { send, showMsg, post, cutOff } from "./simLink";
import { engineNow, lightsNow } from "./switched";
import { inside, exposedSeat } from "./viewState";
import { online } from "./online";
import { type Frame } from "./framePose";
import { seesSelf, setSeesSelf, setWatches } from "./vrSeat";
import { wingView } from "../audio/pilot";
import {
  TELLUS,
  BODIES,
  bodyPos,
  surfaceVelocity,
  pressureRatio,
  spin,
  SELENE,
  density,
  burnsIn,
  atmospheres,
} from "../sim/bodies";
import { type CrewView } from "../render/crewView";
import {
  crewShadowFrame,
  NOTHING,
  sidesFade,
  smallBox,
} from "../render/crewShadow";
import { vrShadows } from "../render/vrPrefs";
import { cabinSun } from "../render/sharedLights";
import { story } from "./story";
import { worldObjects } from "../plugins/worldObjects";
import { queueView } from "./nodePanel";
import { leastWeather, readLast } from "../gate/page";
import { audio } from "../audio/engine";
import { season, snowLying } from "../sim/season";
import { skies } from "../sim/weather";
import { sinLat, atBody, atWorld } from "../sim/axis";
import { hearLift, leaveCockpit } from "./cabin";
import { world } from "../audio/world";
import { voice, orbitCall } from "../audio/voice";
import { carriesEmpty } from "../audio/ascent";
import { climbStages } from "../sim/climb";
import { wayHome } from "../audio/landing";
import { poleOf } from "../sim/pole";
import { floater, stillAfloat } from "./afloat";
import {
  surfaceHeight,
  groundHeight,
  sampleTerrain,
  surfaceNormal,
  MAX_HEIGHT,
} from "../terrain/height";
import { shipWorld } from "./othersView";
import type { Shown } from "../render/fleet";
import type { FlightSave, Snapshot } from "../sim/protocol";
import type { Pose } from "../sim/idle";
import type { Compiled } from "../vessel/craft";
import { northHere, northRaw } from "../sim/north";
import { cableGen, setCableGen } from "./controls";
import {
  span,
  domeBubbles,
  droppedOut,
  SOLID_REACH,
  meet,
  goUp,
} from "./solid";
import { approach, flownSide } from "./docking";
import { dropped } from "../vessel/shed";
import type { VesselPose } from "../render/debris";
import { HALF } from "../sim/evaPose";
import { LINE } from "../sim/eva";
import type { Hull } from "../render/tether";
import { firstCrew } from "./worldNow";
import { vrOutside, stillCrew, drawEva, lockIn, hullGrab } from "./evaControls";
import { evaSurroundings } from "./evaPlace";
import { drawHose } from "./hose";
import { showCabinAir } from "./cabinAir";
import { noteWarmth } from "../crew/warmth";
import { ventTanks, ventAir, leakHoles } from "./ventTanks";
import { partDef } from "../vessel/catalog";
import { planeFrame } from "../audio/aircraft";
import { soundsLike } from "../audio/nature";
import { elements, timeToPeAp } from "../sim/kepler";
import { flightHelpTick, helpOffered } from "./flightHelp";
import {
  brakeIn,
  ableNow,
  phasesNow,
  timedBy,
  nextBurn,
  burnTime,
  electricOnly,
} from "./targeting";
import { sitesOn, LEVEL, roughAt } from "../terrain/sites";
import { updateMusic } from "../music/director";
import { blastPush, shipPush } from "../render/windPush";
import { dustColor } from "../render/dust";
import { fromDeck } from "../render/pads";
import { cloudSize } from "../render/smoke";
import { toggleInside } from "./inOut";
import { v3, flying } from "./frameTools";
import { blowOf, chargeOf, crater, fillCraters } from "./craters";
import { lostIn } from "../sim/switches";

let shadowsWereOn = true;
/** On EVA in orbit the sun's map is a small box round whoever is out: the hull and the airlock shade sharply beside them. */
export let closeShadows = false;
const CLOSE = 2.75; // m each way from them
const tmpQ = new THREE.Quaternion();
const tmpEye = new THREE.Vector3();
let lastDust!: number;
let prevNose: Vec3 | null = null;
let smoothTurn = 0;
let lastSmoke!: number;
let lastWreck!: number;
/** Where a hull last struck or slid over earth, planet-fixed, how fast, and till when (page clock) that throws dirt up. */
let dug: { at: Vec3; speed: number; till: number } | null = null;
/** N: a plume that blows up as much as that. */
const EARTH = 6000;

/** A ship drawn here. whose: nobody's is something left behind (app/story.ts). */
export interface ShipNear {
  readonly group: THREE.Object3D;
  readonly whose: "flown" | "own" | "other" | "nobody";
  /** "": the flown one, never saved. */ readonly id: string;
  readonly craft: Compiled | null;
  /** The flown one's is its snapshot, others' what Fleet draws them from. */
  readonly state: Snapshot | Shown["v"]["state"] | null;
  /** Where it is about its body at time t (the flown one: now). */
  pose(t: number): Pick<Pose, "body" | "r" | "v" | "q"> | null;
}
const flownShip: ShipNear = {
  get group() {
    return rocket.group;
  },
  whose: "flown",
  get id() {
    return live.active?.id ?? "";
  },
  get craft() {
    return craft;
  },
  get state() {
    return snap;
  },
  pose: () => snap,
};
function idleShip(group: THREE.Object3D): ShipNear {
  const id = group.userData.ship as string;
  const own = () => live.idle.get(id);
  const theirs = () => others.idle.get(id);
  return {
    group,
    whose: own() ? "own" : theirs()?.relic ? "nobody" : "other",
    id,
    get craft() {
      return (own() ?? theirs())?.craft ?? null;
    },
    get state() {
      return (own() ?? theirs())?.v.state ?? null;
    },
    pose(t) {
      const i = own();
      const o = theirs();
      return i ? live.pose(i, t) : o ? others.pose(o, t) : null;
    },
  };
}
/** Triangles of the ship flown, as last counted. */
let flownTris = 0;
let flownCounted = -Infinity;
/** Did it breathe off, or leak, a frame ago? */
let vented = false;
let leaked = false;
let ships: ShipNear[] = [];
let doored: THREE.Object3D[] = [];
/** Still the list made last. */
function listed() {
  if (ships[0]?.group !== rocket.group) return false;
  let n = 1;
  for (const f of [fleet, othersFleet])
    for (const g of f.group.children) if (ships[n++]?.group !== g) return false;
  return n === ships.length;
}
/**
 * Every ship drawn here: the one flown, one's own and everybody else's. Finding one says nothing about what may be done
 * with it. The same array until another ship is drawn, or one is drawn anew.
 */
export function shipsNear(): readonly ShipNear[] {
  if (!listed()) {
    ships = [
      flownShip,
      ...[...fleet.group.children, ...othersFleet.group.children].map(idleShip),
    ];
    doored = ships
      .filter((s) => s.whose === "flown" || s.whose === "own")
      .map((s) => s.group);
  }
  return ships;
}
/** The groups of one's own, the flown one among them: whose hatches somebody outside can work. */
export function doorsNear(): THREE.Object3D[] {
  shipsNear();
  return doored;
}

/**
 * A phase of the frame. Things in the world and the ship itself: world objects, the winch cable, idle
 * ships and other players', shield bubbles, what is solid, docking (approach), the rocket's
 * pose, heat, engines and modules, and the target it is told of.
 */
export function frameShips(f: Frame) {
  flying(snap);
  const {
    now,
    B,
    r,
    q,
    t,
    vesselRoot,
    vesselCentre,
    rel,
    place,
    alt,
    here,
    padWorld,
    padDist,
    padUp,
  } = f;
  worldObjects.group.visible = !mapMode;
  if (!mapMode && worldObjects.group.children.length) {
    const axes = (at: Vec3, up: Vec3, north: Vec3) => ({
      at: rel(at),
      up,
      north,
      east: cross(north, up),
    });
    const vUp = norm(r);
    worldObjects.update(
      {
        ship: axes(vesselCentre, vUp, norm(northHere(vUp))),
        pad:
          here && padDist < 20_000
            ? axes(
                padSite.pad.level >= 2 && padSite.pad.heavy !== "ring"
                  ? padWorld
                  : sub(padWorld, scale(padUp, padSite.pad.raise)), // (round a small pad, or a ring, there is no deck to stand things on)
                padUp,
                atWorld(BODIES[padSite.body], t, padSite.north),
              )
            : null,
      },
      ({ body, place }) => {
        const on = BODIES[body];
        if (!on) return null;
        const up = norm(place);
        const n = northRaw([0, 1, 0], up);
        const north: Vec3 = len(n) > 1e-9 ? norm(n) : [1, 0, 0]; // (on the pole itself there is none)
        const way = atWorld(on, t, up);
        return axes(
          add(bodyPos(on, t), scale(way, on.radius)),
          way,
          atWorld(on, t, north),
        );
      },
      ((now - lastWreck) / 1000) * (snap.effWarp || 1),
    );
  }
  place(rocket.group, vesselRoot);
  {
    const c = snap.cable === "ready" ? snap.line : snap.cable;
    const on = c
      ? {
          drum: c.at,
          pull: typeof snap.cable === "object" ? snap.cable.pull : null,
          hook: atBody(B, t, add(r, qRotate(q, c.hook))),
        }
      : null;
    if (cableGen !== snap.gen) {
      setCableGen(snap.gen);
      winchCable.clear();
    }
    const pulled = winchCable.taut;
    winchCable.update(
      on,
      (d) => B.radius + surfaceHeight(B.id, d, B.radius),
      (p) => atWorld(B, t, p),
    );
    // Off the hook: a small jolt, to be felt.
    if (pulled && !winchCable.taut) setJolt(Math.max(jolt, 0.3));
    if (on) {
      place(winchCable.group, add(bodyPos(B, t), atWorld(B, t, on.hook)));
      winchCable.group.visible = !mapMode;
    }
  }
  const sunUp = dot(norm(r), [sunDir.x, sunDir.y, sunDir.z]);
  const eye = {
    camera,
    night:
      1 -
      THREE.MathUtils.smoothstep(sunUp, -0.1, 0.2) *
        Math.min(1, pressureRatio(B, alt) * 4),
  };
  // What is in view against the level's triangles: the ship flown counts for half of them at most.
  if (now - flownCounted >= 250) {
    flownCounted = now;
    flownTris = trisOf(rocket.group);
  }
  tally.drawn = tally.asked = Math.min(flownTris, Q().tris / 2);
  dropStages(f);
  fleet.update(live, t, snap.effWarp, vesselCentre, place, mapMode, eye);
  others.look(t, vesselCentre);
  othersFleet.update(
    others,
    t,
    snap.effWarp,
    vesselCentre,
    place,
    mapMode,
    eye,
  );
  weigh(tally.asked, now);
  const flare = story?.flare() ?? null;
  // (one's own: what the story has flare up, or the ship ridden in while its pilot has dropped out)
  const extra = flare ?? (online?.pilotAway() ? 0 : null);
  const own =
    extra === null
      ? []
      : [{ at: vesselCentre, r: span(craft, snap) + 2 + extra }];
  bubbles.update(
    mapMode
      ? []
      : [
          ...own,
          ...domeBubbles(snap, t, bodyPos(B, t)),
          ...othersFleet
            .inSight()
            .flatMap((x) =>
              (x.i.news.shield || droppedOut(x.i)) &&
              x.i.craft &&
              x.dist < SOLID_REACH &&
              !online?.dock.holds(x.i.key)
                ? [{ at: x.at, r: span(x.i.craft, x.i.v.state) + 2 }]
                : [],
            ),
        ],
    place,
    norm(sub(vesselCentre, bodyPos(B, t))),
    B.atmosphere
      ? Math.min(1, density(B, alt) / B.atmosphere.seaLevelDensity)
      : 0,
    sunDir,
  );
  if (
    !browsing &&
    appMode === "flight" &&
    !changing &&
    snap.mode !== "destroyed"
  )
    solid.update(craft, snap);
  rocket.group.quaternion.copy(tmpQ.set(q[0], q[1], q[2], q[3]));
  approach(t, Math.min(0.1, (now - lastDust) / 1000) * snap.effWarp);
  for (const c of clashes.splice(0)) {
    // (what the ship says of itself it says from itself)
    const own = c.ground || (c.kind === "vent" && c.speed === 2);
    const at = c.ground ? atBody(B, t, add(r, c.at)) : null;
    const soft = !!at && roughAt(B.id, norm(at), B.radius);
    if (soft)
      dug = {
        at,
        speed: c.speed,
        till: now + (c.kind === "thud" ? 250 : 80),
      };
    meet(c, own ? c.at : sub(c.at, r), soft);
  }
  sparks.update(
    Math.min(0.05, (now - lastDust) / 1000) * Math.min(1, snap.effWarp),
    v3(rel(vesselCentre)),
  );
  // (warped through: too fast to see; and when the ship goes up, so does what hung round it)
  if (snap.effWarp > 4 || snap.mode === "destroyed") {
    if (vented) venting.clear();
    if (leaked) leakSpray.clear();
    vented = leaked = false;
  } else {
    const dt = Math.min(0.05, (now - lastDust) / 1000) * snap.effWarp;
    const tanks = ventTanks();
    const holes = leakHoles();
    // (nothing to breathe or to leak, and what did has blown away: nothing to do until there is)
    const vents = !!tanks.length || venting.mesh.visible;
    const leaks = !!holes.length || leakSpray.mesh.visible;
    const air = vents || leaks ? ventAir() : null;
    const where = air && v3(rel(vesselCentre));
    if (vents) venting.update(dt, tanks, air!, where!);
    else if (vented) venting.clear();
    vented = vents;
    if (leaks)
      leakSpray.update(
        dt,
        holes,
        air!,
        where!,
        sparks.haze,
        vr?.on ? null : camera,
      );
    else if (leaked) leakSpray.clear();
    leaked = leaks;
  }
  beltGlow.update(
    Math.min(0.1, (now - lastDust) / 1000),
    radiation.now,
    craft.top[snap.stageIdx] - craft.bottom[snap.stageIdx],
    v3(rel(vesselCentre)),
    !mapMode,
  );
  {
    const vsurf = sub(snap.v, surfaceVelocity(B, r));
    const up =
      len(vsurf) > 1 && !mapMode
        ? v3(norm(vsurf)).applyQuaternion(tmpQ.clone().invert())
        : null;
    rocket.setHeat(
      Math.min(0.1, (now - lastDust) / 1000),
      renderT,
      snap.heat,
      up,
      snap.stageIdx,
      snap.gear,
    );
    rocket.setAir(
      v3(vsurf),
      v3(norm(r)),
      snap.ground,
      snap.thrust / Math.max(1, snap.mass),
      snap.wet === undefined ? null : B.radius - len(r),
    );
  }
  rocket.unfed = !snap.power || snap.power.dead;
  rocket.update(
    snap.stageIdx,
    control.throttle,
    // (its flames go by the air against home's, as its engines do)
    Math.min(1, atmospheres(B, alt)),
    snap.prop,
    snap.thrust > 0,
    snap.chutes,
    snap.gear,
    Math.min(0.1, (now - lastDust) / 1000),
    snap.gimbal,
    snap.engLevel,
  );
  rocket.poseModules(snap.mods, snap.press);
  rocket.setBroken(snap.broken);
  rocket.bags.show(snap.wet);
  if (snap.wheels)
    rocket.rollWheels(
      snap,
      Math.min(0.1, (now - lastDust) / 1000) * snap.effWarp,
    );
  const tgt =
    target !== null
      ? bodyPos(BODIES[target], t)
      : targetShip !== null
        ? (shipWorld(targetShip, t)?.r ?? null)
        : null;
  {
    const at =
      target !== null
        ? { body: target }
        : tgt
          ? { off: sub(tgt, add(bodyPos(B, t), r)) }
          : null;
    if (!alike(at, sentTarget)) {
      setSentTarget(at);
      post({ type: "target", at });
    }
  } // modules ask env.to('target')
  if (!mapMode) {
    rocket.aim(
      { body: B, r, v: snap.v, t, target: tgt },
      q,
      snap.mods,
      Math.min(0.1, (now - lastDust) / 1000) * (snap.effWarp || 1),
    );
  }
}

/** The parts of the engines, as they are now: a joint that moves gives the ship other ones (vessel/pose.ts). */
function engineParts() {
  if (enginesOf !== craft.parts) {
    enginesOf = craft.parts;
    engines = craft.engines.map((e) => craft.parts[e.part]);
  }
  return engines;
}
/** The ship as one round body along its axis, from its foot, which is where it is said to be: what stands in the middle of it, wings and pods left out. */
function hullRound(craft: Compiled, s: Pick<FlightSave, "stageIdx" | "mods">) {
  const base = baseOf(craft, s);
  let wide = 0;
  for (const p of craft.parts) {
    const d = partDef(p.def);
    const y = p.pos[1];
    if (Math.hypot(p.pos[0], p.pos[2]) > 0.3 || y + d.h < base) continue;
    wide = Math.max(wide, d.rTop, d.rBot);
  }
  return {
    wide: wide + 0.05,
    from: 0,
    to: craft.top[s.stageIdx] - base,
  };
}
/** The line of somebody drawn at p, made fast `on` the ship whose foot is at mid, turned q: as the lines are drawn (render/tether.ts). */
function lineTo(
  on: Vec3,
  p: Vec3,
  mid: Vec3,
  q: Quat,
  ship: Compiled,
  s: Pick<FlightSave, "stageIdx" | "mods">,
): [Vec3, Vec3, Hull] {
  return [on, qRotate(conj(q), sub(p, mid)), { mid, q, ...hullRound(ship, s) }];
}
let enginesOf: Compiled["parts"] | null = null;
let engines: Compiled["parts"] = [];

/**
 * A phase of the frame. Crew outside, the welder, flags and footmarks. Then what is left of the
 * rocket's own animation, which has always come after them: parachutes cut, shaking, fins, RCS jets.
 */
export function frameCrew(f: Frame) {
  flying(snap);
  const { now, B, r, v, q, t, alt, evaO, evaS, evaB, focus, rel } = f;
  {
    const at: Parameters<CrewView["update"]>[2] = new Map();
    noteWarmth(snap.crew.out, snap.sick);
    for (const o of snap.crew.out) {
      const s = evaShown.get(o.id)!;
      const Bo = BODIES[o.body];
      const up = norm(s.r);
      const air = sub(o.v, surfaceVelocity(Bo, s.r));
      const h = len(s.r) - Bo.radius - HALF;
      at.set(o.id, {
        p: rel(add(bodyPos(Bo, t), s.r)),
        q: s.q,
        up: o.chute > 0 && len(air) > 1 ? scale(norm(air), -1) : up,
        alt:
          h < 9_000
            ? h - surfaceHeight(Bo.id, norm(atBody(Bo, t, s.r)), Bo.radius)
            : h,
        fall: -dot(air, up),
      });
    }
    const step = Math.min(0.1, (now - lastDust) / 1000);
    const aim = welder.frame(
      evaO && evaS && !mapMode
        ? {
            t,
            dt: step,
            rel: (body, p) => rel(add(bodyPos(BODIES[body], t), p)),
            ship: { body: snap.body, r, v, q },
            who: evaO,
            at: evaS,
          }
        : null,
    );
    crewView.tool = welder.on && evaId ? { id: evaId, at: aim } : null;
    crewView.worn = vr?.on && !seesSelf() ? evaId : null;
    crewView.holding = hullGrab.on ? evaId : null;
    crewView.hazeLight = sparks.haze.light;
    cutScenes.crew();
    const still = mapMode
      ? undefined
      : stillCrew(t, { body: snap.body, r, q }, (body, p) =>
          rel(add(bodyPos(BODIES[body], t), p)),
        );
    // (on foot and seen from outside, they are one more who stands there)
    if (vr?.on && seesSelf() && onFoot && firstCrew())
      still?.set(firstCrew().id, walk!.stance());
    crewView.update(step, snap.crew.out, at, mapMode, evaId, still);
    const lines = new Map<string, [Vec3, Vec3, Hull]>();
    if (!mapMode) {
      const mid = rel(add(bodyPos(B, t), r));
      for (const o of snap.crew.out) {
        const who = at.get(o.id);
        if (o.line && who)
          lines.set(o.id, lineTo(o.line.at, who.p, mid, q, craft, snap));
      }
      const theirs = online?.tiedTheirs(t, (body, p) =>
        rel(add(bodyPos(BODIES[body], t), p)),
      );
      for (const [id, x] of theirs ?? []) {
        const who = at.get(id);
        if (!who || lines.has(id)) continue;
        const line = lineTo(x.on, who.p, x.mid, x.q, x.craft, x.state);
        // (farther than a line reaches: that is not the ship it is made fast to)
        if (len(sub(line[1], line[0])) < LINE + 5) lines.set(id, line);
      }
    }
    crewView.tethers.update(step, lines);
    // (In a headset it is in the hand of the body they see as theirs.)
    wearer.tool = welder.on;
    welder.draw(
      vr?.on && !seesSelf() ? wearer.muzzle() : crewView.muzzle(),
      step,
    );
    drawHose((body, p) => rel(add(bodyPos(BODIES[body], t), p)), t, r);
    cutScenes.hatches(step, cockpit);
    showCabinAir(snap.crew, cockpit, showMsg);
    crewView.drawFlags(
      evaB.id,
      atBody(evaB, t, sub(focus, bodyPos(evaB, t))),
      spin(evaB, t),
      (p) => rel(add(bodyPos(evaB, t), p)),
      mapMode,
    );
    drawEva(snap);
    evaSurroundings(Math.min(0.1, (now - lastDust) / 1000), snap);
    footmarks.place(evaB.id, rel(bodyPos(evaB, t)), spin(evaB, t), !mapMode);
  }
  for (const part of rocket.chuteCuts.splice(0))
    send({ type: "chute", part, cut: true });
  const shake = rocket.shake(Math.min(0.1, (now - lastDust) / 1000));
  if (shake && snap.mode !== "landed") {
    send({
      type: "hit",
      dv: [0, 0, 0],
      dw: shake,
      speed: 0,
      lost: [],
      dent: false,
      destroy: false,
    });
  }
  rocket.steerFins(Math.min(0.1, (now - lastDust) / 1000), snap.fin);
  rocket.updateRcs(snap.rcs, snap.mods);
  stepArrivals();
  if (!arriving(rocket.group)) rocket.together();
  const eye = camera.getWorldPosition(tmpEye);
  const metre = metreFor();
  rocket.look(eye, metreFor(1)); // (never plainer for a crowd)
  wreck.look(eye, metre);
  stageWreck.look(eye, metre);
  const k = snap.stageIdx;
  // (the sun's height over the horizon as seen from up here, which lies below level; out by the sun it is always day)
  const up = norm(r);
  sparks.haze.shows(
    Math.min(1, sun.intensity / 3.2),
    B.star
      ? 1
      : dot(up, [sunDir.x, sunDir.y, sunDir.z]) +
          Math.sqrt(Math.max(0, 1 - (B.radius / len(r)) ** 2)),
    Math.max(0, 1 - pressureRatio(B, alt) / 0.0005),
    lightsNow() && !snap.power?.dead && rocket.hasLights,
  );
  sparks.haze.goes(snap.thrustDv, snap.w ?? [0, 0, 0], rocket.group.quaternion);
  const cabin = inside() && rocket.firing.length ? rocket.cabin() : null;
  sparks.haze.ship(
    Math.min(0.05, (now - lastDust) / 1000) * Math.min(1, snap.effWarp),
    // (gas nobody in the cabin could see is not let out while one sits there)
    cabin
      ? cockpit.gasSeen(rocket.firing, rocket.toPart(cabin))
      : rocket.firing,
    engineParts(),
    snap.engLevel,
    rocket.group.quaternion,
    (craft.top[k] + baseOf(craft, snap)) / 2,
  );
}

/** The ship whose engines' sounds have been asked for. */
let heard: typeof rocket | null = null;
/** Where the ship is from what the view is on: the sound engine keeps hold of it. */
const shipAt = new THREE.Vector3();

// Places on the ship for what is heard, kept and written over. `…On`: in the ship's axes, from its middle.
const enginesOn = new THREE.Vector3();
const enginesAt = new THREE.Vector3();
let burning = false;
const puffOn = new THREE.Vector3();
const puffAt = new THREE.Vector3();
let puffed = false;
const wheelsAt = new THREE.Vector3();
const earOn = new THREE.Vector3();
const unturn = new THREE.Quaternion();

/** Where a place on the ship is in the scene. */
const inScene = (out: THREE.Vector3, on: THREE.Vector3) =>
  out.copy(on).applyQuaternion(rocket.group.quaternion).add(shipAt);
/** The ship's middle, up its own axis. */
const middle = () => (craft.top[snap!.stageIdx] + baseOf(craft, snap!)) / 2;

/** The middle of the engines that burn, by how hard each pushes. */
function findBurning() {
  flying(snap);
  let sum = 0;
  enginesOn.set(0, 0, 0);
  if (snap.thrust > 0)
    for (let i = 0; i < craft.engines.length; i++) {
      const e = craft.engines[i];
      const push = e.thrustVac * (snap.engLevel?.[i] ?? 0);
      if (!(push > 0)) continue;
      const p = craft.parts[e.part].pos;
      enginesOn.x += p[0] * push;
      enginesOn.y += p[1] * push;
      enginesOn.z += p[2] * push;
      sum += push;
    }
  burning = sum > 0;
  if (!burning) return;
  enginesOn.multiplyScalar(1 / sum);
  enginesOn.y -= middle();
}

/** Of the thrusters that fire (those on the side that pushes), the one nearest the ear. Between bursts, the last. */
function findPuff() {
  const jets = rocket.firing;
  if (jets.length) {
    const mid = middle();
    const e = camera.matrixWorld.elements;
    earOn
      .set(e[12], e[13], e[14])
      .sub(shipAt)
      .applyQuaternion(unturn.copy(rocket.group.quaternion).invert());
    earOn.y += mid;
    let near = jets[0].at;
    for (let i = 1; i < jets.length; i++)
      if (jets[i].at.distanceToSquared(earOn) < near.distanceToSquared(earOn))
        near = jets[i].at;
    puffOn.copy(near);
    puffOn.y -= mid;
    puffed = true;
  }
  return puffed ? inScene(puffAt, puffOn) : undefined;
}

/** The middle of an airplane's wheels, in the scene. */
function findWheels() {
  let n = 0;
  wheelsAt.set(0, 0, 0);
  for (const p of craft.parts)
    if (p.def.startsWith("gear.")) {
      wheelsAt.x += p.pos[0];
      wheelsAt.y += p.pos[1];
      wheelsAt.z += p.pos[2];
      n++;
    }
  if (!n) return undefined;
  wheelsAt.multiplyScalar(1 / n);
  wheelsAt.y -= middle();
  return inScene(wheelsAt, wheelsAt);
}

/** What of a ship never changes, for what is heard. */
interface CraftFacts {
  of: Compiled | null;
  pod: boolean;
  legs: boolean;
  chuteStages: number[];
  engineStages: number[];
}
let facts: CraftFacts = {
  of: null,
  pod: false,
  legs: false,
  chuteStages: [],
  engineStages: [],
};
function craftFacts() {
  if (facts.of !== craft)
    facts = {
      of: craft,
      pod: craft.parts.some((p) => p.def === "lifepod.sealed"),
      legs: craft.parts.some(
        (p) => partDef(p.def).kind === "leg" && !partDef(p.def).tire?.up,
      ),
      chuteStages: craft.chutes.map((c) => c.stage),
      engineStages: craft.engines.map((e) => e.stage),
    };
  return facts;
}

/** s between two mixes, and with the sound off; between two looks of Mission Control's, and of one who is hushed. (A little under: frames don't fall exactly on it.) */
const MIX = 0.045;
const MIX_MUTED = 0.25;
const LOOK = 0.095;
const LOOK_HUSHED = 1;
/** s since each was last done. */
let unmixed = 0;
let unhelped = 0;
let unlooked = 0;
/** What the last mix and the last look were of. */
let mixed = -1;
let lookedGen = -1;
/** What is heard as it happens (an engine lit, a landing, a canopy, a door shut on the view), as one number: another, and the mix doesn't wait. */
function suddenly(s: Snapshot) {
  let open = false;
  for (const c of s.chutes) if (c > 0) open = true;
  let is = s.gen * 2 + +(s.thrust > 0);
  is = is * 2 + +(s.mode === "destroyed");
  is = is * 2 + +s.ground;
  is = is * 2 + +s.gear;
  is = is * 2 + +!!s.pad;
  is = is * 2 + +open;
  is = is * 2 + +(inside() || !!float.id);
  is = is * 2 + +mapMode;
  is = is * 2 + +(menu.open || browsing);
  return is * 2 + +(s.effWarp > 1);
}
/** (Each puff of the thrusters is begun as they fire.) */
const puffing = (s: Snapshot) => {
  if (s.rcs?.on)
    for (const x of s.rcs.fire) if (x > 0.05 || x < -0.05) return true;
  return false;
};

/**
 * A phase of the frame. What is heard: the world's sounds, Mission Control's coaching (voice), the
 * music. Each at its own pace: only where the ship is heard from is told every frame.
 */
export function frameSound(f: Frame) {
  flying(snap);
  if (heard !== rocket) {
    heard = rocket;
    puffed = burning = false;
    world.expect(craft.parts.map((p) => partDef(p.def)));
  }
  const at = f.vesselCentre;
  shipAt.x = at[0] - f.focus[0];
  shipAt.y = at[1] - f.focus[1];
  shipAt.z = at[2] - f.focus[2];
  const step = Math.min(0.1, (f.now - lastDust) / 1000);
  unmixed += step;
  const is = suddenly(snap);
  if (
    is !== mixed ||
    unmixed >= (audio.settings.muted ? MIX_MUTED : MIX) ||
    puffing(snap)
  ) {
    mixed = is;
    frameMix(f, unmixed);
    unmixed = 0;
  }
  audio.ship(
    mapMode ? null : shipAt,
    burning ? inScene(enginesAt, enginesOn) : null,
  );
  if (browsing) {
    unlooked = 0;
    prevNose = null;
  } else {
    unhelped += step;
    unlooked += step;
    if (unhelped >= LOOK) {
      unhelped = 0;
      flightHelpTick(audio.covered);
    }
    if (coachDue()) {
      lookedGen = snap.gen;
      frameCoach(f, unlooked);
      unlooked = 0;
    }
  }
  updateMusic(snap, document.body.classList.contains("editing"));
}
/**
 * Hushed (flight help is off, and nobody has given him lines of their own), he only keeps up, once a second, so that he
 * knows how far the flight has got when he is let speak again; where there is no help to turn on, not at all.
 */
function coachDue() {
  if (!audio.ready) {
    unlooked = 0;
    return false;
  }
  if (audio.settings.voice || voice.only)
    return unlooked >= LOOK || lookedGen !== snap!.gen;
  if (unlooked < LOOK_HUSHED) return false;
  if (helpOffered()) return true;
  unlooked = 0;
  return false;
}

const NO_SEASON = { name: "summer" as const, through: 0 };

/** The world's own sounds. dt: s since the last time. */
function frameMix(f: Frame, dt: number) {
  flying(snap);
  const { B, r, t, look, vesselCentre, evaO, evaS, focus, alt, hUnder } = f;
  const fuel = snap.prop.reduce((x, y) => x + y, 0);
  setFuelAtLaunch(Math.max(fuelAtLaunch, fuel));
  if (!audio.ready) return;
  const vs = sub(snap.v, surfaceVelocity(B, r));
  const over = skies(look, B, norm(atBody(B, t, r)), len(r) - B.radius);
  const burnt = rocket.exhaust?.kind ?? null;
  const thr =
    burnt === "jet" ? null : burnt === "methalox" ? "hydrolox" : burnt; // jets and propellers have sounds of their own
  hearLift(snap);
  findBurning();
  const plane = planeFrame(
    craft,
    snap,
    burnsIn(B),
    (p) => !engineNow(p).on,
    len(vs),
  );
  if (plane.gear && !mapMode) plane.at = findWheels();
  // on a ladder, the hull grabbed, or in a headset a hand on the ship
  const hand = evaS
    ? hullGrab.on ||
      evaO?.mode === "ladder" ||
      (!!vr?.on && (vrOutside.climb.holding || !!vrOutside.hold))
    : undefined;
  world.update({
    dt,
    thrusting: snap.thrust > 0 && burnt !== "jet",
    thrust: snap.thrust,
    throttle: control.throttle,
    kind: thr,
    own: rocket.exhaust?.sound,
    density: snap.density,
    atmosphere: !!B.atmosphere,
    altitude: alt,
    q: 0.5 * snap.density * dot(vs, vs),
    mach: snap.mach,
    heatFlux: snap.heat.flux,
    camDist: evaS
      ? len(
          sub(
            add(focus, [
              camera.position.x,
              camera.position.y,
              camera.position.z,
            ]),
            vesselCentre,
          ),
        )
      : inside() || float.id
        ? 2
        : chase.dist,
    inside: inside() || !!float.id,
    exposed: inside() && exposedSeat(),
    pod: craftFacts().pod,
    dead: !!snap.power?.dead,
    vesselSize: Math.max(
      12,
      craft.top[snap.stageIdx] - craft.bottom[snap.stageIdx],
    ),
    effWarp: snap.effWarp,
    rails: snap.mode === "rails",
    paused: menu.open || browsing,
    destroyed: snap.mode === "destroyed",
    mapView: mapMode,
    fuel,
    charge: chargeOf(craft, filled(snap), snap.mono),
    chute: Math.max(0, ...snap.chutes),
    landed: snap.ground,
    pad: snap.pad,
    rcs: snap.rcs,
    plane,
    puffAt: !mapMode && puffing(snap) ? findPuff() : undefined,
    hand,
    body: B.id,
    sea: B.ocean && hUnder() <= 0,
    place: {
      body: B.id,
      name: soundsLike(B),
      dir: norm(atBody(B, t, r)),
      R: B.radius,
      above: len(r) - B.radius - hUnder(),
      sun: dot(norm(r), [sunDir.x, sunDir.y, sunDir.z]),
      // (a world without seasons has a stand-in: a mod's, or one with no air)
      season: season(look, B.name, sinLat(B, r)) ?? NO_SEASON,
      snowing: over.snow,
      raining: B.atmosphere ? Math.max(over.rain, leastWeather().rain) : 0,
      lying: snowLying(look, B.name, sinLat(B, r)),
      roof: inside() && !exposedSeat(),
      helmet: !!evaS,
      // (outside, the ground is heard through the ship only by a hand on it)
      landed: snap.ground && hand !== false,
    },
  });
}

/** What Mission Control sees of the flight. dt: s since the last time. */
function frameCoach(f: Frame, dt: number) {
  flying(snap);
  const { B, r, alt } = f;
  const vs = sub(snap.v, surfaceVelocity(B, r));
  const el =
    snap.mode === "rails" || snap.mode === "flight"
      ? elements(snap.r, snap.v, B.mu)
      : null;
  const tt = el && el.e < 1 ? timeToPeAp(snap.r, snap.v, B.mu) : null;
  const fuel = snap.prop.reduce((x, y) => x + y, 0);
  // Nose angle from vertical, and how fast it's turning (smoothed), for the pitch-over coaching.
  const nose = qRotate(snap.q, [0, 1, 0]);
  const upv = norm(snap.r);
  const east = norm(cross(poleOf(B), upv));
  const tilt = Math.acos(Math.max(-1, Math.min(1, dot(nose, upv))));
  const dtv = Math.max(1e-3, dt);
  const turn = prevNose
    ? Math.acos(Math.max(-1, Math.min(1, dot(nose, prevNose)))) / dtv
    : 0;
  prevNose = nose;
  smoothTurn += (turn - smoothTurn) * Math.min(1, dtv / 0.4);
  const { pod, legs, chuteStages, engineStages } = craftFacts();
  const burns = queueView();
  const next = nextBurn();
  const brake = brakeIn(snap.t);
  const pass = patches.find((p) => p.body === SELENE.id);
  voice.update({
    ship: live.active?.id ?? craft.name,
    body: snap.body,
    target,
    wings: wingView(craft, snap, control.sas === "plane"),
    new: !live.active?.flown,
    stall: snap.plane?.stall ?? 0,
    runway: snap.plane ? runwayLately() : null,
    hurt: hurtNow(),
    moment: snap.gen,
    airTakes: snap.airTakes ?? Infinity,
    home: wayHome(craft, snap.stageIdx),
    legs,
    crewed: snap.crew.aboard.length > 0,
    noLink: !!readLast("blackout"),
    // All aboard, staged by hand too: not only what Auto burn would get (burns.left).
    dvLeft: phasesNow(snap).reduce((a, p) => a + p.dv, 0),
    plan: burns.list,
    enough: burns.enough,
    passSelene: pass ? pass.el.periapsis - SELENE.radius : null,
    ends: verdict?.kind ?? null,
    late: verdict?.lacks === "late" || (brake ?? 1) <= 0,
    lacks: verdict?.lacks ?? null,
    noseUp: verdict?.noseUp ?? false,
    brakeIn: brake,
    pod,
    base: sitesOn(snap.body).length > 0,
    control: snap.computer && snap.manned && cutOff === null,
    power:
      !snap.power ||
      (!snap.power.dead &&
        !(
          snap.power.charge < 0.15 * snap.power.cap &&
          snap.power.make <= snap.power.use
        )),
    loading: audio.covered,
    padSeq: snap.pad ? snap.pad.seq : null,
    altitude: alt,
    speed: len(vs),
    q: 0.5 * snap.density * dot(vs, vs),
    thrusting: snap.thrust > 0,
    fuelFrac: fuelAtLaunch > 0 ? fuel / fuelAtLaunch : 1,
    apAlt: el ? el.apoapsis - B.radius : Infinity,
    peAlt: el ? el.periapsis - B.radius : -B.radius,
    tilt,
    east: dot(nose, east),
    vEast: dot(vs, east),
    climb: climbStages(craft, ableNow(snap)),
    spent: carriesEmpty(craft, snap.stageIdx, snap.prop),
    turn: smoothTurn,
    sasPrograde: control.sas === "prograde",
    sasClimb: control.sas === "climb",
    sasRetro: control.sas === "retrograde",
    throttle: control.throttle,
    map: mapMode,
    warp: snap.effWarp,
    height:
      len(snap.r) -
      B.radius -
      groundHeight(B.id, norm(atBody(B, snap.t, snap.r)), B.radius),
    vDown: -dot(vs, upv),
    drift: len(sub(vs, scale(upv, dot(vs, upv)))),
    brake:
      (ableNow(snap).find((p) => p.F > 0)?.F ?? 0) / snap.mass -
      B.mu / dot(snap.r, snap.r),
    gear: craft.legs[snap.stageIdx] ? snap.gear : null,
    toBurn: next ? queue[0].t - snap.t - burnTime(len(queue[0].D)) / 2 : NaN,
    chuteStages,
    engineStages,
    node: !!next,
    auto: autoExec,
    chutes: snap.chutes,
    toAp: tt ? tt.toAp : NaN,
    ...orbitCall(B, snap.r, snap.v, el, timedBy(snap)),
    homeBody: B.id === TELLUS.id,
    atmoTop: B.atmosphere?.top ?? 0,
    landed: snap.ground,
    rest: snap.mode === "landed",
    dt,
  });
}

/**
 * A phase of the frame. The ship coming apart, stage debris, dust where the plume meets the ground,
 * smoke. Sets lastWreck, lastDust and lastSmoke: the phases before this one step by the time since the
 * last frame's.
 */
/** The ship flown, for what is loose about it (render/debris.ts). */
function vesselPose({ r, v, q, nose }: Frame): VesselPose | null {
  flying(snap);
  if (rocket.broken) return null;
  const k = snap.stageIdx;
  const base = (snap.gear ? craft.bottom : craft.bottomStowed)[k];
  return {
    r,
    v,
    nose,
    q,
    mass: snap.mass,
    len: craft.top[k] - base,
    radius: Math.sqrt(craft.area[k] / Math.PI),
    view: rocket,
    c: craft,
    k,
    base,
    // (a jet's or a propeller's push is no flame)
    flame: rocket.exhaust?.kind === "jet" ? 0 : snap.thrust,
  };
}
/**
 * What a stage has just dropped: ships from now on (vessel/shed.ts), but for fairing halves and the smallest, which are
 * for show (render/debris.ts). Each ship is compiled in a frame of its own, so that several don't hitch; till then its
 * meshes ride with the rocket. Before fleet.update, which takes them over.
 */
function dropStages(f: Frame) {
  flying(snap);
  const { B, t, r, v, q } = f;
  if (sepEvents.length) {
    for (const e of sepEvents) {
      if (e.stage >= snap.stageIdx || rocket.broken) continue;
      // (a passenger is sent no save: the pieces are the pilot's ships)
      const from =
        e.save && live.active ? { ...flownSide(live.active), s: e.save } : null;
      const pieces = from ? dropped(from, e.stage) : [];
      const taken = new Set(pieces.flatMap((p) => p.segs));
      const shown = craft.segments.flatMap((s, i) =>
        s.detach === e.stage &&
        !taken.has(i) &&
        (from || craft.fairings.some((x) => x.seg === i))
          ? [i]
          : [],
      );
      if (shown.length) {
        const ves = vesselPose(f);
        const base = ves?.base ?? 0;
        debris.separate(
          rocket,
          craft,
          e.stage,
          shown,
          B,
          t,
          r,
          v,
          q,
          base,
          snap,
          ves,
        );
      }
      for (const p of pieces) {
        const meshes = new THREE.Group();
        for (const s of p.segs) meshes.add(...rocket.takeSegment(s).children);
        rocket.hold(meshes);
        dropping.push((ves) => {
          const piece = p.make();
          const made = live.loose(piece);
          const safe = live.active?.safe;
          if (safe)
            live.active!.safe = {
              ...safe,
              pieces: [...(safe.pieces ?? []), made.id],
            }; // put back, it is whole again
          meshes.removeFromParent();
          fleet.adopt(made.id, meshes, from!, piece);
          if (ves) debris.recoil(ves, piece.kick.J, piece.kick.arm);
        });
      }
    }
    setSepEvents(sepEvents.filter((e) => e.stage >= snap!.stageIdx));
  }
  if (dropping.length) dropping.shift()!(vesselPose(f));
}
/** The ship flown as craters.ts weighs what goes off in it. */
const filled = ({ stageIdx, prop, switches }: Snapshot) => ({
  stageIdx,
  prop,
  lost: [...lostIn(switches)],
});
export function frameWreck(f: Frame) {
  flying(snap);
  const { now, B, r, t, nose, focus, rel, hUnder, here } = f;
  // Destroyed: the vessel comes apart into debris with fire and smoke (once).
  {
    if (snap.mode === "destroyed" && !rocket.broken) {
      // (f.v is the ground's by now: how it came is what the sim said last)
      const vS = sub(snap.v, surfaceVelocity(B, snap.r));
      const gh = len(r) - B.radius - hUnder();
      const what = blowOf(craft, filled(snap), snap.mass, vS, snap.q);
      const kg = chargeOf(craft, filled(snap), snap.mono);
      const at = atBody(B, t, r);
      const v = atBody(B, t, vS);
      // (first: fire, dust and what comes down go by the ground as it is after it)
      crater(B.id, at, v, gh, what);
      // (heard from where the ship is: audio/triggers.ts)
      goUp(
        { body: B.id, at, v, kg, m: what.mass, h: gh, whose: "own" },
        { sounds: false, parts: () => rocket.breakApart() },
      );
      const id = live.lately?.id;
      if (id)
        online?.crashed({
          id,
          t,
          body: B.id,
          r,
          v: snap.v,
          fuel: kg,
          ground: gh < 30,
        });
    }
    fillCraters(now);
    wreck.frame(
      t,
      Math.min(0.1, (now - lastWreck) / 1000),
      (b) => rel(bodyPos(b, t)),
      (b) => spin(b, t),
      Math.max(
        0,
        Math.min(1, (dot(norm(r), [sunDir.x, sunDir.y, sunDir.z]) + 0.15) * 4),
      ),
    );
    const ves = vesselPose(f);
    for (const x of debris.drawLoose(
      snap,
      rocket,
      B,
      t,
      focus,
      bodyPos(B, t),
    )) {
      goUp({ body: B.id, ...x, whose: "show" }, { fire: false });
    }
    debris.update(t, B, focus, bodyPos(B, t), ves, mapMode);
    // The vessel feels staging springs and debris hits (and their damage).
    const hit = debris.takeHit();
    if (hit) send(hit);
    if (stageWreck.active) {
      if (
        stageWreck.bodyId !== B.id ||
        len(sub(stageWreck.site, atBody(B, t, r))) > 40_000
      )
        stageWreck.clear();
      else {
        stageWreck.place(rel(bodyPos(B, t)), B, t);
        stageWreck.update(
          Math.min(0.1, (now - lastWreck) / 1000),
          Math.max(
            0,
            Math.min(
              1,
              (dot(norm(r), [sunDir.x, sunDir.y, sunDir.z]) + 0.15) * 4,
            ),
          ),
        );
      }
    }
    lastWreck = now;
  }
  // Dust where the plume meets the ground: along −nose from the bottom of the stack.
  {
    const a = spin(B, t);
    const up = norm(r);
    const down = scale(nose, -1);
    const cosA = -dot(down, up); // 1 when the plume points straight down
    let imp: Vec3 | null = null;
    let groundN: Vec3 | null = null;
    let strength = 0;
    let kind: "regolith" | "soil" | "water" = B.atmosphere
      ? "soil"
      : "regolith";
    if (!mapMode && snap.thrust > 0 && cosA > 0.35) {
      const gh = len(r) - B.radius - hUnder();
      // Plumes spread wider in vacuum, so they reach the ground from higher up.
      const reach =
        (B.atmosphere ? 12 : 30) + 45 * Math.sqrt(snap.thrust / 1e6);
      const along = gh / cosA;
      if (along < reach) {
        const pf = norm(atBody(B, t, add(r, scale(down, along))));
        const smp = sampleTerrain(B.id, pf, B.radius);
        if (B.atmosphere && smp.h < 0) kind = "water";
        imp = scale(pf, B.radius + (kind === "water" ? 0 : smp.h));
        groundN = kind === "water" ? pf : surfaceNormal(B.id, pf, B.radius, 6);
        strength = (1 - along / reach) ** 2;
      }
    }
    // A hull that strikes or slides over open ground throws up earth, where there is no plume to.
    const digs = !imp && !mapMode && dug && now < dug.till ? dug : null;
    if (digs) {
      const pf = norm(digs.at);
      imp = scale(pf, B.radius + groundHeight(B.id, pf, B.radius));
      groundN = surfaceNormal(B.id, pf, B.radius, 6);
    }
    const light = Math.max(
      0,
      Math.min(1, dot(up, [sunDir.x, sunDir.y, sunDir.z]) * 3 + 0.3),
    );
    // The same blast flattens the grass; a hull on the ground pushes it aside.
    blastPush(
      kind === "water" || digs ? null : imp,
      strength,
      snap.thrust,
      Math.min(0.1, (now - lastDust) / 1000),
    );
    const low =
      len(r) - B.radius - hUnder() < 0.5 &&
      snap.mode !== "destroyed" &&
      !mapMode;
    shipPush(
      low ? scale(norm(atBody(B, t, r)), B.radius + hUnder()) : null,
      Math.sqrt(craft.area[snap.stageIdx] / Math.PI),
    );
    dust.update(
      ((now - lastDust) / 1000) * snap.effWarp,
      imp,
      groundN,
      digs ? Math.min(1, digs.speed / 30) : strength,
      digs ? EARTH : snap.thrust,
      kind,
      light,
      B.mu / (B.radius * B.radius),
      !!B.atmosphere,
      dustColor(B, kind),
    );
    lastDust = now;
    dust.place(rel(bodyPos(B, t)), B, a);
    // Smoke from where the biggest plume ends, while burning in air.
    const ex = electricOnly() ? null : rocket.exhaust;
    const pa = pressureRatio(B, len(r) - B.radius);
    const emit =
      ex && !mapMode && pa > 0.01
        ? atBody(B, t, add(r, scale(nose, ex.y)))
        : null;
    const dtSmoke = ((now - lastSmoke) / 1000) * snap.effWarp;
    if (here && pa > 0.01 && ex && !mapMode) {
      // Liftoff: the flame trench throws smoke out both ends while the engines are close to the deck.
      const [up, n, w] = fromDeck(padAt, atBody(B, t, r));
      const near =
        Math.hypot(n, w) < 40
          ? Math.max(0, Math.min(1, 1 - (up - 10) / 150))
          : 0;
      smoke.padBurst(dtSmoke, padAt, near, ex.kind, cloudSize(snap.thrust));
    }
    smoke.update(
      dtSmoke,
      emit,
      ex?.R ?? 1,
      pa,
      ex?.kind ?? "kerolox",
      light,
      B.id,
      skyLight,
    );
    lastSmoke = now;
    smoke.place(rel(bodyPos(B, t)), B, a);
  }
}

/**
 * A phase of the frame. The sun's shadow box round the ship (or whoever is outside). Also here, before
 * the camera is placed: back out of a cabin or module that is gone.
 */
export function frameShadows(f: Frame) {
  flying(snap);
  const { B, r, vesselCentre, evaS, evaB, focus, rel, alt, hUnder } = f;
  // The shadow box: ±size across, reaching from just sunward of the vessel to far enough
  // down-sun to hit the ground even under a low sun (shadows only matter near the surface).
  const shipSize = Math.max(
    12,
    craft.top[snap.stageIdx] - craft.bottom[snap.stageIdx],
  );
  const size = infraOn
    ? LEVEL
    : evaS && len(sub(focus, vesselCentre)) > shipSize * 2.5
      ? 12
      : shipSize; // someone on their own: a small, sharp box round them
  // The capsule wrecked, torn off or dropped: back outside.
  if (
    stayInside &&
    !lockIn &&
    (!intro || (vr?.on && intro.phase !== "loading"))
  ) {
    setStayInside(false);
    // Climbed in while seen from outside: they stay outside, by the ship now.
    if (seesSelf()) {
      setSeesSelf(false);
      setWatches(true);
    } else if (!cockpit.on && !float.id && (rocket.cabin() || floater())) {
      toggleInside();
    }
  }
  if (cockpit.on && (snap.mode === "destroyed" || !rocket.cabin()))
    leaveCockpit();
  stillAfloat();
  // In the cabin in VR only the cabin: the ship's own box is so coarse in there that the panel went bright and dark as the ship moved.
  const seated = vr?.on && inside() ? rocket.cabin() : null;
  const room = seated && cockpit.room(seated);
  // A headset's cabin is lit by the world's sun: without the map it shone through the walls, so there it is on at any height.
  // With shadows off nothing can keep it out: a closed cabin does without it.
  cabinSun(!room?.shut || vrShadows(vr!.taken));
  const low =
    !mapMode &&
    ((!!room && vrShadows(vr!.taken)) ||
      (evaS ? len(evaS.r) - evaB.radius : alt) < 6_000 + MAX_HEIGHT[B.id]);
  closeShadows =
    !low && !mapMode && !infraOn && !!evaS && (!vr?.on || vrShadows(vr.taken));
  const shadowsOn = low || closeShadows;
  // castShadow stays on (toggling it recompiles every lit material: a hitch). Off = the shadow
  // camera sees an empty layer, rendered once, and then the map isn't re-rendered at all.
  if (shadowsOn !== shadowsWereOn) {
    shadowsWereOn = shadowsOn;
    sun.shadow.camera.layers.mask = shadowsOn ? SHADOW_LAYERS : NOTHING;
    sun.shadow.autoUpdate = shadowsOn;
    sun.shadow.needsUpdate = true;
  }
  // High up too, where nothing casts a shadow: this is also where its light comes from.
  const vc = v3(evaS ? [0, 0, 0] : rel(infraOn ? focus : vesselCentre));
  if (room) vc.copy(room.mid);
  sun.target.position.copy(vc);
  // (from a ship's length sunward in the small box: all of the ship that can shade it)
  sun.position
    .copy(vc)
    .addScaledVector(sunDir, closeShadows ? shipSize : size * 2);
  if (shadowsOn) {
    // Depth range: just far enough to reach the ground under a low sun. The bias is in
    // normalised depth, so scale it to stay ~3 cm in the world: a fixed bias over a long
    // range pushed the shadow of a landed vessel behind the ground it stands on.
    const up = norm(r);
    const sinE = Math.max(0.08, dot(up, [sunDir.x, sunDir.y, sunDir.z]));
    // (Ground out of its reach would all be in shadow, for whoever looks down from under a parachute.)
    const gh = closeShadows
      ? 0
      : evaS
        ? Math.max(
            30,
            len(evaS.r) -
              evaB.radius -
              surfaceHeight(
                evaB.id,
                norm(atBody(evaB, f.t, evaS.r)),
                evaB.radius,
              ),
          )
        : Math.max(0, len(r) - B.radius - hUnder());
    const half = room ? room.half : closeShadows ? CLOSE : size;
    const far = room
      ? size * 2 + half
      : closeShadows
        ? shipSize + 3_000 // (past anything seen down-sun: beyond far all reads as shadowed)
        : size * 3 + Math.min(30_000, (gh + size) / sinE);
    Object.assign(sun.shadow.camera, {
      left: -half,
      right: half,
      top: half,
      bottom: -half,
      near: 0.5,
      far,
    });
    sun.shadow.bias =
      (infraOn ? -0.3 : room ? -0.015 : closeShadows ? -0.01 : -0.03) / far;
    // (The coarser the map, the further it is kept off what throws it.)
    sun.shadow.normalBias = Math.max(
      closeShadows ? 0 : 0.02,
      (2 * half * 1.6) / sun.shadow.mapSize.x,
    );
    sidesFade.value = room || infraOn ? 0 : 1;
    smallBox.value = room || closeShadows ? 1 : 0;
    sun.shadow.camera.updateProjectionMatrix();
  }
  // Those outside have a sharp one of their own, up there too, where it falls on the ship.
  crewShadowFrame(
    mapMode || vr?.on ? [] : crewView.about(),
    sunDir,
    shipSize * 2 +
      (low ? Math.min(3_000, (sun.shadow.camera.far - 3 * size) * 1.1) : 0),
    sun.castShadow ? 1 : 0,
  );
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startFrameShips() {
  lastDust = performance.now();
  lastSmoke = performance.now();
  lastWreck = performance.now();
}
