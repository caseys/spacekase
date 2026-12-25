/** What each page of the cockpit shows now. */
import { type Snapshot } from "../sim/protocol";
import { type Pair } from "./online";
import {
  type Vec3,
  type Quat,
  cross,
  len,
  dot,
  scale,
  norm,
  qRotate,
  sub,
  add,
} from "../sim/vec";
import {
  splashes,
  stagePuff,
  fuelAtLaunch,
  snap,
  pod,
  vr,
  rocket,
  cockpit,
  craft,
  live,
  flown,
  control,
  lightsOn,
  engineCfg,
  queue,
  autoExec,
  sinking,
  target,
  targetShip,
  patches,
  caCur,
  held,
  autoDock,
  flownItems,
} from "./ctx";
import { canRecover } from "./safe";
import * as THREE from "three/webgpu";
import { send, showMsg } from "./simLink";
import { theFrame } from "./framePose";
import {
  burnTime,
  preset,
  removeNode,
  phasesNow,
  remainingNow,
  nextBurn,
  impactPoint,
  toggleTarget,
} from "./targeting";
import { burnName, queueView } from "./nodePanel";
import { PRESET_NAMES, lookAhead, next } from "./transferTab";
import { BODIES, surfaceVelocity, whereName, bodyPos } from "../sim/bodies";
import { onSimEvent } from "../sim/events";
import { audio } from "../audio/engine";
import { setWarp, gMeter } from "./viewState";
import { northHere } from "../sim/north";
import { type SasPick } from "../ui/navCluster";
import { warpUntil } from "../plugins/alarms";
import { buttonsNow } from "./pressing";
import {
  usable,
  chutesShut,
  panelsOpen,
  panelOpen,
  onShip,
  navPort,
} from "./partMenus";
import { type Deck, type Gear } from "../render/consoles";
import { engineParts, antennaParts } from "./cockpitControls";
import { cabinDeck, cabinRows } from "./faultsNow";
import { homeInSight } from "../audio/radio";
import { fmtDist, fmtTime, type Readout } from "../ui/hud";
import { outWord } from "./goOut";
import { buttonsOf } from "../modules/buttons";
import { partDef } from "../vessel/catalog";
import {
  type OrbitNow,
  type View,
  type BurnNow,
  type TargetNow,
  type StagesNow,
} from "../render/cockpitPages";
import { timeToPeAp, propagate } from "../sim/kepler";
import { tiltFrom, atBody } from "../sim/axis";
import { type MapView, type GroundNow } from "../render/cockpitMap";
import { chartNow } from "./chart";
import { sites } from "../terrain/sites";
import { feetUp, wireSink } from "./sink";
import { freePorts, partQ } from "../vessel/dock";
import { burnt } from "../vessel/propellants";
import { fmtLast, fmtW } from "../vessel/power";
import { onBoard } from "../vessel/fuelCheck";
import { fmtKg, RESOURCES } from "../vessel/resources";
import { stallNow } from "./cabin";
import { matesNear, portPair } from "./docking";
import { powerNow } from "./nextStep";
import { shipWorld, shipName, shipPath } from "./othersView";
import { aimAt, agencyOf } from "./ownShips";
import { sasShown, brakes } from "./controls";
import { worldTime } from "./worldNow";

// ---- Cockpit readouts: what each page shows now (render/cockpitPages.ts, cockpitMap.ts) ----

/** Who goes out by the cabin's hatch: whoever we are, else anybody in there. */
export function whoGoes() {
  const here =
    snap?.crew.aboard.filter((c) => c.part === rocket.cabinPart()) ?? [];
  return (here.find((c) => c.seat === cockpit.seat) ?? here[0])?.id;
}

/** Is this what SAS does now? Level is holding a height. */
export function deckSas(m: SasPick) {
  return m === "detranslate"
    ? control.sas === m
    : m === "altitude"
      ? control.hold !== null && control.sas !== "detranslate"
      : control.hold === null && sasShown() === m;
}
const SAS_KEYS: SasPick[] = [
  "stability",
  "maneuver",
  "prograde",
  "retrograde",
  "normal",
  "antinormal",
  "radialout",
  "radialin",
  "body",
  "altitude",
  "detranslate",
  "plane",
  "off",
];
const count = (x: number) => (Math.round(x) || 0).toLocaleString("en-US");
const percent = (x: number) => `${Math.round(x * 100)}%`;

