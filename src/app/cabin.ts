/** The cabin's sounds, and the cockpit's share of a frame. */
import { register } from "./presence";
import {
  type Vec3,
  len,
  dot,
  scale,
  qmul,
  norm,
  qRotate,
  sub,
} from "../sim/vec";
import {
  walk,
  mobileUI,
  baseFov,
  vr,
  rocket,
  cockpit,
  menu,
  scene,
  craft,
  camera,
  control,
  sinking,
  autoDock,
  live,
  lightsOn,
  setBrakeSet,
  simGen,
  target,
  targetShip,
  surfaceRefNow,
  fuelAtLaunch,
  radiation,
  setPod,
} from "./ctx";
import * as THREE from "three/webgpu";
import { send, cutOff, onFlight } from "./simLink";
import {
  mapNow,
  gearNow,
  targetNow,
  orbitNow,
  burnNow,
  groundNow,
  outsideNow,
  stagesNow,
  storesNow,
  modRows,
  deckNow,
  flownNow,
} from "./cockpitReadouts";
import {
  BODIES,
  bodyPos,
  surfaceVelocity,
  pressureRatio,
  whereName,
} from "../sim/bodies";
import { northHere } from "../sim/north";
import { crewMember } from "../crew/roster";
import { facts, ofShip, type Known } from "./facts";
import { worldTime } from "./worldNow";
import { evaSelect } from "./evaControls";
import { uiHooks } from "../plugins/ui";
import { read as readValues } from "../gate/page";
import { type Snapshot } from "../sim/protocol";
import { cockpitStep, goesBy } from "./nextStep";
import { remainingNow } from "./targeting";
import { partMenuFor, onShip } from "./partMenus";
import { type Readings, warnings } from "../render/cockpitPages";
import { glitchStarted, faultsNow } from "./faultsNow";
import { alarmBoard } from "./masterAlarm";
import { cockpitSound, cockpitAlarm } from "../audio/cockpit";
import { surfaceHeight } from "../terrain/height";
import { atBody } from "../sim/axis";
import { partQ } from "../vessel/dock";
import { enginePush, landNow } from "./sink";
import { gMeter } from "./viewState";
import { attachedAt } from "../vessel/craft";
import { airNow } from "../render/gauges";
import { cabinRate } from "../science/cabin";
import { mateNow } from "./mate";
import { vesselNow } from "./vesselChart";
import { quickSettings } from "../ui/quickSettings";
import { settings } from "../quality";
import { modPages } from "../plugins/cockpitPages";
import { PodStance } from "./vrPod";
import { shipWorld, shipName, shipPath } from "./othersView";
import { sasShown } from "./controls";

/** Near enough to stalling to warn of: on above 0.7, off again below 0.6, so that it doesn't chatter. */
let stallOn = false;
export function stallNow(s: Snapshot) {
  return (stallOn = (s.plane?.stall ?? 0) > (stallOn ? 0.6 : 0.7));
}

/** What was lit in the cabin at the last frame, and when each light last sounded. */
const wasLit: {
  at: number;
  gen: number;
  on: Record<string, boolean>;
  rang: Record<string, number>;
  dockAt: number;
  dock: number;
} = { at: -Infinity, gen: -1, on: {}, rang: {}, dockAt: 0, dock: 0 };

/** How well it is lined up with the port on the TARGET page: 1 as the page has it green. */
function linedUp(s: Snapshot): number {
  const p = targetNow(s)?.port;
  if (!p || p.held) return 0;
  const off = Math.hypot(...p.line);
  const tilt =
    (Math.acos(Math.max(-1, Math.min(1, p.face[2]))) * 180) / Math.PI;
  return off < 0.3 && tilt < 5
    ? 1
    : 0.02 + 0.9 * (1 - Math.min(1, off / 6)) * (1 - Math.min(1, tilt / 45));
}

