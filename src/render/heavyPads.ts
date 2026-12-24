import * as THREE from "three/webgpu";
import { Kit, METAL, car, type Lamp } from "./buildings";
import {
  disc,
  flight,
  placed,
  slab,
  wedge,
  without,
  type Cut,
  type XZ,
} from "./heavyPad";
import {
  BLU,
  CON,
  CON2,
  CON3,
  DRK,
  PAINT,
  PALE,
  RED,
  ROUGH,
  SOOT,
  STL,
  WHT,
  YEL,
  blk,
  fine,
  lampPost,
  orb,
  pipe,
  site,
  still,
  triMast,
  type PadModel,
} from "./launchPads";

/**
 * A design for a heavy pad that the game doesn't have, only to look at (src/dev/pads.html): the fork. The other two are heavyPad.ts and ringPad.ts. The ship
 * stands on the y axis, the tower behind it on −z. The tower's crane turns from the ship toward −x, where a transport comes up
 * beside it: nothing taller than a rail stands on that side within the crane's reach.
 */
export interface HeavyPad extends PadModel {
  /** What the tower stands on, over the ground, m. */
  deck: number;
  /** What the ship stands on. */
  stand: number;
  /** What the transport stands on, and how far from the tower's middle it stops. */
  dock: { y: number; out: number };
}
type P3 = [number, number, number];
/** Where the tower's middle is (heavyTower, for a ship 4.5 m in radius). */
export const TOWER_Z = -18.5;

/** A steel table with a hole for the exhaust and posts that hold the ship, its top at y. */
function table(k: Kit, y: number, half: [x: number, z: number], thick = 1.5) {
  const [x, z] = half;
  const s = new THREE.Shape(
    (
      [
        [-x, -z],
        [x, -z],
        [x, z],
        [-x, z],
      ] as XZ[]
    ).map((p) => new THREE.Vector2(...p)),
  );
  s.holes.push(
    new THREE.Path(disc(6.6, [0, 0], 32).map((p) => new THREE.Vector2(...p))),
  );
  k.add(
    new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: false })
      .rotateX(-Math.PI / 2)
      .translate(0, y - thick, 0),
    0x8a9298,
    { rough: 0.5, metal: 0.2 },
  );
  posts(k, y);
}
function posts(k: Kit, y: number, r = 7.7) {
  for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 8) * 2 * Math.PI;
    placed(k, Math.sin(a) * r, Math.cos(a) * r, a, () => {
      k.box(1, 1.4, 1.2, 0, y, 0, STL, METAL)
        .box(1.1, 0.3, 1.3, 0, y + 1.4, 0, YEL, PAINT)
        .box(0.7, 0.4, 2.4, 0, y + 0.8, -1.1, DRK, METAL);
    });
  }
}
/** Two spheres and two long tanks on the side away from the transport, with pipes to the tower's back. */
function tanks(k: Kit, x: number, z: number, to: P3) {
  const R = 6;
  for (const dz of [-9, 9]) {
    orb(k, x, 4 + R, z + dz, R, 0xf1f1ee, { rough: 0.35, metal: 0.15 });
    k.add(
      new THREE.TorusGeometry(R + 0.03, 0.16, 6, 40)
        .rotateX(Math.PI / 2)
        .translate(x, 4 + R, z + dz),
      STL,
      METAL,
    );
    for (let i = 0; i < 8; i++) {
      const a = ((i + 0.5) / 8) * 2 * Math.PI;
      const px = x + Math.cos(a) * R * 0.75;
      const pz = z + dz + Math.sin(a) * R * 0.75;
      pipe(k, [px, 0, pz], [px, 4 + R * 0.78, pz], 0.22, STL, METAL, 8);
    }
    pipe(k, [x, 4, z + dz], [x, 1.4, z + dz], 0.45, PALE, METAL, 12);
    pipe(k, [x, 1.4, z + dz], [x, 1.4, z], 0.45, PALE, METAL, 12);
  }
  for (const dx of [11, 19]) {
    k.add(
      new THREE.CapsuleGeometry(2.6, 13, 6, 20)
        .rotateX(Math.PI / 2)
        .translate(x + dx, 3.6, z),
      0xf1f1ee,
      { rough: 0.35, metal: 0.15 },
    );
    for (const dz of [-5, 5]) k.box(4, 2, 1.2, x + dx, 0, z + dz, CON3);
  }
  for (const s of [-0.6, 0.6]) {
    pipe(k, [x + 8, 1.4, z + s], [to[0], 1.4, z + s], 0.35, PALE, METAL, 10);
    pipe(
      k,
      [to[0], 1.4, z + s],
      [to[0], 1.4, to[2] + s],
      0.35,
      PALE,
      METAL,
      10,
    );
    pipe(
      k,
      [to[0], 1.4, to[2] + s],
      [to[0], to[1] + 1, to[2] + s],
      0.35,
      PALE,
      METAL,
      10,
    );
    pipe(
      k,
      [to[0], to[1] + 1, to[2] + s],
      [4, to[1] + 1, to[2] + s],
      0.35,
      PALE,
      METAL,
      10,
    );
  }
}
/** The transport's way: tarmac with two pale tracks, along −x at z, from x0 out to x1. */
function track(k: Kit, x0: number, x1: number, y: number) {
  blk(k, [x1, x0], [0, y], [TOWER_Z - 10, TOWER_Z + 10], 0x5c5f61);
  for (const s of [-6, 6])
    blk(
      k,
      [x1, x0],
      [y, y + 0.06],
      [TOWER_Z + s - 2.4, TOWER_Z + s + 2.4],
      0xa39b88,
    );
}
/** Marks where the transport stops. */
function stop(k: Kit, x: number, y: number) {
  for (const s of [-1, 1])
    for (const t of [-1, 1]) {
      const [px, pz] = [x + s * 9.5, TOWER_Z + t * 9.5];
      blk(k, [px - 1.6, px + 1.6], [y, y + 0.09], [pz - 0.25, pz + 0.25], YEL);
      blk(k, [px - 0.25, px + 0.25], [y, y + 0.09], [pz - 1.6, pz + 1.6], YEL);
    }
}
type Lay = Pick<HeavyPad, "deck" | "stand" | "dock"> & {
  /** Lightning masts and lamp posts: x, z, and what the lamps stand on. */
  masts: XZ[];
  posts: [x: number, z: number, y: number][];
};
function make(at: Lay, build: (k: Kit, lamps: Lamp[]) => void): HeavyPad {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const beacons: Lamp[] = [];
  const g = new THREE.Group();
  build(k, lamps);
  for (const [x, z] of at.masts)
    triMast(k, lamps, beacons, x, z, 0, 78, 2.6, 0.7);
  for (const [x, z, y] of at.posts) lampPost(k, lamps, x, z, y, 15, 34);
  still(g, k, lamps);
  const { deck, stand, dock } = at;
  return { ...site(g, lamps, beacons), deck, stand, dock };
}

