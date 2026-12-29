import * as THREE from "three/webgpu";
import { Kit, METAL } from "./buildings";
import type { Lamp } from "./buildings";
import { WAY, type CrewRoute } from "../sim/tower";
import { crewWay, type CrewWay } from "./crewWay";
import {
  CON2,
  DRK,
  GLS,
  LAMPHEAD,
  PAINT,
  PALE,
  RED,
  RED_LIT,
  ROUGH,
  STL,
  WHT,
  YEL,
  blk,
  fine,
  lerp,
  orb,
  piece,
  pipe,
  site,
  still,
  type Finish,
  type Pose,
  type PadModel,
} from "./launchPads";

/**
 * The towers that stand on the pads: the mast of the steel deck pad, the heavy tower and the catch tower. The ship is on
 * the y axis, the tower behind it on −z. Every arm turns about a hinge on the tower's front corners and is posed by a
 * function from 0 (against the ship) to 1 (swung clear); the lift, the crane and the carriage have theirs too.
 */
const TINT: Finish = { tint: 1, rough: 0.5, metal: 0.2 };
const WHITE_STEEL = 0xdfe1df;
const BAND = 0xd9602e;
const STEELTRUSS = 0xc7cacb;
/** How far the front of a tower is from the ship's axis, beyond its hull. */
const gap = (r: number) => r + 8;

export interface TowerSpec {
  /** The height of the frame, m (the crane stands on top of it). */
  height: number;
  /** The radius of the ship it serves, m. */
  r: number;
  /** The heights of the fuel arms, one for each stage. */
  fuel: number[];
  /** The height of the crew arm's floor. */
  crew: number;
  /** The height of the crane's mast on top (14). */
  mast?: number;
  /** How far out the hull is at a height, if it isn't r all the way. */
  hull?: (y: number) => number;
  /** How stout the fuel arms are (1.7: for a ship as wide as they come). */
  arm?: number;
  /** The crew go up inside it and over a bridge from its corner (crewWay.ts): its front is free for the catching arms. */
  route?: CrewRoute;
  /** It begins on a platform: how far its legs go on down to the ground. */
  below?: number;
}
export interface Tower extends PadModel {
  /** Swing the crew arm away (1) or back to the hatch (0). */
  crew: Pose;
  /** The same for the fuel arm of each stage. */
  fuel: Pose[];
  /** The lift: 0 down at the foot, 1 at the crew arm. */
  lift: Pose;
  /** The crane on top: swung over the ship (0) .. away (1); its trolley in (0) .. out (1); its hook up (0) .. down (1). */
  crane: { turn: Pose; trolley: Pose; hook: Pose; over: number };
  /** The crane holds something r from the tower's middle, a (rad) round from the ship's place toward −x, its hook at height y over the tower's foot. */
  hold(r: number, a: number, y: number): void;
  /** The catching arms and their carriage, on the catch tower only: the carriage low (0) .. high (1), the arms open (0) .. closed (1), and spread wide below 0. */
  catcher: {
    carriage: Pose;
    jaws: Pose;
    low: number;
    high: number;
    top: number;
  } | null;
  /** The crew's way up inside it, if there is a hatch to go to. */
  way?: CrewWay;
}
/** How much of the ship's side a person walking on the arm sees. */
const DOORW = 0.9;

