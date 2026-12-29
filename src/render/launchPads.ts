import * as THREE from "three/webgpu";
import { Kit, METAL, car, from, isCoarse, solid } from "./buildings";
import type { Lamp } from "./buildings";
import { freeObjects } from "./free";

/**
 * The bigger launch pads and the towers that go with them, as models only (nothing places or moves them yet): the heavy
 * pad, the mast for the steel deck, the heavy tower and the catch tower. Built like the buildings: one Kit per piece, so a
 * piece is one draw call with the shared `solid` material, its lamps baked in. Y up. The ship stands on the y axis, the
 * tower behind it on −z, and the trench of the heavy pad runs along x. Everything that moves is a piece of its own, with
 * a function that poses it from 0 to 1. Built inside coarsely() the models leave out what is smaller than a pixel from afar.
 */
type P = [number, number, number];
export const CON = 0xb3b0a7;
export const CON2 = 0x9a978f;
export const CON3 = 0x827f78;
export const SOOT = 0x3f3a35;
const BRICK = 0x84503a;
const BRICK2 = 0x6b4333;
export const YEL = 0xe0b021;
export const WHT = 0xe9e9e4;
export const PALE = 0xc9cbc8;
export const STL = 0x7b8288;
export const DRK = 0x2c3136;
export const BLU = 0x2f5d8a;
export const RED = 0xb23a2e;
export const GLS = 0x3d6680;
/** How a surface is finished: roughness, metalness, share of the livery colour, own light at night. */
export interface Finish {
  rough?: number;
  metal?: number;
  tint?: number;
  lit?: number;
}
export const ROUGH: Finish = { rough: 0.95 };
export const PAINT: Finish = { rough: 0.45, metal: 0.1 };
export const LAMPHEAD: Finish = { rough: 0.3, lit: 1.4 };
export const RED_LIT: Finish = { rough: 0.3, lit: 1.6 };

/** Where a ship's feet are over the deck of the heavy pad, and the measures of the pad. */
export const HEAVY_PAD = {
  half: 50,
  raise: 12,
  trench: 9,
  /** What a ship stands on: the top of the launch table. */
  stand: 13.6,
  /** The ramps: how far each runs, and between which z. */
  ramp: { L: 72, z0: 12, z1: 30 },
};

export interface PadModel {
  group: THREE.Group;
  lamps: Lamp[];
  beacons: Lamp[];
  dispose(): void;
}
/** Every piece that moves is posed by one of these, 0 .. 1. */
export type Pose = (t: number) => void;

// ---- Small tools -----------------------------------------------------------------------------------------------------
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const fine = () => !isCoarse();
/** A round bar from a to b. */
export function rod(a: P, b: P, r: number, sides = 10) {
  const A = new THREE.Vector3(...a);
  const d = new THREE.Vector3(...b).sub(A);
  const g = new THREE.CylinderGeometry(
    r,
    r,
    d.length(),
    isCoarse() ? 5 : sides,
  );
  g.applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      d.clone().normalize(),
    ),
  );
  return g.translate(...A.addScaledVector(d, 0.5).toArray());
}
export const pipe = (
  k: Kit,
  a: P,
  b: P,
  r: number,
  color: number,
  f = METAL,
  sides = 10,
) => k.add(rod(a, b, r, sides), color, f);
export const orb = (
  k: Kit,
  x: number,
  y: number,
  z: number,
  r: number,
  color: number,
  f = METAL,
) => {
  // small joints need few facets; only the big tanks are cut finely
  const w = r > 3 ? 20 : r > 1 ? 12 : 8;
  return k.add(
    new THREE.SphereGeometry(
      r,
      isCoarse() ? Math.max(8, w >> 1) : w,
      isCoarse() ? 5 : Math.round(w * 0.7),
    ).translate(x, y, z),
    color,
    f,
  );
};
/** A plain box between x0..x1, y0..y1, z0..z1: no cuts (the lamplight doesn't reach far across it). */
export const blk = (
  k: Kit,
  [x0, x1]: [number, number],
  [y0, y1]: [number, number],
  [z0, z1]: [number, number],
  color: number,
  f = ROUGH,
) =>
  k.add(
    new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate(
      (x0 + x1) / 2,
      (y0 + y1) / 2,
      (z0 + z1) / 2,
    ),
    color,
    f,
  );
