import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  BENDS,
  TURNS,
  jointIn,
  type HingeSet,
  type PistonSet,
} from "../modules/joints";
import type { PartDef } from "../vessel/catalog";
import { endFace } from "./endCaps";
import { setPoser } from "./models";

type Mats = Record<
  "dark" | "metal" | "accent" | "white" | "cap",
  THREE.Material
>;

const mesh = (mat: THREE.Material, ...g: THREE.BufferGeometry[]) => {
  const o = new THREE.Mesh(g.length > 1 ? mergeGeometries(g) : g[0], mat);
  o.castShadow = o.receiveShadow = true;
  return o;
};
const tube = (r0: number, r1: number, h: number, y: number) =>
  new THREE.CylinderGeometry(r1, r0, h, 48).translate(0, y + h / 2, 0);
/** A drum lying across, its middle at x. */
const drum = (r: number, w: number, x: number) =>
  new THREE.CylinderGeometry(r, r, w, 40)
    .rotateZ(Math.PI / 2)
    .translate(x, 0, 0);
/** A plate standing across the axis at x, round at the axis and as wide as `foot` where it ends, `down` below it. */
function cheek(r: number, foot: number, down: number, w: number, x: number) {
  const s = new THREE.Shape();
  s.moveTo(-foot, -down);
  s.lineTo(foot, -down);
  s.lineTo(r, 0);
  s.absarc(0, 0, r, 0, Math.PI, false);
  s.lineTo(-foot, -down);
  const g = new THREE.ExtrudeGeometry(s, {
    depth: w,
    bevelEnabled: false,
    curveSegments: 28,
  });
  // (Drawn in Z and Y, as thick as w along X.)
  return g.rotateY(Math.PI / 2).translate(x - w / 2, 0, 0);
}

/** The end of a joint, a clamp face in the dark ring that ends at y. up: which way it looks. */
const ends = (m: Mats, R: number, y: number, up: 1 | -1) =>
  mesh(
    m.cap,
    endFace(
      new THREE.CircleGeometry(R * 0.95, 48)
        .rotateX((-up * Math.PI) / 2)
        .translate(0, y + up * 0.002, 0),
      "deck",
    ),
  );

/** An elbow: a foot with two cheeks, and between them the arm that turns, with a motor on either side. */
function hinge(g: THREE.Group, d: PartDef, m: Mats) {
  const set = d.modules!.hinge as HingeSet;
  const R = d.rBot;
  const P = set.pivot;
  const lip = 0.09 * R;
  const neck = P * 0.42;
  /** One half, seen from the axis: a flange at the far end, and a cone toward it. */
  const half = (up: 1 | -1) => {
    const cone = tube(R * 0.97, R * 0.7, neck - lip, lip - P);
    const ring = tube(R, R, lip, -P);
    const band = tube(R * 0.985, R * 0.95, lip * 0.5, lip - P + 0.002);
    for (const x of [cone, ring, band]) if (up > 0) x.rotateX(Math.PI);
    return [
      mesh(m.white, cone),
      mesh(m.dark, ring),
      mesh(m.accent, band),
      ends(m, R, up * P, up),
    ];
  };
  const foot = new THREE.Group();
  foot.position.y = P;
  const down = P - neck + 0.02 * R;
  foot.add(
    ...half(-1),
    mesh(
      m.metal,
      ...[-1, 1].map((s) =>
        cheek(R * 0.27, R * 0.42, down, R * 0.13, s * R * 0.43),
      ),
    ),
    mesh(m.dark, ...[-1, 1].map((s) => drum(R * 0.2, R * 0.14, s * R * 0.565))),
    mesh(
      m.accent,
      ...[-1, 1].map((s) => drum(R * 0.1, R * 0.03, s * R * 0.65)),
    ),
  );
  const arm = new THREE.Group();
  arm.name = "hingeArm";
  arm.position.y = P;
  const tongue = cheek(R * 0.25, R * 0.4, down, R * 0.62, 0);
  tongue.rotateX(Math.PI);
  arm.add(
    ...half(1),
    mesh(m.metal, tongue),
    mesh(m.dark, drum(R * 0.15, R * 0.74, 0)),
  );
  g.add(foot, arm);
  setPoser(g, {
    bend: (at) => {
      arm.rotation.x = ((at * 2 - 1) * BENDS * Math.PI) / 180;
    },
  });
}

/** A ring of n bolts or blocks, each made at the middle and put r out. */
const round = (n: number, r: number, make: () => THREE.BufferGeometry) =>
  Array.from({ length: n }, (_, i) =>
    make()
      .translate(r, 0, 0)
      .rotateY((i * 2 * Math.PI) / n),
  );

