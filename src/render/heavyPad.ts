import * as THREE from "three/webgpu";
import { HILL, chuteFloor } from "../terrain/hill";
import { PAD_KINDS } from "../terrain/ground";
import { Kit, METAL, type Lamp, type Way } from "./buildings";
import {
  CON,
  CON2,
  CON3,
  PAINT,
  ROUGH,
  SOOT,
  STL,
  YEL,
  blk,
  fine,
  lampPost,
  lerp,
} from "./launchPads";

/**
 * The heavy pad as it is drawn: the hill of terrain/hill.ts, plain concrete, in the gear's frame (x north, y up from the deck,
 * z east). Its tower is heavyTower() in launchTowers.ts, put up by padGear.ts.
 */
type P3 = [number, number, number];
export type XZ = [x: number, z: number];
/** What is cut out of a slab: a strip from `at` in direction `turn` (0: +z, a quarter: +x), between two distances along it. */
export interface Cut {
  at: XZ;
  turn: number;
  from: number;
  to: number;
  half: number;
}
export const disc = (r: number, [x, z]: XZ, n = 64): XZ[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * 2 * Math.PI;
    return [x + Math.cos(a) * r, z + Math.sin(a) * r];
  });
/** The part of a convex outline where nx·x + nz·z ≤ c. */
function clip(p: XZ[], nx: number, nz: number, c: number): XZ[] {
  const out: XZ[] = [];
  p.forEach((a, i) => {
    const b = p[(i + 1) % p.length];
    const da = nx * a[0] + nz * a[1] - c;
    const db = nx * b[0] + nz * b[1] - c;
    if (da <= 0) out.push(a);
    if (da < 0 !== db < 0 && da !== db) {
      const t = da / (da - db);
      out.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]);
    }
  });
  return out.length > 2 ? out : [];
}
/** What is left of convex outlines without the cuts. */
export const without = (shape: XZ[], cuts: Cut[]) =>
  cuts.reduce<XZ[][]>(
    (all, { at: [x, z], turn, from, to, half }) => {
      const u: XZ = [Math.sin(turn), Math.cos(turn)];
      const v: XZ = [Math.cos(turn), -Math.sin(turn)];
      const cu = u[0] * x + u[1] * z;
      const cv = v[0] * x + v[1] * z;
      return all
        .flatMap((p) => {
          const mid = clip(
            clip(p, u[0], u[1], cu + to),
            -u[0],
            -u[1],
            -cu - from,
          );
          return [
            clip(p, u[0], u[1], cu + from),
            clip(p, -u[0], -u[1], -cu - to),
            clip(mid, v[0], v[1], cv - half),
            clip(mid, -v[0], -v[1], -cv - half),
          ];
        })
        .filter((p) => p.length);
    },
    [shape],
  );