/** A flat top, cut so that lamplight falls off across it. */
export const flat = (
  k: Kit,
  [x0, x1]: [number, number],
  y: number,
  [z0, z1]: [number, number],
  color: number,
  f = ROUGH,
  step = 6,
) =>
  k.add(
    new THREE.PlaneGeometry(
      x1 - x0,
      z1 - z0,
      Math.max(1, Math.min(isCoarse() ? 4 : 40, Math.round((x1 - x0) / step))),
      Math.max(1, Math.min(isCoarse() ? 4 : 40, Math.round((z1 - z0) / step))),
    )
      .rotateX(-Math.PI / 2)
      .translate((x0 + x1) / 2, y, (z0 + z1) / 2),
    color,
    f,
  );
/** A shape in x, y pulled out along z from z0 to z1. */
export const extrude = (
  k: Kit,
  pts: [number, number][],
  [z0, z1]: [number, number],
  color: number,
  f = ROUGH,
  holes: [number, number][][] = [],
) => {
  const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const h of holes)
    s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
  return k.add(
    new THREE.ExtrudeGeometry(s, {
      depth: z1 - z0,
      bevelEnabled: false,
      curveSegments: isCoarse() ? 8 : 24,
    }).translate(0, 0, z0),
    color,
    f,
  );
};
/** A piece of its own, which turns or slides about its origin: what it is made of is told in its own frame, the origin at the pivot. */
export function piece(
  parent: THREE.Group,
  origin: P,
  lamps: Lamp[],
  build: (k: Kit, own: Lamp[]) => void,
) {
  const k = new Kit();
  const own: Lamp[] = [];
  build(k, own);
  const g = new THREE.Group();
  g.position.set(...origin);
  const m = new THREE.Mesh(k.done([...from(lamps, origin), ...own]), solid);
  m.castShadow = m.receiveShadow = true;
  g.add(m);
  parent.add(g);
  return g;
}
/** What does not move: one mesh, never updated. */
export function still(parent: THREE.Group, k: Kit, lamps: Lamp[]) {
  const m = new THREE.Mesh(k.done(lamps), solid);
  m.castShadow = m.receiveShadow = true;
  m.matrixAutoUpdate = false;
  m.updateMatrix();
  parent.add(m);
  return m;
}
export function site(
  group: THREE.Group,
  lamps: Lamp[],
  beacons: Lamp[],
): PadModel {
  return {
    group,
    lamps,
    beacons,
    dispose() {
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      freeObjects(group);
    },
  };
}

/** A lamp on a pole, lit at night: head, glow baked into the lamps list. */
export function lampPost(
  k: Kit,
  lamps: Lamp[],
  x: number,
  z: number,
  y0: number,
  h: number,
  reach = 22,
) {
  pipe(k, [x, y0, z], [x, y0 + h, z], 0.22, STL, METAL, 8);
  blk(k, [x - 0.2, x + 0.2], [y0, y0 + 0.4], [z - 0.2, z + 0.2], CON2);
  k.box(2.4, 0.3, 0.9, x, y0 + h, z, DRK);
  for (const s of [-0.8, 0, 0.8])
    k.box(0.6, 0.35, 0.3, x + s, y0 + h - 0.3, z + 0.55, WHT, LAMPHEAD);
  lamps.push([x, y0 + h - 0.8, z, reach]);
}

