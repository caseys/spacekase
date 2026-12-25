/**
 * Somebody else gets out of the capsule or comes into it, seen from inside: up off the couch, over onto their front
 * and out through the hatch head first; or in through it and down into their couch. Or they beam in: the shimmer of it
 * (beam.ts) stands over the empty couch, and they come solid in the middle of it. Those who are in a couch or out of
 * the cabin are posed as before (cockpit.ts).
 */
import * as THREE from "three/webgpu";
import { LONG, beamIn } from "./beam";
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

/** s whoever beams in takes to come solid, from when the stars are closest about them. */
const SOLID = 0.8;

/** A figure that is coming solid: its shapes, what they are made of, and what they are drawn with meanwhile. */
type Thin = {
  mesh: THREE.Mesh;
  was: THREE.Material | THREE.Material[];
  shadow: boolean;
}[];
/**
 * All of a figure at once, drawn as a grain that fills in: copies of what it is made of, for as long as it takes, so
 * that nobody else's change and nothing is paid when nobody comes. Nothing shows of it until `solid` says how much.
 */
function thin(figure: THREE.Object3D): { parts: Thin; mats: THREE.Material[] } {
  const parts: Thin = [];
  const copies = new Map<THREE.Material, THREE.Material>();
  const copy = (m: THREE.Material) => {
    let c = copies.get(m);
    if (!c) {
      c = m.clone();
      c.userData = { ...m.userData, full: m.opacity };
      // (what is see-through already just gets clearer; the rest fills in grain by grain, still solid to draw)
      if (!m.transparent) c.alphaHash = true;
      c.opacity = 0;
      copies.set(m, c);
    }
    return c;
  };
  figure.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.material) return;
    const was = mesh.material;
    parts.push({ mesh, was, shadow: mesh.castShadow });
    mesh.material = Array.isArray(was) ? was.map(copy) : copy(was);
    mesh.castShadow = false;
  });
  return { parts, mats: [...copies.values()] };
}
/** As they were made, again. */
function thick(t: { parts: Thin; mats: THREE.Material[] }) {
  for (const { mesh, was, shadow } of t.parts) {
    // (unless it was given another meanwhile: a suit's tint, render/suitTint.ts)
    const now = mesh.material;
    if (t.mats.includes(Array.isArray(now) ? now[0] : now)) mesh.material = was;
    mesh.castShadow = shadow;
  }
  for (const m of t.mats) m.dispose();
}

interface Beam {
  /** When it began, ms. */
  since: number;
  /** Whose figure is coming solid, and how; null: nobody's (not yet, or they are). */
  figure: THREE.Object3D | null;
  thin: ReturnType<typeof thin> | null;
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
    // (the figures are made anew: whoever was coming solid goes on doing so in the new one)
    for (const b of this.beams.values()) {
      if (b.thin) thick(b.thin);
      b.figure = b.thin = null;
    }
  }
  /** Once a frame has been posed: from the next one on, a change is somebody coming or going. */
  settle() {
    this.ready = true;
  }
  /** They beam into their couch (who: their id, or the number of the couch), if they are found in one soon. */
  beamIn(who: string | number) {
    this.due.set(who, performance.now());
  }
  /** Nobody is due to beam in any more. */
  noBeams() {
    this.due.clear();
  }
  /**
   * Somebody else in their couch, this frame. n: its number. at, lying, size: where and how they sit, in `cabin`.
   * figure: what they are drawn with, which comes solid in the middle of the stars, all of it together.
   * False: they are beaming in and not there yet, only the shimmer is.
   */
  beamed(
    id: string,
    n: number,
    sat: { at: THREE.Vector3; lying: THREE.Quaternion; size: number },
    cabin: THREE.Object3D,
    figure: THREE.Object3D,
  ): boolean {
    // (the time the stars go by, graphics card and all: one clock for the two)
    const now = performance.now();
    let b = this.beams.get(id);
    if (!b) {
      if (!this.due.size) return true;
      const asked = this.due.get(id) ?? this.due.get(n);
      this.due.delete(id);
      this.due.delete(n);
      // (asked for long ago, and never seen from in here: not now, out of nowhere)
      if (asked === undefined || now - asked > 4000) return true;
      b = { since: now, figure: null, thin: null };
      this.beams.set(id, b);
      // (about their middle as they sit: up their back from the couch, and out toward their knees)
      const mid = new THREE.Vector3(0, 0.55 * sat.size, 0.14 * sat.size);
      beamIn(cabin, mid.applyQuaternion(sat.lying).add(sat.at), {
        q: sat.lying,
        size: 0.8 * sat.size,
      });
    }
    const t = (now - b.since) / 1000;
    const solid = clamp01((t - LONG / 2) / SOLID);
    if (solid >= 1) {
      if (b.thin) thick(b.thin);
      this.beams.delete(id);
      return true;
    }
    // (a figure made anew meanwhile, as when the crew is drawn again: that one, from where the other was)
    if (b.figure !== figure) {
      if (b.thin) thick(b.thin);
      b.figure = figure;
      b.thin = thin(figure);
    }
    const k = ease(solid);
    for (const m of b.thin!.mats) m.opacity = (m.userData.full as number) * k;
    return t >= LONG / 2;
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
    // (whoever beams in comes through no hatch)
    if (!hatch || !this.ready || this.due.has(id) || this.beams.has(id)) {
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