/** What of the dials is flown by: cheap enough to ask for many times a second. */
export function flownNow(
  s: Snapshot,
  speed: number,
  climb: number,
  height: number,
): Pick<Deck, "num" | "text"> {
  const log = (v: number, top: number) => Math.log10(1 + Math.abs(v)) / top;
  const airspeed = len(sub(s.v, surfaceVelocity(BODIES[s.body], s.r)));
  const altitude = len(s.r) - BODIES[s.body].radius;
  return {
    num: {
      airspeed: airspeed / 400,
      stall: s.plane?.stall ?? 0,
      speed: log(speed, 4),
      climb: 0.5 + (Math.sign(climb) * log(climb, 3)) / 2,
      height: log(height, 7),
      altitude: log(altitude, 7),
    },
    text: {
      airspeed: `${count(airspeed)} m/s`,
      stall: s.plane ? percent(s.plane.stall) : "NONE",
      speed: `${count(speed)} m/s`,
      climb: `${climb > 0.5 ? "+" : ""}${Math.abs(climb) < 10 ? (Math.round(climb * 10) / 10 + 0).toFixed(1) : count(climb)} m/s`,
      height: fmtDist(height),
      altitude: fmtDist(altitude),
    },
  };
}

/** For the dials, lights and switches round the cockpit's main panel. */
export function deckNow(
  s: Snapshot,
  speed: number,
  climb: number,
  height: number,
  heat: number,
  air: number,
): Deck {
  const log = (v: number, top: number) => Math.log10(1 + Math.abs(v)) / top;
  const both = (v: number, top: number) =>
    0.5 + (Math.sign(v) * log(v, top)) / 2;
  const on = buttonsNow(usable);
  const engines = engineParts();
  const antennas = antennaParts();
  const b = nextBurn();
  const p = s.power;
  const cabin = cabinDeck(s);
  const o = orbitNow(s);
  const round = !!o && o.el.e < 1 && o.el.apoapsis - o.el.periapsis < 2_000; // (round: there is no telling when)
  const weight = s.mass * (BODIES[s.body].mu / dot(s.r, s.r));
  const lit: Deck["lit"] = {
    engine: s.thrust > 0,
    contact: s.ground,
    legs: !!craft.legs[s.stageIdx] && s.gear,
    chute: s.chutes.some((f) => f > 0),
    sun: !!p && p.make > 0 && p.sun > 0,
    auto: autoExec && !!b,
    belt: !!cockpit.sitter && !pod?.loose,
    broken: s.broken.length > 0,
    voice: audio.settings.voice,
    home: homeInSight(s.body, s.r, s.t),
    recover: canRecover() ? true : null,
    settings: cockpit.shows("SETTINGS"),
    warp1: s.warp <= 1 && s.warpTarget === null,
    warpAp: o && o.el.e < 1 && !round ? false : null,
    warpPe:
      o && o.toPe > 0 && !round && o.el.periapsis > o.radius + o.air
        ? false
        : null,
    chutes: s.chutes.some((f) => f > 0)
      ? true
      : chutesShut(s).length
        ? false
        : null,
    warpBurn: b ? false : null,
    next: matesNear().length ? false : null,
    panels: panelsOpen(),
    antennas: antennas.length ? antennas.some(panelOpen) : null,
    lights: lightsOn,
    brake: brakes(s) ? !!control.brake : null,
    stall: stallNow(s),
    rcsOn: s.rcs ? s.rcs.on : null,
    sink: s.plane ? null : sinking,
  };
  for (const m of SAS_KEYS) {
    lit[`sas:${m}`] =
      (m === "maneuver" && !b) ||
      (m === "body" && target === null && targetShip === null)
        ? null
        : deckSas(m);
  }
  for (const x of on) lit[`button:${x.n}`] = x.on;
  engines.forEach((i, n) => {
    lit[`engine:${n + 1}`] = onShip(i) ? (engineCfg.get(i)?.on ?? true) : null;
  });
  const flown = flownNow(s, speed, climb, height);
  const tall = (x: number) => fmtDist(x - o!.radius);
  return {
    num: {
      ...flown.num,
      g: gMeter.g / 10,
      twr: s.thrust / weight / 4,
      heat,
      load: s.stress ?? 0,
      air,
      throttle: s.throttle,
      fuel:
        fuelAtLaunch > 0 ? s.prop.reduce((x, y) => x + y, 0) / fuelAtLaunch : 0,
      rcs: s.rcs?.frac ?? 0,
      battery: p ? p.charge / p.cap : 0,
      power: p ? both(p.make - p.use, 3) : 0.5,
      link: signalRow()?.level ?? 0,
      ...cabin.num,
    },
    lit,
    text: {
      ...Object.fromEntries(
        on.map((x) => [
          `button:${x.n}`,
          x.label ? `${x.n} ${x.label}` : `${x.n}`,
        ]),
      ),
      ...flown.text,
      mach: s.density > 0 ? s.mach.toFixed(2) : "--",
      twr: (s.thrust / weight).toFixed(2),
      fuel:
        fuelAtLaunch > 0
          ? percent(s.prop.reduce((x, y) => x + y, 0) / fuelAtLaunch)
          : "NONE",
      rcs: s.rcs ? percent(s.rcs.frac) : "NONE",
      battery: p ? percent(p.charge / p.cap) : "NONE",
      link: signalRow()?.value ?? "NONE",
      ...cabin.text,
      power: p
        ? `${p.make > p.use ? "+" : ""}${count(p.make - p.use)} W`
        : "--",
      made: p ? `+${count(p.make)} W / −${count(p.use)} W` : "NONE",
      ship: live.active?.name ?? craft.name,
      state: s.ground
        ? `On ${BODIES[s.body].name}`
        : whereName(BODIES[s.body], s.r),
      warp: `${s.warp < 1000 ? s.warp : s.warp < 1e6 ? `${s.warp / 1000}k` : `${s.warp / 1e6}M`}×`,
      late: s.effWarp < s.warp ? "yes" : "",
      ap: !o ? "--" : o.el.e < 1 ? tall(o.el.apoapsis) : "away",
      pe: o ? tall(o.el.periapsis) : "--",
      apIn: o && o.el.e < 1 && !round ? fmtTime(o.toAp) : "--",
      peIn: o && o.toPe >= 0 && !round ? fmtTime(o.toPe) : "--",
      throttle: s.drive || engines.some(onShip) ? percent(s.throttle) : "NONE",
      heat: percent(heat),
      load: percent(s.stress ?? 0),
      air: percent(air),
    },
    stages: stagesNow(s),
    tanks: tanksAboard(s),
    clock: [
      ["T+", fmtTime(Math.max(0, worldTime() - (live.since ?? worldTime())))],
      ["BURN", b ? (b.t > s.t ? fmtTime(b.t - s.t) : "now") : "none"],
    ],
  };
}