/** A square lattice frame, legs at the corners, rings and a pair of crossed diagonals in each bay. */
function frame(
  k: Kit,
  cx: number,
  cz: number,
  hx: number,
  hz: number,
  y0: number,
  y1: number,
  bay: number,
  leg: number,
  bar: number,
  color: number,
  banded = false,
  /** Its lowest bay is open all round, to walk in. */ open = false,
  /** The side the crew come out of is open too, where they do. */ route?: CrewRoute,
) {
  const n = Math.max(1, Math.round((y1 - y0) / bay));
  const dy = (y1 - y0) / n;
  const C: [number, number][] = [
    [cx - hx, cz - hz],
    [cx + hx, cz - hz],
    [cx + hx, cz + hz],
    [cx - hx, cz + hz],
  ];
  for (let b = 0; b < n; b++) {
    const ya = y0 + b * dy;
    const col = banded && b >= n - 3 ? (b % 2 ? BAND : WHT) : color;
    for (const [x, z] of C) k.box(leg, dy, leg, x, ya, z, col, PAINT);
  }
  for (let b = 0; b <= n; b++) {
    const y = y0 + b * dy;
    if (open && !b) continue;
    for (let i = 0; i < 4; i++) {
      const [xa, za] = C[i];
      const [xb, zb] = C[(i + 1) % 4];
      k.bar([xa, y, za], [xb, y, zb], bar, color, PAINT);
      if (
        route &&
        i === (route.flip > 0 ? 3 : 1) &&
        y < route.y + 3 &&
        y + dy > route.y
      )
        continue;
      if (b < n && fine()) {
        const y2 = y + dy;
        k.bar([xa, y, za], [xb, y2, zb], bar * 0.7, color, PAINT);
        k.bar([xb, y, zb], [xa, y2, za], bar * 0.7, color, PAINT);
      } else if (b < n)
        k.bar([xa, y, za], [xb, y + dy, zb], bar * 0.8, color, PAINT);
    }
  }
}
/** Stairs from (x, y, z) going along dir (+x −x +z −z), run m long and rise high, w wide (centred on the lane), its underside thick below the steps. */
function stairs(
  k: Kit,
  [x, y, z]: [number, number, number],
  dir: "+x" | "-x" | "+z" | "-z",
  run: number,
  rise: number,
  w: number,
  thick: number,
  color: number,
  railColor = YEL,
) {
  const n = Math.max(2, Math.round(rise / 0.22));
  const s = new THREE.Shape();
  s.moveTo(0, -thick);
  s.lineTo(0, 0);
  for (let i = 0; i < n; i++) {
    s.lineTo((i / n) * run, ((i + 1) / n) * rise);
    s.lineTo(((i + 1) / n) * run, ((i + 1) / n) * rise);
  }
  s.lineTo(run, rise - thick);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, {
    depth: w,
    bevelEnabled: false,
  }).translate(0, 0, -w / 2);
  const rot = { "+x": 0, "-x": Math.PI, "+z": -Math.PI / 2, "-z": Math.PI / 2 }[
    dir
  ];
  g.rotateY(rot).translate(x, y, z);
  k.add(g, color, ROUGH);
  // handrails on both sides, a post at each end and in the middle
  const u: [number, number] = {
    "+x": [1, 0],
    "-x": [-1, 0],
    "+z": [0, 1],
    "-z": [0, -1],
  }[dir] as [number, number];
  const v: [number, number] = [-u[1], u[0]];
  for (const sd of [-1, 1]) {
    const o = (a: number, h: number): [number, number, number] => [
      x + u[0] * run * a + v[0] * sd * (w / 2),
      y + rise * a + h,
      z + u[1] * run * a + v[1] * sd * (w / 2),
    ];
    k.bar(o(0, 1), o(1, 1), 0.04, railColor, PAINT);
    k.bar(o(0, 0.55), o(1, 0.55), 0.03, railColor, PAINT);
    for (const a of fine() ? [0, 0.5, 1] : [0, 1])
      k.bar(o(a, 0), o(a, 1), 0.04, railColor, PAINT);
  }
}
/** A railed deck: a grating with a yellow rail on the sides named. */
function deck(
  k: Kit,
  [x0, x1]: [number, number],
  y: number,
  [z0, z1]: [number, number],
  rails: ("n" | "s" | "e" | "w")[],
  color = STL,
) {
  blk(k, [x0, x1], [y - 0.15, y], [z0, z1], color, { rough: 0.6, metal: 0.2 });
  const rail = (a: [number, number], b: [number, number]) => {
    k.bar([a[0], y + 1.1, a[1]], [b[0], y + 1.1, b[1]], 0.05, YEL, PAINT);
    k.bar([a[0], y + 0.55, a[1]], [b[0], y + 0.55, b[1]], 0.04, YEL, PAINT);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const posts = Math.max(1, Math.round(len / (fine() ? 2 : 6)));
    for (let i = 0; i <= posts; i++) {
      const x = lerp(a[0], b[0], i / posts);
      const z = lerp(a[1], b[1], i / posts);
      k.bar([x, y, z], [x, y + 1.1, z], 0.05, YEL, PAINT);
    }
  };
  if (rails.includes("n")) rail([x0, z1], [x1, z1]);
  if (rails.includes("s")) rail([x0, z0], [x1, z0]);
  if (rails.includes("w")) rail([x0, z0], [x0, z1]);
  if (rails.includes("e")) rail([x1, z0], [x1, z1]);
}

/** The crew arm: a railed walkway with a white room at its end. The hinge is the origin, the arm lies along +z. */
function crewArm(k: Kit, L: number, lamps: Lamp[], big: number) {
  const W = DOORW * big;
  const room = 3.4 * big;
  // the hinge pin, a collar in the livery colour
  k.add(
    new THREE.CylinderGeometry(0.28, 0.28, 2.6, 14).translate(0, 0.2, 0),
    STL,
    METAL,
  );
  k.tube(0.45, 0.45, 0.5, 0, -0.9, 0, 0, TINT, 14);
  // floor, side girders and a truss under it
  blk(k, [-W, W], [-0.12, 0], [0.3, L - room], STL, { rough: 0.6, metal: 0.2 });
  for (const s of [-1, 1]) {
    blk(
      k,
      [s * W - 0.12, s * W + 0.12],
      [-0.9, 0],
      [0.3, L - room],
      0xe8eaec,
      PAINT,
    );
    const bays = Math.max(2, Math.round((L - room - 0.3) / 2));
    for (let i = 0; i < bays; i++) {
      const za = 0.3 + (i * (L - room - 0.3)) / bays;
      const zb = 0.3 + ((i + 1) * (L - room - 0.3)) / bays;
      k.bar(
        [s * W, i % 2 ? -0.1 : -0.85, za],
        [s * W, i % 2 ? -0.85 : -0.1, zb],
        0.05,
        WHT,
        PAINT,
      );
    }
    // rails
    k.bar([s * W, 1.1, 0.3], [s * W, 1.1, L - room], 0.05, YEL, PAINT);
    k.bar([s * W, 0.55, 0.3], [s * W, 0.55, L - room], 0.04, YEL, PAINT);
    const n = Math.max(2, Math.round((L - room) / 2));
    for (let i = 0; i <= n; i++) {
      const z = 0.3 + (i * (L - room - 0.3)) / n;
      k.bar([s * W, 0, z], [s * W, 1.1, z], 0.05, YEL, PAINT);
    }
  }
  // the white room: panels, a window band, a roof unit, a bellows at the tip
  blk(
    k,
    [-W - 0.4, W + 0.4],
    [-0.9, 2.6 * big],
    [L - room, L - 0.35],
    WHT,
    PAINT,
  );
  blk(
    k,
    [-W - 0.45, W + 0.45],
    [1.2 * big, 1.8 * big],
    [L - room + 0.3, L - 0.6],
    GLS,
    { rough: 0.2 },
  );
  blk(
    k,
    [-W - 0.2, W + 0.2],
    [2.6 * big, 2.8 * big],
    [L - room - 0.1, L - 0.2],
    STL,
    METAL,
  );
  blk(
    k,
    [-0.8, 0.8],
    [2.8 * big, 3.2 * big],
    [L - room + 0.6, L - room + 1.8],
    PALE,
    METAL,
  );
  blk(k, [-W + 0.1, W - 0.1], [-0.6, 2.2 * big], [L - 0.35, L], DRK, {
    rough: 0.95,
  });
  k.box(0.7, 0.2, 0.5, 0, 2.6 * big, L - 0.7, WHT, { rough: 0.3, lit: 1.3 });
  lamps.push([0, 2.4 * big, L - 0.5, 9]);
  // a bracing strut from the hinge to the arm
  k.bar([0, 2.2, 0], [0, 0.1, L * 0.55], 0.08, WHT, PAINT);
}
/** A fuel arm: a truss with two insulated lines and a hose to the connector at its tip, which meets the ship at +z = L. */
function fuelArm(k: Kit, L: number, lamps: Lamp[], big: number) {
  const w = 0.65 * big;
  k.add(
    new THREE.CylinderGeometry(0.3, 0.3, 3, 14).translate(0, 0.2, 0),
    STL,
    METAL,
  );
  k.tube(0.5, 0.5, 0.55, 0, -0.9, 0, 0, TINT, 14);
  const n = Math.max(2, Math.round(L / 2.4));
  for (const sx of [-1, 1])
    for (const sy of [-1, 1])
      k.bar(
        [sx * w, sy * w, 0.4],
        [sx * w, sy * w, L - 1.2],
        0.1,
        WHITE_STEEL,
        PAINT,
      );
  for (let i = 0; i < n; i++) {
    const za = 0.4 + (i * (L - 1.6)) / n;
    const zb = 0.4 + ((i + 1) * (L - 1.6)) / n;
    const a = i % 2 ? -1 : 1;
    for (const sx of [-1, 1])
      k.bar([sx * w, -a * w, za], [sx * w, a * w, zb], 0.05, WHT, PAINT);
    k.bar([-w, a * w, za], [w, a * w, zb], 0.04, WHT, PAINT);
  }
  // the lines on top: two fat pipes with their insulation, a thin hose between them
  for (const sx of [-0.4 * big, 0.4 * big])
    pipe(
      k,
      [sx, w + 0.35 * big, 0.5],
      [sx, w + 0.35 * big, L - 1.0],
      0.3 * big,
      0xf1f1ee,
      { rough: 0.45, metal: 0.1 },
      12,
    );
  for (let i = 1; i < 5; i++) {
    const z = (i / 5) * (L - 1);
    k.box(1.3 * big, 0.1, 0.16, 0, w + 0.55 * big, z, STL, METAL);
  }
  // the connector head: a dark block, a silver collar, and a hose looped down from the lines
  k.box(1.5 * big, 1.1 * big, 1.1, 0, -0.4 * big, L - 1.1, DRK, {
    rough: 0.6,
    metal: 0.3,
  });
  k.add(
    new THREE.TorusGeometry(0.35 * big, 0.09, 6, 16).translate(
      0,
      -0.1 * big,
      L + 0.01,
    ),
    0xc9ced4,
    { rough: 0.25, metal: 0.9 },
  );
  k.add(
    new THREE.TorusGeometry(0.75 * big, 0.1, 6, 18, Math.PI)
      .rotateZ(Math.PI)
      .translate(0, w + 0.2, L - 2.6),
    0x1d1f22,
    { rough: 0.8 },
  );
  k.box(0.5, 0.18, 0.5, 0, 0.6 * big, L - 0.5, WHT, { rough: 0.3, lit: 1.3 });
  lamps.push([0, 0.9, L - 0.5, 7]);
  // a brace from a high point on the hinge
  k.bar([0, 2.0, 0], [0, w + 0.6, L * 0.6], 0.07, WHT, PAINT);
}

