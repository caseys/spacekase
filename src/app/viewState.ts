/** What is looked at and how: lights, felt g, warp, the map's mode and focus, the camera's modes, the seats. */
import { register } from "./presence";
import {
  nodeEl,
  chase,
  float,
  cutScenes,
  shots,
  snap,
  rocket,
  cockpit,
  appMode,
  live,
  setSpeedMode,
  mapMode,
  mapHome,
  mapFocus,
  others,
  setWarpIdx,
  browsing,
  setIntro,
  setCamTween,
  target,
  targetShip,
  setTarget,
  setTargetPart,
  setTargetAgency,
  setTargetShip,
  setMapFocus,
  setMapHome,
  setMapTween,
  setMapLift,
  targetAgency,
  mapLift,
} from "./ctx";
import * as THREE from "three/webgpu";
import { send, showMsg, releaseMsg, onFlight } from "./simLink";
import { online } from "./online";
import { BODIES } from "../sim/bodies";
import { len, dot, scale, type Vec3, sub, add, norm } from "../sim/vec";
import { defaultView } from "./defaultView";
import { type Snapshot } from "../sim/protocol";
import { WARP_LEVELS } from "../config";
import { tooFar, sameSystem, nextWorld } from "./targets";
import { viewFrom } from "../render/bodyOrbits";
import { partDef } from "../vessel/catalog";
import { warpCap } from "../plugins/alarms";
import { MapInfo } from "../ui/mapInfo";
import { joinPalette } from "../ui/navPalette";
import { type Camera, CAMERAS, CAM_NAMES } from "./flightCommands";
import { Glide } from "../render/glide";
import { cabinOf, inTheAir } from "../render/openCabin";
import { updateApproaches, focusBody } from "./targeting";
import { leaveCockpit } from "./cabin";
import { shipName, agencyName } from "./othersView";
import { toggleInside } from "./inOut";

/** Felt acceleration (g) from successive snapshots: Δv/Δt minus gravity, smoothed. */
export const gMeter = {
  t: NaN,
  v: [0, 0, 0] as Vec3,
  g: 1,
  f: [0, 0, 0] as Vec3,
}; // f: the same as a direction (world), for the pilot's body
export function feltG(s: Snapshot, B: (typeof BODIES)[number]): number {
  if (s.mode === "landed") {
    gMeter.t = NaN;
    gMeter.f = scale(norm(s.r), B.mu / dot(s.r, s.r) / 9.80665);
    return (gMeter.g = len(gMeter.f));
  }
  if (s.mode === "destroyed") return gMeter.g;
  if (s.t !== gMeter.t) {
    const dt = s.t - gMeter.t;
    if (dt > 1e-4 && dt < 1) {
      const r2 = dot(s.r, s.r);
      const gv = scale(s.r, -B.mu / (r2 * Math.sqrt(r2)));
      const a = scale(sub(s.v, gMeter.v), 1 / dt);
      const felt = len(sub(a, gv)) / 9.80665;
      gMeter.g += (felt - gMeter.g) * Math.min(1, dt * 4);
      gMeter.f = add(
        gMeter.f,
        scale(
          sub(scale(sub(a, gv), 1 / 9.80665), gMeter.f),
          Math.min(1, dt * 8),
        ),
      );
    }
    gMeter.t = s.t;
    gMeter.v = [...s.v] as Vec3;
  }
  return gMeter.g;
}
export const setWarp = (i: number) => {
  i = warpCap(i);
  setWarpIdx(i);
  send({ type: "setWarp", rate: WARP_LEVELS[i] });
};

/**
 * Map: double-click the ship to swing the view round to it and zoom all the way in; the view then
 * keeps the ship in the middle as it flies, until you drag.
 */
export function centreOnVessel() {
  if (!mapMode || !snap) return;
  setMapFocus(snap.body);
  setMapHome(false);
  setMapTween(true);
}
export let mapInfo!: MapInfo;

/** "body3", "ship<id>", or null: none. */
export function pickTarget(i: string | null) {
  if (
    i?.startsWith("body") &&
    tooFar(+i.slice(4), snap!.body, !!online?.playing())
  )
    return;
  setTarget(i?.startsWith("body") ? +i.slice(4) : null);
  setTargetShip(i?.startsWith("ship") ? i.slice(4) : null);
  setTargetPart(null);
  if (targetShip) setSpeedMode("target");
  updateApproaches();
  showMsg(
    i === null
      ? "Target cleared"
      : `Target: ${targetAgency ? agencyName(targetAgency) : targetShip ? shipName(targetShip) : BODIES[target!].name}`,
  );
}

// Flight camera frame. Surface: horizon level, up = local vertical. Orbit: up = the orbit's normal,
// so the planet sits to the side and the vessel flies across the view. Inertial: fixed to the stars.
// Chase: behind the vessel along the way it is going, turning as that turns.
// Locked: fixed to the vessel, turning and rolling with it, as if the camera were bolted on.
// Auto picks Orbit once the periapsis clears the ground (and we're well up), Surface otherwise.
type CamMode = Camera;
let CAM_MODES!: typeof CAMERAS;
export let camMode: CamMode = "auto";
export const setCamMode = (v: typeof camMode) => (camMode = v);
export let camFrame: Exclude<CamMode, "auto"> = "surface";
export const setCamFrame = (v: typeof camFrame) => (camFrame = v);
export let driveCam: {
  behind: number;
  /** the player has turned it: a plane standing still is left as seen */ moved: boolean;
  /** s left of leaving the view where it was dragged */ free: number;
} | null = null;
export const setDriveCam = (v: typeof driveCam) => (driveCam = v);
export function cycleCamera() {
  camMode = CAM_MODES[(CAM_MODES.indexOf(camMode) + 1) % CAM_MODES.length];
  showMsg(`Camera: ${CAM_NAMES[camMode]}`);
}
export function resetCamera() {
  camMode = "auto";
  setIntro(null);
  releaseMsg();
  setCamTween(null);
  Object.assign(chase, defaultView(camFrame));
  showMsg("Camera: default view");
}

