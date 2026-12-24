import * as THREE from "three/webgpu";
import {
  DIM,
  Kit,
  METAL,
  SHINE,
  TAR,
  TRIM,
  bank,
  both,
  car,
  flag,
  from,
  post,
  rover,
  slab,
  strip,
  tree,
  wheels,
  type Door,
  type Lamp,
  type Model,
} from "./buildings";
import { ball, bent, sheet } from "./camp";

/**
 * The other sizes of the buildings a base upgrades: what comes before the big assembly building, the hangar and the
 * three-bay garage, and what comes after the last two. (buildings.ts and this file use each other, so nothing of it may be
 * used here before it is called.)
 */
const WHITE = 0xe9e9e4;
const PALE = 0xc9cbc8;
const CREAM = 0xe8dfc6;
const SAND = 0xcdbf9c;
const TIN = 0xb4b8b6;
const RUST = 0x8a4a2c;
const STEEL = 0x7b8288;
const DARK = 0x2c3136;
const GLASS = 0x3d6680;
const WOOD = 0x8a6a48;
const OLD = 0x6f6353;
const RED = 0xb23a2e;
const YELLOW = 0xe0b021;
const BLUE = 0x2f5d8a;
const INSIDE = 0xd5d6d1;
const DIRT = 0x8b7a5e;
const CLOTH = { rough: 1 };
const PAINT = { rough: 0.4, metal: 0.1 };

/** A small rocket, its tail at y 0 and as long as l. lie: on its side along z instead, its middle at the origin and its nose to +z. */
function rocket(
  k: Kit,
  r: number,
  l: number,
  [x, y, z]: [number, number, number],
  lie: boolean,
) {
  const put = (g: THREE.BufferGeometry) =>
    (lie ? g.translate(0, -l / 2, 0).rotateX(Math.PI / 2) : g).translate(
      x,
      y,
      z,
    );
  const body = l - 3.4 * r;
  const tube = (r0: number, r1: number, h: number, at: number, open = false) =>
    put(
      new THREE.CylinderGeometry(r1, r0, h, 28, 1, open).translate(
        0,
        at + h / 2,
        0,
      ),
    );
  k.add(tube(r * 0.75, r * 0.3, r * 1.1, 0, true), DARK, METAL)
    .add(tube(r, r, body, r), WHITE, PAINT)
    .add(tube(r * 1.02, r * 1.02, r * 0.9, r + body * 0.1), WHITE, TRIM)
    .add(tube(r * 1.02, r * 1.02, r * 0.25, r + body * 0.62), DARK)
    .add(
      put(
        new THREE.LatheGeometry(
          Array.from(
            { length: 13 },
            (_, i) =>
              new THREE.Vector2(
                r * Math.sqrt(Math.max(0, 1 - (i / 12) ** 1.8)),
                (i / 12) * 2.4 * r,
              ),
          ),
          28,
        ).translate(0, r + body, 0),
      ),
      WHITE,
      TRIM,
    );
  for (let i = 0; i < 4; i++) {
    const s = new THREE.Shape();
    s.moveTo(r * 0.9, r);
    s.lineTo(r * 2.1, r * 0.4);
    s.lineTo(r * 2.1, r * 1.3);
    s.lineTo(r * 0.9, r * 2.8);
    k.add(
      put(
        new THREE.ExtrudeGeometry(s, {
          depth: 0.08 * r,
          bevelEnabled: false,
        })
          .translate(0, 0, -0.04 * r)
          .rotateY((i * Math.PI) / 2 + Math.PI / 4),
      ),
      WHITE,
      TRIM,
    );
  }
}
const drum = (k: Kit, x: number, z: number, color: number, y = 0.05) =>
  k
    .tube(0.32, 0.32, 0.95, x, y, z, color, { rough: 0.5 }, 18)
    .tube(0.335, 0.335, 0.05, x, y + 0.32, z, color, METAL, 18)
    .tube(0.335, 0.335, 0.05, x, y + 0.62, z, color, METAL, 18);
/** A wing seen from above, its outline in x and z, t thick, at y. */
const wing = (pts: [number, number][], t: number, y: number) =>
  new THREE.ExtrudeGeometry(
    new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z))),
    { depth: t, bevelEnabled: false },
  )
    .rotateX(-Math.PI / 2)
    .translate(0, y, 0);
/** Sheet iron: a wall w wide across x (or z) with its ribs and, here and there, a patch of rust. */
function tin(
  k: Kit,
  along: "x" | "z",
  a: number,
  b: number,
  at: number,
  y0: number,
  topAt: (s: number) => number,
  out: number,
  color: number,
) {
  bank(k, along, a, b, at - 0.08, at + 0.08, y0, topAt, color, {
    rough: 0.55,
    metal: 0.35,
  });
  for (let s = a + 0.4; s < b; s += 0.8) {
    const h = topAt(s) - y0 - 0.1;
    if (h < 0.3) continue;
    if (along === "x")
      k.box(0.16, h, 0.1, s, y0, at + out * 0.12, color, METAL);
    else k.box(0.1, h, 0.16, at + out * 0.12, y0, s, color, METAL);
  }
}