/** What its boards are to have on them: an engine staged away takes its switch along. */
export const gearNow = (s: Snapshot): Gear => ({
  eva: whoGoes() ? outWord().toUpperCase() : "",
  throttle:
    !!s.drive || craft.engines.some((e) => e.throttleable && onShip(e.part)),
  engines: engineParts().flatMap((i, n) => (n < 6 && onShip(i) ? [n + 1] : [])),
  buttons: buttonsOf(flown.parts, flown.labels, usable).map((b) => b.n),
  panels: panelsOpen() !== null,
  sun: craft.parts.some(
    (p, i) => partDef(p.def).power?.source === "sun" && onShip(i),
  ),
  antennas: antennaParts().length > 0,
  rcs: !!s.rcs,
  legs: !!craft.legs[s.stageIdx],
  chutes: craft.chutes.some((c) => onShip(c.part)),
  seats: cockpit.seats,
  wings: !!s.plane,
});

/** For the cockpit's ORBIT page. */
export function orbitNow(s: Snapshot): OrbitNow | null {
  const el = patches[0]?.el;
  const B = BODIES[s.body];
  if (
    !el ||
    patches[0].body !== s.body /* (it has just changed worlds) */ ||
    s.ground ||
    s.mode === "destroyed"
  ) {
    return null;
  }
  const h = cross(s.r, s.v);
  return {
    body: B.name,
    radius: B.radius,
    air: B.atmosphere?.top ?? 0,
    el,
    ...timeToPeAp(s.r, s.v, B.mu),
    tilt: tiltFrom(B, h),
  };
}

