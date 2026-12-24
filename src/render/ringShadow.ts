import * as THREE from "three/webgpu";
import {
  dot,
  float,
  length,
  positionWorld,
  select,
  step,
  uniform,
  vec3,
} from "three/tsl";
import type { Body } from "../sim/bodies";
import { DARKEST, ringLook, ringPlane } from "./ringLook";
import { SUN_DIR } from "./terrain";

type Node = any;

/**
 * Where a world's rings keep the sun from its ground: for each point, one test of where the line toward the sun crosses a ring's
 * plane and how thick the ring is there (its own bands or picture, so the shadow has the gaps of the rings). No shadow maps.
 * centre: the world's center in render space, to be set each frame by whoever draws it. null: it has no rings.
 */
export function ringShade(
  body: Body,
): { light: Node; centre: THREE.Vector3 } | null {
  if (!body.rings?.length) return null;
  const centre = new THREE.Vector3();
  const P = positionWorld.sub(uniform(centre));
  const S = SUN_DIR;
  let light: Node = float(1);
  body.rings.forEach((r, i) => {
    const n = new THREE.Vector3(0, 1, 0).applyQuaternion(ringPlane(body, r));
    const N = vec3(n.x, n.y, n.z);
    const d = dot(S, N);
    // (A sun in the ring's plane gives no shadow worth the name, and no crossing to divide by.)
    const side = select(d.abs().lessThan(0.02), float(0.02), d);
    const tau = dot(P, N).negate().div(side);
    const t = length(P.add(S.mul(tau)))
      .sub(r.inner)
      .div(r.outer - r.inner);
    const over = step(0, tau)
      .mul(step(0, t))
      .mul(step(t, 1))
      .mul(step(0.02, d.abs()));
    const { thick } = ringLook(body, r, i, t.clamp(0, 1));
    light = light.mul(float(1).sub(over.mul(thick).mul(DARKEST)));
  });
  return { light, centre };
}
