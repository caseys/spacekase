import * as THREE from "three/webgpu";
import { atWorld, fixedToWorld } from "../sim/axis";
import { BODIES, spin } from "../sim/bodies";
import { add, cross, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { groundHeight } from "../terrain/height";
import { setTurn } from "./turn";
import { comesLater } from "./ahead";

/** From afar its radius is at least this much of the way to it: about 20 pixels on a screen of 1080 lines. */
const SEEN = 0.02;
/** It is laid out again this much larger than it has to be, so not again until the eye has gone a good part of the way. */
const STEP = 1.25;
/** But never wanted larger than this much of the world's radius. */
const WIDEST = 0.1;
/** The line's width, of the ring's radius. */
const WIDTH = 0.12;
const SIDES = 64;
/** Over the ground, m; and for what it is larger than up close, as a share of that: the ground is drawn coarser from afar. */
const LIFT = 0.4;
const LIFT_FAR = 0.1;
/** On a model of a world it is this much out from the middle, of the radius: just over the ball. */
const OVER = 1.001;

/**
 * A ring that lies on the ground round where the ship is to land. Its points are worked out only for another place, or once the
 * eye is much nearer or further; each frame it is only put where the world has turned to.
 */
export class GroundMark {
  readonly mesh: THREE.Mesh;
  private readonly pos = new THREE.BufferAttribute(
    new Float32Array((SIDES + 1) * 6),
    3,
  );
  private body = -1;
  private at: Vec3 = [0, 0, 0];
  /** Its middle on the ground, planet-fixed, m; and its radius. */
  private mid: Vec3 = [0, 0, 0];
  private radius = 0;

  constructor(color: string) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", this.pos);
    geo.setIndex(
      Array.from({ length: SIDES }, (_, i) => {
        const k = i * 2;
        return [k, k + 1, k + 2, k + 2, k + 1, k + 3];
      }).flat(),
    );
    this.mesh = new THREE.Mesh(
      geo,
      comesLater(
        new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }),
      ),
    );
    this.mesh.visible = false;
  }

  hide() {
    this.mesh.visible = false;
  }
  /**
   * at: the place, planet-fixed and unit length. least: the ring's radius close by, m. eye: from the world's middle, along the
   * render axes; middle: the world's middle, in render space.
   */
  show(
    body: number,
    at: Vec3,
    least: number,
    t: number,
    eye: Vec3,
    middle: Vec3,
  ) {
    const B = BODIES[body];
    const [x, y, z] = this.at;
    const same =
      body === this.body && x === at[0] && y === at[1] && z === at[2];
    if (!same) {
      this.body = body;
      this.at = at;
      this.mid = scale(at, B.radius + groundHeight(body, at, B.radius));
    }
    const want = Math.min(
      SEEN * len(sub(eye, atWorld(B, t, this.mid))),
      WIDEST * B.radius,
    );
    if (
      !same ||
      want > this.radius ||
      (this.radius > least && want < this.radius / STEP ** 2)
    )
      this.lay(want > least ? want * STEP : least, least);
    const a = spin(B, t);
    this.mesh.position.set(...add(middle, fixedToWorld(B, this.mid, a)));
    setTurn(this.mesh, B, a);
    this.mesh.visible = true;
  }
  /**
   * On a model of the world, a smooth ball r across from its middle mid, turned as turn says. at: as in show; radius: the
   * ring's own, in the units of mid and r; eye: how far off it is looked at, in them too.
   */
  onBall(
    at: Vec3,
    mid: THREE.Vector3,
    r: number,
    turn: THREE.Quaternion,
    least: number,
    eye: number,
  ) {
    this.round(at, Math.max(SEEN * eye, least) / r, (d) => scale(d, OVER));
    this.mesh.position.copy(mid);
    this.mesh.scale.setScalar(r);
    this.mesh.quaternion.copy(turn);
    this.mesh.visible = true;
  }
  private lay(radius: number, least: number) {
    this.radius = radius;
    const { body, mid } = this;
    const R = BODIES[body].radius;
    const lift = LIFT + LIFT_FAR * (radius - least);
    this.round(this.at, radius / R, (d) =>
      sub(scale(d, R + groundHeight(body, d, R) + lift), mid),
    );
  }
  /** Its points round at; out: its radius, of the world's; put: where the point of the ground in the way d goes. */
  private round(at: Vec3, out: number, put: (d: Vec3) => Vec3) {
    const e = norm(cross(Math.abs(at[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], at));
    const n = cross(at, e);
    for (let i = 0; i < SIDES; i++) {
      const a = (i / SIDES) * 2 * Math.PI;
      const way = add(scale(e, Math.cos(a)), scale(n, Math.sin(a)));
      [out * (1 - WIDTH), out].forEach((m, k) => {
        const p = put(norm(add(at, scale(way, m))));
        this.pos.setXYZ(i * 2 + k, ...p);
        if (!i) this.pos.setXYZ(SIDES * 2 + k, ...p); // (closed)
      });
    }
    this.pos.needsUpdate = true;
    this.mesh.geometry.computeBoundingSphere();
  }
}
