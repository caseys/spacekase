import { texture, vec3 } from "three/tsl";
import * as THREE from "three/webgpu";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import posters from "./shack/posters.webp";
import { Kit, METAL } from "./buildings";
import type { Light } from "./runway";
import {
  BENCH,
  DOORWAY,
  LOT,
  RADIO,
  SHACK,
  shackLevel,
} from "../terrain/shack";

const TIN = 0x8fa89a;
const INSIDE = 0xd9cfb4;
const TRIM = 0xe8dfc6;
const ROOF = 0x5d6670;
const WOOD = 0x8a6a48;
const PLANK = 0x6f5238;
const DARK = 0x2c3136;
const CONCRETE = 0xa5a29a;
const STEEL = 0x7b8288;
const GLASS = 0x9fc7d6;
const OLIVE = 0x56603f;
const RED = new THREE.Color(0xff2a18);
/** How bright things are in there by the lamp. */
const LAMPLIGHT = 0.5;
/** What stands in there is made for its pilots, a metre tall: this much of the size it would have for us. */
const FITS = 0.6;
const WARM = new THREE.Color(0xffc56a);

/** The shack's door: its leaf, built round its hinge, which is at `at` (runway's axes) and swings out by `swing`. */
export interface ShackDoor {
  geo: THREE.BufferGeometry;
  at: [number, number, number];
  /** The posters on the walls in there, from the same place: they stay where they are. */
  posters: THREE.BufferGeometry;
}

/** The posters, in the order of the picture (three across, two down): where the middle of each hangs, shack's axes, which way it faces (0: +z), and how crooked. */
const POSTER = { w: 0.56, h: 0.82 };
const HUNG: [x: number, y: number, z: number, faces: number, askew: number][] =
  [
    [2.375, 1.2, -1.2, -1, 0.012],
    [2.375, 1.22, -0.45, -1, -0.02],
    [2.375, 1.2, 0.3, -1, 0.006],
    [-2.375, 1.2, -1.25, 1, -0.012],
    [-0.27, 1.24, 1.875, 2, 0.015],
    [-2.375, 1.22, -0.45, 1, 0.018],
  ];
function hung(from: [number, number, number]) {
  return mergeGeometries(
    HUNG.map(([x, y, z, faces, askew], i) => {
      const g = new THREE.PlaneGeometry(POSTER.w, POSTER.h);
      const uv = g.attributes.uv;
      for (let k = 0; k < 4; k++)
        uv.setXY(
          k,
          ((i % 3) + uv.getX(k)) / 3,
          (1 - Math.floor(i / 3) + uv.getY(k)) / 2,
        );
      return g
        .rotateZ(askew)
        .rotateY((faces * Math.PI) / 2)
        .translate(x - from[0], y - from[1], z - from[2]);
    }),
  );
}
let paper: THREE.MeshStandardNodeMaterial | null = null;
/** Paper by the lamp of the room, as all else in there is lit. */
export function posterPaper() {
  if (paper) return paper;
  const map = new THREE.TextureLoader().load(posters);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  paper = new THREE.MeshStandardNodeMaterial({ roughness: 0.8 });
  const ink = texture(map) as any;
  paper.colorNode = ink.rgb;
  paper.emissiveNode = ink.rgb.mul(vec3(1, 0.86, 0.66)).mul(LAMPLIGHT);
  return paper;
}

/**
 * A small tin hut by the start of a runway: a door that opens, a window, a bench, and a guyed mast with a red light;
 * inside, a radio desk with its set, a chair, a shelf, a cabinet, a map and a lamp. One merged geometry (the door
 * apart, as it moves), and the parts too small to see from far off drop out by themselves (Kit). ground: how high the
 * ground is at x, z. x, z is its middle, in the runway's own axes; what of it is solid is in terrain/shack.ts.
 */
