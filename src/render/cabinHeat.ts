/**
 * What the heat outside does in the cabin: how far it has got, by the skin of the crew's
 * part against its limit (Snapshot.heat.cabin), and the side it comes from.
 */
import * as THREE from "three/webgpu";
import {
  cameraPosition,
  cos,
  distance,
  instancedBufferAttribute,
  length,
  mix,
  mod,
  modelPosition,
  sin,
  smoothstep,
  step,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import type { Snapshot } from "../sim/protocol";
import { conj, qRotate, type Quat, type Vec3 } from "../sim/vec";

/** 0 fine, 1 warm (creaks), 2 hot (whiffs), 3 very hot (haze), 4 past what it takes. */
export type HeatStep = 0 | 1 | 2 | 3 | 4;
const AT = [0.7, 0.85, 0.95, 1];
/** Below this, having been hot, it cools: ticks, and nothing new. */
const COOLING = 0.8;
/** s the haze takes to clear from its thickest, and to gather. */
const CLEARS = 40;
const GATHERS = 6;
/** The sides of a ship in its own axes, the quarters as sim/skin.ts counts them. */
const SIDES: Record<string, Vec3> = {
  0: [1, 0, 0],
  1: [0, 0, 1],
  2: [-1, 0, 0],
  3: [0, 0, -1],
  top: [0, 1, 0],
  bottom: [0, -1, 0],
};

export interface CabinHeat {
  step: HeatStep;
  k: number;
  cooling: boolean;
  /** Which way the heat comes from, the cabin's axes. */
  from: THREE.Vector3;
  /** How thick the air in there is with smoke, 0..1. */
  haze: number;
}
const now: CabinHeat = {
  step: 0,
  k: 0,
  cooling: false,
  from: new THREE.Vector3(0, -1, 0),
  haze: 0,
};
let was = false; // hot enough to smoke, and not yet all cold again

/** The cabin's heat this frame. turn: how the crew's part sits in the ship. dt: s of the ship's clock, 0 while it stands. */
export function cabinHeatNow(
  s: Snapshot,
  turn: Quat,
  dt: number,
): Readonly<CabinHeat> {
  const hot = s.heat.cabin;
  now.k = hot?.k ?? 0;
  now.step = AT.filter((a) => now.k >= a).length as HeatStep;
  if (hot) now.from.set(...qRotate(conj(turn), SIDES[hot.from]));
  if (now.step >= 2) was = true;
  now.cooling = was && now.k < COOLING;
  const thick = [0, 0, 0.15, 0.6, 1][now.step];
  now.haze =
    thick > now.haze
      ? Math.min(thick, now.haze + dt / GATHERS)
      : Math.max(thick, now.haze - dt / CLEARS);
  if (now.cooling && !now.haze) was = false;
  return now;
}

// ---- Smoke: thin curls from the seams on the hot side, and a haze about the eyes ------------------------------------

const PUFFS = 24;
const FEW = 10; // on Low, on phones and in a headset
/** Puffs to a curl, s a puff lasts, and the m/s it rises where there is weight. */
const CURL = 4;
const LASTS = 3.5;
const RISE = 0.09;
/** Curls at work at each step, and every how many s each comes. Under step 2: none. */
const AT_WORK = [0, 0, 1, 3, 6];
const EVERY = [6, 6, 6, 4, 4];
/**
 * m: no nearer the eyes than this (a small capsule's windows are 0.3 m from them: puffs that near are kept small), and
 * not within this angle (its cosine) of the way they look at any board.
 */
const CLEAR = 0.3;
const FULL = 0.6; // m from the eyes: from here on a puff is its full size
const AHEAD = 0.96;

/** A steady number 0..1 of two whole ones. */
const roll = (a: number, b: number) => {
  const x = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

/** What the smoke is to be drawn by, this frame. The cabin's axes throughout. */
export interface SmokeFrame {
  /** null: no smoke at all (cool, no air, an open seat). */
  heat: Readonly<CabinHeat> | null;
  /** s of the ship's clock. */
  time: number;
  /** The way smoke rises, as long as the weight felt, at most 1: none, and it hangs. */
  up: THREE.Vector3;
  eye: THREE.Vector3;
  /** Where it can come from: the frames of the windows, and the edges of the boards. */
  seams: () => [THREE.Vector3[], THREE.Vector3[]];
  /** Which way they look as they sit, and where the boards are: it shows to the first, and stays off the way to the rest. */
  gaze: THREE.Vector3;
  panels: THREE.Vector3[];
  few: boolean;
  /** Its own lamps are lit: it shows by them. */
  lit: boolean;
}

export function cabinSmoke() {
  const at = new THREE.InstancedBufferAttribute(new Float32Array(PUFFS * 3), 3);
  // (which curl, which puff of it, and how much of its size it has there)
  const nth = new THREE.InstancedBufferAttribute(
    new Float32Array(PUFFS * 3),
    3,
  );
  for (let i = 0; i < PUFFS; i++)
    nth.setXYZ(i, Math.floor(i / CURL), i % CURL, 1);
  const clock = uniform(0);
  const rise = uniform(new THREE.Vector3());
  const curls = uniform(0);
  const every = uniform(6);
  const light = uniform(1);
  const which = instancedBufferAttribute<"vec3">(nth, "vec3");
  const curl = which.x;
  // Each puff of a curl follows the one before it; each curl keeps its own time.
  const age = mod(clock.add(curl.mul(1.7)).add(which.y.mul(0.28)), every);
  const life = age.div(LASTS).clamp(0, 1);
  const sway = vec3(
    sin(age.mul(2.1).add(curl)),
    sin(age.mul(1.3).add(curl.mul(3))),
    cos(age.mul(1.7).add(curl.mul(2))),
  ).mul(age.mul(0.014));
  const puff = new THREE.SpriteNodeMaterial({
    transparent: true,
    depthWrite: false,
  });
  puff.positionNode = instancedBufferAttribute<"vec3">(at, "vec3")
    .add(rise.mul(age.mul(RISE)))
    .add(sway);
  puff.scaleNode = vec2(mix(0.05, 0.3, life).mul(which.z));
  puff.colorNode = vec3(0.72, 0.7, 0.67).mul(light);
  puff.opacityNode = smoothstep(0.5, 0.08, length(uv().sub(0.5)))
    .mul(smoothstep(0, 0.4, age))
    .mul(smoothstep(1, 0.45, life))
    .mul(step(curl, curls.sub(0.5)))
    .mul(0.55);
  const puffs = new THREE.Sprite(puff);
  puffs.count = PUFFS;
  puffs.frustumCulled = false;
  puffs.renderOrder = 850;

  const thick = uniform(0);
  const veil = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    transparent: true,
    depthTest: false,
    depthWrite: false,
  });
  veil.colorNode = vec3(0.3, 0.28, 0.26).mul(light);
  // Only for the eyes it is round: a camera on the hull that looks back sees no ball of it.
  veil.opacityNode = thick.mul(
    step(distance(cameraPosition, modelPosition), 0.5),
  );
  const haze = new THREE.Mesh(new THREE.SphereGeometry(0.55, 16, 8), veil);
  haze.frustumCulled = false;
  haze.renderOrder = 855;

  const group = new THREE.Group();
  group.add(puffs, haze);
  puffs.visible = haze.visible = false;

  let placed = "";
  /** Where the curls come from: the seams most toward the heat, the same ones for the same cabin and side. */
  const place = (f: SmokeFrame) => {
    const from = f.heat!.from;
    const ways = f.panels.map((p) => p.clone().sub(f.eye).normalize());
    const [frames, edges] = f.seams();
    const found = [...frames, ...edges]
      .map((p, i) => ({ p, way: p.clone().sub(f.eye), i }))
      .filter(
        ({ way }) =>
          way.length() >= CLEAR &&
          ways.every((w) => way.clone().normalize().dot(w) <= AHEAD),
      )
      // (in front of them before all, the windows before the boards, and of that what is most toward the heat)
      .map(({ p, way, i }) => ({
        p,
        score:
          (way.normalize().dot(f.gaze) > 0.7 ? 2 : way.dot(f.gaze)) +
          (i < frames.length ? 0.6 : 0) +
          way.dot(from) +
          0.3 * roll(i, 3),
      }))
      .sort((a, b) => b.score - a.score);
    // (not two curls out of one spot)
    const spots: THREE.Vector3[] = [];
    for (const { p } of found)
      if (spots.every((q) => q.distanceTo(p) > 0.15) && spots.length < 6)
        spots.push(p);
    for (let i = 0; i < PUFFS; i++) {
      const p = spots[Math.floor(i / CURL) % Math.max(1, spots.length)];
      if (!p) continue;
      // (a little in from the seam, or the frame it comes from hides it)
      const out = p.distanceTo(f.eye);
      const q = f.eye.clone().lerp(p, Math.max(CLEAR, out - 0.08) / out);
      at.setXYZ(i, q.x, q.y, q.z);
      nth.setZ(i, Math.min(1, q.distanceTo(f.eye) / FULL));
    }
    at.needsUpdate = nth.needsUpdate = true;
    return spots.length > 0;
  };

  return {
    group,
    /** Show it all for a moment, so that its shaders are built with the cabin's (cockpit.ts warm). */
    show(on: boolean) {
      puffs.visible = haze.visible = on;
    },
    /** Something is to be placed anew: another cabin. */
    reset() {
      placed = "";
    },
    frame(f: SmokeFrame) {
      const heat = f.heat;
      haze.visible = !!heat && heat.haze > 0;
      // (what hangs in the air thins as it cools: nothing new once it does)
      const step_ = heat && !heat.cooling ? heat.step : 0;
      puffs.visible = step_ >= 2;
      if (haze.visible) {
        haze.position.copy(f.eye);
        thick.value = 0.25 * heat!.haze;
      }
      light.value = f.lit ? 1 : 0.35;
      if (!puffs.visible) return;
      const key = heat!.from.toArray().map(Math.round).join();
      if (key !== placed) placed = place(f) ? key : "";
      if (!placed) puffs.visible = false;
      puffs.count = f.few ? FEW : PUFFS;
      clock.value = f.time % 600;
      every.value = EVERY[step_];
      curls.value = AT_WORK[step_];
      rise.value.copy(f.up);
    },
  };
}