// ---- Assembly ------------------------------------------------------------------------------------------------
/** A big top with no sides: the rocket lies on trestles in the shade, its nose out in the sun. */
export function rigtent(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const W = 6.2;
  const D = 8;
  const E = 4.6;
  const H = 7.6;
  k.tube(10.5, 10.3, 0.12, 0, -0.05, 0, DIRT, CLOTH, 44);
  const top = (u: number) =>
    E + (H - E) * (1 - u) ** 1.25 - 0.25 * Math.sin(Math.PI * u); // u: 0 ridge .. 1 eave
  const gores = 8;
  for (const s of [-1, 1]) {
    for (let i = 0; i < gores; i++) {
      sheet(
        k,
        9,
        3,
        (u, v) => {
          const t = (i + v) / gores;
          const lift = 0.7 * (2 * t - 1) ** 4; // pulled up at both ends
          return [
            s * u * W,
            top(u) + lift * (1 - u * 0.5) - 0.14 * Math.sin(Math.PI * v) * u,
            -D + 2 * D * t,
          ];
        },
        i % 2 ? CREAM : 0xd9702a,
      );
    }
    // A valance along the eave, cut in scallops.
    sheet(
      k,
      48,
      2,
      (u, v) => [
        s * (W + 0.02),
        E - v * (0.4 + 0.18 * Math.abs(Math.sin(u * 8 * Math.PI))),
        -D + 2 * D * u,
      ],
      CREAM,
    );
    for (const z of [-D, -D / 3, D / 3, D]) {
      k.tube(0.09, 0.07, E, s * W, 0, z, WOOD, {}, 10)
        .bar([s * W, E, z], [s * (W + 3), 0, z * 1.12], 0.03, CREAM)
        .bar(
          [s * (W + 2.9), 0.35, z * 1.12],
          [s * (W + 3.08), -0.05, z * 1.12],
          0.09,
          WOOD,
        );
    }
  }
  for (const z of [-D + 0.4, D - 0.4]) {
    k.tube(0.13, 0.1, H + 2.4, 0, 0, z, WOOD, {}, 12);
    sheet(
      k,
      8,
      2,
      (u, v) => [
        2 * u,
        H + 2.2 - 0.3 * u + (v - 0.5) * 0.8 * (1 - u),
        z + 0.14 * Math.sin(u * 7),
      ],
      WHITE,
      TRIM,
    );
  }
  // The rocket, on three trestles, its engine off on a stand of its own.
  rocket(k, 0.62, 13, [0, 1.75, 1.6], true);
  for (const z of [-3, 1, 5]) {
    for (const s of [-1, 1]) {
      for (const q of [-0.35, 0.35])
        k.bar([s * 1.15, 0, z + q], [s * 0.5, 1.15, z], 0.09, WOOD);
    }
    k.box(1.9, 0.14, 0.3, 0, 1.06, z, WOOD);
  }
  // A tripod with a chain hoist over its tail.
  for (const [x, z] of [
    [-1.9, -6],
    [1.9, -6],
    [0, -2.9],
  ])
    k.bar([x, 0, z], [0, 4.5, -4.9], 0.1, YELLOW, METAL);
  k.bar([0, 2.5, -4.9], [0, 4.5, -4.9], 0.04, DARK, METAL);
  ball(k, [0.2, 0.26, 0.16], 0, 4.2, -4.9, RED, PAINT);
  // Benches, a ladder, crates, and a lamp on a wire.
  for (const [x, z] of [
    [-4.4, -3],
    [-4.4, 2],
  ]) {
    k.box(1, 0.08, 3, x, 0.9, z, WOOD);
    for (const a of [-1.3, 1.3]) k.box(0.9, 0.9, 0.1, x, 0, z + a, OLD);
  }
  k.box(0.5, 0.3, 0.8, -4.4, 0.98, -3.5, RED, PAINT)
    .box(0.45, 0.2, 0.45, -4.3, 0.98, -2.4, STEEL, METAL)
    .box(0.6, 0.02, 1, -4.4, 0.98, 2.2, WHITE, CLOTH);
  k.box(1.3, 1.1, 1.3, 4.3, 0, -5, WOOD)
    .box(1, 0.8, 1, 4.2, 1.1, -5.1, 0x9a7a55)
    .box(1.6, 0.8, 1.1, 4.2, 0, -2.9, 0x9a7a55);
  for (const x of [3.4, 4]) k.bar([x, 0, 4], [x, 3, 2.9], 0.07, YELLOW);
  for (let i = 1; i < 8; i++)
    k.bar(
      [3.4, i * 0.37, 4 - i * 0.136],
      [4, i * 0.37, 4 - i * 0.136],
      0.05,
      YELLOW,
    );
  drum(k, 5, 5.6, BLUE);
  drum(k, 4.3, 6.1, RED);
  for (const z of [-4.5, 0, 4.5]) {
    k.bar([0, 6.8, z], [0, 5, z], 0.02, DARK);
    ball(k, [0.2, 0.2, 0.2], 0, 4.9, z, 0xffe2a8, { lit: 3 });
    lamps.push([0, 4.8, z, 7]);
  }
  return {
    still: k.done(lamps),
    lamps,
    beacons: [],
    turning: [],
    doors: [],
  };
}

/** A tower of sheet iron just big enough for one rocket, with a lean-to beside it. */
export function shed(): Model {
  const k = new Kit();
  const i = new Kit();
  const lamps: Lamp[] = [];
  const inner: Lamp[] = [];
  const X0 = -9;
  const X1 = 4;
  const XM = -2.5;
  const Z0 = -9;
  const Z1 = 3;
  const H = 15.5;
  const DW = 3.1;
  const DH = 13;
  const roof = (x: number) => H + 3 * (1 - Math.abs(x - XM) / (X1 - XM));
  const flat = () => H;
  slab(k, 14, 12);
  k.box(9, 0.05, 8.6, XM, 0.15, 7.6, 0x8f8c84, { rough: 0.95 });
  tin(k, "z", Z0, Z1, X0, 0.15, flat, -1, TIN);
  tin(k, "z", Z0, Z1, X1, 0.15, flat, 1, TIN);
  tin(k, "x", X0, X1, Z0, 0.15, roof, -1, TIN);
  tin(k, "x", X0, XM - DW, Z1, 0.15, roof, 1, TIN);
  tin(k, "x", XM + DW, X1, Z1, 0.15, roof, 1, TIN);
  tin(k, "x", XM - DW, XM + DW, Z1, DH, roof, 1, TIN);
  // Sheets that were put in later, and some that should be.
  for (const [x, y, w, h, c] of [
    [-7.4, 3, 1.6, 2.4, RUST],
    [2.4, 7.2, 1.6, 3, 0x9aa7a4],
    [-7.3, 10, 1.7, 1.8, 0x93685a],
  ])
    k.box(w, h, 0.06, x, y, Z1 + 0.2, c, { rough: 0.8, metal: 0.2 });
  for (const [z, y, w, h, c] of [
    [-6, 2, 2.4, 3, RUST],
    [-1, 8, 2.4, 2.2, 0x9aa7a4],
  ])
    k.box(0.06, h, w, X0 - 0.2, y, z, c, { rough: 0.8, metal: 0.2 });
  for (const s of [-1, 1]) {
    const l = Math.hypot(X1 - XM + 0.5, 3.2);
    k.add(
      new THREE.BoxGeometry(l, 0.16, Z1 - Z0 + 1.2, 6, 1, 8)
        .rotateZ(-s * Math.atan2(3, X1 - XM))
        .translate(XM + (s * (X1 - XM + 0.4)) / 2, H + 1.45, (Z0 + Z1) / 2),
      RED,
      { rough: 0.6, metal: 0.2, tint: 1 },
    );
  }
  k.box(0.7, 0.3, Z1 - Z0 + 1.3, XM, H + 2.9, (Z0 + Z1) / 2, STEEL, METAL);
  for (const z of [-6.5, -3, 0.5])
    k.tube(0.45, 0.45, 0.9, XM, H + 3.1, z, STEEL, METAL, 14).add(
      new THREE.ConeGeometry(0.7, 0.45, 14).translate(XM, H + 4.3, z),
      STEEL,
      METAL,
    );
  // The beam a hoist runs out on, over the doors.
  k.box(0.4, 0.5, 4.4, XM, H + 0.6, Z1 + 1.4, YELLOW, METAL)
    .bar([XM, H + 0.6, Z1 + 3], [XM, H - 2.6, Z1 + 3], 0.05, DARK)
    .box(0.4, 0.5, 0.4, XM, H - 3, Z1 + 3, RED, PAINT);
  // High windows down the sides.
  for (const z of [-7, -4.2, -1.4, 1.2]) {
    for (const [x, o] of [
      [X0, -1],
      [X1, 1],
    ])
      k.box(0.1, 1.5, 1.9, x + o * 0.16, 12.4, z, GLASS, SHINE);
  }
  // The lean-to: an office, a workshop, a stove that smokes.
  const lean = (x: number) => 5.2 - (x - X1) * 0.28;
  tin(k, "x", X1, 11, -1, 0.15, lean, 1, PALE);
  tin(k, "x", X1, 11, -8.5, 0.15, lean, -1, PALE);
  tin(k, "z", -8.5, -1, 11, 0.15, () => lean(11), 1, PALE);
  k.add(
    new THREE.BoxGeometry(7.6, 0.14, 8.4, 4, 1, 5)
      .rotateZ(-Math.atan(0.28))
      .translate(7.5, 4.36, -4.75),
    RED,
    { rough: 0.6, metal: 0.2, tint: 1 },
  );
  k.box(1.1, 2.2, 0.1, 5.4, 0.15, -0.8, 0x2f5d4a, PAINT)
    .box(2.6, 1.1, 0.1, 8.6, 1.3, -0.8, GLASS, SHINE)
    .box(2.8, 0.1, 0.16, 8.6, 1.2, -0.76, WHITE)
    .box(2.8, 0.1, 0.16, 8.6, 2.4, -0.76, WHITE)
    .box(0.1, 1.2, 0.16, 8.6, 1.25, -0.76, WHITE)
    .tube(0.16, 0.16, 3, 9.6, 3.6, -6.6, DARK, METAL, 12);
  // Indoors: the rocket upright on its stand, with two floors to work from.
  i.box(12.7, 0.06, 11.7, XM, 0.15, -3, 0x9b9a94, { rough: 0.6 });
  bank(i, "x", X0 + 0.1, X1 - 0.1, Z0 + 0.1, Z0 + 0.16, 0.2, roof, INSIDE);
  for (const x of [X0 + 0.13, X1 - 0.13])
    i.box(0.06, H, 11.7, x, 0.2, -3, INSIDE);
  rocket(i, 0.85, 11.2, [XM, 0.9, -3.4], false);
  for (const s of [-1, 1])
    for (const q of [-1, 1])
      i.bar(
        [XM + s * 1.3, 0.2, -3.4 + q * 1.3],
        [XM + s * 0.8, 1.4, -3.4 + q * 0.8],
        0.16,
        YELLOW,
        METAL,
      );
  for (const y of [4.2, 8.2]) {
    for (const s of [-1, 1]) {
      i.box(3.6, 0.14, 10, XM + s * 4.3, y, -3.6, STEEL, METAL);
      for (const h of [0.55, 1.05])
        i.bar(
          [XM + s * 2.5, y + h, -8.6],
          [XM + s * 2.5, y + h, 1.4],
          0.05,
          YELLOW,
        );
    }
    strip(i, inner, XM - 3.6, y - 0.25, -3.6, 5, 7);
    strip(i, inner, XM + 3.6, y - 0.25, -3.6, 5, 7);
  }
  strip(i, inner, XM - 2, H - 0.6, -3, 6, 11);
  strip(i, inner, XM + 2, H - 0.6, -3, 6, 11);
  // Out front.
  drum(k, 5.4, 1.2, BLUE, 0.15);
  drum(k, 6.2, 1.5, RED, 0.15);
  drum(k, 5.8, 2.1, BLUE, 0.15);
  k.box(1.6, 1.3, 1.6, 8.6, 0.15, 2, WOOD).box(
    1.1,
    0.9,
    1.1,
    8.4,
    1.45,
    1.9,
    0x9a7a55,
  );
  car(k, 10, 7, 0x8a9a5a);
  for (const [x, z] of [
    [-12.4, 10.4],
    [12.4, 10.6],
  ])
    post(k, lamps, x, z, 5, 0.15, 9);
  k.box(0.7, 0.35, 0.8, XM, DH + 0.9, Z1 + 0.5, DARK);
  lamps.push([XM, DH + 0.8, Z1 + 1.3, 9], [XM - 6, 1, Z1 + 4, 9]);
  const doors = [-1, 1].map((s): Door => {
    const d = new Kit();
    const at: [number, number, number] = [XM + (s * DW) / 2, 0.2, Z1 + 0.34];
    d.box(DW, DH, 0.12, 0, 0, 0, 0x9fa9a8, { rough: 0.5, metal: 0.35 });
    for (let x = -1.2; x <= 1.21; x += 0.6)
      d.box(0.12, DH - 0.3, 0.08, x, 0.15, 0.08, 0x9fa9a8, METAL);
    for (const y of [0.3, 6.2, 12.2])
      d.box(DW - 0.1, 0.3, 0.14, 0, y, 0.08, WHITE, TRIM);
    return {
      geo: d.done(from(lamps, at)),
      at,
      go: [s * DW, 0, 0],
      left: 1,
    };
  });
  k.box(4 * DW + 0.6, 0.25, 0.4, XM, DH + 0.3, Z1 + 0.4, STEEL, METAL);
  return {
    still: both(k, lamps, i, inner),
    lamps,
    beacons: [[XM, H + 4.9, -3]],
    turning: [],
    doors,
  };
}

