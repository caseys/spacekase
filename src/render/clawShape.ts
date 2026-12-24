import * as THREE from "three/webgpu";
import type { PartDef } from "../vessel/catalog";
import { endFace } from "./endCaps";
import { PALM } from "../vessel/pointSize";
import { setPoser } from "./models";
import { disc, hoop, wall, type Bag, type Mats } from "./partshapes";

const paint = (color: number, roughness: number, metalness: number) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });
/** The pivots' orange, and the rubber of the palm and pads: shared by every grabber. */
let MATS: Record<"pivot" | "rubber" | "on", THREE.Material> | null = null;
const own = () =>
  (MATS ??= {
    pivot: paint(0xd8602c, 0.45, 0.3),
    rubber: paint(0x17181a, 0.95, 0),
    on: new THREE.MeshBasicMaterial({ color: 0x59d2ff }),
  });

/** The fingers' pivots, how far out and up, and the lengths of their two arms and pad, in parts of the radius. */
const OUT = 0.8;
const UP = 0.26;
const L1 = 0.55;
const L2 = 0.68;
const PAD = 0.22;
/**
 * The fingers at each step of the claw's pose (0 shut, 1 open): the two arms and the pad, each as an angle from straight
 * up, leaning out (degrees). Shut, they fold into a blunt nose. At 0.4 their pads lie on the side of a tank as wide as the
 * claw, at 0.55 on a flat face; on the way from open they swing low, under what the palm has touched.
 */
const KEYS = [
  [0, 15, -75, -100],
  [0.4, 63, -72.5, -106],
  [0.55, 67, -79, -90],
  [0.75, 105, -50, -60],
  [0.88, 122, 0, 10],
  [1, 100, 45, 70],
];
function angles(v: number) {
  const k = Math.max(
    1,
    KEYS.findIndex((x) => x[0] >= v),
  );
  const [v0, ...a] = KEYS[k - 1];
  const [v1, ...b] = KEYS[k];
  const t = (v - v0) / (v1 - v0);
  return a.map((x, i) => ((x + (b[i] - x) * t) * Math.PI) / 180);
}

/** The ring it stands on, the collar, and the sleeve the palm's piston runs in. */
export function claw(d: PartDef, m: Mats, bag: Bag) {
  const R = d.rTop;
  bag.add(m.white, wall(R, R, 0, 0.17 * R));
  bag.add(m.accent, hoop(R * 1.006, 0.06 * R, 0.11 * R));
  bag.add(m.cap, endFace(disc(R * 0.99, 0).rotateX(Math.PI), "plate"));
  bag.add(m.metal, wall(R, 0.92 * R, 0.17 * R, 0.23 * R));
  bag.add(m.dark, disc(R * 0.92, 0).translate(0, 0.23 * R, 0));
  bag.add(m.metal, wall(0.6 * R, 0.5 * R, 0.23 * R, 0.34 * R));
  bag.add(m.dark, hoop(0.505 * R, 0.3 * R, 0.345 * R));
  bag.add(m.cap, disc(0.49 * R, 0).translate(0, 0.34 * R, 0));
  // The clevis each finger turns in.
  for (let i = 0; i < 4; i++)
    for (const z of [-0.15, 0.15])
      bag.add(
        m.metal,
        new THREE.BoxGeometry(0.14 * R, 0.12 * R, 0.05 * R)
          .translate(OUT * R, 0.27 * R, z * R)
          .rotateY((i + 0.5) * (Math.PI / 2)),
      );
}

/** A bar from y = 0 up to len, w wide across the finger at its foot and `end` at its head, t thick. */
function bar(len: number, w: number, end: number, t: number) {
  const g = new THREE.BoxGeometry(t, len, 1).translate(0, len / 2, 0);
  const at = g.getAttribute("position");
  for (let i = 0; i < at.count; i++)
    at.setZ(i, at.getZ(i) * (at.getY(i) > len / 2 ? end : w));
  g.computeVertexNormals();
  return g;
}