/**
 * Map focus: home (ground under the vessel) → its body → the other bodies → home; dir −1 goes the
 * other way round. The order is the body tree: a body, then its moons.
 */
export function cycleMap(dir: 1 | -1) {
  if (!snap) return;
  if (mapHome) {
    setMapHome(false);
    setMapFocus(dir > 0 ? snap.body : nextWorld(BODIES[snap.body], -1).id);
  } else {
    focusBody(nextWorld(BODIES[mapFocus], dir).id);
    // Before a flight the globe turns about its middle: there is no ship to be home on.
    setMapHome(!browsing && mapFocus === snap.body);
  }
  chase.dist = mapHome
    ? Math.min(chase.dist, BODIES[snap.body].radius * 2)
    : viewFrom(BODIES[mapFocus]);
}
export const camQ = new THREE.Quaternion();
export const camOff = new THREE.Quaternion();
export const IDENTITY_Q = new THREE.Quaternion();
export let camQSet = false;
export const setCamQSet = (v: typeof camQSet) => (camQSet = v);
export let camLast!: number;
export const setCamLast = (v: typeof camLast) => (camLast = v);

/** Cmd+wheel in flight: metres the view's centre sits along the vessel from its middle (+ toward the nose). */
export let camSlide = 0;
export const setCamSlide = (v: typeof camSlide) => (camSlide = v);
export let camGlide!: Glide;

/** The seat is out in the air: an open cockpit or a bare seat (a jet's canopy is shut). */
export const exposedSeat = () => {
  const id = rocket.cabinDef();
  const c = id ? cabinOf(partDef(id)) : undefined;
  return !!c && inTheAir(c);
};

/** The pilot's view is what's on screen now. */
export function inside(): boolean {
  return (
    cockpit.on &&
    !mapMode &&
    appMode === "flight" &&
    !cutScenes.watching &&
    !shots.director.watching
  );
}

/** Look out from the next seat, or from somebody's. */
export function nextSeat(id?: string) {
  const of = (n: number) =>
    snap?.crew.aboard.find(
      (c) => c.part === rocket.cabinPart() && c.seat === n,
    );
  if (
    !cockpit.moveTo(
      id ? snap?.crew.aboard.find((c) => c.id === id)?.seat : undefined,
    )
  ) {
    if (!id) showMsg("There is only one seat in here");
    return;
  }
  showMsg(
    `${of(cockpit.seat)?.name ?? "An empty seat"}${cockpit.seat ? "" : ", in the pilot's seat"}`,
  );
}

/** C: out of the eyes of each one in the cabin in turn, then the ship from outside, and round again. least: with fewer in it than this, not. False: there is nobody to turn to. */
export function nextView(least = 1): boolean {
  const here =
    snap?.crew.aboard
      .filter((c) => c.part === rocket.cabinPart())
      .sort((a, b) => a.seat - b.seat) ?? [];
  if (
    appMode !== "flight" ||
    here.length < least ||
    !rocket.cabin() ||
    float.id
  )
    return false;
  const to = cockpit.on ? here.find((c) => c.seat > cockpit.seat) : here[0];
  if (!to) {
    leaveCockpit();
    showMsg("The ship");
    return true;
  }
  if (!cockpit.on) {
    toggleInside();
    if (!cockpit.on) return true;
  }
  if (cockpit.seat === to.seat) showMsg(to.name);
  else nextSeat(to.id);
  return true;
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startViewState() {
  onFlight(() => {
    setCamSlide(0);
    setWarpIdx(0);
  }, "here");
  register({
    name: "pad",
    is: () =>
      appMode === "flight" && !browsing && !!live.active && !live.active.flown,
  });
  register({ name: "flight", is: () => appMode === "flight" });
  mapInfo = new MapInfo((i) => {
    if (!snap) return;
    setTargetAgency(i?.startsWith("agency") ? i.slice(6) : null);
    if (browsing) {
      const site = [...others.sites.values()].find(
        (s) => s.agency === targetAgency,
      );
      if (targetAgency ? site : i)
        focusBody(site && targetAgency ? site.body : +i!.slice(4));
      return;
    }
    pickTarget(i);
    // To another star: the map goes there too, and comes back with the target.
    const to = target ?? snap.body;
    if (!sameSystem(to, mapFocus)) focusBody(to);
  });

  // The target on top of the maneuver palette, in one card.
  joinPalette(nodeEl, mapInfo.root);
  CAM_MODES = CAMERAS;
  camLast = performance.now();
  camGlide = new Glide();
  chase.onSlide = (dy) => {
    if (!mapMode) camSlide -= dy * Math.max(0.02, chase.dist * 0.0012);
    else if (mapHome)
      setMapLift(Math.max(0, Math.min(1, mapLift - dy * 0.002)));
  };
}
