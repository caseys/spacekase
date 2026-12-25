/**
 * Somebody else gets out of the capsule or comes into it, seen from inside: up off the couch, over onto their front
 * and out through the hatch head first; or in through it and down into their couch. Or they beam in: a glow in the
 * beaming tunnel's colours gathers over the empty couch, and they are in it as it fades. Those who are in a couch or out
 * of the cabin are posed as before (cockpit.ts).
 */
import * as THREE from "three/webgpu";
import {
  float,
  mix,
  mx_noise_float,
  normalView,
  positionLocal,
  uniform,
  vec3,
} from "three/tsl";
import type { Mood } from "./crewModel";

/** s of rolling over off the couch, of going to the hatch, and of going through it. */
const ROLL = 0.7;
const ACROSS = 1.2;
const THROUGH = 0.7;
const ALL = ROLL + ACROSS + THROUGH;

/** Head toward the hatch (−Z), face down: on their front, going out of it. */
const PRONE = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(
    new THREE.Vector3(-1, 0, 0),
    new THREE.Vector3(0, 0, -1),
    new THREE.Vector3(0, -1, 0),
  ),
);
/** Head toward −Z, face down, but coming in: feet first is no way to come through a hatch, so head toward +Z. */
const PRONE_IN = new THREE.Quaternion().setFromRotationMatrix(
  new THREE.Matrix4().makeBasis(
    new THREE.Vector3(1, 0, 0),
    new THREE.Vector3(0, 0, 1),
    new THREE.Vector3(0, -1, 0),
  ),
);

const ease = (x: number) => x * x * (3 - 2 * x);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** s the glow gathers over the empty couch, and s it fades from whoever is in it then. */
const GATHER = 1;
const CLEAR = 0.55;

/**
 * The glow of somebody beaming in: one shell about where they will sit, with the tunnel's veins and its two colours
 * (tunnel.ts). One draw and one noise read a pixel, made when somebody arrives and gone when they have.
 */
function buildGlow() {
  const time = uniform(0);
  /** 0: nothing yet. 1: gathered, white hot. */
  const k = uniform(0);
  const fade = uniform(1);
  const p = positionLocal;
  const n = mx_noise_float(
    vec3(p.x.mul(5), p.y.mul(3).sub(time.mul(2.4)), p.z.mul(5)),
  );
  const vein = float(1).sub(n.abs()).clamp(0, 1).pow(6);
  const hue = p.y.mul(4).sub(time.mul(3)).sin().mul(0.5).add(0.5);
  const lit = mix(vec3(0.05, 0.55, 1), vec3(0.75, 0.12, 0.9), hue);
  // (thick in the middle of the shell as it is seen, thin at its rim: no hard edge)
  const core = normalView.z.abs().pow(3);
  // Light is added to what is behind it; where that is a window (the cabin's picture is clear there), it covers it.
  const m = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const light = lit
    .mul(vein.mul(1.6).add(k.mul(0.5)))
    .add(vec3(1.1, 1.4, 1.8).mul(k.pow(4).mul(1.5)))
    .mul(core)
    .mul(k.mul(fade));
  m.colorNode = light;
  m.opacityNode = light.g.max(light.b).clamp(0, 1);
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), m);
  mesh.frustumCulled = false;
  return { mesh, time, k, fade };
}

interface Beam {
  t: number;
  glow: ReturnType<typeof buildGlow>;
  seen: boolean;
}

interface Going {
  out: boolean;
  t: number;
  seat: THREE.Vector3;
}
export interface Passing {
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  pose: { move: "crawl" | "sit"; speed: number; mood: Mood };
}

export class Comings {
  /** Who was in a couch last frame, and where. */
  private readonly inSeat = new Map<string, THREE.Vector3>();
  private readonly going = new Map<string, Going>();
  private ready = false;
  /** Who beams in when they are next found in a couch (their id, or the number of the couch), and since when (ms). */
  private readonly due = new Map<string | number, number>();
  private readonly beams = new Map<string, Beam>();