export function radioShack(
  k: Kit,
  lights: Light[],
  x: number,
  z: number,
  ground: (x: number, z: number) => number,
): ShackDoor {
  const hw = SHACK.along / 2;
  const hd = SHACK.deep / 2;
  const H = SHACK.high;
  const T = 0.1;
  const { y, low } = shackLevel(x, z, ground);
  const foot = y - low + 0.1;
  k.box(SHACK.along + 0.4, foot, SHACK.deep + 0.4, x, y - foot, z, CONCRETE);
  // Floorboards, and walls of tin outside, painted board inside.
  k.room = LAMPLIGHT;
  k.box(SHACK.along - 0.1, 0.03, SHACK.deep - 0.1, x, y, z, PLANK);
  k.room = 0;
  const tin = { rough: 0.55, metal: 0.3 };
  const wall = (
    w: number,
    h: number,
    d: number,
    cx: number,
    cy: number,
    cz: number,
  ) => {
    k.box(w, h, d, x + cx, y + cy, z + cz, TIN, tin);
  };
  wall(SHACK.along, H, T, 0, 0, -hd + T / 2);
  wall(T, H, SHACK.deep, -hw + T / 2, 0, 0);
  wall(T, H, SHACK.deep, hw - T / 2, 0, 0);
  // The front, round the doorway and the window.
  const { x0, x1, h } = DOORWAY;
  const [w0, w1, s0, s1] = [0.35, 1.85, 0.75, 1.65];
  wall(x0 + hw, H, T, (x0 - hw) / 2, 0, hd - T / 2);
  wall(x1 - x0, H - h, T, (x0 + x1) / 2, h, hd - T / 2);
  wall(w0 - x1, H, T, (x1 + w0) / 2, 0, hd - T / 2);
  wall(hw - w1, H, T, (w1 + hw) / 2, 0, hd - T / 2);
  wall(w1 - w0, s0, T, (w0 + w1) / 2, 0, hd - T / 2);
  wall(w1 - w0, H - s1, T, (w0 + w1) / 2, s1, hd - T / 2);
  // Painted board on the inside of all four, and a ceiling. The lamp is on in there.
  k.room = LAMPLIGHT;
  for (const [w, d, cx, cz] of [
    [SHACK.along - 0.2, 0.02, 0, -hd + T + 0.01],
    [0.02, SHACK.deep - 0.2, -hw + T + 0.01, 0],
    [0.02, SHACK.deep - 0.2, hw - T - 0.01, 0],
  ])
    k.box(w, H - 0.05, d, x + cx, y + 0.03, z + cz, INSIDE);
  // (The front, round the doorway and the window.)
  for (const [a0, a1, b0, b1] of [
    [-hw, x0, 0, H],
    [x0, x1, h, H],
    [x1, w0, 0, H],
    [w1, hw, 0, H],
    [w0, w1, 0, s0],
    [w0, w1, s1, H],
  ])
    k.box(
      a1 - a0,
      b1 - b0,
      0.02,
      x + (a0 + a1) / 2,
      y + b0,
      z + hd - T - 0.01,
      INSIDE,
    );
  k.box(SHACK.along - 0.2, 0.04, SHACK.deep - 0.2, x, y + H - 0.2, z, INSIDE); // (under the roof's slope)
  k.room = 0;
  // Corner boards, and trim round the door and window.
  for (const a of [-1, 1]) {
    for (const b of [-1, 1]) {
      k.box(0.14, H, 0.14, x + a * hw, y, z + b * hd, TRIM);
    }
  }
  k.box(
    x1 - x0 + 0.2,
    0.12,
    0.12,
    x + (x0 + x1) / 2,
    y + h,
    z + hd + 0.02,
    TRIM,
  );
  for (const e of [x0, x1]) k.box(0.1, h, 0.12, x + e, y, z + hd + 0.02, TRIM);
  k.box(
    w1 - w0 + 0.2,
    0.1,
    0.12,
    x + (w0 + w1) / 2,
    y + s1,
    z + hd + 0.02,
    TRIM,
  );
  k.box(
    w1 - w0 + 0.3,
    0.08,
    0.25,
    x + (w0 + w1) / 2,
    y + s0 - 0.08,
    z + hd + 0.1,
    TRIM,
  );
  k.box(
    w1 - w0,
    s1 - s0,
    0.03,
    x + (w0 + w1) / 2,
    y + s0,
    z + hd - T / 2,
    GLASS,
    {
      rough: 0.15,
      lit: 0.12,
    },
  );
  k.box(0.05, s1 - s0, 0.06, x + (w0 + w1) / 2, y + s0, z + hd - T / 2, TRIM);
  // Roof: a shallow slope to the back, over the walls.
  k.add(
    new THREE.BoxGeometry(SHACK.along + 0.7, 0.14, SHACK.deep + 0.7)
      .rotateX(-0.09)
      .translate(x, y + H + 0.1, z),
    ROOF,
    METAL,
  );
  // Step, and the bench under the window.
  k.box(1.4, 0.2, 0.6, x + (x0 + x1) / 2, y - 0.2, z + hd + 0.35, CONCRETE);
  const [bx, bz] = [x + 1.1, z + hd + 0.4];
  k.box(1.3, 0.06, 0.28, bx, y + 0.24, bz, WOOD);
  for (const s of [-0.5, 0.5]) k.box(0.06, 0.24, 0.24, bx + s, y, bz, WOOD);

  // ---- Inside -----------------------------------------------------------------------------------------------
  k.room = LAMPLIGHT;
  const back = z - hd + T;
  /** What is added from here on is that size, about this point on the floor. */
  const fitting = (px: number, pz: number) => {
    k.place = new THREE.Matrix4()
      .makeTranslation(px, y, pz)
      .multiply(new THREE.Matrix4().makeScale(FITS, FITS, FITS))
      .multiply(new THREE.Matrix4().makeTranslation(-px, -y, -pz));
  };
  fitting(x + RADIO.x, back);
  // The radio desk along the back wall: top, legs, a drawer.
  const [d0, d1] = [-0.4, 2.35];
  const dm = x + (d0 + d1) / 2;
  k.box(d1 - d0, 0.05, 0.75, dm, y + 0.73, back + 0.37, WOOD);
  for (const lx of [d0 + 0.06, d1 - 0.06])
    k.box(0.06, 0.73, 0.65, x + lx, y, back + 0.37, PLANK);
  k.box(0.6, 0.18, 0.6, x + d1 - 0.4, y + 0.53, back + 0.37, PLANK);
  // The set itself: a case with a lit dial, knobs and a meter; a speaker beside it, a microphone on a stand, a log.
  const top = y + 0.78;
  const [rx, rz] = [x + RADIO.x, back + 0.25];
  k.box(0.62, 0.34, 0.36, rx, top, rz, OLIVE, { rough: 0.6, metal: 0.2 });
  k.box(0.56, 0.02, 0.02, rx, top + 0.33, rz + 0.18, STEEL, METAL);
  k.box(0.3, 0.09, 0.01, rx - 0.1, top + 0.2, rz + 0.185, 0xffcf70, {
    lit: 1.6,
  });
  k.box(0.1, 0.07, 0.01, rx + 0.18, top + 0.21, rz + 0.185, 0xf2ecd8, {
    lit: 0.5,
  });
  for (const [kx, ky] of [
    [-0.2, 0.07],
    [-0.05, 0.07],
    [0.1, 0.07],
    [0.22, 0.08],
  ])
    k.add(
      new THREE.CylinderGeometry(0.025, 0.025, 0.03, 10)
        .rotateX(Math.PI / 2)
        .translate(rx + kx, top + ky, rz + 0.19),
      DARK,
    );
  k.add(
    new THREE.SphereGeometry(0.018, 8, 6).translate(
      rx + 0.25,
      top + 0.25,
      rz + 0.19,
    ),
    0x60ff70,
    { lit: 2.5 },
  );
  k.box(0.24, 0.24, 0.2, rx + 0.5, top, rz, DARK);
  k.add(
    new THREE.CircleGeometry(0.08, 12).translate(
      rx + 0.5,
      top + 0.12,
      rz + 0.101,
    ),
    0x1a1c1e,
  );
  k.box(0.12, 0.02, 0.1, rx - 0.55, top, rz + 0.2, DARK);
  k.bar(
    [rx - 0.55, top + 0.02, rz + 0.2],
    [rx - 0.5, top + 0.26, rz + 0.24],
    0.01,
    STEEL,
  );
  k.add(
    new THREE.CylinderGeometry(0.03, 0.025, 0.08, 10)
      .rotateX(0.5)
      .translate(rx - 0.49, top + 0.29, rz + 0.25),
    DARK,
  );
  k.box(0.3, 0.03, 0.22, rx - 0.1, top, rz + 0.32, 0x7a2f26);
  k.box(0.28, 0.005, 0.2, rx - 0.1, top + 0.031, rz + 0.32, 0xeee6d0);
  k.tube(0.04, 0.04, 0.1, x + d1 - 0.25, top, back + 0.5, 0xd8d2c4, {}, 10);
  // A shelf over the desk with a spare set and binders.
  const sy = y + 1.55;
  k.box(1.8, 0.04, 0.3, dm, sy, back + 0.15, WOOD);
  for (const sx of [-0.8, 0.8])
    k.bar(
      [dm + sx, sy, back + 0.02],
      [dm + sx, sy - 0.25, back + 0.02],
      0.02,
      DARK,
    );
  k.box(0.45, 0.26, 0.24, dm - 0.5, sy + 0.04, back + 0.15, 0x4a4f54, METAL);
  [0x2f4a6e, 0x8a3a2a, 0x3d5c3a, 0xb59a48, 0x2f4a6e].forEach((c, i) =>
    k.box(0.06, 0.28, 0.24, dm + 0.15 + i * 0.08, sy + 0.04, back + 0.15, c),
  );
  // A chair at the desk, turned a little.
  const cx = rx - 0.1;
  const cz = back + 1.15;
  const chair = new Kit();
  chair.box(0.45, 0.05, 0.45, 0, 0.45, 0, WOOD);
  for (const [lx, lz] of [
    [-0.19, -0.19],
    [0.19, -0.19],
    [-0.19, 0.19],
    [0.19, 0.19],
  ])
    chair.box(0.04, 0.45, 0.04, lx, 0, lz, PLANK);
  for (const lx of [-0.19, 0.19])
    chair.box(0.04, 0.5, 0.04, lx, 0.5, 0.2, PLANK);
  chair.box(0.42, 0.18, 0.03, 0, 0.78, 0.2, WOOD);
  k.add(chair.done([]).rotateY(0.25).translate(cx, y, cz), WOOD);
  k.place = null;
  // A map of the base on the back wall to the left, a clock, a calendar.
  k.box(1.2, 0.8, 0.02, x - 1.4, y + 0.85, back + 0.02, 0xe6dcc0);
  k.box(0.9, 0.5, 0.025, x - 1.4, y + 1, back + 0.03, 0x8fb0a0);
  k.box(0.5, 0.06, 0.026, x - 1.45, y + 1.15, back + 0.031, TAR_LINE);
  k.add(
    new THREE.CylinderGeometry(0.13, 0.13, 0.04, 16)
      .rotateX(Math.PI / 2)
      .translate(x + 0.1, y + 1.55, back + 0.03),
    0xf4f0e4,
  );
  k.box(0.22, 0.3, 0.01, x + 2.05, y + 0.75, back + 0.02, 0xf1ede2);
  // A cabinet in the front corner, a heater, a coat on a peg, a rug.
  fitting(x + hw - T, z + hd - T);
  k.box(0.5, 1.3, 0.5, x + hw - 0.38, y, z + hd - 0.45, 0x6d7a70, {
    rough: 0.5,
    metal: 0.4,
  });
  for (const dy of [0.35, 0.75, 1.1])
    k.box(0.16, 0.03, 0.02, x + hw - 0.38, y + dy, z + hd - 0.71, STEEL, METAL);
  fitting(x - hw + T, z);
  k.box(0.5, 0.5, 0.18, x - hw + 0.3, y, z - 0.3, 0x9a3b2e, {
    rough: 0.5,
    metal: 0.4,
  });
  k.box(0.06, 0.06, 0.06, x - hw + 0.14, y + 1.7, z + 0.6, DARK);
  k.box(0.04, 0.8, 0.35, x - hw + 0.18, y + 0.9, z + 0.6, 0xd08a2e);
  k.place = null;
  k.box(1.6, 0.01, 1.0, x + 0.3, y + 0.03, z + 0.2, 0x7a3e32);
  // A workbench under the window: a thick top on trestles, a vise, a half-built fin can, a tube and some tools.
  const [LONG, DEEP] = [BENCH.long / FITS, BENCH.deep / FITS];
  const [wx, wz] = [x + BENCH.x, z + hd - T - DEEP / 2];
  fitting(wx, z + hd - T);
  k.box(LONG, 0.06, DEEP, wx, y + 0.8, wz, WOOD);
  for (const lx of [-1, 1])
    for (const lz of [-1, 1])
      k.box(
        0.07,
        0.8,
        0.07,
        wx + lx * (LONG / 2 - 0.1),
        y,
        wz + lz * (DEEP / 2 - 0.07),
        PLANK,
      );
  k.box(LONG - 0.2, 0.04, DEEP - 0.1, wx, y + 0.22, wz, PLANK);
  const on = y + 0.86;
  k.box(0.12, 0.12, 0.16, wx - 0.7, on, wz - 0.12, 0x3f5f7a, METAL);
  k.bar(
    [wx - 0.7, on + 0.05, wz - 0.32],
    [wx - 0.7, on + 0.05, wz - 0.2],
    0.012,
    STEEL,
  );
  k.add(
    new THREE.CylinderGeometry(0.06, 0.06, 0.55, 14)
      .rotateZ(Math.PI / 2)
      .translate(wx - 0.1, on + 0.06, wz + 0.05),
    0xe9e4d6,
  );
  k.add(
    new THREE.ConeGeometry(0.06, 0.16, 14)
      .rotateZ(-Math.PI / 2)
      .translate(wx + 0.255, on + 0.06, wz + 0.05),
    0xc8472e,
  );
  for (const s of [-1, 1])
    k.box(
      0.14,
      0.012,
      0.09,
      wx - 0.3,
      on + 0.055,
      wz + 0.05 + s * 0.1,
      0xc8472e,
    );
  k.box(0.26, 0.012, 0.03, wx + 0.55, on, wz - 0.1, STEEL, METAL);
  k.box(0.2, 0.14, 0.14, wx + 0.62, on, wz + 0.12, 0x9a3b2e, METAL);
  k.place = null;
  // A lamp over the desk, lit.
  k.bar(
    [dm, y + H - 0.04, back + 0.9],
    [dm, y + H - 0.4, back + 0.9],
    0.01,
    DARK,
  );
  k.add(
    new THREE.ConeGeometry(0.18, 0.14, 12, 1, true).translate(
      dm,
      y + H - 0.45,
      back + 0.9,
    ),
    0x3d4a3f,
    METAL,
  );
  k.add(
    new THREE.SphereGeometry(0.05, 8, 6).translate(dm, y + H - 0.5, back + 0.9),
    0xfff0c8,
    { lit: 3 },
  );
  lights.push({
    at: new THREE.Vector3(dm, y + H - 0.52, back + 0.9),
    color: WARM,
    size: 0.5,
  });

  k.room = 0;
  parking(k, x, z, y, ground);
  // ---- The mast at the back corner, a lattice of three legs' worth in one thin tube, guyed to the ground ----
  const [mx, mz] = [x + hw - 0.5, z - hd - 0.3];
  const tall = 9;
  const mg = ground(mx, mz);
  k.box(0.7, 0.3, 0.7, mx, mg - 0.1, mz, CONCRETE);
  k.tube(0.05, 0.03, tall, mx, mg, mz, STEEL, METAL, 6);
  for (const hh of [2.5, 5, 7.5]) {
    k.bar([mx - 0.3, mg + hh, mz], [mx + 0.3, mg + hh, mz], 0.025, STEEL);
  }
  k.bar([mx, mg + 6, mz], [mx - 2.4, y + H + 0.05, z + 0.4], 0.012, DARK);
  for (const [gx, gz] of [
    [3.2, -2.8],
    [-3.5, -2.8],
    [3.4, 1.6],
  ]) {
    const [ex, ez] = [mx + gx, mz + gz];
    k.bar([mx, mg + 6, mz], [ex, ground(ex, ez), ez], 0.012, DARK);
  }
  k.add(
    new THREE.SphereGeometry(0.14, 8, 6).translate(mx, mg + tall + 0.1, mz),
    0xff4030,
    { lit: 2.2, rough: 0.3 },
  );
  lights.push({
    at: new THREE.Vector3(mx, mg + tall + 0.15, mz),
    color: RED,
    size: 1.6,
    flash: 2.2,
  });

  // ---- The door: planks on a frame, built round its hinge so it can swing -----------------------------------
  const W = x1 - x0 - 0.04;
  const d = new Kit();
  d.box(W, h - 0.04, 0.05, W / 2, 0, 0, WOOD);
  for (const by of [0.25, 1, 1.7])
    d.box(W - 0.08, 0.1, 0.03, W / 2, by, 0.035, PLANK);
  d.box(0.04, 0.12, 0.06, W - 0.12, 0.95, 0.06, 0xd8c070, METAL);
  d.box(0.04, 0.12, 0.06, W - 0.12, 0.95, -0.06, 0xd8c070, METAL);
  const hinge: [number, number, number] = [x0 + 0.02, 0, hd - 0.03];
  return {
    geo: d.done([]),
    at: [x + hinge[0], y, z + hinge[2]],
    posters: hung(hinge),
  };
}
const TAR_LINE = 0x3b3d41;