/** A three-legged lattice mast, thinner toward the top, with a rod and a red light. */
export function triMast(
  k: Kit,
  lamps: Lamp[],
  beacons: Lamp[],
  x: number,
  z: number,
  y0: number,
  h: number,
  r0: number,
  r1: number,
) {
  const bays = fine() ? Math.round(h / 7) : Math.round(h / 14);
  const rad = (y: number) => lerp(r0, r1, (y - y0) / h);
  const leg = (i: number, y: number): P => {
    const a = (i * 2 * Math.PI) / 3 + 0.5;
    return [x + Math.cos(a) * rad(y), y, z + Math.sin(a) * rad(y)];
  };
  const t = 0.16;
  for (let i = 0; i < 3; i++) k.bar(leg(i, y0), leg(i, y0 + h), t, WHT, PAINT);
  for (let b = 0; b < bays; b++) {
    const ya = y0 + (h * b) / bays;
    const yb = y0 + (h * (b + 1)) / bays;
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3;
      k.bar(leg(i, yb), leg(j, yb), 0.1, RED, PAINT);
      k.bar(leg(i, ya), leg(j, yb), 0.07, RED, PAINT);
    }
  }
  k.bar([x, y0 + h, z], [x, y0 + h + 6, z], 0.1, STL, METAL);
  k.add(
    new THREE.ConeGeometry(0.28, 1.4, 8).translate(x, y0 + h + 6.7, z),
    STL,
    METAL,
  );
  orb(k, x, y0 + h + 0.7, z, 0.45, RED, RED_LIT);
  beacons.push([x, y0 + h + 0.7, z, 12]);
  if (h > 40) {
    orb(k, x, y0 + h * 0.5, z + rad(y0 + h * 0.5) + 0.3, 0.3, RED, RED_LIT);
    beacons.push([x, y0 + h * 0.5, z, 8]);
  }
  blk(
    k,
    [x - r0 - 1.2, x + r0 + 1.2],
    [y0 - 0.6, y0 + 0.5],
    [z - r0 - 1.2, z + r0 + 1.2],
    CON2,
  );
  lamps.push([x, y0 + h * 0.3, z, 8]);
}

// ---- The heavy pad ---------------------------------------------------------------------------------------------------
/**
 * The heavy pad: 100 m across, its deck 12 m up on a concrete plinth, an 18 m flame trench through the middle along x
 * with a deflector in it and a launch table over it, water along every edge, long ramps and stairs, tanks and pipes at
 * the rim, lightning masts at the corners. Ground level is y 0.
 */
