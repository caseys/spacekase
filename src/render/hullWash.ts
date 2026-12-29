import * as THREE from "three";
import {
  Fn,
  If,
  clamp,
  dot,
  exp,
  float,
  length,
  max,
  mix,
  positionWorld,
  sin,
  smoothstep,
  time,
  uniform,
  vec2,
  vec4,
} from "three/tsl";
import { surfaceVelocity, type Body } from "../sim/bodies";
import type { Vec3 } from "../sim/vec";
import { foamLace, vnoise } from "./shore";

// Typed loosely, as in shore.ts.
type Node = any;

/**
 * Water churned where something floats in it: torn foam along the hull and small ripples running out, more of both the faster
 * it moves through the water, with the foam trailing behind. A few lines in the water shader that the far and the near sea
 * share, like the beach, so every quality level has it; pixels away from the hull skip it.
 */
export const wash = () => ({
  /** How it moves through the water (scene axes, m/s); w: 0 out of the water, else 0.35..1 by how much it stirs. */
  way: uniform(new THREE.Vector4()),
  /** The water's own flat axes there, and how far the thing has moved over it, so that the foam stays with the water. */
  ex: uniform(new THREE.Vector3(1, 0, 0)),
  ez: uniform(new THREE.Vector3(0, 0, 1)),
  gone: uniform(new THREE.Vector2()),
});
type Wash = ReturnType<typeof wash>;
interface Hull extends Wash {
  a: Node;
  b: Node;
  r: Node;
}

/** xyz: what to add to the water's normal (scene axes); w: foam 0..1. fw: metres per pixel. */
export function hullWash(hulls: Hull[], fw: Node): Node {
  return Fn(() => {
    const o = vec4(0).toVar();
    for (const c of hulls)
      If(c.way.w.greaterThan(0), () => {
        const u = c.b.sub(c.a);
        const w0 = positionWorld.sub(c.a);
        const s = clamp(dot(w0, u).div(max(dot(u, u), 1e-4)), 0, 1);
        const off = w0.sub(u.mul(s)).toVar();
        const far = length(off).toVar();
        const gap = far.sub(c.r).toVar();
        const broad = c.r.mul(0.45).clamp(0.25, 1.6);
        If(gap.lessThan(broad.mul(9)), () => {
          const stir = c.way.w;
          const out = off.div(max(far, 0.01));
          const astern = max(dot(out, c.way.xyz).negate(), 0).min(6);
          const width = broad
            .mul(stir.mul(1.8).add(1))
            .mul(astern.mul(0.7).add(1));
          const q = vec2(dot(w0, c.ex), dot(w0, c.ez)).add(c.gone).toVar();
          const n = vnoise(q, 0.8, fw, vec2(time.mul(0.23), time.mul(-0.17)));
          const ragged = gap.add(n.r.sub(0.5).mul(width).mul(1.6));
          // Thin nearly everywhere, so that it tears into strands; close to solid only right against the hull.
          const near = float(1).sub(smoothstep(0, width, ragged));
          const cover = near
            .mul(near.mul(0.45).add(0.3))
            .mul(mix(float(0.8), float(1.2), stir))
            .mul(n.b.mul(0.7).add(0.65));
          const k = float(4.2).div(broad.add(0.6));
          const ring = sin(
            gap
              .mul(k)
              .sub(time.mul(k.mul(9.81).sqrt()))
              .add(n.g.mul(5)),
          );
          const ripple = ring
            .mul(exp(max(gap, 0).div(broad.mul(-2.6))))
            .mul(stir.mul(0.5))
            .mul(float(1).sub(smoothstep(0.15, 0.6, fw)));
          const flat = c.ex.mul(dot(out, c.ex)).add(c.ez.mul(dot(out, c.ez)));
          const chop = c.ex
            .mul(n.b.sub(0.5))
            .add(c.ez.mul(n.a.sub(0.5)))
            .mul(cover);
          o.assign(
            vec4(
              o.xyz.add(flat.mul(ripple)).add(chop.mul(1.2)),
              max(o.w, foamLace(q.mul(1.7), cover, fw.mul(1.7))),
            ),
          );
        });
      });
    return o;
  })();
}

/** Follows one thing over the water, frame by frame. */
export class Wake {
  private last?: THREE.Vector3;
  private t = 0;
  private body = -1;
  private v = new THREE.Vector3();
  private p = new THREE.Vector3();
  private up = new THREE.Vector3();
  constructor(private c: Hull) {}

  /** centre: the world's, in the scene; t: sim seconds. */
  frame(on: boolean, body: Body, centre: Vec3, t: number) {
    const { c, p, up, v } = this;
    const low = (q: THREE.Vector3) =>
      p
        .copy(q)
        .sub(up.set(...centre))
        .length() - body.radius;
    const ha = low(c.b.value);
    const hb = low(c.a.value); // (p is now a's place from the world's centre)
    const r = c.r.value;
    const dt = t - this.t;
    const moved =
      this.last && this.body === body.id && dt > 0
        ? new THREE.Vector3()
            .copy(p)
            .sub(this.last)
            .addScaledVector(
              new THREE.Vector3(...surfaceVelocity(body, p.toArray())),
              -dt,
            )
        : undefined;
    this.last = p.clone();
    this.t = t;
    this.body = body.id;
    const inIt =
      on && body.ocean && Math.min(ha, hb) - r < 1 && Math.max(ha, hb) + r > -1;
    if (!inIt) return void (c.way.value.w = 0);
    up.copy(p).normalize();
    const ex = c.ex.value;
    ex.set(0, 1, 0);
    if (Math.abs(up.y) > 0.9) ex.set(1, 0, 0);
    ex.cross(up).normalize();
    c.ez.value.crossVectors(ex, up);
    if (moved && moved.length() < 50) {
      c.gone.value.x += moved.dot(ex);
      c.gone.value.y += moved.dot(c.ez.value);
      v.lerp(moved.divideScalar(dt), Math.min(1, dt * 2));
    }
    const stir = Math.min(1, 0.35 + v.length() * 0.22);
    c.way.value.set(v.x, v.y, v.z, stir);
  }
}
