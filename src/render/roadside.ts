import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  attribute,
  cameraProjectionMatrix,
  color,
  cross,
  dot,
  normalize,
  positionGeometry,
  smoothstep,
  varying,
  vec3,
} from "three/tsl";
import { dotsHigh } from "./groundNoise";
import type { ScatterPool } from "./gpuScatter";
import type { PoolMaker } from "./scatterMesh";
import { SUN_DIR } from "./terrain";
import { UP } from "./windPush";

/**
 * What stands beside the roads of Tellus: street lamps, and power poles with their wires. Only for whoever is close by: from
 * further off they are neither drawn nor missed. Where each stands: `beside` in terrain/roads.ts; the light a lamp throws on
 * the road is painted with the road itself (terrain.ts).
 */
type Node = any;

/** m to where the last of them is drawn, and of the wires. */
export const ROADSIDE = { lamp: 350, pole: 350, lampPole: 350, wire: 260 };
/** m high (terrain/roads.ts makes each as big as that): the shapes here are in metres. */
const TALL = 9;

/** Where the lamp hangs, of those that have one: toward the road and up, in heights of the whole. */
export const HEADS: Record<string, [out: number, up: number] | undefined> = {
  lamp: [2.8 / TALL, 8.9 / TALL],
  lampPole: [2.2 / TALL, 7.4 / TALL],
};

/** 1 at night, when the lamps are lit. */
export const lampsLit = (): Node => smoothstep(0.06, -0.04, dot(SUN_DIR, UP));

const WOOD = 0x6b6053;
const STEEL = 0x8b9196;
const DARK = 0x3b4045;
const CLAY = 0xb9c4c0;
const BULB = 0xffd9a0;

/** Pieces in metres, x toward the road, z along it, as one shape a metre high. */
class Pieces {
  private all: THREE.BufferGeometry[] = [];
  add(g: THREE.BufferGeometry, tint: number, glow = 0) {
    const n = g.attributes.position.count;
    const c = new THREE.Color(tint);
    const [col, lit] = [new Float32Array(n * 3), new Float32Array(n)];
    for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    g.setAttribute("glow", new THREE.BufferAttribute(lit.fill(glow), 1));
    g.deleteAttribute("uv");
    this.all.push(g);
    return this;
  }
  box(w: number, h: number, d: number, at: number[], tint: number, glow = 0) {
    const g = new THREE.BoxGeometry(w, h, d);
    return this.add(g.translate(at[0], at[1], at[2]), tint, glow);
  }
  /** A round bar from a to b, r0 thick there and r1 here. */
  bar(a: number[], b: number[], r0: number, r1: number, tint: number, n = 6) {
    const [p, q] = [new THREE.Vector3(...a), new THREE.Vector3(...b)];
    const way = q.clone().sub(p);
    const g = new THREE.CylinderGeometry(r1, r0, way.length(), n, 1);
    g.applyQuaternion(
      new THREE.Quaternion().setFromUnitVectors(
        new THREE.Vector3(0, 1, 0),
        way.normalize(),
      ),
    );
    const mid = p.add(q).multiplyScalar(0.5);
    return this.add(g.translate(mid.x, mid.y, mid.z), tint);
  }
  /** A lamp's head at the end of its arm. */
  head(x: number, y: number) {
    return this.box(0.75, 0.13, 0.3, [x, y, 0], DARK).box(
      0.52,
      0.05,
      0.22,
      [x + 0.06, y - 0.08, 0],
      BULB,
      1,
    );
  }
  done() {
    const g = mergeGeometries(this.all);
    return g.scale(1 / TALL, 1 / TALL, 1 / TALL);
  }
}

const lampShape = () =>
  new Pieces()
    .bar([0, -0.6, 0], [0, 0.5, 0], 0.17, 0.17, DARK, 8)
    .bar([0, 0.5, 0], [0, 8.2, 0], 0.11, 0.07, STEEL, 8)
    .bar([0, 8.15, 0], [0.8, 8.8, 0], 0.06, 0.05, STEEL)
    .bar([0.78, 8.79, 0], [2.5, 9, 0], 0.05, 0.045, STEEL)
    .head(2.75, 9)
    .done();