/** Thirty metres under a round roof: one door, one rocket at a time, and it may be a big one. */
export function hall(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const X0 = -15;
  const X1 = 7;
  const XM = -4;
  const Z0 = -16;
  const Z1 = 7;
  const H = 30;
  const R = (X1 - X0) / 2;
  const top = (x: number) =>
    H + 4.5 * Math.sqrt(Math.max(0, 1 - ((x - XM) / (R + 0.01)) ** 2));
  slab(k, 20, 20);
  k.box(15, 0.06, 12.6, XM, 0.15, 13.6, TAR, { rough: 0.95 });
  for (const s of [-5, 5]) k.box(0.3, 0.02, 12.4, XM + s, 0.21, 13.6, YELLOW);
  bank(k, "x", X0, X1, Z0, Z1, 0.15, top, WHITE, { rough: 0.7 });
  bank(
    k,
    "x",
    X0 - 0.3,
    X1 + 0.3,
    Z0 - 0.4,
    Z1 + 0.5,
    (x) => top(Math.max(X0, Math.min(X1, x))) - 0.1,
    (x) => top(Math.max(X0, Math.min(X1, x))) + 0.45,
    WHITE,
    TRIM,
  );
  // Ribs, with bands of windows between them.
  for (const [x, o] of [
    [X0, -1],
    [X1, 1],
  ]) {
    for (let z = Z0; z <= Z1 + 0.1; z += 23 / 6)
      k.box(0.6, H, 0.7, x + o * 0.2, 0.15, z, PALE);
    for (const y of [12, 23])
      k.box(0.2, 2.2, 22, x + o * 0.06, y, (Z0 + Z1) / 2, GLASS, SHINE);
  }
  for (let x = X0; x <= X1 + 0.1; x += 22 / 6)
    k.box(0.7, H - 0.5, 0.6, x, 0.15, Z0 - 0.2, PALE);
  // The door: leaves that slide up one behind the other, in a dark frame with a lamp on each side.
  k.box(11.4, 26.4, 0.5, XM, 0.15, Z1 + 0.1, 0x55595d);
  for (let n = 0; n < 6; n++) {
    const y = 0.25 + n * 4.3;
    const z = Z1 + 0.62 - n * 0.05;
    k.box(10, 4.18, 0.3, XM, y, z, n % 2 ? 0xbfc3c4 : 0xcdd0d0, {
      rough: 0.55,
      metal: 0.15,
    });
    for (const q of [-3.2, 0, 3.2])
      k.box(0.16, 4, 0.12, XM + q, y, z + 0.18, STEEL, METAL);
    if (n === 4) k.box(8.6, 1.2, 0.08, XM, y + 1.5, z + 0.2, GLASS, SHINE);
  }
  for (const s of [-1, 1])
    k.box(2.6, 26.4, 0.5, XM + s * 7.6, 0.15, Z1 + 0.15, WHITE, TRIM);
  // Over it a ringed planet, and the beam of the crane.
  k.add(
    new THREE.CylinderGeometry(1.3, 1.3, 0.2, 36)
      .rotateX(Math.PI / 2)
      .translate(XM, 30, Z1 + 0.6),
    WHITE,
    { lit: 0.4, tint: 0.6 },
  ).add(
    new THREE.TorusGeometry(2, 0.1, 8, 48)
      .scale(1, 0.3, 1)
      .rotateZ(0.4)
      .translate(XM, 30, Z1 + 0.75),
    DARK,
  );
  // Workshops along its side, under a roof of sawteeth.
  k.box(11, 8, 18, 12.6, 0.15, -6, PALE);
  for (let n = 0; n < 4; n++) {
    const z0 = -15 + n * 4.5;
    bank(
      k,
      "z",
      z0,
      z0 + 4.5,
      7.1,
      18.1,
      8.1,
      (z) => 8.3 + (z - z0) * 0.5,
      WHITE,
    ).box(10.8, 1.7, 0.1, 12.6, 8.5, z0 + 4.52, GLASS, SHINE);
  }
  for (const y of [1.4, 5]) {
    k.box(8.6, 1.6, 0.12, 12.8, y, 3.05, GLASS, SHINE).box(
      0.12,
      1.6,
      15.6,
      18.15,
      y,
      -6,
      GLASS,
      y > 2 ? SHINE : DIM,
    );
    for (let x = 9.6; x < 17; x += 1.6)
      k.box(0.12, 1.6, 0.14, x, y, 3.1, WHITE);
  }
  k.box(11.3, 0.5, 0.4, 12.6, 7.8, 3.1, WHITE, TRIM);
  // A stair up its back corner, a mast, a trailer with a stage on it.
  for (let n = 0; n < 8; n++) {
    const y = 0.3 + n * 3.7;
    const [a, b] = n % 2 ? [-10, -15] : [-15, -10];
    k.bar([X0 - 1, y, a], [X0 - 1, y + 3.7, b], 0.22, YELLOW, METAL).box(
      1.4,
      0.12,
      1.4,
      X0 - 1,
      y + 3.6,
      b,
      STEEL,
      METAL,
    );
  }
  k.tube(0.1, 0.04, 6, 1, H + 3.6, -10, WHITE, METAL, 8);
  for (const z of [-11, -2])
    k.box(3, 1.2, 2.4, XM, H + 4.7, z, STEEL, { rough: 0.7 });
  k.box(2.2, 0.35, 8, 5.4, 0.95, 14.4, DARK).box(
    2,
    1.7,
    1.7,
    5.4,
    0.85,
    19,
    BLUE,
    PAINT,
  );
  k.box(1.8, 0.7, 0.08, 5.4, 1.7, 19.88, GLASS, DIM);
  wheels(k, 5.4, 15, 0.95, [-3.2, -2.2, 2, 4], 0.45, 0.35);
  k.add(
    new THREE.CylinderGeometry(0.9, 0.9, 6.4, 28)
      .rotateX(Math.PI / 2)
      .translate(5.4, 2.2, 14.2),
    WHITE,
    PAINT,
  ).add(
    new THREE.CylinderGeometry(0.92, 0.92, 0.7, 28)
      .rotateX(Math.PI / 2)
      .translate(5.4, 2.2, 16),
    WHITE,
    TRIM,
  );
  car(k, 12, 9, 0xdedfdd);
  car(k, 15.4, 9, RED);
  for (const x of [11, 16]) tree(k, x, 16.6, 1);
  k.box(8, 0.16, 2.6, 13.5, 0.15, 16.6, 0x55703a, { rough: 1 });
  for (const [x, z] of [
    [-18.4, 18.4],
    [18.4, 18.4],
    [-18.4, -18.4],
    [18.4, -18.4],
  ])
    post(k, lamps, x, z, 6.5, 0.15, 10);
  for (const [x, z] of [
    [-13, 13],
    [5, 11.4],
    [-18.6, -5],
    [XM, -18.8],
  ]) {
    lamps.push([x, 1.1, z, 16]);
    k.box(0.9, 0.5, 0.7, x, 0.15, z, DARK);
  }
  const washes = [16, 28].map((y): Lamp => [XM, y, 14, 11]);
  return {
    still: k.done([...lamps, ...washes]),
    lamps,
    beacons: [
      [1, H + 9.9, -10],
      [X0, H + 0.9, Z1],
      [X1, H + 0.9, Z1],
    ],
    turning: [],
    doors: [],
  };
}