/**
 * The fork: a deck like an arrowhead, 10 m up. The fire is split in two by a wedge under the ship and leaves forward to the left and
 * right; between the two is a prow with a grand stair up its nose. The transport comes up a long ramp, level with the deck.
 */
export const forkPad = () =>
  make(
    {
      deck: 10,
      stand: 11.6,
      dock: { y: 10, out: 28 },
      masts: [
        [62, 44],
        [-66, -66],
        [40, -78],
      ],
      posts: [
        [5, 36, 10],
        [36, -4, 10],
        [38, -36, 10],
        [-26, 6, 10],
      ],
    },
    (k, lamps) => {
      const H = 10;
      const T = 6.5;
      const A = 1.0; // which way the two channels go, either side of forward
      const shape: XZ[] = [
        [-5, 48],
        [5, 48],
        [44, 14],
        [44, -34],
        [38, -40],
        [-38, -40],
        [-44, -34],
        [-44, 14],
      ];
      const cuts = [A, -A].map((turn): Cut => ({
        at: [0, 0],
        turn,
        from: -T * 0.6,
        to: 90,
        half: T,
      }));
      const grown = (m: number) =>
        shape.map(([x, z]): XZ => [x * m, (z + 4) * m - 4]);
      slab(k, without(grown(1.09), cuts), [0, 2.2], CON3, CON3);
      slab(k, without(shape, cuts), [2.2, H], CON2, CON);
      slab(k, without(grown(1.015), cuts), [H - 1.2, H - 0.02], CON, CON);
      for (const turn of [A, -A])
        placed(k, 0, 0, turn, () => {
          // brick on both walls, a floor that falls away from the wedge
          for (const s of [-1, 1]) {
            blk(
              k,
              [s * T - 0.06, s * T + 0.06],
              [0, H - 1.3],
              [6, 41],
              0x84503a,
            );
            for (let z = 12; z < 40; z += 7)
              blk(
                k,
                [s * T - 0.25, s * T + 0.25],
                [0, H - 1.3],
                [z - 0.3, z + 0.3],
                CON3,
              );
            pipe(
              k,
              [s * (T + 1.4), H + 0.4, 15],
              [s * (T + 1.4), H + 0.4, 36],
              0.32,
              BLU,
              METAL,
            );
            for (let z = 16; z < 36; z += 4)
              pipe(
                k,
                [s * (T + 1.4), H + 0.4, z],
                [s * T, H + 0.1, z],
                0.13,
                STL,
                METAL,
                6,
              );
          }
          wedge(
            k,
            [
              [-3, 0],
              [22, 0],
              [12, 1.6],
              [5, 5],
              [0, 9],
              [-3, 9],
            ],
            T - 0.05,
            0x93593f,
            { rough: 0.9, metal: 0.1 },
          );
          blk(k, [-T, T], [0, 0.16], [10, 62], SOOT);
          for (const s of [-1, 1]) wedgeWall(k, s * T, 41, 60);
        });
      table(k, 11.6, [12, 11]);
      for (const s of [-1, 1])
        blk(
          k,
          [s * 10 - 1.1, s * 10 + 1.1],
          [H - 4, H + 0.1],
          [-10, 11],
          0x727a81,
          { rough: 0.5, metal: 0.2 },
        );
      // the grand stair up the nose, and one at the side by the tower
      flight(k, [47.6, 60], [0, H], 4.6);
      placed(k, 44, -20, Math.PI / 2, () => flight(k, [0, 14], [0, H], 2.2));
      // the ramp for the transport, and where it stops
      const L = 74;
      placed(k, -43.5, TOWER_Z, -Math.PI / 2, () => {
        wedge(
          k,
          [
            [0, 0],
            [L, 0],
            [0, H],
          ],
          10.5,
          0x5c5f61,
        );
        for (const s of [-1, 1]) {
          k.bar([s * 10.3, H + 0.3, 0], [s * 10.3, 0.3, L], 0.6, CON, ROUGH);
          k.bar([s * 10.3, H + 0.65, 0], [s * 10.3, 0.65, L], 0.14, YEL, PAINT);
          k.bar([s * 6, H + 0.03, 0], [s * 6, 0.03, L], 0.3, 0xa39b88, ROUGH);
          k.bar([s * 4, H + 0.03, 0], [s * 4, 0.03, L], 0.3, 0xa39b88, ROUGH);
        }
      });
      track(k, -43.5 - L, -150, 0.05);
      stop(k, -28, H);
      tanks(k, 62, -32, [13, H, -32]);
      lamps.push([0, 6, 10, 18]);
      if (fine()) car(k, 30, 60, RED);
    },
  );