/** Two rings with a bearing between them: the upper one turns, and its marks show how far. */
function turntable(g: THREE.Group, d: PartDef, m: Mats) {
  const R = d.rBot;
  const H = d.h;
  const lip = 0.09 * R;
  const mid = H * 0.52;
  const gap = 0.05 * R;
  const foot = new THREE.Group();
  foot.add(
    mesh(
      m.dark,
      tube(R, R, lip, 0),
      tube(R * 0.84, R * 0.84, gap * 2, mid - gap),
    ),
    mesh(m.white, tube(R * 0.97, R * 0.97, mid - gap - lip, lip)),
    // The motor on its side, and what it drives round.
    mesh(
      m.metal,
      new THREE.BoxGeometry(R * 0.14, mid * 0.62, R * 0.5).translate(
        R * 0.99,
        lip + mid * 0.36,
        0,
      ),
    ),
    mesh(
      m.accent,
      tube(R * 0.985, R * 0.985, lip * 0.5, mid - gap - lip * 0.5),
    ),
    ends(m, R, 0, -1),
  );
  const top = new THREE.Group();
  top.name = "turntableTop";
  const up = mid + gap;
  top.add(
    mesh(m.metal, tube(R * 0.97, R * 0.97, H - lip - up, up)),
    mesh(m.dark, tube(R, R, lip, H - lip)),
    ends(m, R, H, 1),
    mesh(
      m.accent,
      ...round(4, R * 0.965, () =>
        new THREE.BoxGeometry(
          R * 0.06,
          (H - lip - up) * 0.7,
          R * 0.16,
        ).translate(0, (up + H - lip) / 2, 0),
      ),
    ),
  );
  g.add(foot, top);
  setPoser(g, {
    turn: (at) => {
      top.rotation.y = ((at * 2 - 1) * TURNS * Math.PI) / 180;
    },
  });
}

/** A housing with two sleeves inside each other, and the top plate on the inner one. */
function piston(g: THREE.Group, d: PartDef, m: Mats) {
  const { reach } = d.modules!.piston as PistonSet;
  const R = d.rBot;
  const H = d.h;
  const lip = 0.09 * R;
  const cap = 0.2 * R;
  const body = H - cap; // of the housing
  const long = body - lip; // of a sleeve
  const foot = new THREE.Group();
  foot.add(
    mesh(m.dark, tube(R, R, lip, 0), tube(R * 0.9, R * 0.9, lip, body - lip)),
    mesh(m.white, tube(R * 0.86, R * 0.86, body - 2 * lip, lip)),
    mesh(
      m.accent,
      tube(R * 0.875, R * 0.875, lip * 0.6, body - 2.2 * lip),
      tube(R * 0.875, R * 0.875, lip * 0.6, lip * 1.6),
    ),
    mesh(
      m.metal,
      ...round(4, R * 0.87, () =>
        new THREE.CylinderGeometry(
          R * 0.07,
          R * 0.07,
          body * 0.62,
          20,
        ).translate(0, body * 0.47, 0),
      ),
    ),
    ends(m, R, 0, -1),
  );
  const outer = new THREE.Group();
  outer.name = "pistonSleeve";
  outer.add(
    mesh(m.metal, tube(R * 0.66, R * 0.66, long, lip)),
    mesh(m.dark, tube(R * 0.7, R * 0.7, lip * 0.8, lip + long - lip * 0.5)),
  );
  const inner = new THREE.Group();
  inner.name = "pistonRod";
  inner.add(
    mesh(m.metal, tube(R * 0.5, R * 0.5, long, lip)),
    mesh(m.white, tube(R * 0.62, R * 0.96, cap - lip, body)),
    mesh(m.dark, tube(R, R, lip, H - lip)),
    ends(m, R, H, 1),
  );
  g.add(foot, outer, inner);
  setPoser(g, {
    extend: (at) => {
      outer.position.y = (at * reach) / 2;
      inner.position.y = at * reach;
    },
  });
}

const SHAPES: Record<string, (g: THREE.Group, d: PartDef, m: Mats) => void> = {
  hinge,
  turntable,
  piston,
};
/** The model of a joint. False: the part isn't one. */
export function addJoint(g: THREE.Group, d: PartDef, m: Mats) {
  const j = jointIn(d.modules);
  const shape = j && SHAPES[j.module];
  shape?.(g, d, m);
  return !!shape;
}
