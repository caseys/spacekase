import type { Site } from "./sites";
import type { Vec3 } from "../sim/vec";

// Cube-sphere faces: normal, U, V with U × V = normal, so grid triangles wind outward.
export const FACES: { n: Vec3; u: Vec3; v: Vec3 }[] = [
  { n: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1] },
  { n: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  { n: [0, 1, 0], u: [0, 0, 1], v: [1, 0, 0] },
  { n: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { n: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { n: [0, 0, -1], u: [0, 1, 0], v: [1, 0, 0] },
];

/** Unit direction for face coordinates s, t in [-1, 1] (tangent warp evens out cell area). */
export function cubeDir(face: number, s: number, t: number): Vec3 {
  const F = FACES[face];
  const a = Math.tan((s * Math.PI) / 4);
  const b = Math.tan((t * Math.PI) / 4);
  const x = F.n[0] + a * F.u[0] + b * F.v[0];
  const y = F.n[1] + a * F.u[1] + b * F.v[1];
  const z = F.n[2] + a * F.u[2] + b * F.v[2];
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

/** Segments per chunk edge. */
export const CHUNK_N = 32;

export interface ChunkRequest {
  id: number;
  body: number;
  R: number;
  face: number;
  level: number;
  ix: number;
  iy: number;
  tier: number; // levels above the finest (0 = finest)
  scatter: number; // scatter density multiplier (quality)
  scatterLevels: number; // finest levels that get scatter (quality)
  sites: Site[]; // the launch sites on this body: the ground is levelled round them
  roadsFrom: Site[]; // those a road may come from that crosses it (roads.ts)
  preview?: string[]; // alien species to show on Tellus (?flora=…)
}
export interface ChunkResult {
  id: number;
  center: Vec3; // planet-fixed, doubles
  position: Float32Array;
  normal: Float32Array;
  pdir: Float32Array;
  hdat: Float32Array;
  /** m from the middle of a road (below 0: on its other side), whether there is one near (0 or 1; 2: where two meet), m along it, and m from its middle to its edge. */ road: Float32Array;
  minH: number;
  maxH: number;
  bsphere: [number, number, number, number]; // bounding sphere (centre xyz, radius) in chunk-local coordinates
  scatter: { kind: string; matrices: Float32Array }[]; // instance matrices relative to the chunk centre
}

/** Shared index buffer: grid, plus skirts drawn with both windings. */
export function chunkIndex(): Uint32Array {
  const N = CHUNK_N;
  const n = N + 1;
  const idx: number[] = [];
  const v = (i: number, j: number) => i * n + j;
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      idx.push(
        v(i, j),
        v(i + 1, j),
        v(i, j + 1),
        v(i + 1, j),
        v(i + 1, j + 1),
        v(i, j + 1),
      );
    }
  }
  const ring = edgeRing();
  const base = n * n;
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k];
    const b = ring[(k + 1) % ring.length];
    const sa = base + k;
    const sb = base + ((k + 1) % ring.length);
    idx.push(a, b, sa, b, sb, sa, a, sa, b, b, sa, sb);
  }
  return new Uint32Array(idx);
}

/** Grid indices around the edge, in loop order. */
export function edgeRing(): number[] {
  const N = CHUNK_N;
  const n = N + 1;
  const out: number[] = [];
  for (let j = 0; j < N; j++) out.push(j); // i = 0
  for (let i = 0; i < N; i++) out.push(i * n + N); // j = N
  for (let j = N; j > 0; j--) out.push(N * n + j); // i = N
  for (let i = N; i > 0; i--) out.push(i * n); // j = 0
  return out;
}

/** Numbers for each corner of a tile about the road there (ChunkResult.road). */
export const OF_ROAD = 4;
/** m between the lamps along a country road and along a highway: at every whole one of these from its start. */
export const LAMPS = [150, 60] as const;
/** Is corner k of a tile on a road, or within m metres of its edge? road: as roads.ts `paint` tells it. */
export const onRoad = (road: Float32Array, k: number, m: number) =>
  road[k * OF_ROAD + 1] > 0.99 &&
  Math.abs(road[k * OF_ROAD]) < road[k * OF_ROAD + 3] + m;
