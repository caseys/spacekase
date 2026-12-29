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
  warpIdx,
  browsing,
  intro,
  setIntro,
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
import { add, cross, dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { defaultView } from "./defaultView";
import { type Snapshot } from "../sim/protocol";
import { G0, WARP_LEVELS } from "../config";
import { tooFar, sameSystem, worldsFrom } from "./targets";
import { mapAngles, mapFrame } from "../render/mapPlane";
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
    gMeter.f = scale(norm(s.r), B.mu / dot(s.r, s.r) / G0);
    return (gMeter.g = len(gMeter.f));
  }
  if (s.mode === "destroyed") return gMeter.g;
  if (s.t !== gMeter.t) {
    const dt = s.t - gMeter.t;
    if (dt > 1e-4 && dt < 1) {
      const r2 = dot(s.r, s.r);
      const gv = scale(s.r, -B.mu / (r2 * Math.sqrt(r2)));
      const a = scale(sub(s.v, gMeter.v), 1 / dt);
      const felt = len(sub(a, gv)) / G0;
      gMeter.g += (felt - gMeter.g) * Math.min(1, dt * 4);
      gMeter.f = add(
        gMeter.f,
        scale(sub(scale(sub(a, gv), 1 / G0), gMeter.f), Math.min(1, dt * 8)),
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
/** Slower than it runs now: what was asked for may be held far above that, and pressing down through it would do nothing. */
export const slower = () => {
  const now = snap?.effWarp || Infinity; // (0: paused)
  const below = WARP_LEVELS.filter((w) => w < now).length - 1;
  setWarp(Math.max(0, Math.min(warpIdx - 1, below)));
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

// Flight camera views. Auto: near the ground up is away from the world; in orbit up is the orbit's axis, on its north side, so
// going east the world is at the left. Ship: fixed to the vessel, turning and rolling with it: ahead is its nose and up its back,
// so what the keys turn it to on the screen is always the same. Path: behind the vessel along the way it is going, turning as
// that turns. Stars: held to them as it was when it was taken.
type CamMode = Camera;
let CAM_MODES!: typeof CAMERAS;
export let camMode: CamMode = "auto";
/** A view taken ends the opening move at the pad, as turning the view by hand does. */
export const setCamMode = (v: typeof camMode) => {
  if (intro?.phase === "fly") {
    setIntro(null);
    releaseMsg();
  }
  camMode = v;
};
/** The view as drawn: somebody outside has Auto, unless it is held to the ship. */
export let camFrame: CamMode = "auto";
export const setCamFrame = (v: typeof camFrame) => (camFrame = v);
/** What is looked at is in orbit: its path stays over the surface. */
export let camOrbits = false;
export const setCamOrbits = (v: boolean) => (camOrbits = v);
export let driveCam: {
  behind: number;
  /** the player has turned it: a plane standing still is left as seen */ moved: boolean;
  /** s left of leaving the view where it was dragged */ free: number;
} | null = null;
export const setDriveCam = (v: typeof driveCam) => (driveCam = v);
export function cycleCamera() {
  if (intro?.phase === "loading") return; // (nothing to see yet)
  setCamMode(CAM_MODES[(CAM_MODES.indexOf(camMode) + 1) % CAM_MODES.length]);
  showMsg(`Camera: ${CAM_NAMES[camMode]}`);
}
export function resetCamera() {
  setIntro(null);
  releaseMsg();
  Object.assign(chase, defaultView(camFrame, camOrbits));
  setCamQSet(false); // (at once; and the stars view is taken anew)
  showMsg("Camera: default view");
}

/** rad above the ship that the map opens at: from right over it a flat orbit would be only a line. */
const TILT = 0.15;
/** The map as it opens: about the world the ship is at, seen from over the ship, so the ship is in the middle. */
export function lookAtShipsWorld() {
  const { body, r } = snap!;
  setMapFocus(body);
  setMapHome(false);
  setMapTween(false);
  // (the map's plane is that world's at once: this is a cut)
  const { az, el } = mapAngles(mapFrame(BODIES[body], Infinity), norm(r));
  chase.az = az;
  chase.el = Math.min(1.5, el + TILT);
  chase.dist = Math.max(BODIES[body].radius * 4, len(r) * 2);
}
/** The map about the ship, from the side of the path it is on and `dist` m off: a hop is seen as the arc it is, with the ground under it. */
export function lookAcrossPath(dist: number) {
  const { body, r, v } = snap!;
  const up = norm(r);
  const side = norm(cross(v, up));
  setMapFocus(body);
  setMapHome(true);
  setMapTween(false);
  setMapLift(1);
  const from = norm(add(side, scale(up, 0.25)));
  const { az, el } = mapAngles(mapFrame(BODIES[body], Infinity), from);
  chase.az = az;
  chase.el = el;
  chase.dist = dist;
}
let shipWas = -1;
/** The map that is about the ship's world goes on with it to the next sphere of influence. Called each frame. */
export function followShip() {
  const was = shipWas;
  shipWas = snap!.body;
  if (mapMode && !browsing && !mapHome && was !== shipWas && mapFocus === was)
    lookAtShipsWorld();
}
/**
 * Map focus: one body after the other, and after the one the ship is at the ship itself (home); dir −1 goes the other way
 * round. The order is the body tree: a body, then its moons. moons: only the planet looked at and its moons.
 */
export function cycleMap(dir: 1 | -1, moons = false) {
  if (!snap) return;
  const { body } = snap;
  const from = mapHome ? body : mapFocus;
  // (Before a flight the globe turns about its middle: there is no ship to be home on.)
  const stops = worldsFrom(BODIES[from], moons).flatMap((b) =>
    b.id === body && !browsing ? [b.id, null] : [b.id],
  );
  if (stops.length < 2) return showMsg(`${BODIES[from].name} has no moons`);
  const at = stops.indexOf(mapHome ? null : from);
  const to = stops[(at + dir + stops.length) % stops.length];
  if (to !== null) return focusBody(to);
  setMapFocus(body);
  setMapHome(true);
  setMapTween(false);
  setMapLift(1); // centred on the vessel; Cmd+wheel down to the ground
  chase.dist = Math.min(chase.dist, BODIES[body].radius * 2);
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