// ---- Hangars ---------------------------------------------------------------------------------------------------
/** Canvas over hoops, with a glider under it and one wing that just fits. */
export function canvas(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const R = 8.6;
  const H = 6;
  const Z0 = -10;
  const Z1 = 6;
  k.box(19, 0.12, 24, 0, -0.06, 1, DIRT, CLOTH);
  const arc = (t: number, o = 0): [number, number] => [
    -Math.cos(t * Math.PI) * (R + o),
    Math.sin(t * Math.PI) ** 0.8 * (H + o),
  ];
  const bays = 5;
  for (let n = 0; n < bays; n++) {
    const a = Z0 + ((Z1 - Z0) * n) / bays;
    const b = Z0 + ((Z1 - Z0) * (n + 1)) / bays;
    sheet(
      k,
      28,
      5,
      (u, v) => {
        const [x, y] = arc(u, -0.16 * Math.sin(Math.PI * v));
        return [x, y, a + (b - a) * v];
      },
      n === 2 ? CREAM : n % 2 ? SAND : 0xc4b690,
    );
  }
  for (let n = 0; n <= bays; n++) {
    const z = Z0 + ((Z1 - Z0) * n) / bays;
    bent(
      k,
      Array.from({ length: 8 }, (_, i): [number, number, number] => [
        ...arc(i / 7, 0.05),
        z,
      ]),
      n % bays ? 0.06 : 0.1,
      n % bays ? WOOD : CREAM,
      n % bays ? {} : TRIM,
    );
    for (const s of [-1, 1]) {
      k.bar([s * 7.4, 4, z], [s * 10.4, 0, z], 0.03, CREAM).bar(
        [s * 10.3, 0.35, z],
        [s * 10.5, -0.05, z],
        0.09,
        WOOD,
      );
      // Sandbags along the foot.
      for (let q = 0; q < 3 && n < bays; q++)
        ball(
          k,
          [0.3, 0.18, 0.5],
          s * (R + 0.2),
          0.16,
          z + 0.6 + q * 1.05,
          0xb5a37c,
          CLOTH,
          12,
        );
    }
  }
  sheet(
    k,
    28,
    6,
    (u, v) => {
      const [x, y] = arc(u);
      return [x, y * v, Z0];
    },
    SAND,
  );
  // The front: curtains tied back on both sides.
  for (const s of [-1, 1]) {
    sheet(
      k,
      7,
      7,
      (u, v) => {
        const pinch = 1 - 0.7 * Math.exp(-(((v - 0.4) / 0.2) ** 2));
        const x = R - 0.1 - 1.9 * u * pinch;
        const y = Math.sin(Math.acos(Math.min(1, x / R))) ** 0.8 * H;
        return [s * x, v * y, Z1 + 0.08 + 0.12 * Math.sin(u * 10) * pinch];
      },
      0xd9702a,
    );
  }
  // The glider: a long thin wing with a kink of dihedral, its nose to the light.
  const G = { rough: 0.25, metal: 0.05 };
  k.add(
    new THREE.SphereGeometry(1, 28, 16)
      .scale(0.42, 0.52, 2.3)
      .translate(0, 1.15, 0.9),
    WHITE,
    G,
  )
    .add(
      new THREE.CylinderGeometry(0.11, 0.32, 5, 18)
        .rotateX(-Math.PI / 2)
        .translate(0, 1.25, -2.9),
      WHITE,
      G,
    )
    .add(
      new THREE.SphereGeometry(1, 22, 12)
        .scale(0.34, 0.36, 0.95)
        .translate(0, 1.5, 1.7),
      GLASS,
      DIM,
    )
    .add(
      wing(
        [
          [-0.05, -5.7],
          [0.05, -5.7],
          [0.05, -4.7],
          [-0.05, -4.7],
        ],
        1.3,
        1.2,
      ),
      WHITE,
      TRIM,
    )
    .add(
      wing(
        [
          [-1.4, -5.6],
          [1.4, -5.6],
          [1.1, -5],
          [-1.1, -5],
        ],
        0.06,
        2.45,
      ),
      WHITE,
      G,
    );
  for (const s of [-1, 1]) {
    const w: [number, number][] = [
      [0.2 * s, 0.1],
      [7.2 * s, -0.1],
      [7.2 * s, 0.35],
      [0.2 * s, 1.1],
    ];
    k.add(
      wing(s > 0 ? w : [...w].reverse(), 0.1, 0)
        .rotateZ(s * 0.05)
        .translate(0, 1.45, 0),
      WHITE,
      G,
    );
    k.add(
      new THREE.BoxGeometry(0.9, 0.12, 0.5)
        .rotateZ(s * 0.05)
        .translate(s * 6.8, 1.83, 0.12),
      WHITE,
      TRIM,
    );
  }
  k.add(
    new THREE.TorusGeometry(0.22, 0.09, 10, 20)
      .rotateY(Math.PI / 2)
      .translate(0, 0.32, 1.1),
    0x17181a,
  );
  // A bench, a drum of something, a windsock.
  k.box(0.9, 0.08, 3, -6.3, 0.9, -7.4, WOOD)
    .box(0.8, 0.9, 0.1, -6.3, 0, -8.7, OLD)
    .box(0.8, 0.9, 0.1, -6.3, 0, -6.1, OLD)
    .box(0.4, 0.3, 0.7, -6.3, 0.98, -7.6, RED, PAINT);
  k.box(1.4, 1.2, 1.4, 6.2, 0, -8, WOOD);
  drum(k, 6.2, -5.8, BLUE);
  k.tube(0.09, 0.06, 6.5, -12, 0, 8, WHITE, METAL, 10);
  for (let n = 0; n < 5; n++)
    k.add(
      new THREE.CylinderGeometry(
        0.42 - n * 0.06,
        0.36 - n * 0.06,
        0.8,
        18,
        1,
        true,
      )
        .rotateZ(Math.PI / 2 + 0.2 + n * 0.04)
        .translate(-11.5 + n * 0.68, 6.2 - n * 0.16 - n * n * 0.02, 8),
      n % 2 ? WHITE : 0xd9702a,
      CLOTH,
    );
  for (const z of [-7, -1.5, 4]) {
    k.bar([0, H - 0.2, z], [0, H - 0.9, z], 0.02, DARK);
    ball(k, [0.17, 0.17, 0.17], 0, H - 1, z, 0xffe2a8, { lit: 3 });
    lamps.push([0, H - 1.2, z, 7]);
  }
  return {
    still: k.done(lamps),
    lamps,
    beacons: [],
    turning: [],
    doors: [],
  };
}