export function heavyPad(): PadModel {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const beacons: Lamp[] = [];
  const g = new THREE.Group();
  const { half: W, raise: H, trench: T, stand: S } = HEAVY_PAD;
  const E = W + 3; // the foot of the plinth is a step wider than the deck
  const sides = [-1, 1];

  // The plinth: a wide, low step, then the walls up to the deck, buttressed every 12.5 m.
  for (const s of sides) {
    const z: [number, number] = s < 0 ? [-E, -T] : [T, E];
    blk(k, [-E, E], [0, 2.4], z, CON3);
    const zw: [number, number] = s < 0 ? [-W, -T] : [T, W];
    blk(k, [-W, W], [2.4, H - 0.05], zw, CON2);
    // the cornice, a little proud of the wall, and the two lips of the trench
    blk(
      k,
      [-W - 0.5, W + 0.5],
      [H - 1.3, H - 0.05],
      s < 0 ? [-W - 0.5, -W] : [W, W + 0.5],
      CON,
    );
    flat(k, [-W, W], H, zw, CON, ROUGH, 5);
    // hazard stripe along the trench lip and the outer edge
    flat(
      k,
      [-W, W],
      H + 0.03,
      s < 0 ? [-T - 0.1, -T + 0.5] : [T - 0.5, T + 0.1],
      YEL,
      ROUGH,
      25,
    );
    flat(
      k,
      [-W, W],
      H + 0.03,
      s < 0 ? [-W, -W + 0.5] : [W - 0.5, W],
      YEL,
      ROUGH,
      25,
    );
    if (fine())
      for (let x = -W + 1; x < W; x += 4)
        flat(
          k,
          [x, x + 1.4],
          H + 0.045,
          s < 0 ? [-T - 0.1, -T + 0.5] : [T - 0.5, T + 0.1],
          DRK,
          ROUGH,
          25,
        );
    // buttresses on the outer wall
    for (let x = -W + 6; x < W - 3; x += 12.5)
      if (s < 0 || Math.abs(x) < 10)
        blk(
          k,
          [x - 0.7, x + 0.7],
          [2.4, H - 1.3],
          s < 0 ? [-W - 0.8, -W] : [W, W + 0.8],
          CON3,
        );
  }
  // the ends of the deck, between the two halves, over the trench: nothing; the plinth steps at both ends
  for (const s of sides) {
    for (const zs of sides) {
      const z: [number, number] = zs < 0 ? [-W, -T] : [T, W];
      blk(
        k,
        [s * W - (s > 0 ? 0 : 0.5), s * W + (s > 0 ? 0.5 : 0)],
        [H - 1.3, H - 0.05],
        z,
        CON,
      );
    }
  }
  // the trench itself: sooted walls, a scorched floor that runs out past both ends of the deck
  for (const s of sides) {
    blk(
      k,
      [-W - 0.01, W + 0.01],
      [0, 8],
      s < 0 ? [-T, -T + 0.05] : [T - 0.05, T],
      BRICK,
    );
    blk(
      k,
      [-W - 0.01, W + 0.01],
      [8, 10.2],
      s < 0 ? [-T, -T + 0.06] : [T - 0.06, T],
      BRICK2,
    );
    for (let x = -W + 4; x < W - 2; x += 8)
      blk(
        k,
        [x - 0.3, x + 0.3],
        [0, 10.2],
        s < 0 ? [-T, -T + 0.2] : [T - 0.2, T],
        CON3,
      );
  }
  flat(k, [-W - 28, W + 28], 0.06, [-T, T], SOOT, { rough: 1 }, 8);
  flat(k, [-W - 28, W + 28], 0.07, [-T + 5, T - 5], 0x2d2a27, { rough: 1 }, 8);
  for (const s of sides) {
    // wing walls that guide the exhaust out of the trench, low at the end
    for (const zs of sides)
      extrude(
        k,
        [
          [0, 0],
          [28, 0],
          [0, 4],
        ].map(([x, y]) => [s * (W + x), y] as [number, number]),
        [zs * T - 0.4, zs * T + 0.4],
        CON2,
      );
  }

  // The flame deflector: a wedge across the trench, steel flanks over concrete, a rounded crown.
  {
    const pts: [number, number][] = [
      [-17, 0.06],
      [-3.2, 8.2],
      [-2, 8.6],
      [2, 8.6],
      [3.2, 8.2],
      [17, 0.06],
    ];
    extrude(k, pts, [-T + 0.2, T - 0.2], 0x93593f, { rough: 0.9, metal: 0.1 });
    blk(k, [-3.4, 3.4], [8.2, 8.9], [-T + 0.2, T - 0.2], 0x4a4f55, {
      rough: 0.5,
      metal: 0.2,
    });
    for (const s of sides) {
      for (let i = 0; i < 5; i++) {
        const z = -T + 2 + i * ((2 * T - 4) / 4);
        k.bar([s * 2.2, 8.2, z], [s * 17, 0.5, z], 0.28, STL, METAL);
      }
      // the lower end of each flank is turned up like a ski jump
      k.bar([s * 17, 0.2, -T + 0.2], [s * 17, 0.2, T - 0.2], 0.45, STL, METAL);
    }
    // the water that cools it comes through the crown
    pipe(k, [0, 8.6, -T + 0.5], [0, 8.6, T - 0.5], 0.3, BLU, METAL, 8);
  }
  // The launch table: a steel slab on two deep girders across the trench, with a round hole over the deflector.
  {
    const x = 12.5;
    const zT = T + 0.6;
    const hole: [number, number][] = Array.from({ length: 28 }, (_, i) => [
      Math.cos((i / 28) * 2 * Math.PI) * 7.4,
      Math.sin((i / 28) * 2 * Math.PI) * 7.4,
    ]);
    // the extrusion lies in x, y: lay it down so that its thickness is y
    const slab = new THREE.Shape([
      new THREE.Vector2(-x, -zT),
      new THREE.Vector2(x, -zT),
      new THREE.Vector2(x, zT),
      new THREE.Vector2(-x, zT),
    ]);
    slab.holes.push(
      new THREE.Path(hole.map(([a, b]) => new THREE.Vector2(a, b))),
    );
    k.add(
      new THREE.ExtrudeGeometry(slab, {
        depth: 1.5,
        bevelEnabled: false,
        curveSegments: 24,
      })
        .rotateX(-Math.PI / 2)
        .translate(0, S - 1.5, 0),
      0x8a9298,
      { rough: 0.5, metal: 0.2 },
    );
    for (const s of sides) {
      blk(
        k,
        [s * 9.4 - 1.2, s * 9.4 + 1.2],
        [H - 4.5, S - 1.5],
        [-zT, zT],
        0x727a81,
        { rough: 0.5, metal: 0.2 },
      );
      for (let i = 0; i < 4; i++) {
        const z0 = -T + (i * 2 * T) / 4;
        k.bar(
          [s * 9.4 + 1.25, H - 4.4, z0],
          [s * 9.4 + 1.25, S - 1.6, z0 + (2 * T) / 4],
          0.18,
          STL,
          METAL,
        );
      }
      // the table rests on the deck: shoes on both lips
      for (const zs of sides)
        blk(
          k,
          [s * 9.4 - 1.6, s * 9.4 + 1.6],
          [H, H + 0.25],
          [zs * (T + 0.1) - 1, zs * (T + 0.1) + 1],
          0x5a6168,
          METAL,
        );
    }
    // six hold-down posts round the hole, yellow-capped
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * 2 * Math.PI + Math.PI / 6;
      const px = Math.cos(a) * 8.6;
      const pz = Math.sin(a) * 8.6;
      k.box(1.1, 1.6, 1.1, px, S, pz, STL, METAL).box(
        1.2,
        0.3,
        1.2,
        px,
        S + 1.6,
        pz,
        YEL,
        PAINT,
      );
    }
    // a safety rail round the table's edge, where nobody should be at lift-off
    for (const zs of sides)
      for (let xx = -x + 1; xx < x; xx += 4)
        k.bar(
          [xx, S, zs * (zT - 0.3)],
          [xx, S + 1, zs * (zT - 0.3)],
          0.06,
          YEL,
          PAINT,
        );
    for (const zs of sides)
      k.bar(
        [-x + 1, S + 1, zs * (zT - 0.3)],
        [x - 1, S + 1, zs * (zT - 0.3)],
        0.06,
        YEL,
        PAINT,
      );
  }

  // Water: a main along every edge of the deck, deluge nozzles on risers along both lips of the trench.
  for (const zs of sides) {
    const zz = zs * (W - 1.6);
    pipe(k, [-W + 2, H + 0.65, zz], [W - 2, H + 0.65, zz], 0.5, BLU, METAL, 12);
    if (fine())
      for (let x = -W + 6; x < W - 3; x += 10.5) {
        k.box(0.7, 0.65, 1.2, x, H, zz, STL, METAL);
        k.add(
          new THREE.CylinderGeometry(0.36, 0.36, 0.14, 12).translate(
            x,
            H + 1.35,
            zz,
          ),
          RED,
          PAINT,
        );
      }
    // down the wall to the ground main, on brackets
    for (const xs of sides) {
      const x = xs * (zs > 0 ? 47 : 37.5);
      const zw = zs * (W + 1);
      pipe(k, [x, 2.9, zw], [x, H + 0.65, zw], 0.5, BLU, METAL, 12);
      pipe(k, [x, 2.9, zw], [x, 2.9, zs * (E - 0.6)], 0.5, BLU, METAL, 12);
      pipe(k, [x, H + 0.65, zw], [x, H + 0.65, zz], 0.5, BLU, METAL, 12);
      orb(k, x, H + 0.65, zw, 0.62, BLU);
      orb(k, x, H + 0.65, zz, 0.62, BLU);
      orb(k, x, 2.9, zw, 0.62, BLU);
      orb(k, x, 2.9, zs * (E - 0.6), 0.5, BLU);
      for (let y = 5.5; y < H - 1; y += 3.5)
        k.bar([x, y, zs * W], [x, y, zw], 0.16, STL, METAL);
    }
    // the trench lips: a pipe, with a nozzle every 4 m turned into the trench, and a mortar of clamps
    const zp = zs * (T + 1.6);
    for (const xs of sides) {
      const x0 = xs * 14;
      const x1 = xs * 46;
      pipe(k, [x0, H + 0.45, zp], [x1, H + 0.45, zp], 0.32, BLU, METAL, 10);
      if (!fine()) continue;
      for (let i = 0; i <= 8; i++) {
        const x = lerp(x0, x1, i / 8);
        const zn = zs * (T + 0.55);
        pipe(k, [x, H + 0.45, zp], [x, H + 0.15, zn], 0.12, STL, METAL, 6);
        k.add(
          new THREE.CylinderGeometry(0.3, 0.12, 0.7, 8)
            .rotateX(zs * -1.0)
            .translate(x, H + 0.1, zn),
          PALE,
          METAL,
        );
      }
    }
  }

  // Ramps: the way up for what rolls, long and gentle, a curb on each side with a yellow edge.
  const { L, z0: rz0, z1: rz1 } = HEAVY_PAD.ramp;
  for (const s of sides) {
    // both on the tower's side, as at the pad before it: the roads end there
    const z: [number, number] = [-rz1, -rz0];
    extrude(
      k,
      [
        [0, 0],
        [L, 0],
        [0, H],
      ].map(([x, y]) => [s * (W + x), y] as [number, number]),
      z,
      0x56595c,
    );
    // curbs and edges follow the slope
    for (const zc of z) {
      const zi = zc + (zc === z[0] ? 0.4 : -0.4);
      k.bar([s * (W + L), 0.25, zi], [s * W, H + 0.25, zi], 0.5, CON, ROUGH);
      k.bar([s * (W + L), 0.6, zi], [s * W, H + 0.6, zi], 0.14, YEL, PAINT);
    }
    // a dashed middle line
    if (fine())
      for (let i = 0; i < 10; i++) {
        const a = (i + 0.2) / 10;
        const b = (i + 0.65) / 10;
        const zm = (z[0] + z[1]) / 2;
        k.bar(
          [s * (W + L * (1 - a)), H * a + 0.04, zm],
          [s * (W + L * (1 - b)), H * b + 0.04, zm],
          0.22,
          WHT,
          ROUGH,
        );
      }
  }
  // Stairs, for people, up the north wall: 60 low steps each.
  for (const s of sides) {
    const x0 = s * 12;
    const x1 = s * 44;
    const n = fine() ? 60 : 16;
    const prof: [number, number][] = [[x1, 0]];
    for (let i = 0; i < n; i++) {
      const y = (H * (i + 1)) / n;
      const xa = lerp(x1, x0, i / n);
      const xb = lerp(x1, x0, (i + 1) / n);
      prof.push([xa, y], [xb, y]);
    }
    prof.push([x0, 0]);
    extrude(k, prof, [W + 0.1, W + 2.6], 0x8b8981);
    k.bar([x1, 1, W + 2.5], [x0, H + 1, W + 2.5], 0.07, YEL, PAINT);
    k.bar([x1, 2, W + 2.5], [x0, H + 2, W + 2.5], 0.07, YEL, PAINT);
    if (fine())
      for (let i = 0; i <= 8; i++) {
        const t = i / 8;
        k.bar(
          [lerp(x1, x0, t), H * t, W + 2.5],
          [lerp(x1, x0, t), H * t + 2, W + 2.5],
          0.07,
          YEL,
          PAINT,
        );
      }
  }

  // The rim: two big white spheres and two long tanks on the south side, a pipe rack up the wall to the deck.
  for (const s of sides) {
    const x = s * 34;
    const z = -E - 14;
    const R = 6.5;
    const y0 = 5;
    orb(k, x, y0 + R, z, R, 0xf1f1ee, { rough: 0.35, metal: 0.15 });
    k.add(
      new THREE.TorusGeometry(R + 0.03, 0.18, 6, 40)
        .rotateX(Math.PI / 2)
        .translate(x, y0 + R, z),
      STL,
      METAL,
    );
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * 2 * Math.PI + Math.PI / 8;
      const lx = x + Math.cos(a) * R * 0.75;
      const lz = z + Math.sin(a) * R * 0.75;
      pipe(k, [lx, 0, lz], [lx, y0 + R * 0.78, lz], 0.24, STL, METAL, 8);
    }
    blk(k, [x - 2.5, x + 2.5], [0, 0.4], [z - 2.5, z + 2.5], CON3);
    // a ladder up the side and a platform on top
    k.bar(
      [x + R * 0.86, y0 + R * 0.5, z + 1.5],
      [x + R * 0.55, y0 + 2 * R + 0.1, z + 1.5],
      0.1,
      YEL,
      PAINT,
    );
    k.box(2.2, 0.15, 2.2, x - 1.1, y0 + 2 * R - 0.15, z - 1.1, STL, METAL);
    // a fat pipe from its foot to the rack
    pipe(k, [x, y0, z], [x, 3.4, z], 0.5, PALE, METAL, 12);
    pipe(k, [x, 3.4, z], [x, 3.4, -E - 4], 0.5, PALE, METAL, 12);
  }
  for (const s of sides) {
    // horizontal tanks (bullets) on saddles
    const x = s * 12;
    const z = -E - 14;
    const r = 2.8;
    k.add(
      new THREE.CapsuleGeometry(r, 14, 6, 20)
        .rotateZ(Math.PI / 2)
        .translate(x, 4.2 + r, z),
      0xf1f1ee,
      { rough: 0.35, metal: 0.15 },
    );
    for (const dx of [-5.5, 5.5]) {
      k.box(1.4, 4.2 + r * 0.6, 4.4, x + dx, 0, z - 2.2, CON3);
    }
    k.add(
      new THREE.TorusGeometry(r + 0.03, 0.2, 6, 24)
        .rotateY(Math.PI / 2)
        .translate(x + 1.5, 4.2 + r, z),
      BLU,
      PAINT,
    );
    k.add(
      new THREE.TorusGeometry(r + 0.03, 0.2, 6, 24)
        .rotateY(Math.PI / 2)
        .translate(x - 1.5, 4.2 + r, z),
      BLU,
      PAINT,
    );
    pipe(k, [x, 4.2, z + 2.9], [x, 3.4, -E - 4], 0.4, PALE, METAL, 10);
  }
  // the rack: three pipes along the foot of the plinth, on posts, then up the wall on brackets and over the edge to a manifold
  {
    const zr = -E - 4;
    const ry = 3.4;
    for (let x = -40; x <= 40; x += 10) k.box(0.5, ry, 0.5, x, 0, zr, CON3);
    for (const dz of [-0.9, 0, 0.9])
      pipe(k, [-40, ry, zr + dz], [40, ry, zr + dz], 0.3, PALE, METAL, 10);
    const zw = -W - 1.0;
    const zm = -34;
    for (const dx of [-1.4, 0, 1.4]) {
      pipe(k, [dx, ry, zr], [dx, ry, zw], 0.3, PALE, METAL, 10);
      pipe(k, [dx, ry, zw], [dx, H + 1.0, zw], 0.3, PALE, METAL, 10);
      pipe(k, [dx, H + 1.0, zw], [dx, H + 1.0, zm], 0.3, PALE, METAL, 10);
      orb(k, dx, ry, zw, 0.38, PALE);
      orb(k, dx, H + 1.0, zw, 0.38, PALE);
      for (let q = 0; q < 6; q++)
        k.box(0.4, 0.7, 0.4, dx, H, lerp(zw, zm, (q + 0.5) / 6), CON3);
    }
    for (let y = 5.5; y < H; y += 3.5)
      k.bar([-1.4, y, -W], [-1.4, y, zw], 0.14, STL, METAL).bar(
        [1.4, y, -W],
        [1.4, y, zw],
        0.14,
        STL,
        METAL,
      );
    k.box(7, 1.4, 2.2, 0, H, zm - 2.2, WHT, PAINT);
    for (const dx of [-2.2, 0, 2.2])
      k.add(
        new THREE.CylinderGeometry(0.3, 0.3, 0.3, 10).translate(
          dx,
          H + 1.55,
          zm - 1.1,
        ),
        RED,
        PAINT,
      );
  }

  // Lightning masts at the four corners, well outside the plinth, with floodlight poles at the ramps and the deck's corners.
  for (const sx of sides)
    for (const sz of sides)
      triMast(k, lamps, beacons, sx * (E + 12), sz * (E + 12), 0, 78, 2.6, 0.7);
  for (const sx of sides)
    for (const sz of sides) {
      lampPost(k, lamps, sx * (W - 2.5), sz * (W - 2.5), H, 16, 34);
    }
  for (const sx of sides)
    for (const sz of sides)
      lampPost(k, lamps, sx * (W - 2.5), sz * 26, H, 16, 34);

  // People and small things for the scale: a fire truck and a pickup at the foot of the south ramp, a windsock, two cabins on the deck.
  if (fine()) {
    car(k, W + L + 12, -(rz0 + rz1) / 2, RED);
    car(k, -W - L - 12, -(rz0 + rz1) / 2, WHT);
    k.box(6, 2.8, 3.5, 36, H, W - 8, WHT, PAINT)
      .box(6.2, 0.2, 3.7, 36, H + 2.8, W - 8, STL)
      .box(1.1, 2.1, 0.1, 33.5, H, W - 6.2, DRK);
    k.box(6, 2.8, 3.5, -36, H, -W + 8, WHT, PAINT)
      .box(6.2, 0.2, 3.7, -36, H + 2.8, -W + 8, STL)
      .box(1.1, 2.1, 0.1, -33.5, H, -W + 9.8, DRK);
    k.box(0.4, 0.3, 0.4, W - 3, H, W - 3.5, STL);
    pipe(k, [W - 3, H, W - 3.5], [W - 3, H + 9, W - 3.5], 0.1, STL, METAL, 8);
    k.add(
      new THREE.ConeGeometry(0.55, 3.2, 12, 1, true)
        .rotateZ(Math.PI / 2)
        .translate(W - 1.2, H + 8.6, W - 3.5),
      0xe86a1c,
      { rough: 1 },
    );
  }

  // Marks painted on the deck: a white ring round the table, cut by the trench, and a number.
  if (fine()) {
    const ring = (a0: number, a1: number) =>
      k.add(
        new THREE.RingGeometry(23.6, 24.2, 64, 1, a0, a1 - a0)
          .rotateX(-Math.PI / 2)
          .translate(0, H + 0.035, 0),
        WHT,
        ROUGH,
      );
    const c = Math.asin((T + 1.2) / 24);
    ring(c, Math.PI - c);
    ring(Math.PI + c, 2 * Math.PI - c);
  }
  still(g, k, lamps);
  return site(g, lamps, beacons);
}
