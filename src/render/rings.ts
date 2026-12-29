import * as THREE from "three/webgpu";
import {
  atan,
  cameraPosition,
  clamp,
  color,
  dot,
  float,
  fwidth,
  length,
  max,
  mix,
  normalize,
  positionLocal,
  positionWorld,
  smoothstep,
  sqrt,
  step,
  uniform,
  vec2,
} from "three/tsl";
import { bodyPos, type Body, type Ring } from "../sim/bodies";
import { len, sub, type Vec3 } from "../sim/vec";
import { SUN_DIR } from "./terrain";
import { bandSeed, ringLook, ringPlane, shepherdAt } from "./ringLook";
import { comesLater } from "./ahead";

/** A ring this small on screen (radius over distance) isn't drawn. */
const SPECK = 0.0005;
/** Ring points round the circle: enough to look round from the map, few enough to cost nothing. */
const SEGMENTS = 96;

/**
 * The rings of every world that has them: one flat disc each, in its equator's plane leaned by its tilt, lit from the sun's side
 * (dimmer and see-through-ish from the other), with the world's own shadow cast across them. Drawn with one cheap shader and
 * no shadow maps; a world without rings costs nothing.
 */
export class Rings {
  private readonly all: {
    body: Body;
    outer: number;
    mesh: THREE.Mesh;
    centre: THREE.Vector3;
  }[] = [];
  readonly group = new THREE.Group();

  /** scene: where the rings are drawn; they add themselves to it. */
  constructor(
    bodies: readonly Body[],
    scene: { add(o: THREE.Group): unknown },
  ) {
    scene.add(this.group);
    for (const b of bodies) {
      b.rings?.forEach((r, i) => this.make(b, r, i));
    }
  }

  private make(b: Body, r: Ring, i: number) {
    const geo = new THREE.RingGeometry(r.inner, r.outer, SEGMENTS, 1);
    geo.rotateX(-Math.PI / 2); // lying flat, in the equator
    const centre = new THREE.Vector3();
    const uCentre = uniform(centre);
    const t = sqrt(
      positionLocal.x
        .mul(positionLocal.x)
        .add(positionLocal.z.mul(positionLocal.z)),
    )
      .sub(r.inner)
      .div(r.outer - r.inner);
    const turn = atan(positionLocal.z, positionLocal.x).div(6.28318).add(0.5);
    // Strata a pixel can't tell apart fade out (cheaper, and no shimmer); a phone draws few of them.
    const fine = smoothstep(float(0.5 / 2900), float(0.08 / 2900), fwidth(t));
    const { thick: bands, rgb } = ringLook(b, r, i, t, { turn, fine });
    // Its shepherd moon, a small bright rock in the gap.
    const sh = shepherdAt(bandSeed(r, i));
    const at = r.inner + sh.t * (r.outer - r.inner);
    const a = (sh.turn - 0.5) * 6.28318;
    const rock = r.picture
      ? float(0)
      : float(1).sub(
          smoothstep(
            0.006 * (r.outer - r.inner),
            0.012 * (r.outer - r.inner),
            length(
              positionLocal.xz.sub(vec2(Math.cos(a) * at, Math.sin(a) * at)),
            ),
          ),
        );
    const thick = max(bands, rock.mul(0.95));
    const tint = color(r.color);
    const base = rgb ? rgb.mul(tint) : tint;

    const plane = ringPlane(b, r);
    const n = new THREE.Vector3(0, 1, 0).applyQuaternion(plane);
    const uN = uniform(n);
    const S = SUN_DIR;
    const V = normalize(cameraPosition.sub(positionWorld));
    const facing = dot(uN, S);
    const same = step(0, facing.mul(dot(uN, V)));
    // Loose ice and dust scatter light many times over, so a ring stays bright however low the sun stands over it, and shows
    // by the light that comes through from its other side.
    const lit = sqrt(clamp(facing.abs(), 0, 1));
    const shade = mix(
      float(0.22).add(lit.mul(0.18)),
      float(1.1).add(lit.mul(0.7)),
      same,
    );
    // The world's shadow: a point behind it, as the sun sees it, and within its radius of the line from the sun through its center.
    const P = positionWorld.sub(uCentre);
    const along = dot(P, S);
    const across = sqrt(max(dot(P, P).sub(along.mul(along)), 0));
    const dark = step(along, 0).mul(
      float(1).sub(smoothstep(b.radius * 0.985, b.radius * 1.02, across)),
    );
    const mat = comesLater(
      new THREE.MeshBasicNodeMaterial({
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    mat.colorNode = base.mul(shade).mul(float(1).sub(dark.mul(0.93)));
    mat.opacityNode = thick;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.quaternion.copy(plane);
    mesh.visible = false;
    mesh.renderOrder = 2;
    this.group.add(mesh);
    this.all.push({ body: b, outer: r.outer, mesh, centre });
  }

  /** Those of a world, to have their shaders built (ahead.ts, Early). */
  of(b: Body) {
    return this.all.filter((x) => x.body === b).map((x) => x.mesh);
  }
  /** Each ring where its world is (rel: render space from the world's position), shown when it is more than a speck. */
  update(t: number, camWorld: Vec3, rel: (p: Vec3) => Vec3) {
    for (const x of this.all) {
      const at = bodyPos(x.body, t);
      x.mesh.visible = x.outer / Math.max(1, len(sub(camWorld, at))) > SPECK;
      if (!x.mesh.visible) continue;
      const p = rel(at);
      x.mesh.position.set(p[0], p[1], p[2]);
      x.centre.set(p[0], p[1], p[2]);
    }
  }
}