const wedgeWall = (k: Kit, x: number, z0: number, z1: number) => {
  const pts: [number, number][] = [
    [z0, 0],
    [z1, 0],
    [z0, 4],
  ];
  const g = new THREE.ExtrudeGeometry(
    new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(-z, y))),
    { depth: 0.8, bevelEnabled: false },
  )
    .translate(0, 0, x - 0.4)
    .rotateY(Math.PI / 2);
  k.add(g, CON2, ROUGH);
};

/** The transport: a platform on four pairs of tracks, a ship standing on it. How high its top is: CRAWLER. */
export const CRAWLER = 5.4;
export function crawler(): PadModel {
  const k = new Kit();
  const g = new THREE.Group();
  const lamps: Lamp[] = [];
  for (const x of [-6, 6])
    for (const z of [-6, 6]) {
      for (const dz of [-1.5, 1.5]) {
        blk(k, [x - 3, x + 3], [0.35, 1.9], [z + dz - 0.8, z + dz + 0.8], DRK, {
          rough: 0.8,
          metal: 0.3,
        });
        for (const dx of [-3, 3])
          k.add(
            new THREE.CylinderGeometry(0.95, 0.95, 1.6, 16)
              .rotateX(Math.PI / 2)
              .translate(x + dx, 0.95 + 0.05, z + dz),
            DRK,
            METAL,
          );
      }
      k.box(3, 1.4, 2, x, 1.6, z, STL, METAL);
      k.tube(0.7, 0.7, 1, x, 2.7, z, PALE, METAL, 14);
    }
  k.box(17, 1.6, 17, 0, 3.5, 0, 0x9aa1a6, { rough: 0.55, metal: 0.2 });
  k.box(17.1, 0.35, 17.1, 0, 4.4, 0, YEL, PAINT);
  for (let i = 0; i < 4; i++)
    placed(k, 0, 0, (i * Math.PI) / 2 + Math.PI / 4, () =>
      k.box(1.6, CRAWLER - 5.1, 6, 0, 5.1, 4.4, DRK, METAL),
    );
  for (const s of [-1, 1]) {
    k.box(3, 2.4, 2.6, -7.4, 5.1, s * 6.9, WHT, PAINT);
    k.box(0.1, 0.9, 2.2, -8.95, 6.2, s * 6.9, 0x3d6680, { rough: 0.2 });
  }
  still(g, k, lamps);
  return site(g, lamps, []);
}