interface Hinge {
  sx: number;
  y: number;
  /** pivot in the tower's frame */
  at: [number, number, number];
  yaw0: number;
  yaw1: number;
  L: number;
}
/** Where an arm turns from, and the way it points at the ship's axis and then away. */
function hinge(
  sx: number,
  y: number,
  half: number,
  zf: number,
  r: number,
): Hinge {
  const hx = sx * (half + 1.3);
  const hz = zf + 0.3;
  const dx = -hx;
  const dz = -hz;
  return {
    sx,
    y,
    at: [hx, y, hz],
    yaw0: Math.atan2(dx, dz),
    // back along the tower's side, clear of a ship on the crane's hook
    yaw1: sx * Math.PI * 0.9,
    L: Math.hypot(dx, dz) - r - 0.35,
  };
}

/**
 * The heavy tower: a broad white lattice up to 120 m, a lift, a crew arm and a fuel arm for each stage, a crane on top
 * that can lift a stage or a whole ship into place, and lights for the night. catcher: the catch tower, the same with two
 * long arms on a carriage that rides on rails up its front.
 */
export function heavyTower(spec: TowerSpec, catcher = false): Tower {
  const g = new THREE.Group();
  const lamps: Lamp[] = [];
  const beacons: Lamp[] = [];
  const { height: H, r } = spec;
  const half = 6;
  const { hull, route } = spec;
  /** It has no lift and crew arm of its own kind, and one walks in at its foot. */
  const bare = !!route;
  const zf = bare ? -(r + 8.6) : -gap(r);
  /** The top of its foundation: one walks in to the lift over it. */
  const F = bare ? 0.05 : 0.6;
  const zc = zf - half;
  const k = new Kit();
  const BAYH = 10;

  // Foundation, an equipment room on the back and the lift's foot.
  blk(
    k,
    [-half - 3, half + 3],
    [-0.5, F],
    [zc - half - 3, zf + (bare ? 0 : 2.4)],
    CON2,
  );
  frame(
    k,
    0,
    zc,
    half,
    half,
    F,
    H,
    BAYH,
    1,
    0.34,
    WHITE_STEEL,
    true,
    bare,
    route,
  );
  if (spec.below) {
    frame(
      k,
      0,
      zc,
      half,
      half,
      -spec.below,
      0,
      spec.below,
      1,
      0.34,
      WHITE_STEEL,
    );
    blk(
      k,
      [-half - 2, half + 2],
      [-spec.below, -spec.below + 0.6],
      [zc - half - 2, zf + 2],
      CON2,
    );
  }
  // floors in every bay: grated platforms, open where the lift goes through
  type Span = [number, number];
  const [z0, z1] = [zc - half + 0.4, zf - 0.4];
  const edge = half - 0.4;
  const turned = (a: number, b: number): Span =>
    route && route.flip < 0 ? [-b, -a] : [a, b];
  const shaft = WAY.lift.x + WAY.lift.half + 0.3;
  const floors: [Span, Span][] = route
    ? [
        [turned(shaft, edge), [z0, z1]],
        [turned(-edge, shaft), [z0, zc - 1.6]],
        [turned(-edge, shaft), [zc + 1.6, z1]],
      ]
    : [
        [
          [-edge, edge],
          [z0, z1],
        ],
      ];
  for (let y = BAYH + 0.6; y < H; y += BAYH)
    for (const [x, z] of floors)
      blk(k, x, [y - 0.15, y], z, STL, { rough: 0.6, metal: 0.2 });
  // equipment room against the back, with a door and units on its roof
  blk(k, [-5, 5], [0.6, 5], [zc - half - 7, zc - half - 0.5], WHT, PAINT);
  blk(k, [-5.2, 5.2], [5, 5.3], [zc - half - 7.2, zc - half - 0.3], STL, METAL);
  blk(k, [-1.2, 1.2], [0.6, 3.0], [zc - half - 7.05, zc - half - 6.95], DRK);
  blk(
    k,
    [-4, -1.6],
    [5.3, 6.7],
    [zc - half - 5.5, zc - half - 2.5],
    PALE,
    METAL,
  );
  blk(k, [1.6, 4], [5.3, 6.7], [zc - half - 5.5, zc - half - 2.5], PALE, METAL);
  // two big fuel risers up the back, and a thick cable duct
  for (const sx of [-2.4, 2.4]) {
    pipe(
      k,
      [sx, 1, zc - half - 1.2],
      [sx, spec.fuel[spec.fuel.length - 1] ?? H * 0.6, zc - half - 1.2],
      0.45,
      0xf1f1ee,
      { rough: 0.45, metal: 0.1 },
      14,
    );
    for (let y = 5; y < H * 0.9; y += 10)
      blk(
        k,
        [sx - 0.5, sx + 0.5],
        [y, y + 0.25],
        [zc - half - 1.6, zc - half - 0.4],
        STL,
        METAL,
      );
  }
  // Top: a roof deck with rails, the crane's mast, a lightning rod and beacons.
  deck(
    k,
    [-half - 0.6, half + 0.6],
    H,
    [zc - half - 0.6, zc + half + 0.6],
    ["n", "s", "e", "w"],
  );
  const mastTop = H + (spec.mast ?? 14);
  frame(k, 0, zc, 1.1, 1.1, H, mastTop, 3.5, 0.3, 0.1, YEL);
  k.box(3.4, 0.6, 3.4, 0, mastTop, zc, DRK);
  for (const [x, z] of [
    [-half - 0.6, zc - half - 0.6],
    [half + 0.6, zc - half - 0.6],
    [half + 0.6, zc + half + 0.6],
    [-half - 0.6, zc + half + 0.6],
  ]) {
    orb(k, x, H + 1.5, z, 0.4, RED, RED_LIT);
    beacons.push([x, H + 1.5, z, 14]);
  }
  for (const y of [H * 0.35, H * 0.7]) {
    for (const [x, z] of [
      [-half, zc - half],
      [half, zc + half],
    ]) {
      orb(k, x, y, z, 0.35, RED, RED_LIT);
      beacons.push([x, y, z, 9]);
    }
  }
  // floodlights on the roof's edge and half way up, shining on the ship
  for (const x of [-4, 4]) {
    k.box(1.4, 0.7, 0.6, x, H + 0.1, zf + 0.5, DRK).box(
      1.1,
      0.4,
      0.2,
      x,
      H + 0.25,
      zf + 0.9,
      WHT,
      LAMPHEAD,
    );
    lamps.push([x, H + 0.5, zf + 1.2, 22]);
  }
  // Hinge posts on the two front corners for every arm, with brackets back to the corner columns.
  const hs: { h: Hinge; kind: "crew" | "fuel"; i: number }[] = [
    ...(bare
      ? []
      : [
          {
            h: hinge(-1, spec.crew, half, zf, r),
            kind: "crew" as const,
            i: 0,
          },
        ]),
    ...spec.fuel.map((y, i) => ({
      h: hinge(
        route ? route.flip : i % 2 ? -1 : 1, // (all on the other side from the crew)
        y,
        half,
        route ? zf - 2.6 : zf,
        hull?.(y) ?? r,
      ),
      kind: "fuel" as const,
      i,
    })),
  ];
  for (const { h } of hs) {
    const [x, y, z] = h.at;
    const col = h.sx * half;
    for (const dy of [-1.2, 1.2])
      k.bar([col, y + dy, zf], [x, y + dy, z], 0.2, WHT, PAINT);
    k.bar([x, y - 1.7, z], [x, y + 1.9, z], 0.16, STL, METAL);
  }
  const lx = -2.8;
  const lz = zf - 1.9;
  const lifTop = spec.crew + 0.1;
  // the lift's shaft inside the front face, on the crew side: four rails and a machine house on top
  if (!bare) {
    for (const [dx, dz] of [
      [-1.55, -1.55],
      [1.55, -1.55],
      [-1.55, 1.55],
      [1.55, 1.55],
    ])
      k.bar(
        [lx + dx, 0.6, lz + dz],
        [lx + dx, lifTop + 4, lz + dz],
        0.09,
        STL,
        METAL,
      );
    blk(
      k,
      [lx - 1.9, lx + 1.9],
      [lifTop + 4, lifTop + 6.4],
      [lz - 1.9, lz + 1.9],
      PALE,
      PAINT,
    );
    blk(
      k,
      [lx - 1.7, lx + 1.7],
      [lifTop + 6.4, lifTop + 6.6],
      [lz - 1.7, lz + 1.7],
      STL,
      METAL,
    );
    // the landing from the lift to the crew arm, and a gate at the foot
    deck(
      k,
      [-half - 1.6, lx - 1.7],
      spec.crew - 0.05,
      [zf - 0.2, zf + 1.1],
      ["n"],
    );
    k.box(0.1, 1.6, 2.6, lx + 1.75, 0.6, lz, YEL, PAINT);
  }

  // The catch rails, if there are arms to carry.
  const cat = catcher
    ? route
      ? { low: 6, high: H - 9 }
      : { low: 22, high: H - 28 }
    : null;
  if (catcher) {
    for (const sx of [-1, 1]) {
      blk(
        k,
        [sx * 4.5 - 0.35, sx * 4.5 + 0.35],
        [4, H - 6],
        [zf, zf + 0.9],
        STL,
        METAL,
      );
      blk(
        k,
        [sx * 4.5 - 0.1, sx * 4.5 + 0.1],
        [4, H - 6],
        [zf + 0.9, zf + 1.1],
        YEL,
        PAINT,
      );
    }
    blk(k, [-5.5, 5.5], [0.6, 3], [zf, zf + 3.2], CON2);
  }
  // lamps at the foot, in the dark
  for (const x of bare ? [] : [-9, 9]) {
    k.box(0.3, 4, 0.3, x, 0.6, zf + 5, STL, METAL)
      .box(1.1, 0.3, 0.7, x, 4.6, zf + 5, DRK)
      .box(0.9, 0.2, 0.3, x, 4.5, zf + 5.3, WHT, LAMPHEAD);
    lamps.push([x, 4.2, zf + 5.2, 20]);
  }
  still(g, k, lamps);

  // ---- The moving pieces ----
  const arms: { pose: Pose; g: THREE.Group }[] = [];
  const poses: Record<string, Pose> = {};
  for (const { h, kind, i } of hs) {
    const big = kind === "crew" ? 1.3 : (spec.arm ?? 1.7);
    const a = piece(g, h.at, lamps, (kk, own) =>
      kind === "crew" ? crewArm(kk, h.L, own, big) : fuelArm(kk, h.L, own, big),
    );
    a.rotation.y = h.yaw0;
    const pose: Pose = (t) =>
      (a.rotation.y = lerp(h.yaw0, h.yaw1, Math.max(0, Math.min(1, t))));
    arms.push({ pose, g: a });
    poses[`${kind}${i}`] = pose;
  }

  // The lift: its car rides in the shaft, doors open at the back.
  const car = piece(g, [lx, 0.6, lz], lamps, (kk) => {
    blk(kk, [-1.35, 1.35], [0, 0.18], [-1.35, 1.35], STL, {
      rough: 0.6,
      metal: 0.2,
    });
    for (const dz of [-1.3, 1.3]) {
      blk(kk, [-1.35, 1.35], [0.18, 1.3], [dz - 0.05, dz + 0.05], WHT, PAINT);
    }
    blk(kk, [-1.4, -1.3], [0.18, 1.3], [-1.3, 1.3], WHT, PAINT);
    blk(kk, [1.3, 1.4], [0.18, 1.3], [-1.3, 1.3], WHT, PAINT);
    for (const dz of [-1.35, 1.35])
      kk.bar([-1.35, 1.3, dz], [1.35, 1.3, dz], 0.05, YEL, PAINT);
    for (const [dx, dz] of [
      [-1.35, -1.35],
      [1.35, -1.35],
      [-1.35, 1.35],
      [1.35, 1.35],
    ])
      kk.bar([dx, 0.18, dz], [dx, 2.5, dz], 0.06, YEL, PAINT);
    blk(kk, [-1.4, 1.4], [2.5, 2.7], [-1.4, 1.4], STL, METAL);
    kk.box(0.9, 0.12, 0.4, 0, 2.5, 0, WHT, { rough: 0.3, lit: 1.3 });
    kk.bar([0, 2.7, 0], [0, 6, 0], 0.05, DRK, METAL);
  });
  car.visible = !bare;
  const liftPose: Pose = (t) =>
    (car.position.y = lerp(0.6, spec.crew + 0.05, Math.max(0, Math.min(1, t))));

  // The crane: turntable, jib with its trolley and hook, counter-jib with weights, an A-frame with the stays.
  const slew = new THREE.Group();
  slew.position.set(0, mastTop + 0.6, zc);
  g.add(slew);
  const jibL = 36;
  const cj = piece(slew, [0, 0, 0], lamps, (kk) => {
    kk.add(new THREE.CylinderGeometry(1.9, 2.1, 0.7, 20), DRK, METAL);
    kk.box(2.4, 1.8, 2.4, 1.6, 0.35, 0.3, WHT, PAINT);
    kk.box(2.0, 0.9, 0.12, 1.6, 0.75, 1.56, GLS, { rough: 0.2 });
    const chord = (x: number, y: number, z0: number, z1: number, t = 0.16) =>
      kk.bar([x, y, z0], [x, y, z1], t, YEL, PAINT);
    const L = jibL + 1;
    chord(-1, 1, 1, L);
    chord(1, 1, 1, L);
    chord(0, 2.3, 1, L);
    const bays = fine() ? Math.round(L / 3) : Math.round(L / 6);
    for (let i = 0; i < bays; i++) {
      const za = 1 + (i * (L - 1)) / bays;
      const zb = 1 + ((i + 1) * (L - 1)) / bays;
      const up = i % 2 === 0;
      for (const sx of [-1, 1])
        kk.bar(
          [sx, up ? 1 : 2.3 - 0.0, za],
          [sx * 0.0, up ? 2.3 : 1, zb],
          0.06,
          YEL,
          PAINT,
        );
      kk.bar([-1, 1, za], [1, 1, zb], 0.05, YEL, PAINT);
    }
    // counter-jib
    const cL = 14;
    chord(-1, 1, -cL, -1);
    chord(1, 1, -cL, -1);
    chord(0, 2.3, -cL, -1);
    for (let i = 0; i < 4; i++) {
      const za = -1 - (i * (cL - 1)) / 4;
      const zb = -1 - ((i + 1) * (cL - 1)) / 4;
      kk.bar([-1, 1, za], [0, 2.3, zb], 0.05, YEL, PAINT);
      kk.bar([1, 1, za], [0, 2.3, zb], 0.05, YEL, PAINT);
    }
    for (const [dz, n] of [
      [-12.6, 3],
      [-10.4, 3],
    ] as const)
      kk.box(2.4, 0.7 * n, 1.7, 0, 1.2, dz, 0x4a4d52, ROUGH);
    kk.box(2.2, 1.4, 1.6, 0, 1.0, -7.2, WHT, PAINT);
    // the A-frame and stays
    const apex: [number, number, number] = [0, 11, 0.0];
    kk.bar([-1.1, 1, 0], apex, 0.18, YEL, PAINT);
    kk.bar([1.1, 1, 0], apex, 0.18, YEL, PAINT);
    kk.bar([-1.1, 1, 0.9], apex, 0.12, YEL, PAINT);
    kk.bar([1.1, 1, 0.9], apex, 0.12, YEL, PAINT);
    kk.bar(apex, [0, 2.3, 18], 0.07, STL, METAL);
    kk.bar(apex, [0, 2.3, 34], 0.07, STL, METAL);
    kk.bar(apex, [0, 2.3, -cL], 0.09, STL, METAL);
    orb(kk, 0, 11.6, 0, 0.45, RED, RED_LIT);
    kk.box(0.5, 0.3, 0.5, 0, 2.45, jibL + 0.6, RED, RED_LIT);
  });
  beacons.push([0, mastTop + 12.2, zc, 14]);
  cj.rotation.y = 0;
  // trolley, with the hook on its cable
  const trolley = new THREE.Group();
  trolley.position.set(0, 0.6, 0);
  slew.add(trolley);
  piece(trolley, [0, 0, 0], lamps, (kk) => {
    blk(kk, [-1.3, 1.3], [-0.2, 0.3], [-0.7, 0.7], DRK, METAL);
    kk.box(0.7, 0.5, 0.7, 0, 0.3, 0, STL, METAL);
  });
  const cable = piece(trolley, [0, -0.2, 0], lamps, (kk) => {
    // a unit long, scaled to the depth of the hook
    kk.add(
      new THREE.CylinderGeometry(0.06, 0.06, 1, 6).translate(0, -0.5, 0),
      0x1d1f22,
      { rough: 0.6, metal: 0.5 },
    );
  });
  const block = piece(trolley, [0, -0.2, 0], lamps, (kk) => {
    blk(kk, [-0.6, 0.6], [-1.6, -0.5], [-0.5, 0.5], YEL, PAINT);
    kk.box(0.4, 0.5, 0.4, 0, -1.8, 0, STL, METAL);
    kk.add(
      new THREE.TorusGeometry(0.4, 0.12, 6, 14, Math.PI * 1.4)
        .rotateZ(Math.PI * 0.8)
        .translate(0, -2.2, 0),
      0xc9ced4,
      { rough: 0.25, metal: 0.9 },
    );
  });
  const reach0 = 6;
  const reach1 = jibL - 3;
  const craneTurn: Pose = (t) =>
    (slew.rotation.y = lerp(0, -Math.PI * 0.62, Math.max(0, Math.min(1, t))));
  const craneTrolley: Pose = (t) =>
    (trolley.position.z = lerp(reach0, reach1, Math.max(0, Math.min(1, t))));
  const maxDrop = Math.max(10, mastTop - 6);
  const craneHook: Pose = (t) => {
    const d = lerp(1, maxDrop, Math.max(0, Math.min(1, t)));
    cable.scale.y = d;
    block.position.y = -0.2 - d;
  };
  craneHook(0);
  craneTrolley(0.4);

  // The catching arms: a carriage on the rails, two long truss arms with a shelf on the inside that a booster's pins rest on.
  let catcherOut: Tower["catcher"] = null;
  if (cat) {
    const cz = zf + 1.0;
    const carriage = piece(g, [0, cat.low, cz], lamps, (kk) => {
      blk(kk, [-10.9, 10.9], [-1.4, 1.4], [0.15, 2.2], 0xd9dcdf, PAINT);
      for (const sx of [-1, 1]) {
        blk(
          kk,
          [sx * 4.5 - 0.9, sx * 4.5 + 0.9],
          [-2.5, 2.5],
          [-0.05, 0.4],
          DRK,
          METAL,
        );
        kk.tube(0.2, 0.2, 5, sx * 4.5 - 0.5, -2.5, 0.2, 0, METAL, 8);
        kk.tube(0.2, 0.2, 5, sx * 4.5 + 0.5, -2.5, 0.2, 0, METAL, 8);
        blk(
          kk,
          [sx * 9.6 - 1.2, sx * 9.6 + 1.2],
          [-1.8, 1.8],
          [0.9, 2.3],
          DRK,
          METAL,
        );
        kk.add(
          new THREE.CylinderGeometry(0.4, 0.4, 4.2, 14).translate(
            sx * 9.6,
            0,
            1.6,
          ),
          STL,
          METAL,
        );
      }
      for (let i = 0; i < 8; i++) {
        const x = -10 + i * (20 / 7);
        kk.bar([x, -1.4, 0.2], [x + 1.4, 1.4, 0.2], 0.1, WHT, PAINT);
      }
      kk.box(1.4, 0.3, 0.4, 0, 1.4, 2.2, WHT, LAMPHEAD);
    });
    const pivotX = 9.6;
    const pivot = (sx: number): [number, number, number] => [
      sx * pivotX,
      0,
      1.6,
    ];
    const armL = 22;
    const HW = 1.3;
    const HH = 1.7;
    const arm = (sx: number) => {
      const a = piece(carriage, pivot(sx), lamps, (kk) => {
        const inner = -sx;
        // a box girder: solid top, bottom and outer wall, an open web of diagonals on the side toward the ship
        blk(kk, [-HW, HW], [HH - 0.3, HH], [0.6, armL], 0xd9dcdf, PAINT);
        blk(kk, [-HW, HW], [-HH, -HH + 0.25], [0.6, armL - 3], 0xd9dcdf, PAINT);
        blk(
          kk,
          [sx * HW - 0.12, sx * HW + 0.12],
          [-HH, HH],
          [0.6, armL - 1],
          WHT,
          PAINT,
        );
        for (const dy of [-HH + 0.12, HH - 0.12])
          kk.bar(
            [inner * HW, dy, 0.6],
            [inner * HW, dy, armL],
            0.18,
            0xd9dcdf,
            PAINT,
          );
        const n = Math.round(armL / 2.4);
        for (let i = 0; i < n; i++) {
          const za = 0.6 + (i * (armL - 0.6)) / n;
          const zb = 0.6 + ((i + 1) * (armL - 0.6)) / n;
          const up = i % 2 === 0;
          kk.bar(
            [inner * HW, up ? -HH + 0.2 : HH - 0.2, za],
            [inner * HW, up ? HH - 0.2 : -HH + 0.2, zb],
            0.1,
            WHT,
            PAINT,
          );
        }
        // the end is rounded off by a slope under it
        kk.bar(
          [sx * HW, -HH, armL - 3],
          [sx * HW, HH - 0.3, armL],
          0.25,
          WHT,
          PAINT,
        );
        // the shelf that carries the pins: toward the middle, padded, with a yellow lip at its edge
        blk(
          kk,
          [
            inner * HW - (inner > 0 ? 0 : 1.1),
            inner * HW + (inner > 0 ? 1.1 : 0),
          ],
          [HH - 0.3, HH + 0.1],
          [armL * 0.25, armL * 0.92],
          0x3a3d40,
          ROUGH,
        );
        blk(
          kk,
          [inner * (HW + 1.1) - 0.06, inner * (HW + 1.1) + 0.06],
          [HH + 0.1, HH + 0.6],
          [armL * 0.25, armL * 0.92],
          YEL,
          PAINT,
        );
        // the hinge block and the ram that turns the arm
        blk(kk, [-1.8, 1.8], [-2.2, 2.2], [-1.1, 1.1], DRK, METAL);
        kk.add(new THREE.CylinderGeometry(0.4, 0.4, 5.2, 14), STL, METAL);
        kk.bar([-sx * 3.4, 0, -1.6], [0, 0, 5], 0.24, 0xc9ced4, {
          rough: 0.25,
          metal: 0.9,
        });
        kk.box(0.9, 0.3, 0.3, 0, HH + 0.1, armL - 0.4, WHT, LAMPHEAD);
      });
      return a;
    };
    const left = arm(-1);
    const right = arm(1);
    // The angle at which they close round a ship of radius r standing on the axis: the arm's inner face touches the hull.
    const A = pivotX;
    const D = -(cz + 1.6);
    const c = r + 0.1 + HW;
    const closed = Math.acos(c / Math.hypot(A, D)) - Math.atan2(D, A);
    const open = -0.07;
    const jaws: Pose = (t) => {
      const y = lerp(open, closed, Math.max(-3, Math.min(1, t)));
      left.rotation.y = y;
      right.rotation.y = -y;
    };
    jaws(0);
    catcherOut = {
      carriage: (t) =>
        (carriage.position.y = lerp(
          cat.low,
          cat.high,
          Math.max(0, Math.min(1, t)),
        )),
      jaws,
      low: cat.low,
      high: cat.high,
      top: HH + 0.1,
    };
    catcherOut.carriage(0.45);
  }

  const out: Tower = {
    ...site(g, lamps, beacons),
    crew: poses.crew0 ?? (() => 0),
    fuel: spec.fuel.map((_, i) => poses[`fuel${i}`]),
    lift: liftPose,
    hold(r, a, y) {
      slew.rotation.y = -a;
      trolley.position.z = r;
      const d = mastTop + 1 - 2.7 - y;
      cable.scale.y = d;
      block.position.y = -0.2 - d;
    },
    crane: {
      turn: craneTurn,
      trolley: craneTrolley,
      hook: craneHook,
      over: (-zc - reach0) / (reach1 - reach0),
    },
    catcher: catcherOut,
  };
  liftPose(0);
  if (route) out.way = crewWay(g, route);
  return out;
}

