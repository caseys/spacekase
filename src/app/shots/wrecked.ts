/**
 * The ship goes up with people aboard: cut to a view off it, held still on the ground's own axes while it bursts, then
 * turned to follow whoever is thrown clear (src/sim/flung.ts) as they tumble away, the fireball still in the picture.
 * Bailed out of in time, it is seen past whoever hangs under their parachute.
 */
import * as THREE from "three/webgpu";
import { renderFocus, renderT } from "../ctx";
import { atBody, atWorld } from "../../sim/axis";
import { BODIES, bodyPos } from "../../sim/bodies";
import type { Vec3 } from "../../sim/vec";
import type { Shot } from "./director";

/** s of the burst alone, and in all; m it is seen from, at least. */
const BURST = 1.6;
const LENGTH = 6;
const FAR = 80;

/** A point of the scene, as it turns with the body, and back. */
export function pinned(body: number, p: THREE.Vector3) {
  const B = BODIES[body];
  const c = bodyPos(B, renderT);
  const fixed = atBody(B, renderT, [
    p.x + renderFocus[0] - c[0],
    p.y + renderFocus[1] - c[1],
    p.z + renderFocus[2] - c[2],
  ] as Vec3);
  return () => {
    const w = atWorld(B, renderT, fixed);
    const c = bodyPos(B, renderT);
    return new THREE.Vector3(
      c[0] + w[0] - renderFocus[0],
      c[1] + w[1] - renderFocus[1],
      c[2] + w[2] - renderFocus[2],
    );
  };
}

/** What is to be done now (src/main.ts's crash box) waits till the shot is over: in the page meanwhile. */
function crashBoxWaits() {
  const wait = document.createElement("style");
  wait.textContent = "#crash{visibility:hidden}";
  return wait;
}

export function wrecked(
  body: number,
  at: THREE.Vector3,
  up: THREE.Vector3,
  /** Across the way it was going, on the lit side. */
  side: THREE.Vector3,
  long: number,
  /** Where one of them thrown clear is now, if anyone is. */
  thrown: () => THREE.Vector3 | null,
): Shot {
  const far = Math.max(FAR, long * 4);
  const blast = pinned(body, at);
  const eye = pinned(
    body,
    at
      .clone()
      .addScaledVector(side, far)
      .addScaledVector(up, far * 0.25),
  );
  // How far the look has gone from the fire towards them.
  let k = 0;
  const wait = crashBoxWaits();
  return {
    kind: "wreck",
    length: LENGTH,
    committed: true,
    cutIn: true,
    cutBack: true,
    begin: () => document.head.appendChild(wait),
    end: () => wait.remove(),
    view: (t) => {
      const b = blast();
      const e = eye();
      const who = t > BURST ? thrown() : null;
      // Between the fire and whoever is flying from it, turned to slowly; wide enough for both.
      k = who ? Math.min(0.6, k + 0.012) : Math.max(0, k - 0.012);
      const look = who ? b.clone().lerp(who, k) : b;
      const span = who ? who.distanceTo(b) * k * 2 : 0;
      const fov = THREE.MathUtils.clamp(
        (2 * Math.atan((span * 0.7 + long * 2) / e.distanceTo(look)) * 180) /
          Math.PI,
        35,
        70,
      );
      return { eye: e, look, up, fov };
    },
  };
}

/** m behind them it is seen from, and m to the side: the canopy clear of the crash. */
const BEHIND = 11;
const ASIDE = 4;
/** Rad down to them at most: any steeper, and their own canopy hides them. */
const STEEP = 0.72;
/** Rad down to them at least: they may stand on the ground. */
const LEAST = 0.12;
/** m to the crash from which on the lens is longer and the view farther back, for it not to be lost; at most so much. */
const LONG = 300;
const MOST = 5;

/** The empty ship comes down: seen from beyond whoever has bailed out, them and their parachute with the crash behind or below. */
export function fallsEmpty(
  up: THREE.Vector3,
  ship: () => THREE.Vector3,
  who: () => THREE.Vector3 | null,
  length: number,
): Shot {
  const wait = crashBoxWaits();
  /** Level, towards the crash as it was at first, and across that. */
  let ahead: THREE.Vector3 | null = null;
  const side = new THREE.Vector3();
  return {
    kind: "bailed",
    length,
    committed: true,
    cutIn: true,
    cutBack: true,
    begin: () => document.head.appendChild(wait),
    end: () => wait.remove(),
    view: () => {
      const feet = who();
      if (!feet) return null;
      // The middle of them and their canopy.
      const mid = feet.addScaledVector(up, 1.6);
      const crash = ship();
      const way = crash.clone().sub(mid);
      const far = way.length();
      const down = Math.asin(
        THREE.MathUtils.clamp(-way.dot(up) / Math.max(1, far), -1, 1),
      );
      if (!ahead) {
        ahead = way.projectOnPlane(up);
        if (ahead.lengthSq() < 1) ahead.set(1, 0, 0).projectOnPlane(up);
        ahead.normalize();
        side.crossVectors(ahead, up);
      }
      // A long lens has both only while they are nearly in line.
      const line = THREE.MathUtils.clamp(1 - (down - STEEP) / 0.25, 0, 1);
      const k = 1 + (THREE.MathUtils.clamp(far / LONG, 1, MOST) - 1) * line;
      // (never from below: the ground may be there)
      const pitch = THREE.MathUtils.clamp(down, LEAST, STEEP);
      const eye = mid
        .clone()
        .addScaledVector(ahead, -BEHIND * k * Math.cos(pitch))
        .addScaledVector(up, BEHIND * k * Math.sin(pitch))
        .addScaledVector(side, ASIDE);
      const them = mid.sub(eye).normalize();
      const it = crash.sub(eye).normalize();
      const apart = THREE.MathUtils.radToDeg(them.angleTo(it));
      return {
        eye,
        look: them.add(it).add(eye),
        up,
        fov: Math.min(85, apart + 30 / k),
      };
    },
  };
}