function poleShape(lamp: boolean) {
  const p = new Pieces()
    .bar([0, -0.8, 0], [0, 9, 0], 0.17, 0.12, WOOD, 7)
    .box(2.3, 0.13, 0.11, [0, 8.45, 0.12], WOOD)
    .bar([-0.7, 8.4, 0.12], [0, 7.8, 0.12], 0.025, 0.025, STEEL, 4)
    .bar([0.7, 8.4, 0.12], [0, 7.8, 0.12], 0.025, 0.025, STEEL, 4);
  for (const x of [-1, 0.55, 1])
    p.bar([x, 8.5, 0.12], [x, 8.72, 0.12], 0.055, 0.035, CLAY, 6);
  if (lamp)
    p.bar([0, 6.9, 0], [1.9, 7.5, 0], 0.045, 0.04, STEEL)
      .head(2.15, 7.5)
      .bar([-0.42, 6.6, 0], [-0.42, 7.5, 0], 0.26, 0.26, STEEL, 9);
  return p.done();
}

const STEPS = 8;
/** Three wires from z 0 to 1, hanging through by 1: strips with no width yet. */
function wireShape() {
  const pos: number[] = [];
  const side: number[] = [];
  const put = (x: number, i: number, s: number) => {
    const z = i / STEPS;
    pos.push(x, -4 * z * (1 - z), z);
    side.push(s);
  };
  for (const x of [-1, 0.55, 1])
    for (let i = 0; i < STEPS; i++) {
      put(x, i, -1);
      put(x, i, 1);
      put(x, i + 1, -1);
      put(x, i + 1, -1);
      put(x, i, 1);
      put(x, i + 1, 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("side", new THREE.Float32BufferAttribute(side, 1));
  return g;
}
/** m from the middle of a wire to its edge. */
const THIN = 0.008;

/** m from the eye to where a wire is gone, and to where it is whole again: right before the eye it would be a black bar. */
const NEAR = [1, 3.5];

/** Wires are never much thinner than a pixel, or they'd be dotted; toward the end of their range they come apart and are gone. */
function wires(pool: ScatterPool) {
  // (Not see-through: the sky is drawn over whatever has no depth.)
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  mat.alphaHash = true;
  const q = positionGeometry;
  const here = pool.transform(q);
  const rel = here.sub(pool.eye);
  const far = rel.length();
  const px = far
    .mul(2)
    .div((cameraProjectionMatrix as Node).element(1).y.mul(dotsHigh()));
  const half = px.mul(0.42).max(THIN);
  const on = pool.transform(q.add(vec3(0, q.z.mul(8).sub(4).mul(0.01), 0.01)));
  pool.bind(mat, q, (p: Node) =>
    p.add(
      normalize(cross(on.sub(here), rel)).mul(
        half.mul(attribute("side", "float")),
      ),
    ),
  );
  const range = pool.spec.range;
  mat.colorNode = color(0x15171a);
  // (how near is asked at each pixel: a wire that goes by the eye has its ends far off)
  mat.opacityNode = varying(smoothstep(range, range * 0.35, far)).mul(
    smoothstep(NEAR[0], NEAR[1], (varying(rel) as Node).length()),
  );
}

export function roadsidePools(make: PoolMaker): Record<string, ScatterPool> {
  const out: Record<string, ScatterPool> = {};
  for (const [kind, shape] of [
    ["lamp", lampShape()],
    ["pole", poleShape(false)],
    ["lampPole", poleShape(true)],
  ] as const) {
    const p = make.pool(kind, [shape], true);
    const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.8 });
    mat.emissiveNode = color(0xffc27a)
      .mul(varying(attribute("glow", "float")))
      .mul(varying(lampsLit()))
      .mul(5);
    make.finish(p, mat, null, 0.06);
    out[kind] = p;
  }
  out.wire = make.pool("wire", [wireShape()], false);
  wires(out.wire);
  return out;
}
