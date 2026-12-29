/**
 * Who comes to bring a ship home (app/shots/recovery.ts): the recovery ship, its helicopter, and on land a truck with a
 * crane and a jeep. Seen from a distance and for seconds: no more of them than shows. Noses to +z, standing on y = 0.
 */
import * as THREE from "three/webgpu";
import { mergeStill, roundBox } from "./merge";

type P = [x: number, y: number, z: number];
const M = (color: number, o: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({
    color,
    roughness: 0.55,
    metalness: 0.05,
    ...o,
  });
const lamp = (color: number) => new THREE.MeshBasicMaterial({ color });
const both = { side: THREE.DoubleSide } as const;
const white = M(0xe9ebe8, both);
const orange = M(0xe8641c, both);
const navy = M(0x1d2b3d, both);
const red = M(0x9c2f22, both);
const deckM = M(0x4c5a55, { roughness: 0.9, ...both });
const glass = M(0x10202c, { roughness: 0.12, metalness: 0.3, ...both });
const grey = M(0x8d959b);
const dark = M(0x23272b);
const yellow = M(0xf0b429);
const foam = M(0xffffff, {
  transparent: true,
  opacity: 0.55,
  roughness: 1,
  depthWrite: false,
  ...both,
});
const beacon = lamp(0xffb020);
const warm = lamp(0xfff3d0);
const port = lamp(0xff3528);
const starboard = lamp(0x35ff6a);

function put(
  g: THREE.Object3D,
  geo: THREE.BufferGeometry,
  m: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
) {
  const o = new THREE.Mesh(geo, m);
  o.position.set(x, y, z);
  o.rotation.set(rx, ry, rz);
  o.castShadow = o.receiveShadow = true;
  g.add(o);
  return o;
}
const box = (w: number, h: number, l: number, r = 0.15) =>
  roundBox(w, h, l, 2, Math.min(r, w / 2.2, h / 2.2, l / 2.2));
const cyl = (a: number, b: number, h: number, n = 24) =>
  new THREE.CylinderGeometry(a, b, h, n);
/** Skin through rows of points, all as long. */
function loft(rows: P[][]) {
  const n = rows[0].length;
  const ix: number[] = [];
  for (let j = 0; j + 1 < rows.length; j++)
    for (let i = 0; i + 1 < n; i++) {
      const a = j * n + i;
      const b = a + n;
      ix.push(a, a + 1, b, b, a + 1, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(rows.flat(2), 3));
  g.setIndex(ix);
  g.computeVertexNormals();
  return g;
}
const wheel = (g: THREE.Object3D, x: number, z: number, r = 0.55) => {
  put(g, cyl(r, r, 0.42, 28), dark, x, r, z, 0, 0, Math.PI / 2);
  put(g, cyl(r * 0.5, r * 0.5, 0.44, 20), grey, x, r, z, 0, 0, Math.PI / 2);
};
/** 74 m; the water is at y = 0. */
export function recoveryShip() {
  const g = new THREE.Group();
  const at = (u: number) => {
    // u 0 stern .. 1 bow
    const w =
      u < 0.62 ? 7 : 7 * Math.sqrt(Math.max(0, 1 - ((u - 0.62) / 0.38) ** 2.2));
    const deck = 4.2 + 3.4 * Math.max(0, (u - 0.5) / 0.5) ** 2;
    return { w, deck, z: -36 + 72 * u };
  };
  const us = [...Array(33)].map((_, i) => i / 32);
  const ring = (u: number, lo: number, hi: (deck: number) => number): P[] => {
    const { w, deck, z } = at(u);
    const out: P[] = [];
    for (let i = 0; i <= 8; i++) {
      const y = lo + (hi(deck) - lo) * (i / 8);
      const t = Math.max(0, (y + 2) / (deck + 2));
      const k = 0.62 + 0.38 * t ** 0.7,
        rake = 4 * u ** 6 * (t - 1);
      out.push([w * k, y, z + rake]);
    }
    return out;
  };
  for (const s of [1, -1]) {
    const f = (r: P[]): P[] => r.map(([x, y, z]) => [s * x, y, z]);
    put(g, loft(us.map((u) => f(ring(u, -2, () => 0.6)))), red);
    put(g, loft(us.map((u) => f(ring(u, 0.6, (d) => d)))), navy);
    put(
      g,
      loft(
        us.map((u) => {
          const { w, deck, z } = at(u);
          return [
            [s * w, deck, z],
            [s * w, deck + 0.9, z],
          ];
        }),
      ),
      white,
    );
  }
  put(
    g,
    loft(
      us.map((u) => {
        const { w, deck, z } = at(u);
        return [
          [-w, deck - 0.05, z],
          [w, deck - 0.05, z],
        ];
      }),
    ),
    deckM,
  );
  put(g, new THREE.PlaneGeometry(13.6, 6.2), navy, 0, 1.1, -36);
  // The house
  put(g, box(11.5, 4, 17, 0.3), white, 0, 6.2, 9);
  put(g, box(10.5, 3, 13, 0.3), white, 0, 9.6, 9.6);
  put(g, box(13, 3, 7, 0.3), white, 0, 12.5, 11.8);
  put(g, box(13.1, 1.2, 7.1, 0.2), glass, 0, 12.8, 11.8);
  put(g, box(13.6, 0.3, 8, 0.1), white, 0, 14.1, 11.8);
  for (const y of [6.8, 9.9])
    for (let z = 3; z < 16; z += 2)
      for (const s of [1, -1])
        put(
          g,
          cyl(0.38, 0.38, 0.1),
          glass,
          s * (y < 8 ? 5.75 : 5.25),
          y,
          z,
          0,
          0,
          Math.PI / 2,
        );
  put(g, box(3.2, 5, 4, 0.5), orange, 0, 13, 4.2);
  put(g, box(3.3, 1, 4.1, 0.4), dark, 0, 15.2, 4.2);
  put(g, cyl(0.18, 0.3, 9), white, 0, 18.5, 10.5);
  put(g, box(4, 0.25, 0.4, 0.05), white, 0, 19, 10.5);
  put(g, box(3.2, 0.35, 0.35, 0.1), grey, 0, 21, 10.9);
  put(g, new THREE.SphereGeometry(1.1, 24, 16), white, 3.6, 15.4, 9.6);
  put(g, new THREE.SphereGeometry(0.8, 24, 16), white, -3.6, 15.1, 9.6);
  for (const s of [1, -1]) {
    const b = put(
      g,
      new THREE.CapsuleGeometry(1.1, 4.4, 8, 16),
      orange,
      s * 6.4,
      8.7,
      6,
      Math.PI / 2,
    );
    b.scale.set(0.9, 1, 1);
  }
  // Helicopter deck
  put(g, cyl(6.6, 6.6, 0.4, 40), deckM, 0, 5.6, -8);
  put(g, cyl(5.8, 5, 1.4, 24), white, 0, 4.8, -8);
  put(
    g,
    new THREE.TorusGeometry(5, 0.14, 6, 48),
    yellow,
    0,
    5.82,
    -8,
    Math.PI / 2,
  );
  for (const [x, z, w, l] of [
    [-1.1, -8, 0.4, 3.6],
    [1.1, -8, 0.4, 3.6],
    [0, -8, 2.2, 0.4],
  ])
    put(g, new THREE.BoxGeometry(w, 0.05, l), white, x, 5.84, z);
  // The frame at the stern that lifts capsules, and a cradle
  for (const s of [1, -1]) {
    put(g, cyl(0.4, 0.45, 11), yellow, s * 5, 9, -33, -0.35);
    put(g, cyl(0.16, 0.16, 9), grey, s * 5, 7.6, -29.5, 0.75);
  }
  put(g, cyl(0.45, 0.45, 10.8), yellow, 0, 14.1, -34.9, 0, 0, Math.PI / 2);
  put(g, cyl(0.06, 0.06, 4.5), dark, 0, 11.8, -34.9);
  put(g, box(0.7, 0.9, 0.7, 0.2), orange, 0, 9.3, -34.9);
  put(
    g,
    new THREE.TorusGeometry(2, 0.3, 10, 32),
    orange,
    0,
    4.9,
    -24,
    Math.PI / 2,
  );
  // Lights, and the water it pushes
  put(g, new THREE.SphereGeometry(0.28), warm, 0, 23, 10.5);
  put(g, new THREE.SphereGeometry(0.25), starboard, -6.9, 12.6, 12);
  put(g, new THREE.SphereGeometry(0.25), port, 6.9, 12.6, 12);
  for (const s of [1, -1]) {
    const v = new THREE.Shape(
      [
        [0, 0],
        [2.5, -4],
        [9.5, -34],
        [15, -70],
        [12.5, -70],
        [7.4, -34],
        [0, -5],
      ].map(([x, y]) => new THREE.Vector2(s * x, y)),
    );
    put(
      g,
      new THREE.ShapeGeometry(v),
      foam,
      0,
      0.4,
      35,
      Math.PI / 2,
    ).castShadow = false;
  }
  mergeStill(g);
  return g;
}
/** 15 m long; rotor: what turns. */
export function helicopter() {
  const g = new THREE.Group();
  const body = [
    [-4.6, 0.55, 2.5, 0.5],
    [-3.6, 1, 2.2, 0.9],
    [-2, 1.25, 1.95, 1.25],
    [1.5, 1.3, 1.9, 1.3],
    [3, 1.22, 1.82, 1.15],
    [4.1, 0.9, 1.65, 0.8],
    [4.8, 0.45, 1.5, 0.4],
    [5, 0.02, 1.45, 0.02],
  ];
  const rg = ([z, w, y, h]: number[], a0 = 0, a1 = 1, k = 1): P[] =>
    [...Array(33)].map((_, i) => {
      const a = Math.PI * 2 * (a0 + ((a1 - a0) * i) / 32);
      const c = Math.cos(a),
        s = Math.sin(a);
      const e = 0.7;
      return [
        k * w * Math.sign(c) * Math.abs(c) ** e,
        y + k * h * Math.sign(s) * Math.abs(s) ** e,
        z,
      ];
    });
  const smooth = (a: number[][]) => {
    const cu = [0, 1, 2, 3].map(
      (k) =>
        new THREE.CatmullRomCurve3(
          a.map((r, i) => new THREE.Vector3(i / (a.length - 1), r[k], 0)),
        ),
    );
    return [...Array(41)].map((_, i) => cu.map((c) => c.getPoint(i / 40).y));
  };
  const B = smooth(body);
  put(g, loft(B.map((b) => rg(b))), white);
  put(g, loft(B.map((b) => rg(b, 0.5, 1, 1.012))), orange);
  put(
    g,
    loft(
      B.filter((b) => b[0] > 2.7 && b[0] < 4.35).map((b) =>
        rg(b, 0.03, 0.47, 1.02),
      ),
    ),
    glass,
  );
  put(
    g,
    loft(
      [
        [-4.2, 0.62, 2.6, 0.6],
        [-7, 0.36, 2.95, 0.36],
        [-9.4, 0.22, 3.25, 0.24],
      ].map((b) => rg(b)),
    ),
    white,
  );
  const fin = new THREE.Shape(
    [
      [0, 0],
      [1.5, 0],
      [0.5, 2.3],
      [-0.5, 2.3],
    ].map(([x, y]) => new THREE.Vector2(x, y)),
  );
  put(
    g,
    new THREE.ExtrudeGeometry(fin, {
      depth: 0.16,
      bevelSize: 0.04,
      bevelThickness: 0.04,
    }),
    orange,
    0.08,
    3.1,
    -8.5,
    0,
    -Math.PI / 2,
  );
  put(g, box(3, 0.1, 0.7, 0.04), white, 0, 3.2, -8.3);
  for (const s of [1, -1]) {
    for (const z of [-1.9, -0.5, 1.9])
      put(g, box(0.06, 0.62, 0.8, 0.02), glass, s * 1.29, 2.4, z);
    put(g, box(0.05, 1.7, 1.3, 0.02), dark, s * 1.3, 1.95, 0.75);
    put(
      g,
      new THREE.CapsuleGeometry(0.42, 2.6, 8, 16),
      white,
      s * 0.6,
      3.5,
      -0.3,
      Math.PI / 2,
    );
    put(g, cyl(0.3, 0.3, 0.1), dark, s * 0.6, 3.5, 1.45, Math.PI / 2);
    put(g, cyl(0.09, 0.09, 1), grey, s * 1.25, 0.65, -1.4);
    put(
      g,
      cyl(0.34, 0.34, 0.25),
      dark,
      s * 1.35,
      0.34,
      -1.4,
      0,
      0,
      Math.PI / 2,
    );
  }
  put(g, cyl(0.26, 0.26, 0.3), dark, 0, 0.3, 3, 0, 0, Math.PI / 2);
  put(g, cyl(0.08, 0.08, 0.7), grey, 0, 0.6, 3);
  put(g, cyl(0.16, 0.22, 1), grey, 0, 4.1, -0.2);
  const rot = new THREE.Group();
  rot.position.set(0, 4.6, -0.2);
  g.add(rot);
  put(rot, cyl(0.35, 0.35, 0.25), dark);
  for (let i = 0; i < 5; i++) {
    const p = new THREE.Group();
    p.rotation.y = (i * 2 * Math.PI) / 5;
    rot.add(p);
    put(p, box(0.42, 0.06, 7.2, 0.02), dark, 0, 0.1, 3.9, -0.03);
    put(p, box(0.43, 0.065, 0.5, 0.02), yellow, 0, 0.22, 7.2, -0.03);
  }
  const disk = (r: number) =>
    new THREE.Mesh(
      new THREE.CircleGeometry(r, 64),
      new THREE.MeshBasicMaterial({
        color: 0x20252a,
        transparent: true,
        opacity: 0.13,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    );
  const d = disk(7.6);
  d.rotation.x = -Math.PI / 2;
  d.position.y = 0.15;
  rot.add(d);
  const t = disk(1.5);
  t.rotation.y = Math.PI / 2;
  t.position.set(0.35, 5, -9);
  g.add(t);
  for (let i = 0; i < 4; i++)
    put(
      g,
      box(0.05, 1.4, 0.16, 0.01),
      dark,
      0.35,
      5 + 0.7 * Math.cos((i * Math.PI) / 2 + 0.4),
      -9 + 0.7 * Math.sin((i * Math.PI) / 2 + 0.4),
      (i * Math.PI) / 2 + 0.4,
    );
  put(g, new THREE.SphereGeometry(0.12), port, 0, 0.95, 0.4);
  put(g, new THREE.SphereGeometry(0.13), warm, 0, 1.02, 4.2);
  mergeStill(g);
  return { group: g, rotor: rot };
}
/** With a crane, 9 m. */
export function craneTruck() {
  const g = new THREE.Group();
  for (const s of [1, -1])
    for (const z of [2.9, -1.5, -2.8]) wheel(g, s * 1.05, z);
  put(g, box(1.6, 0.4, 8.6, 0.1), dark, 0, 0.95, 0);
  put(g, box(2.4, 1.9, 2.2, 0.25), orange, 0, 2.1, 3.1);
  put(g, box(2.2, 0.75, 0.1, 0.04), glass, 0, 2.55, 4.17);
  for (const s of [1, -1])
    put(g, box(0.06, 0.7, 1, 0.02), glass, s * 1.2, 2.55, 3.3);
  put(g, box(2.45, 0.2, 5.8, 0.05), grey, 0, 1.3, -1.3);
  put(g, box(2.45, 0.35, 0.1, 0.02), white, 0, 1.55, -4.2);
  put(g, cyl(0.45, 0.5, 0.9), yellow, 0, 1.8, 1.2);
  put(g, box(0.4, 0.4, 5.8, 0.06), yellow, 0, 3.4, -1.2, 0.42);
  put(g, cyl(0.03, 0.03, 1.6), dark, 0, 3.6, -3.9);
  put(g, box(0.3, 0.4, 0.3, 0.08), orange, 0, 2.8, -3.9);
  put(g, box(1.1, 0.18, 0.25, 0.05), beacon, 0, 3.15, 3.2);
  for (const s of [1, -1])
    put(g, cyl(0.17, 0.17, 0.08), warm, s * 0.85, 1.55, 4.22, Math.PI / 2);
  mergeStill(g);
  return g;
}
/** 4.4 m. */
export function jeep() {
  const g = new THREE.Group();
  for (const s of [1, -1])
    for (const z of [1.35, -1.35]) wheel(g, s * 0.85, z, 0.42);
  put(g, box(1.85, 0.75, 4.3, 0.18), white, 0, 0.95, 0);
  put(g, box(1.9, 0.18, 4.32, 0.05), orange, 0, 0.98, 0);
  put(g, box(1.7, 0.75, 2.5, 0.2), white, 0, 1.6, -0.5);
  put(g, box(1.74, 0.42, 2.2, 0.08), glass, 0, 1.68, -0.5);
  put(g, box(1.45, 0.45, 2.54, 0.05), glass, 0, 1.67, -0.5);
  put(g, box(0.9, 0.14, 0.2, 0.04), beacon, 0, 2.05, -0.2);
  for (const s of [1, -1])
    put(g, cyl(0.13, 0.13, 0.06), warm, s * 0.65, 1.02, 2.15, Math.PI / 2);
  mergeStill(g);
  return g;
}