/** Sixty metres without a pillar, for what is too wide for the other one. */
export function longhangar(): Model {
  const k = new Kit();
  const i = new Kit();
  const lamps: Lamp[] = [];
  const inner: Lamp[] = [];
  const W = 30;
  const Z0 = -22;
  const Z1 = 14;
  const DW = 21;
  const DH = 12;
  const top = (x: number) => 14.5 + 5 * (1 - (x / W) ** 2);
  slab(k, 36, 32);
  k.box(60, 0.06, 16.6, 0, 0.15, 23.5, TAR, { rough: 0.95 }).box(
    0.3,
    0.02,
    16.6,
    0,
    0.21,
    23.5,
    YELLOW,
  );
  // Walls, a low arch of a roof, and the trusses that hold it up inside.
  for (const s of [-1, 1]) {
    k.box(0.4, 14.5, Z1 - Z0, s * W, 0.15, (Z0 + Z1) / 2, WHITE, {
      rough: 0.6,
    });
    i.box(
      0.08,
      14.3,
      Z1 - Z0 - 0.4,
      s * (W - 0.26),
      0.2,
      (Z0 + Z1) / 2,
      INSIDE,
    );
    for (let z = Z0; z <= Z1 + 0.1; z += 6)
      k.box(1, 14.2, 0.7, s * (W + 0.5), 0.15, z, PALE);
    k.box(0.2, 2, Z1 - Z0 - 2, s * (W + 0.2), 9.6, (Z0 + Z1) / 2, GLASS, SHINE);
  }
  bank(
    k,
    "x",
    -W - 0.8,
    W + 0.8,
    Z0 - 0.6,
    Z1 + 1.4,
    (x) => top(x),
    (x) => top(x) + 0.5,
    WHITE,
    { rough: 0.5, metal: 0.15 },
  );
  bank(
    i,
    "x",
    -W + 0.2,
    W - 0.2,
    Z0 + 0.2,
    Z1 - 0.2,
    (x) => top(x) - 0.14,
    (x) => top(x) - 0.06,
    INSIDE,
  );
  bank(
    k,
    "x",
    -W - 0.8,
    W + 0.8,
    Z1 + 1.4,
    Z1 + 1.7,
    (x) => top(x) - 0.5,
    (x) => top(x) + 0.7,
    WHITE,
    TRIM,
  );
  bank(k, "x", -W, W, Z0 - 0.2, Z0 + 0.1, 0.15, top, PALE);
  bank(i, "x", -W, W, Z0 + 0.12, Z0 + 0.2, 0.15, top, INSIDE);
  for (const [to, a, b] of [
    [k, Z1 - 0.2, Z1],
    [i, Z1 - 0.3, Z1 - 0.2],
  ] as [Kit, number, number][]) {
    bank(to, "x", -W, -DW, a, b, 0.15, top, WHITE);
    bank(to, "x", DW, W, a, b, 0.15, top, WHITE);
    bank(to, "x", -DW, DW, a, b, DH + 0.2, top, WHITE);
  }
  for (let x = -18; x <= 18; x += 4)
    k.box(3.3, 2.2, 0.1, x, DH + 1.6, Z1 + 0.04, GLASS, SHINE);
  for (const z of [-17, -10, -3, 4, 10]) {
    i.bar([-W + 0.4, 12.6, z], [W - 0.4, 12.6, z], 0.3, STEEL, METAL);
    for (let x = -27; x < 27; x += 6) {
      i.bar([x, 12.6, z], [x + 3, top(x + 3) - 0.3, z], 0.16, STEEL, METAL).bar(
        [x + 3, top(x + 3) - 0.3, z],
        [x + 6, 12.6, z],
        0.16,
        STEEL,
        METAL,
      );
    }
    for (const x of [-18, -6, 6, 18]) strip(i, inner, x, 12.3, z, 4, 11);
  }
  i.box(59.2, 0.08, 35.4, 0, 0.14, -4, 0xb9bcba, { rough: 0.35 });
  for (const s of [-1, 1]) i.box(0.25, 0.02, 33, s * 15, 0.22, -4, YELLOW);
  // Offices along the back, two floors of them, behind glass.
  i.box(24, 6.4, 4, -15, 0.2, -19.6, PALE);
  for (const y of [1.2, 4.2])
    i.box(22.6, 1.5, 0.1, -15, y, -17.55, GLASS, { ...SHINE, lit: 0.5 });
  for (const [x, z, c] of [
    [24, -18, RED],
    [24, -14, RED],
    [24, -10, BLUE],
  ])
    i.box(2, 1.5, 3, x, 0.2, z, c, PAINT).box(
      2.2,
      0.1,
      3.2,
      x,
      1.7,
      z,
      STEEL,
      METAL,
    );
  spaceplane(i);
  // Out front: a tug, lamps on tall posts, the rails of the doors.
  k.box(2.2, 0.9, 3.4, 25.6, 0.5, 21, YELLOW, PAINT)
    .box(1.8, 0.9, 1.2, 25.6, 1.4, 20.4, GLASS, DIM)
    .bar([25.6, 0.6, 22.6], [25.6, 0.5, 25.4], 0.14, STEEL, METAL);
  wheels(k, 25.6, 21, 1, [-1.1, 1.1], 0.42, 0.34);
  k.box(58, 0.6, 1.7, 0, DH + 0.2, Z1 + 0.9, STEEL, METAL).box(
    58,
    0.06,
    1.6,
    0,
    0.15,
    Z1 + 0.9,
    STEEL,
    METAL,
  );
  for (const [x, z] of [
    [-34, 29],
    [34, 29],
    [-34, -29],
    [34, -29],
  ])
    post(k, lamps, x, z, 9, 0.15, 12);
  for (const x of [-18, -6, 6, 18]) {
    k.box(0.9, 0.45, 0.9, x, DH + 1.2, Z1 + 1.5, DARK);
    lamps.push([x, DH + 1.1, Z1 + 2.2, 10]);
  }
  for (const s of [-1, 1]) {
    k.box(0.9, 0.5, 0.6, s * 33.6, 0.15, -4, DARK);
    lamps.push([s * 33.6, 1, -4, 14]);
  }
  flag(k, -33, 24, 11, WHITE, TRIM);
  const doors: Door[] = [];
  for (const s of [-1, 1]) {
    for (let q = 0; q < 3; q++) {
      const d = new Kit();
      const at: [number, number, number] = [
        s * (3.5 + 7 * q),
        0.2,
        Z1 + 0.35 + (2 - q) * 0.48,
      ];
      d.box(6.98, DH, 0.28, 0, 0, 0, q % 2 ? 0xcdd0d0 : 0xbfc3c4, {
        rough: 0.5,
        metal: 0.2,
      });
      for (const x of [-2.3, 0, 2.3])
        d.box(0.18, DH - 0.5, 0.08, x, 0.2, 0.16, STEEL, METAL);
      d.box(6.98, 1, 0.32, 0, 1.5, 0, WHITE, TRIM).box(
        5.6,
        1.5,
        0.3,
        0,
        8.6,
        0,
        GLASS,
        SHINE,
      );
      doors.push({
        geo: d.done(from(lamps, at)),
        at,
        go: [s * (21.5 - 7 * q), 0, 0],
        left: 1,
      });
    }
  }
  return {
    still: both(k, lamps, i, inner),
    lamps,
    beacons: [[0, 20.6, Z1 + 1]],
    turning: [],
    doors,
  };
}
/** A plane with a rocket in its tail: black below, its wing one long triangle. */
function spaceplane(k: Kit) {
  const y = 3;
  const z = -3;
  const F = { rough: 0.35, metal: 0.1 };
  const BLACK = 0x25282c;
  k.add(
    new THREE.CylinderGeometry(1.7, 1.7, 14, 32)
      .rotateX(Math.PI / 2)
      .translate(0, y, z - 1),
    WHITE,
    F,
  )
    .add(
      new THREE.SphereGeometry(1.7, 32, 18)
        .scale(1, 0.92, 3)
        .translate(0, y, z + 6),
      WHITE,
      F,
    )
    .add(
      new THREE.SphereGeometry(0.75, 20, 12)
        .scale(1, 0.85, 1.1)
        .translate(0, y - 0.15, z + 10.3),
      BLACK,
      { rough: 0.8 },
    )
    .add(
      new THREE.SphereGeometry(1.1, 24, 14)
        .scale(1, 0.75, 1.7)
        .translate(0, y + 1.1, z + 6.6),
      GLASS,
      DIM,
    );
  const R = (pts: [number, number][]) =>
    [...pts.map(([a, b]): [number, number] => [-a, b])].reverse();
  const right: [number, number][] = [
    [0, -8],
    [8.6, -7.6],
    [8.6, -5.6],
    [1.5, 5],
    [0, 6.5],
  ];
  for (const pts of [right, R(right)]) {
    const o = pts.map(([a, b]): [number, number] => [a, b + z]);
    k.add(wing(o, 0.3, y - 1.35), BLACK, { rough: 0.8 }).add(
      wing(o, 0.14, y - 1.06),
      WHITE,
      F,
    );
  }
  for (const s of [-1, 1]) {
    k.box(0.2, 2.8, 2.4, s * 8.5, y - 1, z - 6.8, WHITE, TRIM)
      .tube(0.12, 0.12, 1.6, s * 2.6, 0.5, z - 4, STEEL, METAL, 10)
      .box(1.8, 0.02, 3, s * 5, y - 0.9, z - 6.1, WHITE, TRIM);
    k.add(
      new THREE.CylinderGeometry(0.62, 0.62, 0.5, 22)
        .rotateZ(Math.PI / 2)
        .translate(s * 2.6, 0.82, z - 4),
      0x17181a,
    );
    k.add(
      new THREE.CylinderGeometry(0.45, 0.8, 1.5, 24, 1, true)
        .rotateX(Math.PI / 2)
        .translate(s * 0.8, y, z - 8.7),
      DARK,
      METAL,
    );
  }
  k.tube(0.1, 0.1, 1.6, 0, 0.5, z + 7, STEEL, METAL, 10).add(
    new THREE.CylinderGeometry(0.45, 0.45, 0.36, 20)
      .rotateZ(Math.PI / 2)
      .translate(0, 0.65, z + 7),
    0x17181a,
  );
  for (let q = 0; q < 8; q++)
    k.box(1.1, 0.1, 0.34, 2.6, 0.5 + q * 0.36, z + 4.6 + q * 0.3, YELLOW);
  for (const x of [2.05, 3.15])
    k.bar([x, 0.2, z + 4.4], [x, 4.1, z + 7.2], 0.09, YELLOW);
}