/** The cockpit's chart and the headset's map (app/chart.ts). */
export const mapNow = (s: Snapshot, zoom: number, view?: MapView) =>
  chartNow(
    {
      at: () => theFrame,
      shipWorld: shipWorld,
      shipPath: shipPath,
      shipName: shipName,
      impactPoint,
      next: nextOffer,
      preset,
      burnName,
      left: remainingNow,
      removeNode,
      toggleTarget,
      aimAt: aimAt,
      agency: agencyOf,
    },
    s,
    zoom,
    view,
  );

/** The burn that is offered next. */
export function nextOffer() {
  lookAhead();
  return next && { act: next, name: PRESET_NAMES[next] };
}

/** For its SCAN page: the ground it is over, and where it goes over it. */
export function groundNow(s: Snapshot): GroundNow {
  const B = BODIES[s.body];
  const fixed = (r: Vec3, t: number) => norm(atBody(B, t, r));
  const over = sub(s.v, surfaceVelocity(B, s.r));
  const up = norm(s.r);
  const flat = sub(over, scale(up, dot(over, up)));
  const p =
    patches[0]?.body === s.body && !s.ground && !s.plane ? patches[0] : null;
  const track: Vec3[] = [];
  const hit = p && patches[0].end === "impact" ? p : null;
  if (p) {
    const end = Math.min(p.t1, s.t + (p.el.e < 1 ? p.el.period : 3600));
    for (let i = 0; i <= 60; i++) {
      const at = s.t + ((end - s.t) * i) / 60;
      track.push(fixed(propagate(p.r0, p.v0, at - p.t0, B.mu).r, at));
    }
  }
  return {
    body: B.id,
    name: B.name,
    here: fixed(s.r, s.t),
    alt: len(s.r) - B.radius,
    way: len(flat) > 1 ? norm(atBody(B, s.t, flat)) : null,
    track,
    hit: hit ? track[track.length - 1] : null,
    sites: sites()
      .filter((x) => x.body === B.id)
      .sort((a, b) => +(b.id === live.world.site) - +(a.id === live.world.site))
      .slice(0, 60)
      .map((x) => ({ name: x.name, d: x.dir, on: x.id === live.world.site })),
  };
}

/** Which outside camera is worth looking through: a port close by, the ground with the legs out, or the ship itself. */
export function outsideNow(s: Snapshot): { best: View; dock: boolean } {
  const near = !s.ground && !!dockWith();
  const legs =
    !!craft.legs[s.stageIdx] &&
    s.gear &&
    !s.ground &&
    dot(s.v, s.r) < 0 &&
    feetUp(s) < 5_000;
  return {
    best: near ? "dock" : legs ? "down" : "out",
    dock: freePorts(craft, s).length > 0,
  };
}

/** The camera that looks at the ship: from the side, a little above, level with the ground and with the same side of the world in the back. */
export function outEye(cabin: THREE.Object3D): THREE.Matrix4 {
  const s = snap!;
  const k = s.stageIdx;
  const low = craft.bottomStowed[k];
  const tall = craft.top[k] - low;
  const far =
    Math.max(tall, 2.2 * Math.sqrt(craft.area[k] / Math.PI)) * 1.5 + 3;
  const back: Quat = [-s.q[0], -s.q[1], -s.q[2], s.q[3]];
  const up = norm(s.r);
  const n0 = northHere(up);
  const north = len(n0) > 1e-6 ? norm(n0) : ([1, 0, 0] as Vec3);
  const east = cross(north, up);
  const from = norm(
    add(add(scale(north, -0.75), scale(east, -0.55)), scale(up, 0.3)),
  );
  const own = (v: Vec3) => new THREE.Vector3(...qRotate(back, v));
  const mid = new THREE.Vector3(0, low + tall / 2, 0);
  const at = own(scale(from, far)).add(mid);
  return onShipAt(
    cabin,
    new THREE.Matrix4().lookAt(at, mid, own(up)).setPosition(at),
  );
}