/** Outlines as a solid slab, its top cut small enough for lamplight to fall off across it. */
export function slab(
  k: Kit,
  shapes: XZ[][],
  [y0, y1]: [number, number],
  wall: number,
  top: number,
  cell = 6,
) {
  const make = (
    fill: (tri: (a: P3, b: P3, c: P3, n: P3) => void) => void,
    color: number,
  ) => {
    const pos: number[] = [];
    const nor: number[] = [];
    fill((a, b, c, n) => {
      const e = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const f = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const way =
        (e[1] * f[2] - e[2] * f[1]) * n[0] +
        (e[2] * f[0] - e[0] * f[2]) * n[1] +
        (e[0] * f[1] - e[1] * f[0]) * n[2];
      pos.push(...a, ...(way < 0 ? [...c, ...b] : [...b, ...c]));
      nor.push(...n, ...n, ...n);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    const grain = color === CON || color === CON2 || color === CON3;
    k.add(g, color, { ...ROUGH, grain });
  };
  make((tri) => {
    for (const p of shapes) {
      const mx = p.reduce((s, q) => s + q[0], 0) / p.length;
      const mz = p.reduce((s, q) => s + q[1], 0) / p.length;
      p.forEach((a, i) => {
        const b = p[(i + 1) % p.length];
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l < 1e-6) return;
        let n: P3 = [(b[1] - a[1]) / l, 0, (a[0] - b[0]) / l];
        if (n[0] * (a[0] - mx) + n[2] * (a[1] - mz) < 0) n = [-n[0], 0, -n[2]];
        tri([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], n);
        tri([a[0], y0, a[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], n);
      });
    }
  }, wall);
  const d = fine() ? cell : cell * 3;
  make((tri) => {
    for (const p of shapes) {
      const x = p.map((q) => q[0]);
      const z = p.map((q) => q[1]);
      for (let i = Math.floor(Math.min(...x) / d); i * d < Math.max(...x); i++)
        for (
          let j = Math.floor(Math.min(...z) / d);
          j * d < Math.max(...z);
          j++
        ) {
          const c = clip(
            clip(
              clip(clip(p, 1, 0, (i + 1) * d), -1, 0, -i * d),
              0,
              1,
              (j + 1) * d,
            ),
            0,
            -1,
            -j * d,
          );
          for (let q = 1; q + 1 < c.length; q++)
            tri(
              [c[0][0], y1, c[0][1]],
              [c[q][0], y1, c[q][1]],
              [c[q + 1][0], y1, c[q + 1][1]],
              [0, 1, 0],
            );
        }
    }
  }, top);
}

/** What f adds, turned about y and moved: 0 looks along +z. */
export function placed(
  k: Kit,
  x: number,
  z: number,
  turn: number,
  f: () => void,
) {
  k.place = new THREE.Matrix4().makeRotationY(turn).setPosition(x, 0, z);
  f();
  k.place = null;
}
/** A shape in z, y as wide as given, about x = 0. */
export function wedge(
  k: Kit,
  pts: [z: number, y: number][],
  half: number,
  c: number,
  f = ROUGH,
) {
  k.add(
    new THREE.ExtrudeGeometry(
      new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(-z, y))),
      { depth: 2 * half, bevelEnabled: false },
    )
      .translate(0, 0, -half)
      .rotateY(Math.PI / 2),
    c,
    f,
  );
}
/** Steps for the crew, from z1 at y0 up to z0 at y1, with a rail on each side. */
export function flight(
  k: Kit,
  [z0, z1]: [number, number],
  [y0, y1]: [number, number],
  half: number,
  color = 0xa7a49b,
) {
  const n = Math.round((y1 - y0) / (fine() ? 0.18 : 0.8));
  const pts: [number, number][] = [
    [z0, y0],
    [z1, y0],
  ];
  for (let i = 1; i <= n; i++) {
    const y = lerp(y0, y1, i / n);
    pts.push([lerp(z1, z0, (i - 1) / n), y], [lerp(z1, z0, i / n), y]);
  }
  wedge(k, pts, half, color);
  for (const x of [-half, half]) {
    k.bar([x, y0 + 1, z1], [x, y1 + 1, z0], 0.08, YEL, PAINT);
    for (let i = 0; i <= 4; i++) {
      const z = lerp(z1, z0, i / 4);
      const y = lerp(y0, y1, i / 4);
      k.bar([x, y, z], [x, y + 1, z], 0.08, YEL, PAINT);
    }
  }
}
/** A wall between two places, lower at the second. */
function wall(k: Kit, a: XZ, b: XZ, h: number, t: number) {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
  placed(k, a[0], a[1], Math.atan2(b[0] - a[0], b[1] - a[1]), () =>
    wedge(
      k,
      [
        [0, 0],
        [l, 0],
        [l, h * 0.4],
        [0, h],
      ],
      t / 2,
      CON2,
    ),
  );
}