/** Alarms that go on while something is wrong, and a chime as a light comes on. Nothing with a flat battery. */
function cabinSounds(r: Readings, s: Snapshot) {
  const now = performance.now();
  const still = menu.open || s.effWarp > 4 || r.dead;
  const warn = warnings(r);
  if (glitchStarted(r.faults) && !still) cockpitSound("glitch");
  const stall = stallNow(s);
  cockpitAlarm("stall", !still && stall ? s.plane!.stall : 0);
  cockpitAlarm(
    "sink",
    !still && warn.SINK && !sinking && !s.ground
      ? Math.min(1, -r.climb / 60)
      : 0,
  );
  if (now - wasLit.dockAt > 200) {
    wasLit.dockAt = now;
    wasLit.dock = !still && cockpit.shows("TARGET") ? linedUp(s) : 0;
  }
  cockpitAlarm("dock", still ? 0 : wasLit.dock);
  const on: Record<string, boolean> = {
    FUEL: warn.FUEL,
    BATT: warn.BATT,
    LOAD: warn.LOAD,
    contact: s.ground,
    legs: !!craft.legs[s.stageIdx] && s.gear,
  };
  // (just sat down, or in another ship: what is lit already is no news)
  if (now - wasLit.at < 500 && wasLit.gen === simGen && !still) {
    for (const k in on) {
      if (
        on[k] &&
        !wasLit.on[k] &&
        now - (wasLit.rang[k] ?? -Infinity) > 5000
      ) {
        wasLit.rang[k] = now;
        cockpitSound(k in warn ? "caution" : "chime");
      }
    }
  }
  wasLit.at = now;
  wasLit.gen = simGen;
  wasLit.on = on;
}

/** Which way the target is, a world or a ship, 1 long. Null: there is none. */
export function toTarget(s: Snapshot): Vec3 | null {
  const at =
    target !== null
      ? bodyPos(BODIES[target], s.t)
      : targetShip !== null
        ? shipWorld(targetShip, s.t)?.r
        : null;
  return at ? norm(sub(sub(at, bodyPos(BODIES[s.body], s.t)), s.r)) : null;
}