/** For its BURN page: the next one planned. */
export function burnNow(s: Snapshot): BurnNow | null {
  const q = queueView();
  const b = q.list[0];
  if (!b) return null;
  const way = remainingNow();
  return {
    name: burnName(queue[0]),
    state: b.state,
    starts: b.t - s.t,
    dv: b.dv,
    length: b.burn,
    way: way && len(way) > 0.05 ? way : null,
    enough: b.dv <= q.left,
    auto: autoExec,
    aimed: control.sas === "maneuver",
  };
}

/** How the ground is seen looking straight down from the ship. */
const seenDown = (s: Snapshot) => seenAlong(scale(norm(s.r), -1), s.q);

/** Where the camera that looks straight down is: at the ship's foot, out to the side the top of its picture is on, clear of the engines. It stays level when the ship leans. */
export function downEye(cabin: THREE.Object3D): THREE.Matrix4 {
  const s = snap!;
  const look = seenDown(s);
  const k = s.stageIdx;
  const back: Quat = [-s.q[0], -s.q[1], -s.q[2], s.q[3]];
  const axis = (i: number): Vec3 =>
    qRotate(back, [look([1, 0, 0])[i], look([0, 1, 0])[i], look([0, 0, 1])[i]]);
  const right = axis(0);
  const up = axis(1);
  const ahead = axis(2);
  const R = Math.sqrt(craft.area[k] / Math.PI);
  const side = Math.hypot(up[0], up[2]);
  const flat: Vec3 = side > 1e-3 ? [up[0] / side, 0, up[2] / side] : [0, 0, 0];
  const at = add(
    add([0, craft.bottomStowed[k] + 0.4, 0], scale(flat, R + 0.5)),
    scale(
      ahead,
      s.ground || feetUp(s) < 3
        ? -1.2
        : 0.2 + (R + 0.3) * Math.hypot(ahead[0], ahead[2]),
    ),
  ); // (and below a ship on its side; near the ground higher, or a slope would cover it)
  return onShipAt(
    cabin,
    new THREE.Matrix4()
      .makeBasis(
        new THREE.Vector3(...right),
        new THREE.Vector3(...up),
        new THREE.Vector3(...scale(ahead, -1)),
      )
      .setPosition(...at),
  );
}

// ---- Cockpit readouts, continued: target and docking, stages, stores ----

/** The ship the TARGET page guides us to the port of: the target, or with none set whatever is nearest. Only close by. */
export function dockWith(): { id: string; p: Pair } | null {
  const id = targetShip ?? (target === null ? matesNear()[0]?.id : undefined);
  const p = id === undefined ? null : portPair(id);
  return id !== undefined && p && p.gap < 150 ? { id, p } : null;
}

/** Take aim at the next of the ships in sight, nearest first. */
export function nextTarget() {
  const ids = matesNear().map((s) => s.id);
  if (!ids.length)
    return showMsg("No ships in sight. Pick a target in the map");
  aimAt(ids[(ids.indexOf(targetShip ?? "") + 1) % ids.length]);
}