/** The hill, its chute, its stairs and the bay, as one piece; its lamps. */
export function hillPad(): Way {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const { chute, plate, bay, stairs, steps, ramp } = HILL;
  const T = chute.half;
  const C: XZ = [0, HILL.z];
  const top = steps[0].y;
  const cuts: Cut[] = [
    { at: [0, 0], turn: 0, from: chute.back, to: 60, half: T },
    {
      at: [0, bay.z],
      turn: -Math.PI / 2,
      from: -bay.x,
      to: 80,
      half: bay.half,
    },
  ];
  const sides = fine() ? 96 : 32;
  steps.forEach(({ r, y }, i) => {
    // (down into the ground, which curves away under it)
    const foot = i === 2 ? -1 : y - 3;
    slab(
      k,
      without(disc(r, C, sides), cuts),
      [foot, y],
      i ? CON3 : CON2,
      i ? CON2 : CON,
    );
    slab(
      k,
      without(disc(r + 0.35, C, sides), cuts),
      [y - 0.5, y - 0.02],
      CON,
      CON,
    );
  });
  // The chute: walls of fire brick as high as each terrace, and a floor that bends the flame from down to forward.
  for (const s of [-1, 1]) {
    let from = chute.back;
    for (const { r, y } of steps) {
      const to = HILL.z + Math.sqrt(r * r - T * T);
      blk(
        k,
        [s * T - 0.06, s * T + 0.06],
        [-1, y - 0.03],
        [from, to],
        0x84503a,
      );
      from = to;
    }
    wall(k, [s * (T + 0.6), 38], [s * (T + 6), 60], 3, 0.8);
    k.bar(
      [s * (T + 0.4), top + 1, 10],
      [s * (T + 0.4), top + 1, 21.5],
      0.08,
      YEL,
      PAINT,
    );
    for (const z of [10, 13.8, 17.7, 21.5])
      k.bar(
        [s * (T + 0.4), top, z],
        [s * (T + 0.4), top + 1, z],
        0.08,
        YEL,
        PAINT,
      );
    k.bar(
      [s * (plate.x - 0.8), top - 1.9, -9],
      [s * (plate.x - 0.8), top - 1.9, 9],
      1.7,
      STL,
      METAL,
    );
  }
  const bend: [number, number][] = [
    [chute.back, -1],
    [chute.low, -1],
  ];
  const n = fine() ? 14 : 5;
  for (let i = 0; i <= n; i++) {
    const z = chute.low - (chute.low - chute.back) * (i / n) ** 0.7;
    bend.push([z, chuteFloor(z)]);
  }
  wedge(k, bend, T - 0.05, 0x5a4a40, { rough: 0.9, metal: 0.1 });
  slab(
    k,
    [
      [
        [-T, chute.low],
        [T, chute.low],
        [T, 36],
        [T + 6.6, chute.end],
        [-T - 6.6, chute.end],
        [-T, 36],
      ],
    ],
    [-1, 0.1],
    CON3,
    SOOT,
  );
  // The plate over it, with a hole for the fire; the launch table lies across that.
  const hole = new THREE.Shape(
    (
      [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ] as XZ[]
    ).map(([x, z]) => new THREE.Vector2(x * plate.x, z * plate.z)),
  );
  hole.holes.push(
    new THREE.Path(
      disc(plate.hole, [0, 0], 32).map((p) => new THREE.Vector2(...p)),
    ),
  );
  k.add(
    new THREE.ExtrudeGeometry(hole, { depth: 1, bevelEnabled: false })
      .rotateX(-Math.PI / 2)
      .translate(0, top - 0.97, 0),
    0x8a9298,
    { rough: 0.5, metal: 0.2 },
  );
  // The crew's stairs, a flight for each terrace.
  for (const a of stairs.at)
    placed(k, C[0], C[1], a, () => {
      for (const { r, y } of steps)
        flight(k, [r - stairs.in, r + stairs.out], [y - 3, y], stairs.half);
    });
  // The ramp, in one piece from the road to the top: tarmac between kerbs, with a dashed middle line.
  placed(k, C[0], C[1], ramp.at, () => {
    const run = ramp.foot - ramp.top;
    const at = (t: number, over: number, x: number): P3 => [
      x,
      top * t + over,
      ramp.foot - run * t,
    ];
    wedge(
      k,
      [
        [ramp.top, -1],
        [ramp.foot, -1],
        [ramp.foot, 0],
        [ramp.top, top],
      ],
      ramp.half,
      0x5c5f61,
    );
    for (const s of [-1, 1]) {
      const x = s * (ramp.half - 0.2);
      k.bar(at(0, 0.1, x), at(1, 0.1, x), 0.4, CON, ROUGH);
      k.bar(at(0, 0.34, x), at(1, 0.34, x), 0.12, YEL, PAINT);
    }
    if (fine())
      for (let i = 0; i < 7; i++)
        k.bar(
          at((i + 0.25) / 7, -0.06, 0),
          at((i + 0.7) / 7, -0.06, 0),
          0.2,
          0xe9e9e4,
          ROUGH,
        );
  });
  // The bay for the transport: tarmac with two pale tracks, marks where it stops, and an edge in yellow.
  const [z0, z1] = [bay.z - bay.half, bay.z + bay.half];
  blk(k, [bay.end, bay.x], [-1, bay.y], [z0 + 2, z1 - 2], 0x5c5f61);
  for (const s of [-6, 6])
    blk(
      k,
      [bay.end, bay.x],
      [bay.y, bay.y + 0.03],
      [bay.z + s - 2.4, bay.z + s + 2.4],
      0xa39b88,
    );
  for (const s of [-1, 1])
    blk(
      k,
      [-31, bay.x],
      [top, top + 0.4],
      [bay.z + s * (bay.half + 0.3) - 0.3, bay.z + s * (bay.half + 0.3) + 0.3],
      YEL,
    );
  blk(k, [bay.x, bay.x + 0.6], [top, top + 0.4], [z0, z1], YEL);
  // Lamps on the ground: at the bay's mouth and by the chute. (Those that shine on the ship are the gear's.)
  for (const [x, z] of [
    [-52, bay.z - bay.half - 3],
    [-52, bay.z + bay.half + 3],
    [30, 38],
    [-30, 38],
  ])
    lampPost(k, lamps, x, z, 0, 12, 30);
  lamps.push([0, 6, 8, 20], [-24, 6, bay.z, 14]);
  const up = PAD_KINDS[3].raise;
  const geo = k.done(lamps).translate(0, -up, 0);
  return {
    geo,
    lamps: lamps.slice(0, 4).map(([x, y, z, r]): Lamp => [x, y - up, z, r]),
  };
}
