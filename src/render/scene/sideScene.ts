/**
 * Out of an open seat or a cockpit under a canopy (a plane's), where there is no hatch: up out of the seat, a step onto
 * the sill on the side they are going, and down off it to the ground. In, the same backwards. Ship's axes throughout.
 */
import * as THREE from "three/webgpu";
import { turned, type Walker, type Way } from "./hatchScene";
import type { Step } from "./timeline";

/** m up out of the seat to standing in it, to the sill, and out to the side of the seat the sill is. */
const RISE = 0.45;
const SILL = 0.6;
const OUT = 0.65;
/** s of each part: up, onto the sill, down. */
const UP = 0.7;
const OVER = 0.6;
const DOWN = 0.7;

/**
 * seat: where they sit (move "sit"); ground: where the simulation has them outside, asked each frame; move: what they do
 * there. inward: from the ground into the seat.
 */
export function overSide(
  seat: Walker,
  ground: () => Walker | null,
  inward: boolean,
  go: (at: Walker) => void,
): Step[] {
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(seat.q);
  let side: THREE.Vector3 | null = null;
  /** Where they stand in the seat, and on the sill, facing the way out. */
  const places = (g: Walker) => {
    side ??= (() => {
      const s = g.p.clone().sub(seat.p).projectOnPlane(up);
      return s.lengthSq() > 1e-4
        ? s.normalize()
        : new THREE.Vector3(1, 0, 0).applyQuaternion(seat.q);
    })();
    const face = turned(up, side);
    const stood = seat.p.clone().addScaledVector(up, RISE);
    const sill = seat.p
      .clone()
      .addScaledVector(up, SILL)
      .addScaledVector(side, OUT);
    return { face, stood, sill };
  };
  // Each part as it goes out; in, k runs backwards through them in the other order.
  const rise = (k: number, g: Walker): Walker => {
    const { face, stood } = places(g);
    return {
      p: seat.p.clone().lerp(stood, k),
      q: seat.q.clone().slerp(face, k),
      move: k < 0.4 ? "sit" : "stand",
    };
  };
  const over = (k: number, g: Walker): Walker => {
    const { face, stood, sill } = places(g);
    const p = stood.clone().lerp(sill, k);
    p.addScaledVector(up, 0.15 * Math.sin(k * Math.PI));
    return { p, q: face, move: "walk", speed: k < 1 ? 1 : 0 };
  };
  const down = (k: number, g: Walker): Walker => {
    const { face, sill } = places(g);
    const p = sill.clone().lerp(g.p, k);
    p.addScaledVector(up, 0.3 * Math.sin(k * Math.PI));
    return {
      p,
      q: face.clone().slerp(g.q, k),
      move: k < 0.85 ? "air" : g.move,
      up: g.up,
    };
  };
  const parts = inward
    ? [
        { f: down, len: DOWN },
        { f: over, len: OVER },
        { f: rise, len: UP },
      ]
    : [
        { f: rise, len: UP },
        { f: over, len: OVER },
        { f: down, len: DOWN },
      ];
  let at = 0;
  return parts.map(({ f, len }) => {
    const s: Step = {
      at,
      for: len,
      run: (k) => {
        const g = ground();
        if (g) go(f(inward ? 1 - k : k, g));
      },
    };
    at += len;
    return s;
  });
}

/** The side of the seat they go over, as a way out with no door: for the view to stand by (scenes.ts lookOn). */
export function sideWay(seat: Walker, ground: THREE.Vector3): Way {
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(seat.q);
  const out = ground.clone().sub(seat.p).projectOnPlane(up);
  if (out.lengthSq() < 1e-4) out.set(1, 0, 0).applyQuaternion(seat.q);
  out.normalize();
  return {
    at: seat.p.clone().addScaledVector(up, SILL).addScaledVector(out, OUT),
    out,
    clear: new THREE.Vector3().crossVectors(up, out),
    along: up,
  };
}