/** A direction or distance (world) as seen looking along `ahead`, the top of the picture toward the pilot's hatch side: right, up, ahead. */
function seenAlong(ahead: Vec3, q: Quat) {
  const z = norm(ahead);
  const top = qRotate(q, [0, 0, -1]);
  const u0 = Math.abs(dot(top, z)) > 0.9 ? qRotate(q, [0, 1, 0]) : top;
  const up = norm(sub(u0, scale(z, dot(u0, z))));
  const right = cross(z, up);
  return (w: Vec3): Vec3 => [dot(w, right), dot(w, up), dot(w, z)];
}
export function targetNow(s: Snapshot): TargetNow | null {
  const by = dockWith();
  const closest =
    caCur && caCur.t > s.t ? { in: caCur.t - s.t, dist: caCur.dist } : null;
  const aimed = control.sas === "body";
  const see = seenAlong(qRotate(s.q, [0, 1, 0]), s.q);
  if (by) {
    const { id, p } = by;
    const along = dot(p.d, p.axis);
    const side = sub(p.d, scale(p.axis, along));
    const look = seenAlong(p.own, s.q);
    return {
      name: shipName(id) ?? "",
      dist: p.gap,
      closing: -p.rate,
      closest,
      way: null,
      aimed,
      port: {
        at: look(scale(p.d, -1)),
        size: p.theirs.size,
        line: look(scale(side, -1)),
        face: look(scale(p.axis, -1)),
        drift: len(sub(p.rel, scale(p.axis, dot(p.rel, p.axis)))),
        held,
        auto: autoDock === id,
      },
    };
  }
  if (targetShip !== null) {
    const w = shipWorld(targetShip, s.t);
    if (!w) return null;
    const d = sub(w.r, add(bodyPos(BODIES[s.body], s.t), s.r));
    const dist = len(d);
    const way = scale(d, 1 / Math.max(dist, 1e-6));
    return {
      name: shipName(targetShip) ?? "",
      dist,
      closing: w.body === s.body ? dot(sub(s.v, w.v0), way) : null,
      closest,
      way: see(way),
      aimed,
      port: null,
    };
  }
  if (target === null) return null;
  const d = sub(
    bodyPos(BODIES[target], s.t),
    add(bodyPos(BODIES[s.body], s.t), s.r),
  );
  return {
    name: BODIES[target].name,
    dist: len(d) - BODIES[target].radius,
    closing: null,
    closest,
    way: see(norm(d)),
    aimed,
    port: null,
  };
}

/** Where the docking camera looks from: the port that would dock, else a free one, else the nose. In the scene. */
export function dockEye(cabin: THREE.Object3D): THREE.Matrix4 {
  const free = freePorts(craft, snap!);
  const mine =
    dockWith()?.p.mine ?? free.find((p) => p.part === navPort) ?? free[0];
  const at: Vec3 = mine?.at ?? [0, craft.top[snap!.stageIdx], 0];
  const axis: Vec3 = mine?.axis ?? [0, 1, 0];
  const look = seenAlong(axis, [0, 0, 0, 1]);
  const row = (v: Vec3) => new THREE.Vector3(...look(v));
  const X = row([1, 0, 0]);
  const Y = row([0, 1, 0]);
  const Z = row([0, 0, 1]); // the ship's axes as seen: their parts are the rows of the picture's axes
  const m = new THREE.Matrix4()
    .makeBasis(
      new THREE.Vector3(X.x, Y.x, Z.x),
      new THREE.Vector3(X.y, Y.y, Z.y),
      new THREE.Vector3(-X.z, -Y.z, -Z.z),
    )
    .setPosition(...add(at, scale(axis, 0.03)));
  return onShipAt(cabin, m);
}

/** A pose in the ship's own axes, in the scene. */
function onShipAt(cabin: THREE.Object3D, m: THREE.Matrix4): THREE.Matrix4 {
  const cap = craft.parts[rocket.cabinPart()];
  const part = new THREE.Matrix4().compose(
    new THREE.Vector3(...cap.pos),
    new THREE.Quaternion(...partQ(cap)),
    new THREE.Vector3(1, 1, 1),
  );
  return cabin.matrixWorld.clone().multiply(part.invert()).multiply(m); // by way of the capsule, which is where it is drawn this very frame
}
export function stagesNow(s: Snapshot): StagesNow {
  const ph = phasesNow(s);
  const list: StagesNow["list"] = [];
  for (let e = Math.max(0, s.stageIdx - 1); e < craft.nStages; e++) {
    const p = ph.find((x) => x.k === e + 1);
    list.push({
      n: e + 1,
      what: (flownItems[e] ?? [])
        .map((i) => `${i.name}${i.n > 1 ? ` ×${i.n}` : ""}`)
        .join(", "),
      dv: p?.dv ?? 0,
      fuel: p?.fed ? p.propFrac : null,
      lit: e === s.stageIdx - 1 && s.engineLit,
    });
  }
  return {
    power: powerNow(s),
    dv: ph.reduce((a, p) => a + p.dv, 0),
    twr: s.thrust / (s.mass * (BODIES[s.body].mu / dot(s.r, s.r))),
    list,
  };
}

