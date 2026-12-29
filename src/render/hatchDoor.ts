/**
 * A hatch's door: a round plate on a hinge, with a hand wheel that turns and latches round its rim that draw in
 * before it swings. One mesh each, so what moves on it moves in its shader. In its own axes: the plate in XY about
 * the origin, the hinge along Y at +X, Z through the way it closes.
 */
import * as THREE from "three/webgpu";
import {
  attribute,
  cos,
  float,
  normalize,
  positionLocal,
  sin,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { Bag, C, rod, TAU, type Geo } from "./bag";
import { afloatMaterial } from "./interiors";

/** How far the wheel turns, and how far the latches draw in, m. */
const TURN = (TAU * 5) / 12; // (not a third: three spokes would look unmoved)
const DRAW = 0.035;
/** What moves: nothing, the wheel, or a latch. */
const FIXED = 0;
const WHEEL = 1;
const LATCH = 2;

const turned = uniform(0).onObjectUpdate(
  ({ object }) => ((object?.userData.latch as number | undefined) ?? 0) * TURN,
);
const drawn = uniform(0).onObjectUpdate(
  ({ object }) => ((object?.userData.latch as number | undefined) ?? 0) * DRAW,
);
let material: THREE.Material | null = null;
function doorMaterial() {
  if (material) return material;
  const m = afloatMaterial() as THREE.MeshBasicNodeMaterial;
  const p = positionLocal;
  const part = attribute("part", "float");
  const c = cos(turned);
  const s = sin(turned);
  const round = vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)));
  // (a latch is never at the middle, so it has a way out from it)
  const inward = p.xy.sub(normalize(p.xy.add(vec2(1e-5, 0))).mul(drawn));
  const xy = part
    .greaterThan(float(1.5))
    .select(inward, part.greaterThan(float(0.5)).select(round, p.xy));
  m.positionNode = vec3(xy, p.z);
  return (material = m);
}

function marked(bag: Bag, part: number): Geo {
  const { geometry } = bag.mesh(doorMaterial());
  const n = geometry.getAttribute("position").count;
  geometry.setAttribute(
    "part",
    new THREE.BufferAttribute(new Float32Array(n).fill(part), 1),
  );
  return geometry;
}

/** The plate and hinge; the ring is in the colour of where it leads. */
function plate(r: number, color: number) {
  const bag = new Bag();
  bag.add(C.pad, new THREE.CylinderGeometry(r, r, 0.035, 36).rotateX(TAU / 4));
  bag.add(
    C.trim,
    new THREE.CylinderGeometry(r - 0.035, r - 0.035, 0.05, 36).rotateX(TAU / 4),
  );
  bag.add(
    C.pad,
    new THREE.CylinderGeometry(r - 0.06, r - 0.05, 0.062, 12).rotateX(TAU / 4),
  );
  for (const s of [-1, 1]) {
    const face = (g: Geo) => (s < 0 ? g.rotateY(TAU / 2) : g);
    bag.add(
      color,
      face(
        new THREE.RingGeometry(r * 0.6, r * 0.72, 12).translate(0, 0, 0.033),
      ),
    );
    for (let i = 0; i < 12; i++) {
      const a = ((i + 0.5) / 12) * TAU;
      bag.add(
        C.dark,
        new THREE.CylinderGeometry(0.008, 0.008, 0.01, 6)
          .rotateX(TAU / 4)
          .translate(
            (r - 0.085) * Math.cos(a),
            (r - 0.085) * Math.sin(a),
            s * 0.034,
          ),
      );
    }
    // The handle at the free edge, to pull it by.
    const x = 0.07 - r;
    bag.add(
      C.rail,
      rod([x, -0.1, s * 0.06], [x, 0.1, s * 0.06], 0.014),
      rod([x, -0.1, s * 0.02], [x, -0.1, s * 0.06], 0.011),
      rod([x, 0.1, s * 0.02], [x, 0.1, s * 0.06], 0.011),
    );
  }
  // The hinge: a pin, its knuckles, and a strap across to each.
  bag.add(C.dark, rod([r + 0.02, -0.16, 0], [r + 0.02, 0.16, 0], 0.012));
  for (const y of [-0.11, 0.11]) {
    bag.add(
      C.trim,
      rod([r + 0.02, y - 0.035, 0], [r + 0.02, y + 0.035, 0], 0.024),
    );
    for (const s of [-1, 1])
      bag.add(
        C.trim,
        new THREE.BoxGeometry(0.14, 0.04, 0.012).translate(
          r - 0.05,
          y,
          s * 0.034,
        ),
      );
  }
  return marked(bag, FIXED);
}
/** A spoked wheel on each face. */
function wheel(r: number) {
  const bag = new Bag();
  const R = Math.min(0.13, r * 0.34);
  for (const s of [-1, 1]) {
    bag.add(
      C.rail,
      new THREE.TorusGeometry(R, 0.014, 6, 18).translate(0, 0, s * 0.068),
    );
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + TAU / 4;
      bag.add(
        C.trim,
        rod(
          [0, 0, s * 0.06],
          [R * Math.cos(a), R * Math.sin(a), s * 0.068],
          0.009,
        ),
      );
    }
    bag.add(
      C.dark,
      new THREE.CylinderGeometry(0.03, 0.038, 0.035, 8)
        .rotateX((s * TAU) / 4)
        .translate(0, 0, s * 0.048),
    );
  }
  return marked(bag, WHEEL);
}
/** Six latches, each with the rod that draws it, on both faces. */
function latches(r: number) {
  const bag = new Bag();
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + TAU / 12;
    for (const s of [-1, 1]) {
      bag.add(
        C.dark,
        new THREE.BoxGeometry(0.06, 0.034, 0.018)
          .translate(r - 0.015, 0, s * 0.038)
          .rotateZ(a),
      );
      bag.add(
        C.trim,
        new THREE.BoxGeometry(r * 0.42, 0.01, 0.008)
          .translate(r * 0.66, 0, s * 0.036)
          .rotateZ(a),
      );
    }
  }
  return marked(bag, LATCH);
}

export function buildDoor(r: number, color: number = C.trim): THREE.Mesh {
  const geos = [plate(r, color), wheel(r), latches(r)];
  const g = mergeGeometries(geos);
  for (const x of geos) x.dispose();
  return new THREE.Mesh(g, doorMaterial());
}