/** The instruments, and what the pilot feels, for a frame seen from inside. */
export function cabinFrame(
  dt: number,
  s: Snapshot,
  B: (typeof BODIES)[number],
) {
  const rm = len(s.r);
  const vs = sub(s.v, surfaceVelocity(B, s.r));
  const alt = rm - B.radius;
  const orbit = !surfaceRefNow;
  const vel = orbit ? s.v : vs;
  const radar = s.ground
    ? 0
    : alt - surfaceHeight(B.id, norm(atBody(B, s.t, s.r)), B.radius);
  const h = s.heat;
  const q = 0.5 * s.density * dot(vs, vs);
  const heat = Math.max(
    (h.top - 260) / (h.topLimit - 260),
    (h.bot - 260) / (h.botLimit - 260),
  );
  const turned = cockpit.turned;
  const sat = craft.parts[rocket.cabinPart()];
  const known = (): Known => ({
    ...ofShip(s, craft),
    met: Math.max(0, worldTime() - (live.since ?? worldTime())),
    name: live.active?.name ?? craft.name,
    body: B.name,
    place: whereName(B, s.r),
    landing: sinking,
    docking: !!autoDock,
    weight: B.mu / (rm * rm),
    thrustMax: enginePush(s, s.density),
    pressure: pressureRatio(B, alt),
    over: vs,
    at: norm(atBody(B, s.t, s.r)),
    north: northHere(norm(s.r)),
    felt: qRotate([-s.q[0], -s.q[1], -s.q[2], s.q[3]], gMeter.f),
    stick: [control.pitch, control.yaw, control.roll],
    crew: s.crew.aboard
      .filter((c) => c.part === rocket.cabinPart())
      .sort((a, b) => a.seat - b.seat)
      .map((c) => crewMember(c.id)?.name ?? c.id),
  });
  const read: Readings = {
    q: turned && sat ? qmul(s.q, qmul(partQ(sat), turned)) : s.q,
    r: s.r,
    vel,
    orbit,
    speed: len(vel),
    alt,
    climb: dot(s.v, scale(s.r, 1 / rm)),
    radar: alt < 12_000 ? Math.max(0, radar) : null,
    throttle: control.throttle,
    push:
      s.thrust > 0
        ? Math.min(1, s.thrust / (enginePush(s, s.density) || s.thrust))
        : 0,
    gear: () => gearNow(s),
    fuel:
      fuelAtLaunch > 0 ? s.prop.reduce((x, y) => x + y, 0) / fuelAtLaunch : 0,
    g: gMeter.g,
    heat,
    stress: s.stress ?? 0,
    on: {
      lights: lightsOn,
      sas: sasShown() !== "off",
      pro: control.sas === "prograde",
      retro: control.sas === "retrograde",
      rcs: s.rcs ? s.rcs.on : null,
      gear: craft.legs[s.stageIdx] ? s.gear : null,
      stage: craft.nStages > 0 || goesBy(s) === "winch" ? false : null,
    },
    engines: craft.engines.some((e) => attachedAt(craft, e.seg, s.stageIdx)),
    dead: !!s.power?.dead,
    low: !!s.power && s.power.charge < 0.1 * s.power.cap,
    faults: faultsNow(s, heat, {
      craft,
      torn: rocket.torn,
      onShip,
      blackout: cutOff !== null,
    }),
    alarms: alarmBoard(),
    warp: s.warp,
    warpNow: s.effWarp,
    path: () => orbitNow(s),
    air: () => airNow(craft, s, vs),
    around: () => ({
      air: B.atmosphere ? pressureRatio(B, alt) : null,
      push: q,
      rad: radiation.now?.counter ? radiation.now.open : null,
      cabin: cabinRate(radiation.now),
    }),
    mate: () =>
      mateNow(s, {
        shipWorld,
        shipPath: shipPath,
        shipName: shipName,
      }),
    burn: () => burnNow(s),
    target: () => targetNow(s),
    aims: () => {
      const rem = remainingNow();
      return {
        burn: rem && len(rem) > 0.05 ? norm(rem) : null,
        target: toTarget(s),
      };
    },
    land: () => landNow(s),
    map: (zoom) => mapNow(s, zoom),
    ground: () => groundNow(s),
    outside: () => outsideNow(s),
    stages: () => stagesNow(s),
    next: cockpitStep(s),
    vessel: () => vesselNow(partMenuFor, s),
    stores: () => storesNow(s),
    mods: () => modRows,
    settings: quickSettings,
    // Every other frame (every frame would cost too much); Low and in a headset, every third.
    every: vr?.on || settings.preset === "low" ? 3 : 2,
    flown: () =>
      flownNow(
        s,
        len(vel),
        dot(s.v, scale(s.r, 1 / rm)),
        alt < 12_000 ? Math.max(0, radar) : alt,
      ),
    deck: () =>
      deckNow(
        s,
        len(vel),
        dot(s.v, scale(s.r, 1 / rm)),
        alt < 12_000 ? Math.max(0, radar) : alt,
        heat,
        pressureRatio(B, alt),
      ),
    pages: () =>
      modPages(
        readValues("cockpit_pages").flatMap((v) => v.pages),
        (mod, run) => uiHooks.attempt(mod, "cockpitPages", run),
      ),
  };
  cockpit.readings(dt, read, facts(read, known));
  cabinSounds(read, s);
  const ease = (a: number, b: number, x: number) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const fire = B.atmosphere ? ease(2e4, 6e5, h.flux) : 0;
  const air = pressureRatio(B, alt);
  const burn = s.thrust > 0 ? Math.min(1, s.thrust / (s.mass * 25)) : 0;
  const buzz =
    burn * (0.25 + 0.35 * air) +
    (s.thrust > 0 && radar < 200 ? 0.35 : 0) +
    0.4 * Math.min(1, q / 35_000) +
    0.4 * fire +
    (s.stress > 0.5 ? (s.stress - 0.5) * 1.4 : 0);
  const g = qRotate([-s.q[0], -s.q[1], -s.q[2], s.q[3]], gMeter.f);
  cockpit.feel(
    dt,
    new THREE.Vector3(g[0], g[1], g[2]),
    Math.min(1.5, s.effWarp > 4 ? 0 : buzz),
    fire,
  );
}
export function leaveCockpit() {
  if (!cockpit.on) return;
  cockpit.on = setBrakeSet(false);
  cockpit.release(); // here too: the hangar draws no flight frames
  mobileUI.inside(false); // and it updates no HUD, so unfold the palettes now
  document.body.classList.remove("in-cabin");
  camera.fov = baseFov;
  camera.updateProjectionMatrix();
  uiHooks.emit("inside", {});
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startCabin() {
  onFlight(leaveCockpit, "here");
  register({
    name: "cockpit",
    is: () => cockpit.on,
    leave: leaveCockpit,
    not: ["flightMap", "outside", "afloat"],
  });
  /** In a capsule in VR: the belt, the air, the hatch, and floating about in it (app/vrPod.ts). */
  setPod(
    vr &&
      new PodStance(vr, cockpit, scene, {
        send,
        toPad: () => {
          const out = !!walk?.toHatch();
          if (out) leaveCockpit();
          return out;
        },
        out: evaSelect,
      }),
  );
}