const GRAVEL = 0x8f8674;
/** The lot beside it: gravel with a few bays, a path to the door, a sign, and the van. */
function parking(
  k: Kit,
  x: number,
  z: number,
  y: number,
  ground: (x: number, z: number) => number,
) {
  const { hx, hz } = LOT;
  const [lx, lz] = [x + LOT.x, z + LOT.z];
  /** Laid on the ground piece by piece, m over it. */
  const lay = (
    x0: number,
    x1: number,
    z0: number,
    z1: number,
    over: number,
    color: number,
    piece = 2,
  ) => {
    const nx = Math.max(1, Math.round((x1 - x0) / piece));
    const nz = Math.max(1, Math.round((z1 - z0) / piece));
    const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0, nx, nz)
      .rotateX(-Math.PI / 2)
      .translate((x0 + x1) / 2, 0, (z0 + z1) / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++)
      p.setY(i, ground(p.getX(i), p.getZ(i)) + over);
    g.computeVertexNormals();
    k.add(g, color, { rough: 0.95 });
  };
  lay(lx - hx, lx + hx, lz - hz, lz + hz, 0.07, GRAVEL);
  lay(lx + hx - 0.1, x - 0.7, z + 2.35, z + 3.75, 0.06, GRAVEL);
  // Bays along the shack's side of it, with a sleeper to stop at in each.
  const old = 0xd8d2c0;
  for (let i = 0; i < 5; i++) {
    const a = lx - 6.4 + i * 3.2;
    lay(a - 0.05, a + 0.05, lz + 0.8, lz + 5.6, 0.085, old, 2.4);
    if (i === 4) continue;
    const [sx, sz] = [a + 1.6, lz + 5.5];
    k.box(1.9, 0.16, 0.2, sx, ground(sx, sz) + 0.04, sz, PLANK);
  }
  // The sign where the road comes in.
  const [px, pz] = [lx + 4.6, lz - hz - 1.2];
  const g = ground(px, pz);
  for (const s of [-0.8, 0.8]) k.box(0.1, 2, 0.1, px + s, g, pz, PLANK);
  k.box(2.1, 0.75, 0.07, px, g + 1.25, pz, 0x2b5a63);
  k.box(1.9, 0.55, 0.08, px, g + 1.35, pz, TRIM);
  k.box(1.2, 0.09, 0.09, px - 0.1, g + 1.68, pz, 0xc8472e);
  k.box(1.5, 0.07, 0.09, px, g + 1.48, pz, DARK);
  van(k, lx - 1.6, ground(lx - 1.6, lz + 3) + 0.08, lz + 2.9);
  void y;
}
/** A round little van in two colors, its nose to +z. */
function van(k: Kit, x: number, y: number, z: number) {
  const [low, high] = [0x2f7f86, 0xf0e6cd];
  const body = (
    w: number,
    h: number,
    long: number,
    up: number,
    color: number,
    round: number,
  ) => {
    const s = new THREE.Shape();
    const [a, b, r] = [w / 2, h, round];
    s.moveTo(-a, 0);
    s.lineTo(a, 0);
    s.lineTo(a, b - r);
    s.quadraticCurveTo(a, b, a - r, b);
    s.lineTo(-a + r, b);
    s.quadraticCurveTo(-a, b, -a, b - r);
    const g = new THREE.ExtrudeGeometry(s, {
      depth: long - 0.24,
      bevelSize: 0.1,
      bevelThickness: 0.12,
      bevelSegments: 3,
      curveSegments: 5,
    }).translate(x, y + up, z - long / 2 + 0.12);
    k.add(g, color, { rough: 0.3, metal: 0.1 });
  };
  body(1.6, 0.72, 4.3, 0.38, low, 0.06);
  body(1.54, 0.86, 4.1, 1.16, high, 0.3);
  k.box(1.76, 0.05, 4.34, x, y + 1.13, z, STEEL, METAL);
  const glass = { rough: 0.1, metal: 0.4 };
  const pane = 0x23323a;
  for (const s of [-1, 1]) {
    for (const [at, long] of [
      [1.35, 0.8],
      [0.35, 0.95],
      [-0.75, 0.95],
      [-1.62, 0.55],
    ])
      k.box(0.03, 0.46, long, x + s * 0.875, y + 1.28, z + at, pane, glass);
    for (const at of [1.3, -1.3])
      for (const [r, w, c] of [
        [0.33, 0.2, 0x1d1e20],
        [0.18, 0.22, high],
        [0.07, 0.24, STEEL],
      ])
        k.add(
          new THREE.CylinderGeometry(r, r, w, 18)
            .rotateZ(Math.PI / 2)
            .translate(x + s * 0.74, y + 0.33, z + at),
          c,
        );
    k.add(
      new THREE.CylinderGeometry(0.13, 0.13, 0.06, 14)
        .rotateX(Math.PI / 2)
        .translate(x + s * 0.56, y + 0.82, z + 2.17),
      0xfff3cf,
      { rough: 0.15 },
    );
    k.box(0.12, 0.2, 0.04, x + s * 0.68, y + 0.75, z - 2.16, 0xb3271c);
    k.box(0.66, 0.44, 0.04, x + s * 0.36, y + 1.3, z + 2.07, pane, glass);
  }
  k.box(1.0, 0.4, 0.04, x, y + 1.32, z - 2.06, pane, glass);
  for (const e of [2.24, -2.24])
    k.box(1.74, 0.14, 0.1, x, y + 0.42, z + e, 0xd9dcdc, METAL);
  // What the club takes along: a rack, with a ladder and a box on it.
  for (const e of [-1.1, 0, 1.1])
    k.box(1.4, 0.04, 0.05, x, y + 2.08, z + e, STEEL, METAL);
  for (const s of [-0.18, 0.18])
    k.box(0.05, 0.05, 3, x + 0.4 + s, y + 2.12, z, WOOD);
  k.box(0.6, 0.3, 0.9, x - 0.35, y + 2.12, z - 0.5, 0x8a3a2a);
}