/** What moves: the palm on its piston, and four two-part fingers, each with its ram. */
export function clawMoves(g: THREE.Group, d: PartDef, m: Mats) {
  const R = d.rTop;
  const { pivot, rubber, on } = own();
  const mesh = (
    to: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
  ) => {
    const o = new THREE.Mesh(geo, mat);
    o.castShadow = o.receiveShadow = true;
    o.name = "slides"; // (named, or it is merged with the rest and can't move: merge.ts)
    to.add(o);
    return o;
  };
  const pin = (to: THREE.Object3D, r: number, w: number) =>
    mesh(
      to,
      new THREE.CylinderGeometry(r, r, w, 14).rotateX(Math.PI / 2),
      pivot,
    );

  // The palm: its face is the part's origin of this group.
  const palm = new THREE.Group();
  g.add(palm);
  mesh(palm, wall(0.17 * R, 0.17 * R, -0.36 * R, -0.09 * R), m.metal);
  mesh(palm, wall(0.3 * R, 0.4 * R, -0.13 * R, -0.07 * R), m.metal);
  mesh(palm, wall(0.4 * R, 0.38 * R, -0.07 * R, -0.008 * R), rubber);
  mesh(palm, disc(0.38 * R, 0).translate(0, -0.008 * R, 0), rubber);
  for (const r of [0.2, 0.1]) mesh(palm, hoop(r * R, -0.01 * R, 0), m.dark);
  // The electromagnet: its winding set in the palm, and a ring that is lit while it is on.
  for (const r of [0.33, 0.31, 0.29])
    mesh(palm, hoop(r * R, -0.012 * R, 0.002 * R), m.copper);
  const lit = mesh(palm, hoop(0.405 * R, -0.05 * R, -0.03 * R), on);
  lit.castShadow = false;
  lit.visible = false;

  const fingers = [0, 1, 2, 3].map((i) => {
    const round = new THREE.Group();
    round.rotation.y = (i + 0.5) * (Math.PI / 2);
    g.add(round);
    const arm = new THREE.Group();
    arm.position.set(OUT * R, UP * R, 0);
    round.add(arm);
    pin(arm, 0.065 * R, 0.27 * R);
    for (const z of [-0.085, 0.085]) {
      mesh(
        arm,
        bar(L1 * R, 0.055 * R, 0.055 * R, 0.09 * R).translate(0, 0, z * R),
        m.white,
      );
    }
    mesh(
      arm,
      new THREE.BoxGeometry(0.05 * R, 0.07 * R, 0.14 * R).translate(
        0,
        0.5 * L1 * R,
        0,
      ),
      m.dark,
    );
    const fore = new THREE.Group();
    fore.position.y = L1 * R;
    arm.add(fore);
    pin(fore, 0.07 * R, 0.29 * R);
    mesh(fore, bar(L2 * R, 0.62 * R, 0.2 * R, 0.085 * R), m.steel);
    mesh(
      fore,
      bar(0.55 * L2 * R, 0.38 * R, 0.17 * R, 0.02 * R).translate(
        0.05 * R,
        0.22 * L2 * R,
        0,
      ),
      m.white,
    );
    const tip = new THREE.Group();
    tip.position.y = L2 * R;
    fore.add(tip);
    pin(tip, 0.04 * R, 0.22 * R);
    mesh(tip, bar(PAD * R, 0.2 * R, 0.12 * R, 0.09 * R), rubber);
    // The ram, from the collar to the first arm: barrel and rod.
    const barrel = mesh(
      round,
      new THREE.CylinderGeometry(0.04 * R, 0.04 * R, 1, 10).translate(
        0,
        0.5,
        0,
      ),
      m.dark,
    );
    const rod = mesh(
      round,
      new THREE.CylinderGeometry(0.022 * R, 0.022 * R, 1, 8).translate(
        0,
        0.5,
        0,
      ),
      m.metal,
    );
    return { round, arm, fore, tip, barrel, rod };
  });

  const from = new THREE.Vector2(0.62 * R, 0.27 * R);
  const pose = (v: number) => {
    const [a, b, p] = angles(v);
    // Shut, the palm is drawn in under the fingers.
    palm.position.y = R * (PALM - 0.15 * (1 - Math.min(1, v / 0.4)));
    for (const f of fingers) {
      f.arm.rotation.z = -a;
      f.fore.rotation.z = a - b;
      f.tip.rotation.z = b - p;
      const to = new THREE.Vector2(
        OUT * R + Math.sin(a) * L1 * R * 0.45,
        UP * R + Math.cos(a) * L1 * R * 0.45,
      ).sub(from);
      const long = to.length();
      const lean = -Math.atan2(to.x, to.y);
      f.barrel.position.set(from.x, from.y, 0);
      f.rod.position.set(from.x, from.y, 0);
      f.barrel.rotation.z = f.rod.rotation.z = lean;
      f.barrel.scale.y = Math.min(long, 0.2 * R);
      f.rod.scale.y = long;
      // Open, they give way: the palm is what touches (render/hulls.ts).
      f.round.userData.soft = v > 0.05;
    }
  };
  pose(0);
  setPoser(g, {
    deploy: pose,
    magnet: (v) => {
      lit.visible = v > 0;
    },
  });
}