// ---- Garages ---------------------------------------------------------------------------------------------------
/** A tin roof on posts against a wall of planks, with one rover and everything that is wrong with it. */
export function leanto(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const W = 7;
  const Z0 = -6;
  const Z1 = 2.6;
  const roof = (z: number) => 3 + ((z - Z0) / (Z1 - Z0)) * 1.5;
  k.tube(10.2, 10, 0.12, 0, -0.05, 0, DIRT, CLOTH, 44);
  k.box(2 * W, 0.1, Z1 - Z0, 0, 0, (Z0 + Z1) / 2, 0x9b978c, { rough: 0.95 });
  for (let x = -W + 0.2, n = 0; x < W; x += 0.4, n++)
    k.box(
      0.37,
      2.95 - 0.08 * ((n * 7) % 3),
      0.08,
      x,
      0.05,
      Z0,
      [WOOD, 0x7d5f40, 0x97765a][n % 3],
      CLOTH,
    );
  for (let z = Z0 + 0.2, n = 0; z < -1; z += 0.4, n++)
    k.box(
      0.08,
      roof(z) - 0.1,
      0.37,
      -W,
      0.05,
      z,
      n % 2 ? WOOD : 0x7d5f40,
      CLOTH,
    );
  for (const x of [-W, 0, W]) {
    for (const z of [Z0 + 0.15, Z1])
      k.box(0.22, roof(z) - 0.1, 0.22, x, 0, z, OLD);
    k.bar([x, roof(Z0) - 0.15, Z0], [x, roof(Z1) - 0.15, Z1], 0.18, OLD);
  }
  k.box(2 * W + 0.4, 0.22, 0.16, 0, roof(Z1) - 0.3, Z1, OLD);
  // Sheets of iron, no two alike.
  const slope = Math.atan2(1.5, Z1 - Z0);
  for (let n = 0; n < 8; n++) {
    const x = -W + 0.6 + n * 1.83;
    const c = [TIN, RUST, TIN, 0x9aa7a4, TIN, 0xa86a48, 0x9aa7a4, TIN][n];
    const l = Z1 - Z0 + 1.5 + 0.2 * Math.sin(n * 5);
    k.add(
      new THREE.BoxGeometry(1.9, 0.05, l, 2, 1, 5)
        .rotateX(-slope)
        .translate(
          x,
          roof((Z0 + Z1) / 2) + 0.08 + (n % 2) * 0.05,
          (Z0 + Z1) / 2 + 0.2,
        ),
      c,
      { rough: 0.6, metal: 0.35 },
    );
    for (const q of [-0.6, 0, 0.6])
      k.add(
        new THREE.BoxGeometry(0.12, 0.06, l)
          .rotateX(-slope)
          .translate(
            x + q,
            roof((Z0 + Z1) / 2) + 0.15 + (n % 2) * 0.05,
            (Z0 + Z1) / 2 + 0.2,
          ),
        c,
        METAL,
      );
  }
  rover(k, 3.2, -1.6, 0xd98a2b);
  // The bench, its tools on the wall, and the wheel that came off.
  k.box(4.6, 0.1, 0.9, -3.8, 0.9, -5.3, WOOD);
  for (const x of [-5.9, -3.8, -1.7]) k.box(0.1, 0.85, 0.8, x, 0.05, -5.3, OLD);
  k.box(0.9, 0.5, 0.5, -5.3, 1, -5.4, RED, PAINT)
    .box(0.4, 0.26, 0.3, -3.6, 1, -5.2, STEEL, METAL)
    .box(3.6, 1, 0.05, -3.8, 1.55, -5.9, DARK);
  for (let n = 0; n < 7; n++)
    k.box(
      0.1,
      0.45 + 0.1 * (n % 3),
      0.05,
      -5.3 + n * 0.5,
      1.75,
      -5.85,
      n % 2 ? PALE : YELLOW,
      METAL,
    );
  for (let q = 0; q < 4; q++)
    k.add(
      new THREE.TorusGeometry(0.38, 0.17, 10, 22)
        .rotateX(Math.PI / 2)
        .translate(-5.8, 0.25 + q * 0.34, -2.2),
      0x17181a,
    );
  k.add(
    new THREE.TorusGeometry(0.38, 0.17, 10, 22)
      .rotateX(-0.25)
      .translate(-6.2, 0.52, 3),
    0x17181a,
  );
  // A hoist made of a tree trunk.
  k.tube(0.16, 0.13, 4.6, -2.6, 0, 6, WOOD, CLOTH, 12)
    .bar([-2.6, 4.3, 6], [0.8, 4.7, 6], 0.18, WOOD)
    .bar([-2.6, 3, 6], [-0.8, 4.4, 6], 0.1, WOOD)
    .bar([0.6, 4.6, 6], [0.6, 2, 6], 0.04, DARK)
    .box(1, 0.7, 0.8, 0.6, 1.2, 6, STEEL, METAL)
    .box(0.5, 0.35, 0.5, 0.6, 1.9, 6, YELLOW, PAINT);
  drum(k, 8, -3, BLUE);
  drum(k, 8, -2.2, RED);
  drum(k, 8.5, -2.7, BLUE, 0.95);
  for (const x of [-3.6, 3.4]) {
    k.bar([x, 4, -1], [x, 3.1, -1], 0.02, DARK);
    ball(k, [0.17, 0.17, 0.17], x, 3, -1, 0xffe2a8, { lit: 3 });
    lamps.push([x, 2.9, -1, 6]);
  }
  return {
    still: k.done(lamps),
    lamps,
    beacons: [],
    turning: [],
    doors: [],
  };
}