/** What the whole ship still carries in its tanks, for the Supplies tab and the cockpit's screen alike. */
const tanksAboard = (s: Snapshot) =>
  burnt(
    [...onBoard(craft, s.prop, s.stageIdx)].map(([fuel, x]) => ({
      fuel,
      ...x,
    })),
  );

/** For the STORES page: cabin air, fuel, thruster fuel, electricity, resources, and what is at work, in the order of the SUPPLIES screen (render/supplyShows.ts). */
export function storesNow(s: Snapshot): Readout[] {
  const out: Readout[] = cabinRows(s);
  for (const t of tanksAboard(s)) {
    out.push({
      label: t.name,
      value: t.amount,
      level: t.level,
      low: t.level < 0.1,
      system: "fuel",
    });
  }
  if (s.rcs) {
    out.push({
      label: "RCS FUEL",
      value: percent(s.rcs.frac),
      level: s.rcs.frac,
      low: s.rcs.frac < 0.1,
      system: "fuel",
    });
  }
  const p = s.power;
  if (p) {
    const net = p.make - p.use;
    const part = p.charge / p.cap;
    out.push({
      label: "BATTERY",
      value: percent(part),
      level: part,
      low: (p.level ?? 0) >= 2 || part < 0.1,
      system: "power",
      note: p.dead
        ? "flat"
        : p.level === 2
          ? "critical"
          : p.level === 1
            ? "saving"
            : net < -0.5
              ? `${fmtLast(p.charge / -net)} left`
              : net > 0.5 && part < 0.999
                ? `+${fmtW(net)}`
                : "steady",
      title: `Makes ${fmtW(p.make)}, uses ${fmtW(p.use)}`,
    });
  }
  for (const [id, kg] of Object.entries(s.stores?.kg ?? {})) {
    const r = RESOURCES.get(id);
    const room = r ? (s.stores!.room[r.store] ?? 0) : 0;
    if (r && kg > 0.5) {
      out.push({
        label: r.name.toUpperCase(),
        value: fmtKg(kg),
        level: room > 0 ? kg / room : undefined,
      });
    }
  }
  for (const [i, w] of Object.entries(s.works ?? {})) {
    if (w.text.length) {
      out.push({
        label: partDef(craft.parts[+i].def).short.toUpperCase(),
        value: `${Math.round(w.a * 100)}%`,
        note: w.text[0],
      });
    }
  }
  return out;
}

/** Mods' rows, as last asked for. */
export let modRows: Readout[] = [];
export const setModRows = (v: typeof modRows) => (modRows = v);
/** How strong the signal is (plugins/comms), for the SUPPLIES screen. */
const signalRow = () => modRows.find((r) => r.label === "SIGNAL");

/** Warp to a little before the orbit's high or low point, but not past a burn. */
export function warpToApsis(high: boolean) {
  if (!snap) return;
  const tt = timeToPeAp(snap.r, snap.v, BODIES[snap.body].mu);
  const at = snap.t + (high ? tt.toAp : tt.toPe) - 15;
  const next = nextBurn();
  const start = next ? next.t - burnTime(len(next.D)) / 2 - 12 : -Infinity;
  const burn = start > snap.t ? start : Infinity; // (one already begun doesn't hold it up)
  if (burn < at) showMsg("Warping to the burn, which comes first");
  if (Math.min(at, burn) > snap.t)
    send({ type: "warpTo", t: warpUntil(Math.min(at, burn)) });
  else showMsg(`Nearly at ${high ? "Ap" : "Pe"}`);
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startCockpitReadouts() {
  wireSink({ onShip, setWarp, seenDown });
  onSimEvent((e) => {
    vr?.feel(e);
    cockpit.felt(e, snap?.mode === "landed");
    stagePuff.felt(e);
    splashes.felt(e, snap, craft);
  });
}