  /** A new crew or a new cabin: nobody comes or goes from what was before. (Whoever beams in still does.) */
  reset() {
    this.inSeat.clear();
    this.going.clear();
    this.ready = false;
  }
  /** Once a frame has been posed: from the next one on, a change is somebody coming or going. */
  settle() {
    this.ready = true;
    for (const [id, b] of this.beams) {
      if (!b.seen) this.unbeam(id);
      b.seen = false;
    }
  }
  /** They beam into their couch (who: their id, or the number of the couch), if they are found in one soon. */
  beamIn(who: string | number) {
    this.due.set(who, performance.now());
  }
  /** Nobody is due to beam in any more. */
  noBeams() {
    this.due.clear();
  }
  private unbeam(id: string) {
    const g = this.beams.get(id)?.glow.mesh;
    this.beams.delete(id);
    if (!g) return;
    g.removeFromParent();
    g.geometry.dispose();
    g.material.dispose();
  }
  /**
   * Somebody else in their couch, this frame. n: its number. at, lying, size: where and how they sit, in `cabin`.
   * False: they are beaming in and not there yet, only the glow is.
   */
  beamed(
    id: string,
    n: number,
    dt: number,
    sat: { at: THREE.Vector3; lying: THREE.Quaternion; size: number },
    cabin: THREE.Object3D,
  ): boolean {
    let b = this.beams.get(id);
    if (!b) {
      if (!this.due.size) return true;
      const since = this.due.get(id) ?? this.due.get(n);
      this.due.delete(id);
      this.due.delete(n);
      // (asked for long ago, and never seen from in here: not now, out of nowhere)
      if (since === undefined || performance.now() - since > 4000) return true;
      b = { t: 0, glow: buildGlow(), seen: true };
      this.beams.set(id, b);
      cabin.add(b.glow.mesh);
    }
    b.seen = true;
    b.t += dt;
    if (b.t >= GATHER + CLEAR) {
      this.unbeam(id);
      return true;
    }
    const { mesh, time, k, fade } = b.glow;
    const g = clamp01(b.t / GATHER);
    // (about their middle as they sit: up their back from the couch, and out toward their knees)
    mesh.position
      .set(0, 0.55 * sat.size, 0.14 * sat.size)
      .applyQuaternion(sat.lying)
      .add(sat.at);
    mesh.quaternion.copy(sat.lying);
    // It comes in from wide about the couch to the size of whoever sits there.
    const wide = 1 + 0.35 * (1 - ease(g)) ** 2;
    mesh.scale
      .set(0.36 * wide, 0.72 * wide, 0.42 * wide)
      .multiplyScalar(sat.size);
    time.value = b.t;
    k.value = ease(g);
    fade.value = 1 - ease(clamp01((b.t - GATHER) / CLEAR));
    return b.t >= GATHER;
  }
  /**
   * One of them, this frame. seat: their couch if they are in it (null: they are not aboard the cabin). lying: how one
   * lies in a couch. hatch: the middle of the hatch, and out: the way out of it. Null: posed as usual (or not at all).
   */
  step(
    id: string,
    seat: THREE.Vector3 | null,
    dt: number,
    lying: THREE.Quaternion,
    hatch: { at: THREE.Vector3; out: THREE.Vector3 } | null,
    mood: Mood,
  ): Passing | null {
    const was = this.inSeat.get(id);
    if (seat) this.inSeat.set(id, seat.clone());
    else this.inSeat.delete(id);
    if (!hatch || !this.ready) {
      this.going.delete(id);
      return null;
    }
    let g = this.going.get(id);
    if (!g && was && !seat) g = { out: true, t: 0, seat: was };
    else if (!g && seat && !was) g = { out: false, t: 0, seat: seat.clone() };
    // (one way and back again before it was over: from where they are)
    else if (g?.out === !!seat)
      g = { out: !g.out, t: ALL - g.t, seat: seat ?? g.seat };
    if (!g) return null;
    g.t += dt;
    if (g.t >= ALL) {
      this.going.delete(id);
      return null;
    }
    this.going.set(id, g);
    // Played out going out; coming in, the same backwards.
    const t = g.out ? g.t : ALL - g.t;
    const prone = g.out ? PRONE : PRONE_IN;
    const inside = hatch.at.clone().addScaledVector(hatch.out, -0.35);
    const outside = hatch.at.clone().addScaledVector(hatch.out, 0.9);
    const up = g.seat.clone().add(new THREE.Vector3(0, 0.25, 0));
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    if (t < ROLL) {
      const k = ease(t / ROLL);
      pos.lerpVectors(g.seat, up, k);
      quat.slerpQuaternions(lying, prone, k);
    } else if (t < ROLL + ACROSS) {
      pos.lerpVectors(up, inside, ease((t - ROLL) / ACROSS));
      quat.copy(prone);
    } else {
      pos.lerpVectors(inside, outside, clamp01((t - ROLL - ACROSS) / THROUGH));
      quat.copy(prone);
    }
    return {
      pos,
      quat,
      pose: { move: t < ROLL ? "sit" : "crawl", speed: 0.6, mood },
    };
  }
}