/** Two bays, and beside them a round clean room for samples and instruments. */
export function lab(): Model {
  const k = new Kit();
  const i = new Kit();
  const lamps: Lamp[] = [];
  const inner: Lamp[] = [];
  const H = 6;
  const BAYS = [-15.5, -8.5];
  const Z0 = -13;
  const Z1 = 3;
  slab(k, 22, 20);
  k.box(42, 0.06, 15.6, 0, 0.15, 12, TAR, { rough: 0.95 });
  // The bays.
  const wall = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    nx: number,
    nz: number,
  ) => {
    k.box(w, h, d, x, y, z, WHITE);
    i.box(
      nx ? 0.08 : w,
      h,
      nz ? 0.08 : d,
      x + nx * (w / 2 + 0.03),
      y,
      z + nz * (d / 2 + 0.03),
      INSIDE,
    );
  };
  wall(15, H, 0.3, -12, 0.15, Z0 + 0.15, 0, 1);
  wall(0.3, H, 16, -19.35, 0.15, -5, 1, 0);
  wall(0.3, H, 16, -4.65, 0.15, -5, -1, 0);
  for (const [a, b] of [
    [-19.5, -18.5],
    [-12.5, -11.5],
    [-5.5, -4.5],
  ])
    wall(b - a, H, 0.3, (a + b) / 2, 0.15, Z1 - 0.15, 0, -1);
  for (const x of BAYS) wall(6, H - 4.8, 0.3, x, 4.95, Z1 - 0.15, 0, -1);
  k.box(16, 0.35, 17, -12, H + 0.15, -5, WHITE, { rough: 0.6 })
    .box(16.4, 0.8, 0.3, -12, H - 0.1, 3.6, WHITE, TRIM)
    .box(0.3, 0.8, 17.2, -20.1, H - 0.1, -5, WHITE, TRIM);
  for (const x of BAYS)
    k.box(2.6, 0.5, 9, x, H + 0.5, -5, GLASS, SHINE).box(
      3,
      0.2,
      9.4,
      x,
      H + 0.45,
      -5,
      PALE,
    );
  i.box(14.6, 0.08, 15.6, -12, H, -5, INSIDE).box(
    14.6,
    0.08,
    15.6,
    -12,
    0.14,
    -5,
    0xa9aca9,
    { rough: 0.4 },
  );
  for (const x of BAYS) {
    strip(i, inner, x, H - 0.25, -9, 3.4, 7);
    strip(i, inner, x, H - 0.25, -1.4, 3.4, 7);
  }
  rover(i, -15.5, -4);
  i.box(3.4, 1.8, 0.8, -8.5, 0.2, -12.2, RED, PAINT).box(
    2.4,
    1,
    4,
    -8.5,
    0.2,
    -5,
    STEEL,
    METAL,
  );
  ball(i, [1, 0.8, 1.7], -8.5, 1.9, -5, 0x9a8f7a, CLOTH);
  // The way across, all glass, with an airlock's collar at each end.
  k.box(6, 3.2, 3.4, -1.8, 0.15, -5, GLASS, { ...SHINE, lit: -0.9 }).box(
    6,
    0.25,
    3.9,
    -1.8,
    3.35,
    -5,
    WHITE,
    { rough: 0.5 },
  );
  for (const x of [-4.4, 0.4]) k.box(0.5, 3.6, 4.2, x, 0.15, -5, STEEL, METAL);
  // The clean room: a drum of cool glass between two white rings, under a dome.
  const [cx, cz, R] = [10, -5, 9];
  k.tube(R, R, 1.2, cx, 0.15, cz, WHITE, { rough: 0.5 }, 56)
    .tube(
      R - 0.35,
      R - 0.35,
      3.6,
      cx,
      1.35,
      cz,
      GLASS,
      { ...SHINE, lit: -1.1 },
      56,
    )
    .tube(R, R, 1.3, cx, 4.95, cz, WHITE, { rough: 0.5 }, 56)
    .tube(R + 0.05, R + 0.05, 0.35, cx, 5.4, cz, WHITE, TRIM, 56);
  for (let n = 0; n < 20; n++) {
    const a = (n * Math.PI) / 10;
    k.box(
      0.22,
      3.6,
      0.22,
      cx + Math.cos(a) * (R - 0.3),
      1.35,
      cz + Math.sin(a) * (R - 0.3),
      WHITE,
    );
  }
  k.add(
    new THREE.SphereGeometry(R - 0.4, 56, 14, 0, 2 * Math.PI, 0, Math.PI / 2)
      .scale(1, 0.42, 1)
      .translate(cx, 6.2, cz),
    WHITE,
    { rough: 0.4, metal: 0.1 },
  )
    .tube(2, 1.9, 1, cx, 9.6, cz, GLASS, { ...SHINE, lit: -1.4 }, 32)
    .tube(2.2, 2.2, 0.25, cx, 10.55, cz, WHITE, TRIM, 32);
  // What keeps its air clean, and a dish.
  for (const z of [-15.8, -17.6])
    k.box(5, 2, 1.4, 10, 0.15, z, STEEL, { rough: 0.6 })
      .tube(0.5, 0.5, 0.3, 11, 2.15, z, DARK, METAL, 18)
      .tube(0.5, 0.5, 0.3, 9, 2.15, z, DARK, METAL, 18);
  bent(
    k,
    [
      [7.6, 1.2, -16.2],
      [7, 1.4, -15],
      [7, 3.4, -13.6],
      [7.6, 4.8, -12.4],
    ],
    0.35,
    TIN,
    METAL,
    14,
  );
  k.tube(0.14, 0.1, 5, -18, H + 0.5, -11, WHITE, METAL, 10).add(
    new THREE.LatheGeometry(
      Array.from(
        { length: 10 },
        (_, n) =>
          new THREE.Vector2(Math.max(0.001, (n / 9) * 1.5), 0.5 * (n / 9) ** 2),
      ),
      32,
    )
      .rotateX(0.7)
      .translate(-18, H + 5.6, -11),
    WHITE,
    { rough: 0.5 },
  );
  // Out front a flatbed with something under a sheet, and cones all round it.
  k.box(3, 0.35, 7, 9, 0.95, 11.4, DARK);
  wheels(k, 9, 11.4, 1.3, [-2.6, -1.6, 2.4], 0.45, 0.36);
  sheet(
    k,
    26,
    18,
    (u, v) => {
      const x = (u - 0.5) * 2;
      const z = (v - 0.5) * 2;
      const edge = Math.max(Math.abs(x), Math.abs(z));
      const lump =
        1.9 * Math.sqrt(Math.max(0, 1 - edge ** 5)) * (1 - 0.16 * x * x) +
        0.55 * Math.exp(-(((x - 0.25) / 0.24) ** 2) - ((z + 0.3) / 0.26) ** 2);
      return [
        9 + x * (1.62 + 0.05 * Math.sin(9 * z)),
        1.3 + lump - (edge > 0.99 ? 0.45 + 0.08 * Math.sin(11 * (x + z)) : 0),
        11.4 + z * (3.2 + 0.05 * Math.sin(8 * x)),
      ];
    },
    0x5f7a86,
  );
  for (const z of [9.6, 11.4, 13.2])
    k.add(
      new THREE.TorusGeometry(1.86, 0.035, 6, 28, Math.PI)
        .scale(1, 1.1, 1)
        .translate(9, 1.3, z),
      YELLOW,
    );
  for (const [x, z] of [
    [6, 7.4],
    [12, 7.4],
    [6, 15.6],
    [12, 15.6],
    [5.4, 11.4],
    [12.6, 11.4],
  ])
    k.add(new THREE.ConeGeometry(0.24, 0.8, 14).translate(x, 0.6, z), 0xe0622a)
      .box(0.6, 0.06, 0.6, x, 0.18, z, 0xe0622a)
      .tube(0.17, 0.13, 0.16, x, 0.55, z, WHITE, {}, 14);
  rover(k, -2, 8.6);
  for (const [x, z] of [
    [-20.4, 18.4],
    [20.4, 18.4],
    [-20.4, -18.4],
    [20.4, -18.4],
    [1, 18.6],
  ])
    post(k, lamps, x, z, 5.5, 0.15, 9);
  for (const x of BAYS) {
    for (const s of [-3, 3]) k.box(0.16, 0.02, 9, x + s, 0.22, 8.4, WHITE);
    k.box(0.6, 0.2, 0.9, x, 5.3, Z1 + 0.7, DARK);
    lamps.push([x, 5.1, Z1 + 1, 5]);
  }
  const doors = BAYS.map((x): Door => {
    const d = new Kit();
    const at: [number, number, number] = [x, 4.95, Z1 - 0.42];
    d.box(5.98, 4.78, 0.1, 0, -4.78, 0, 0xbfc3c4, { rough: 0.5, metal: 0.25 });
    for (let y = 0.2; y < 4.7; y += 0.4)
      d.box(5.98, 0.05, 0.14, 0, -y, 0, STEEL, METAL);
    d.box(5.98, 0.35, 0.16, 0, -4.78, 0, YELLOW).box(
      3.6,
      0.5,
      0.14,
      0,
      -2,
      0,
      GLASS,
      SHINE,
    );
    return { geo: d.done(from(lamps, at)), at, go: [0, 0, 0], left: 0.05 };
  });
  return {
    still: both(k, lamps, i, inner),
    lamps,
    beacons: [[-18, H + 7.2, -11]],
    turning: [],
    doors,
  };
}