// ---- The mast for the steel deck pad ----------------------------------------------------------------------------------
export interface Mast extends PadModel {
  /** The fuel arm: against the ship (0) .. swung clear (1). */
  fuel: Pose;
  /** The crane's jib: over the ship (0) .. away (1), and its hook, raised (0) .. lowered (1). */
  crane: { turn: Pose; hook: Pose };
}
/** One slim lattice mast beside a small ship, standing on the deck of the steel deck pad, with a fuel line, a small crane hook and a walkway reached by stairs. */
export function mast(height = 26, r = 1): Mast {
  const g = new THREE.Group();
  const lamps: Lamp[] = [];
  const beacons: Lamp[] = [];
  const k = new Kit();
  const half = 0.8;
  const zc = -(r + 4.4);
  const zf = zc + half;
  const steel = 0xc7cacb;
  blk(
    k,
    [-half - 1.2, half + 1.2],
    [0, 0.4],
    [zc - half - 1.2, zc + half + 1.2],
    CON2,
  );
  frame(k, 0, zc, half, half, 0.4, height, 3, 0.28, 0.12, steel);
  // a fuel line up the front, from a hydrant box at its foot
  k.box(1.6, 1.1, 1, 1.9, 0.4, zc - 0.2, WHT, PAINT);
  pipe(
    k,
    [0.45, 1.1, zf + 0.3],
    [0.45, height * 0.64, zf + 0.3],
    0.18,
    0xf1f1ee,
    { rough: 0.45, metal: 0.1 },
    10,
  );
  pipe(
    k,
    [1.9, 1.0, zc - 0.2],
    [0.45, 1.1, zf + 0.3],
    0.14,
    0xf1f1ee,
    { rough: 0.45, metal: 0.1 },
    8,
  );
  for (let y = 3; y < height * 0.6; y += 3)
    blk(k, [0.2, 0.7], [y, y + 0.1], [zf, zf + 0.4], STL, METAL);
  // the walkway: a platform half way up round the mast, a bridge to the ship's side, and stairs in two flights
  const wy = Math.round(height * 0.55 * 2) / 2;
  deck(k, [-2.6, 2.6], wy, [zc - 2.6, zc + 2.6], ["s", "e", "w"], STL);
  const bridgeLen = -zc - 2.6 - r - 0.25;
  deck(k, [-0.55, 0.55], wy, [zc + 2.6, zc + 2.6 + bridgeLen], ["e", "w"], STL);
  for (let i = 1; i < 4; i++)
    k.bar(
      [-0.55, wy - 0.1, zc + 2.6 + (bridgeLen * i) / 4],
      [0.55, wy - 0.1, zc + 2.6 + (bridgeLen * i) / 4],
      0.05,
      STEELTRUSS,
      METAL,
    );
  for (const sx of [-1, 1])
    k.bar(
      [sx * 0.5, wy - 0.12, zc + 2.6],
      [sx * 0.5, wy - 0.7, zc + 2.6 + bridgeLen],
      0.05,
      STEELTRUSS,
      METAL,
    );
  // a rubber bumper where it ends at the hull
  blk(
    k,
    [-0.5, 0.5],
    [wy, wy + 0.6],
    [zc + 2.6 + bridgeLen, zc + 2.6 + bridgeLen + 0.15],
    DRK,
  );
  const rise = wy / 2;
  stairs(k, [-2.6, 0, zc - 1.4], "-x", 7.4, rise, 1.2, 9, 0x8b8981);
  blk(k, [-12.2, -10], [rise - 0.15, rise], [zc - 2.2, zc + 2.2], STL, {
    rough: 0.6,
    metal: 0.2,
  });
  for (const [x, z] of [
    [-12.1, zc - 2.1],
    [-12.1, zc + 2.1],
    [-10.1, zc - 2.1],
  ])
    k.bar([x, 0, z], [x, rise - 0.15, z], 0.08, STL, METAL);
  stairs(k, [-10.2, rise, zc + 1.4], "+x", 7.6, rise, 1.2, 0.5, 0x8b8981);
  deck(k, [-12.4, -10], rise, [zc - 2.4, zc + 2.4], ["n", "s", "w"], STL);
  // lamp on the platform, red beacon on top, lightning rod
  k.box(0.9, 0.2, 0.3, 1.9, wy + 1.3, zc + 2.6, WHT, LAMPHEAD);
  lamps.push([1.9, wy + 1.2, zc + 2.6, 14]);
  k.bar([0, height, zc], [0, height + 3.5, zc], 0.07, STL, METAL);
  orb(k, 0.6, height + 0.4, zc + 0.6, 0.25, RED, RED_LIT);
  beacons.push([0.6, height + 0.4, zc + 0.6, 8]);
  blk(k, [-1.2, 1.2], [height, height + 0.2], [zc - 1.2, zc + 1.2], STL, METAL);
  still(g, k, lamps);

  // The fuel arm: from the mast's front corner to the ship's side, at four fifths of its height.
  const fy = Math.round(height * 0.62);
  const hx = half + 0.5;
  const hz = zf + 0.5;
  const h = hinge(1, fy, 0, 0, r);
  h.at = [hx, fy, hz];
  h.yaw0 = Math.atan2(-hx, -hz);
  h.yaw1 = (Math.PI / 2) * 0.9;
  h.L = Math.hypot(hx, hz) - r - 0.25;
  const arm = piece(g, h.at, lamps, (kk, own) => fuelArm(kk, h.L, own, 0.6));
  arm.rotation.y = h.yaw0;
  const fuel: Pose = (t) =>
    (arm.rotation.y = lerp(h.yaw0, h.yaw1, Math.max(0, Math.min(1, t))));

  // The small crane: a jib that turns on top, and a hook on a cable.
  const slew = piece(g, [-half - 0.3, height + 0.2, zc], lamps, (kk) => {
    kk.add(new THREE.CylinderGeometry(0.5, 0.6, 0.4, 14), DRK, METAL);
    kk.bar([0, 0.2, 0], [0, 4, 0], 0.1, STL, METAL);
    kk.bar([0, 3.6, 0], [0, 3.6, 7], 0.12, 0xe0b021, PAINT);
    kk.bar([0, 0.4, 0.4], [0, 3.6, 7], 0.08, 0xe0b021, PAINT);
    kk.bar([0, 4, 0], [0, 3.6, 7], 0.05, STL, METAL);
    kk.box(0.8, 0.5, 0.6, 0, 3.4, 7, DRK);
  });
  const cable = piece(slew, [0, 3.4, 7], lamps, (kk) => {
    kk.add(
      new THREE.CylinderGeometry(0.04, 0.04, 1, 6).translate(0, -0.5, 0),
      0x1d1f22,
      { rough: 0.6, metal: 0.5 },
    );
  });
  const hook = piece(slew, [0, 3.4, 7], lamps, (kk) => {
    blk(kk, [-0.2, 0.2], [-0.7, -0.2], [-0.2, 0.2], YEL, PAINT);
    kk.add(
      new THREE.TorusGeometry(0.17, 0.05, 6, 12, Math.PI * 1.4)
        .rotateZ(Math.PI * 0.8)
        .translate(0, -0.95, 0),
      0xc9ced4,
      { rough: 0.25, metal: 0.9 },
    );
  });
  const turn: Pose = (t) =>
    (slew.rotation.y = lerp(0, -Math.PI * 0.65, Math.max(0, Math.min(1, t))));
  const down: Pose = (t) => {
    const d = lerp(1.2, wy + 3, Math.max(0, Math.min(1, t)));
    cable.scale.y = d;
    hook.position.y = 3.4 - d;
  };
  fuel(0);
  down(0);
  return { ...site(g, lamps, beacons), fuel, crane: { turn, hook: down } };
}
