/** The phases of a frame for other ships, the crew, sound, wrecks and shadows. */
import { hurtNow, runwayLately } from "./landed";
import { baseOf } from "../vessel/dock";
import {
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
import {
  dust,
  winchCable,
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
  control,
  welder,
  chase,
  cutScenes,
  others,
  engineCfg,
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
  lightsOn,
  jolt,
  setJolt,
  renderT,
} from "./ctx";
import { send, showMsg, post, cutOff } from "./simLink";
import { inside, exposedSeat } from "./viewState";
import { online } from "./online";
import { type Frame } from "./framePose";
import { flyHint, pointOut } from "./vrSeat";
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
} from "../sim/bodies";
import { type CrewView } from "../render/crewView";
import { crewShadowFrame } from "../render/crewShadow";
import { story } from "./story";
import { worldObjects } from "../plugins/worldObjects";
import { queueView } from "./nodePanel";
import { leastWeather } from "../gate/page";
import { audio } from "../audio/engine";
import { season, snowLying } from "../sim/season";
import { skies } from "../sim/weather";
import { sinLat, atBody, atWorld } from "../sim/axis";
import { leaveCockpit } from "./cabin";
import { tremor } from "../render/tremor";
import { world } from "../audio/world";
import { voice, orbitCall } from "../audio/voice";
import { climbStages } from "../audio/ascent";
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
import type { Snapshot } from "../sim/protocol";
import type { Pose } from "../sim/idle";
import type { Compiled } from "../vessel/craft";
import { northHere, northRaw } from "../sim/north";
import { cableGen, setCableGen } from "./controls";
import { span, domeBubbles, SOLID_REACH, meet, blastAround } from "./solid";
import { approach } from "./docking";
import { HALF } from "../sim/evaPose";
import { stillCrew, drawEva, lockIn, hullGrab } from "./evaControls";
import { evaSurroundings } from "./evaPlace";
import { drawHose } from "./hose";
import { showCabinAir } from "./cabinAir";
import { noteWarmth } from "../crew/warmth";
import { ventTanks, ventAir, leakHoles } from "./ventTanks";
import { partDef } from "../vessel/catalog";
import { planeFrame } from "../audio/aircraft";
import { soundsLike } from "../audio/nature";
import { elements, timeToPeAp } from "../sim/kepler";
import { flightHelpTick } from "./flightHelp";
import {
  brakeIn,
  phasesNow,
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

let shadowsWereOn = true;
const tmpQ = new THREE.Quaternion();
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
    dt,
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
  if (!mapMode) {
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
    const dropped = winchCable.dropping;
    const end = winchCable.update(
      on,
      dt * (snap.effWarp || 0),
      (d) => B.radius + surfaceHeight(B.id, d, B.radius),
      (p) => atWorld(B, t, p),
    );
    // Off the hook: a small jolt, to be felt.
    if (winchCable.dropping && !dropped) setJolt(Math.max(jolt, 0.3));
    if (end) {
      place(winchCable.group, add(bodyPos(B, t), atWorld(B, t, end)));
      winchCable.group.visible = !mapMode;
    }
  }
  const sunUp = dot(norm(r), [sunDir.x, sunDir.y, sunDir.z]);
  const eye = {
    camera,
    tall: vr?.dots ?? innerHeight,
    night:
      1 -
      THREE.MathUtils.smoothstep(sunUp, -0.1, 0.2) *
        Math.min(1, pressureRatio(B, alt) * 4),
  };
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
  const flare = story?.flare() ?? null;
  const own =
    flare === null
      ? []
      : [{ at: vesselCentre, r: span(craft, snap) + 2 + flare }];
  bubbles.update(
    mapMode
      ? []
      : [
          ...own,
          ...domeBubbles(snap, t, bodyPos(B, t)),
          ...othersFleet
            .inSight()
            .flatMap((x) =>
              x.i.news.shield &&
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
  // (warped through: too fast to see)
  if (snap.effWarp > 4) {
    venting.clear();
    leakSpray.clear();
  } else if (snap.mode !== "destroyed") {
    const dt = Math.min(0.05, (now - lastDust) / 1000) * snap.effWarp;
    const air = ventAir();
    venting.update(dt, ventTanks(), air, v3(rel(vesselCentre)));
    leakSpray.update(
      dt,
      leakHoles(),
      air,
      v3(rel(vesselCentre)),
      sparks.haze,
      vr?.on ? null : camera,
    );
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
    pressureRatio(B, alt),
    snap.prop,
    snap.thrust > 0,
    snap.chutes,
    snap.gear,
    Math.min(0.1, (now - lastDust) / 1000),
    snap.gimbal,
    snap.engMode,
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
    const key = JSON.stringify(at);
    if (key !== sentTarget) {
      setSentTarget(key);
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
    crewView.worn = vr?.on ? evaId : null;
    crewView.holding = hullGrab.on ? evaId : null;
    crewView.hazeLight = sparks.haze.light;
    cutScenes.crew();
    crewView.update(
      step,
      snap.crew.out,
      at,
      mapMode,
      evaId,
      mapMode
        ? undefined
        : stillCrew(t, { body: snap.body, r, q }, (body, p) =>
            rel(add(bodyPos(BODIES[body], t), p)),
          ),
    );
    welder.draw(crewView.muzzle(), step);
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
  rocket.updateRcs(snap.rcs);
  rocket.together();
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
    lightsOn && !snap.power?.dead && rocket.hasLights,
  );
  sparks.haze.goes(snap.thrustDv, snap.w ?? [0, 0, 0], rocket.group.quaternion);
  sparks.haze.ship(
    Math.min(0.05, (now - lastDust) / 1000) * Math.min(1, snap.effWarp),
    rocket.firing,
    craft.engines.map((e) => craft.parts[e.part]),
    snap.engLevel,
    rocket.group.quaternion,
    (craft.top[k] + baseOf(craft, snap)) / 2,
  );
}

/** The ship whose engines' sounds have been asked for. */
let heard: typeof rocket | null = null;

/**
 * A phase of the frame. What is heard: the world's sounds, Mission Control's coaching (voice), the
 * music.
 */
export function frameSound(f: Frame) {
  flying(snap);
  if (heard !== rocket) {
    heard = rocket;
    world.expect(craft.parts.map((p) => partDef(p.def)));
  }
  const { now, B, r, t, look, vesselCentre, evaS, focus, alt, hUnder } = f;
  {
    const [x, y, z] = sub(vesselCentre, focus);
    audio.ship(mapMode ? null : { x, y, z });
    const vs = sub(snap.v, surfaceVelocity(B, r));
    const over = skies(look, B, norm(atBody(B, t, r)), len(r) - B.radius);
    const burnt = rocket.exhaust?.kind ?? null;
    const thr =
      burnt === "jet" ? null : burnt === "methalox" ? "hydrolox" : burnt; // jets and propellers have sounds of their own
    world.update({
      dt: Math.min(0.1, (now - lastDust) / 1000),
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
      pod: craft.parts.some((p) => p.def === "lifepod.sealed"),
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
      fuel: snap.prop.reduce((x, y) => x + y, 0),
      chute: Math.max(0, ...snap.chutes),
      landed: snap.ground,
      pad: snap.pad,
      rcs: snap.rcs,
      plane: planeFrame(
        craft,
        snap,
        !!B.atmosphere?.oxygen,
        (p) => engineCfg.get(p)?.on === false,
        len(vs),
      ),
      sea: B.ocean && hUnder() <= 0,
      place:
        B.atmosphere && B.seasons
          ? {
              body: B.id,
              name: soundsLike(B),
              dir: norm(atBody(B, t, r)),
              R: B.radius,
              above: len(r) - B.radius - hUnder(),
              sun: dot(norm(r), [sunDir.x, sunDir.y, sunDir.z]),
              season: season(look, B.name, sinLat(B, r))!,
              snowing: over.snow,
              raining: Math.max(over.rain, leastWeather().rain),
              lying: snowLying(look, B.name, sinLat(B, r)),
              roof: inside() && !exposedSeat(),
            }
          : null,
    });
    {
      const el =
        snap.mode === "rails" || snap.mode === "flight"
          ? elements(snap.r, snap.v, B.mu)
          : null;
      const tt = el && el.e < 1 ? timeToPeAp(snap.r, snap.v, B.mu) : null;
      const fuel = snap.prop.reduce((x, y) => x + y, 0);
      // Nose angle from vertical, and how fast it's turning (smoothed), for the pitch-over coaching.
      const nose = qRotate(snap.q, [0, 1, 0]);
      const upv = norm(snap.r);
      const tilt = Math.acos(Math.max(-1, Math.min(1, dot(nose, upv))));
      const dtv = Math.max(1e-3, Math.min(0.1, (now - lastDust) / 1000));
      const turn = prevNose
        ? Math.acos(Math.max(-1, Math.min(1, dot(nose, prevNose)))) / dtv
        : 0;
      prevNose = nose;
      smoothTurn += (turn - smoothTurn) * Math.min(1, dtv / 0.4);
      setFuelAtLaunch(Math.max(fuelAtLaunch, fuel));
      const burns = queueView();
      const pass = patches.find((p) => p.body === SELENE.id);
      if (!browsing) {
        flightHelpTick(intro?.phase === "loading");
        voice.update({
          ship: live.active?.id ?? craft.name,
          body: snap.body,
          target,
          wings: wingView(craft, snap, control.sas === "plane"),
          new: !live.active?.flown,
          stall: snap.plane?.stall ?? 0,
          runway: snap.plane ? runwayLately() : null,
          hurt: hurtNow(),
          legs: craft.parts.some(
            (p) => partDef(p.def).kind === "leg" && !partDef(p.def).tire?.up,
          ),
          crewed: snap.crew.aboard.length > 0,
          dvLeft: burns.left,
          plan: burns.list,
          enough: burns.enough,
          passSelene: pass ? pass.el.periapsis - SELENE.radius : null,
          ends: verdict?.kind ?? null,
          late: verdict?.lacks === "late" || (brakeIn(snap.t) ?? 1) <= 0,
          lacks: verdict?.lacks ?? null,
          brakeIn: brakeIn(snap.t),
          pod: craft.parts.some((p) => p.def === "lifepod.sealed"),
          base: sitesOn(snap.body).length > 0,
          control: snap.computer && snap.manned && cutOff === null,
          power:
            !snap.power ||
            (!snap.power.dead &&
              !(
                snap.power.charge < 0.15 * snap.power.cap &&
                snap.power.make <= snap.power.use
              )),
          loading: intro?.phase === "loading",
          padSeq: snap.pad ? snap.pad.seq : null,
          altitude: alt,
          speed: len(vs),
          q: 0.5 * snap.density * dot(vs, vs),
          thrusting: snap.thrust > 0,
          fuelFrac: fuelAtLaunch > 0 ? fuel / fuelAtLaunch : 1,
          apAlt: el ? el.apoapsis - B.radius : Infinity,
          peAlt: el ? el.periapsis - B.radius : -B.radius,
          tilt,
          east: dot(nose, norm(cross(poleOf(B), upv))),
          vEast: dot(vs, norm(cross(poleOf(B), upv))),
          climb: climbStages(craft, phasesNow(snap)),
          turn: smoothTurn,
          sasPrograde: control.sas === "prograde",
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
            (phasesNow(snap).find((p) => p.F > 0)?.F ?? 0) / snap.mass -
            B.mu / dot(snap.r, snap.r),
          gear: craft.legs[snap.stageIdx] ? snap.gear : null,
          toBurn: nextBurn()
            ? queue[0].t - snap.t - burnTime(len(queue[0].D)) / 2
            : NaN,
          chuteStages: craft.chutes.map((c) => c.stage),
          engineStages: craft.engines.map((e) => e.stage),
          node: !!nextBurn(),
          auto: autoExec,
          chutes: snap.chutes,
          toAp: tt ? tt.toAp : NaN,
          ...orbitCall(B, snap.r, snap.v, el, phasesNow(snap)),
          homeBody: B.id === TELLUS.id,
          atmoTop: B.atmosphere?.top ?? 0,
          landed: snap.ground,
          rest: snap.mode === "landed",
          dt: Math.min(0.1, (now - lastDust) / 1000),
        });
        pointOut(vr);
      }
    }
  }
  updateMusic(snap, document.body.classList.contains("editing"));
}

/**
 * A phase of the frame. The ship coming apart, stage debris, dust where the plume meets the ground,
 * smoke. Sets lastWreck, lastDust and lastSmoke: the phases before this one step by the time since the
 * last frame's.
 */
export function frameWreck(f: Frame) {
  flying(snap);
  const { now, B, r, v, q, t, nose, focus, rel, alt, hUnder, here } = f;
  // Destroyed: the vessel comes apart into debris with fire and smoke (once).
  {
    const a = spin(B, t);
    if (snap.mode === "destroyed" && !rocket.broken) {
      const vS = sub(v, surfaceVelocity(B, r));
      const gh = len(r) - B.radius - hUnder();
      const fuel = snap.prop.reduce((x, y) => x + y, 0);
      const air = !!B.atmosphere && pressureRatio(B, alt) > 0.01;
      wreck.explode(
        t,
        rocket.breakApart(),
        atBody(B, t, r),
        atBody(B, t, vS),
        gh < 30,
        fuel,
        air,
        B.id,
        B.radius,
        a,
        rel(bodyPos(B, t)),
        gh < 30 ? len(vS) : 0,
      );
      blastAround(B.id, atBody(B, t, r), gh, fuel);
      const id = live.lately?.id;
      if (id)
        online?.crashed({ id, t, body: B.id, r, v, fuel, ground: gh < 30 });
      tremor.blast(v3(rel(add(bodyPos(B, t), r))), fuel, air);
    }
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
    // Staging: what just left the vessel flies on as debris.
    const base = (snap.gear ? craft.bottom : craft.bottomStowed)[snap.stageIdx];
    const ves = rocket.broken
      ? null
      : {
          r,
          v,
          nose,
          q,
          mass: snap.mass,
          len: craft.top[snap.stageIdx] - base,
          radius: Math.sqrt(craft.area[snap.stageIdx] / Math.PI),
          view: rocket,
          c: craft,
          k: snap.stageIdx,
          base,
        };
    if (sepEvents.length) {
      for (const k of sepEvents) {
        if (k < snap.stageIdx && !rocket.broken) {
          debris.separate(
            rocket,
            craft,
            k,
            k + 1,
            B,
            t,
            r,
            v,
            q,
            base,
            snap.prop,
            ves,
          );
        }
      }
      setSepEvents(sepEvents.filter((k) => k >= snap!.stageIdx));
    }
    debris.drawLoose(snap, rocket, B, t, focus, bodyPos(B, t));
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
        stageWreck.place(rel(bodyPos(B, t)), B, a);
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
    if (!cockpit.on && !float.id && (rocket.cabin() || floater())) {
      toggleInside();
      if (cockpit.on) flyHint(vr);
    }
  }
  if (cockpit.on && (snap.mode === "destroyed" || !rocket.cabin()))
    leaveCockpit();
  stillAfloat();
  // In the cabin in VR only the cabin: the ship's own box is so coarse in there that the panel went bright and dark as the ship moved.
  const seated = vr?.on && cockpit.on ? rocket.cabin() : null;
  const shadowsOn =
    !mapMode &&
    (evaS ? len(evaS.r) - evaB.radius : alt) < 6_000 + MAX_HEIGHT[B.id];
  // castShadow stays on (toggling it recompiles every lit material: a hitch). Off = the shadow
  // camera sees an empty layer, rendered once, and then the map isn't re-rendered at all.
  if (shadowsOn !== shadowsWereOn) {
    shadowsWereOn = shadowsOn;
    sun.shadow.camera.layers.mask = shadowsOn ? SHADOW_LAYERS : 1 << 30;
    sun.shadow.autoUpdate = shadowsOn;
    sun.shadow.needsUpdate = true;
  }
  // High up too, where nothing casts a shadow: this is also where its light comes from.
  const vc = v3(evaS ? [0, 0, 0] : rel(infraOn ? focus : vesselCentre));
  const room = seated && cockpit.room(seated);
  if (room) vc.copy(room.mid);
  sun.target.position.copy(vc);
  sun.position.copy(vc).addScaledVector(sunDir, size * 2);
  if (shadowsOn) {
    // Depth range: just far enough to reach the ground under a low sun. The bias is in
    // normalised depth, so scale it to stay ~3 cm in the world: a fixed bias over a long
    // range pushed the shadow of a landed vessel behind the ground it stands on.
    const up = norm(r);
    const sinE = Math.max(0.08, dot(up, [sunDir.x, sunDir.y, sunDir.z]));
    // (Ground out of its reach would all be in shadow, for whoever looks down from under a parachute.)
    const gh = evaS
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
    const half = room ? room.half : size;
    const far = room
      ? size * 2 + half
      : size * 3 + Math.min(30_000, (gh + size) / sinE);
    Object.assign(sun.shadow.camera, {
      left: -half,
      right: half,
      top: half,
      bottom: -half,
      near: 0.5,
      far,
    });
    sun.shadow.bias = (infraOn ? -0.3 : room ? -0.015 : -0.03) / far;
    sun.shadow.camera.updateProjectionMatrix();
  }
  // Those outside have a sharp one of their own, up there too, where it falls on the ship.
  crewShadowFrame(
    mapMode || vr?.on ? [] : crewView.about(),
    sunDir,
    shipSize * 2 +
      (shadowsOn
        ? Math.min(3_000, (sun.shadow.camera.far - 3 * size) * 1.1)
        : 0),
    sun.castShadow ? 1 : 0,
  );
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startFrameShips() {
  lastDust = performance.now();
  lastSmoke = performance.now();
  lastWreck = performance.now();
}
