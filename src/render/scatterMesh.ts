import * as THREE from "three/webgpu";
import { greenery, settled, strongly } from "./vivid";
import {
  cameraViewMatrix,
  color,
  float,
  hash,
  mix,
  varying,
  positionWorld,
  normalGeometry,
  positionGeometry,
  positionLocal,
  modelWorldMatrix,
  referenceAttribute,
  sin,
  smoothstep,
  time,
  uniform,
  vec3,
  vec4,
  vertexColor,
} from "three/tsl";
import { noise3 } from "../terrain/height";
import { plantNumber, stoneShort, type Crowd } from "./plantJoin";
import { groundLit } from "./sharedLights";
import { alike, floraKits, floraPools } from "./flora";
import { ScatterGPU, ScatterPool } from "./gpuScatter";
import { sceneryPools } from "./scenery";
import { SNOW, SNOW_COLOR, STRAW, WILT } from "./snowfall";
import { castsHere, plantShade } from "./treeShadow";
import { UP, bent, lean } from "./windPush";
import { ROADSIDE, roadsidePools } from "./roadside";

// Shared geometry and materials for ground scatter, one set per body.
// Ideas borrowed (not code) from Parallax: clumped placement, per-instance variation,
// LODs by distance, and at the edge of each kind's range they shrink into the ground instead of popping.

/** Beyond this distance (m) a kind is hidden: it would be a few pixels and shimmer. */
export const SCATTER_RANGE: Record<string, number> = {
  pebble: 60,
  grass: 130,
  shrub: 600,
  rock: 700,
  boulder: 3000,
  // (Farther off their pictures are truer than any plain shape: farWoods.ts.)
  tree: 800,
  pine: 800,
  mushroom: 1500,
  spire: 2200,
  plume: 1500,
  icespike: 1400,
  icetower: 2400,
  crystal: 1400,
  crystaltree: 1500,
  geyser: 3500,
  cactus: 1200,
  ...ROADSIDE,
};
/** Of a kind's range: from here out its picture is whole, and from here in the plant itself: neither is small while the other is. */
export const HANDS_OVER = 0.88;
/**
 * Stones grow out of the ground from the end of their reach to this much of it: a longer way than plants hand over in.
 * thin: each rock and boulder reaches up to so much less far, by its width, so that few lie far off. Both are set by the
 * ground (terrain.ts).
 */
export const stoneGrown = uniform(0.75);
export const stoneThin = uniform(0);
/** How far off one so wide is drawn: the same on every level of tiles. short: m less far on steep ground (terrain.ts). */
const ownReach = (kind: string, reach: any, wide: any, short: any) => {
  const sure = reach.sub(short).max(0.01);
  return kind === "pebble"
    ? sure
    : reach.mul(float(1).sub(wide.mul(57.3).fract().mul(stoneThin))).min(sure);
};
const grownTo = (kind: string) => (kind === "pebble" ? HANDS_OVER : stoneGrown);
/** How far off each kind of stone is drawn now, m: by the tiles that have it (terrain.ts). */
export type Reach = Partial<Record<string, any>>; // (uniforms)
/** Past this fraction of the range, the cheaper LOD is drawn. */
export const LOD_SWITCH = 0.3;
/** A shrub up close is six trees' worth of triangles, and small: from here on, m, its plain shape does. */
export const SHRUB_PLAIN = 45;

function rockGeometry(seed: number, detail: number) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const k =
      1 +
      0.35 * noise3(x * 1.7 + seed, y * 1.7, z * 1.7 - seed) +
      0.12 * noise3(x * 4 + seed, y * 4, z * 4);
    p.setXYZ(i, x * k, Math.max(-0.4, y) * k, z * k); // flat-ish bottom
  }
  g.computeVertexNormals();
  return g;
}

/**
 * Shade at a rock's foot, darker down to the ground. It stands 0.3 of its width deep (chunkWorker.ts) and is squashed, so
 * the ground crosses its shape at 0.3 to 0.5 up, by its width and height as placed.
 */
const rockFoot = (wide: any, high: any) =>
  mix(
    float(0.55),
    float(1),
    smoothstep(
      0,
      0.3,
      varying(positionGeometry.y.sub(wide.div(high).mul(0.3))),
    ),
  );

function grassGeometry() {
  // A tuft: five curved blades of three triangles fanning out, dark at the root and lighter at the tip.
  const pos: number[] = [];
  const col: number[] = [];
  const base = new THREE.Color(0x28451c);
  const tip = new THREE.Color(0x6a8a42);
  for (let b = 0; b < 5; b++) {
    const a = (b / 5) * Math.PI * 2 + (b % 3) * 0.4;
    const lean = 0.25 + (b % 4) * 0.08;
    const w = 0.055;
    const hgt = 0.7 + (b % 5) * 0.08;
    const dx = Math.cos(a);
    const dz = Math.sin(a);
    const px = -dz * w;
    const pz = dx * w;
    const mid = [dx * lean * 0.4, hgt * 0.55, dz * lean * 0.4];
    const top = [dx * lean, hgt, dz * lean];
    const quad = (
      p0: number[],
      p1: number[],
      w0: number,
      w1: number,
      c0: THREE.Color,
      c1: THREE.Color,
    ) => {
      const v = [
        [p0[0] - px * w0, p0[1], p0[2] - pz * w0],
        [p0[0] + px * w0, p0[1], p0[2] + pz * w0],
        [p1[0] + px * w1, p1[1], p1[2] + pz * w1],
        [p1[0] - px * w1, p1[1], p1[2] - pz * w1],
      ];
      const c = [c0, c0, c1, c1];
      for (const k of [0, 1, 2, 0, 2, 3]) {
        pos.push(...v[k]);
        col.push(c[k].r, c[k].g, c[k].b);
      }
    };
    quad([0, 0, 0], mid, 1, 0.7, base, base.clone().lerp(tip, 0.6));
    const m = base.clone().lerp(tip, 0.6);
    pos.push(
      mid[0] - px * 0.7,
      mid[1],
      mid[2] - pz * 0.7,
      mid[0] + px * 0.7,
      mid[1],
      mid[2] + pz * 0.7,
      ...top,
    );
    col.push(m.r, m.g, m.b, m.r, m.g, m.b, tip.r, tip.g, tip.b);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** Shaded as one curved surface: the faces that meet at a corner share its normal. */
function rounded(g: THREE.BufferGeometry) {
  g.computeVertexNormals();
  const p = g.attributes.position;
  const n = g.attributes.normal as THREE.BufferAttribute;
  const sum = new Map<string, THREE.Vector3>();
  const v = new THREE.Vector3();
  const key = (i: number) =>
    `${Math.round(p.getX(i) * 1e4)},${Math.round(p.getY(i) * 1e4)},${Math.round(p.getZ(i) * 1e4)}`;
  for (let i = 0; i < p.count; i++) {
    const s = sum.get(key(i));
    v.fromBufferAttribute(n, i);
    if (s) s.add(v);
    else sum.set(key(i), v.clone());
  }
  for (const s of sum.values()) s.normalize();
  for (let i = 0; i < p.count; i++) {
    const s = sum.get(key(i))!;
    n.setXYZ(i, s.x, s.y, s.z);
  }
  return g;
}

/** A shrub: a cluster of ragged leafy lobes, darker toward the inside and bottom (cheap AO). */
function shrubGeometry(detail: number) {
  const parts: THREE.BufferGeometry[] = [];
  const lobes = detail ? 7 : 4;
  for (let i = 0; i < lobes; i++) {
    const a = i * 2.39996;
    const r = i === 0 ? 0 : 0.35 + 0.15 * ((i * 7) % 3);
    const s = i === 0 ? 0.6 : 0.42 + 0.1 * ((i * 5) % 3);
    // (Fewer and with fewer corners: larger, to fill as much.)
    const g = new THREE.IcosahedronGeometry(detail ? s : s * 1.25, detail);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k);
      const y = p.getY(k);
      const z = p.getZ(k);
      const j = 1 + 0.28 * noise3(x * 6 + i, y * 6, z * 6 - i); // ragged leafy edge
      p.setXYZ(
        k,
        x * j + Math.cos(a) * r,
        y * j * 0.85 + 0.45 + (i ? 0.1 * (i % 3) : 0.1),
        z * j + Math.sin(a) * r,
      );
    }
    parts.push(rounded(g)); // (icosahedra are already non-indexed)
  }
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const dark = new THREE.Color(0x34502a);
  const light = new THREE.Color(0x9cc06a);
  for (const g of parts) {
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k);
      const y = p.getY(k);
      const z = p.getZ(k);
      pos.push(x, y, z);
      nor.push(
        ...new THREE.Vector3()
          .fromBufferAttribute(g.attributes.normal, k)
          .toArray(),
      );
      const out =
        Math.min(1, Math.hypot(x, z) / 0.9) * 0.5 + Math.min(1, y / 1.1) * 0.5;
      const c = dark.clone().lerp(light, out ** 1.3);
      col.push(c.r, c.g, c.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  return g;
}

/** A shape and its plainer one, as large. */
const plainer = <A extends number[]>(
  make: (...a: A) => THREE.BufferGeometry,
  full: A,
  plain: A,
) => {
  const g = make(...full);
  return [g, alike(g, make(...plain))];
};

export interface ScatterKit {
  lods: THREE.BufferGeometry[];
  material: THREE.Material;
  shadow: boolean;
  /** Of each of its levels, all that are in view: made with the first tile that has some. */
  crowds?: Crowd[];
}

/** The eye the tiles' scatter shrinks by, render space: set where the ground is placed (a shadow's camera is not it). */
export const scatterEye = uniform(new THREE.Vector3());

/**
 * Past most of its kind's range each shrinks into its root, as in the pools (below): nothing is see-through or
 * discarded, so what lies behind costs nothing. `positionLocal` and the root are both placed on the tile already.
 */
function shrinks(
  mat: THREE.MeshStandardNodeMaterial,
  range: number,
  kind: string,
  reach?: Reach[string],
) {
  const root: any = (referenceAttribute("instanceMatrix", "mat4") as any).mul(
    vec4(0, 0, 0, 1),
  );
  const away = (modelWorldMatrix.mul(root) as any).xyz.sub(scatterEye).length();
  mat.positionNode = mix(
    root.xyz,
    (mat.positionNode as any) ?? positionLocal,
    reach
      ? smoothstep(reach, reach.mul(grownTo(kind)), away)
      : smoothstep(range, range * HANDS_OVER, away),
  );
}

/** Per-instance variation in tint. */
function finish(
  mat: THREE.MeshStandardNodeMaterial | THREE.MeshLambertNodeMaterial,
  kind: string,
  base: any,
  spread: number,
  soil?: (p: any) => any,
) {
  const v = hash(plantNumber.add(17));
  const tint = float(1 - spread).add(v.mul(spread * 2));
  const own = vec3(base ?? vertexColor())
    .mul(tint)
    .mul(mix(vec3(1), vec3(1.05, 1, 0.9), hash(plantNumber.add(3))));
  mat.colorNode = soil ? settled(own, varying(soil(positionWorld))) : own;
  // (the half of it that is the ground's colour is not made stronger)
  strongly(mat, greenery(hash(plantNumber.add(29))).mul(soil ? 0.5 : 1));
  return groundLit(mat);
}

export function scatterKits(
  bodyLook: "terra" | "moon",
  flora?: ReadonlySet<string>,
  rock?: number,
  soil?: (p: any) => any,
  reach: Reach = {},
): Record<string, ScatterKit> {
  const made: typeof finish = (mat, kind, base, spread) =>
    finish(mat, kind, base, spread, soil);
  const rockCol = color(rock ?? (bodyLook === "moon" ? 0x7c7870 : 0x77716a));
  const placed: any = referenceAttribute("instanceMatrix", "mat4");
  const along = (x: number, y: number) =>
    placed.mul(vec4(x, y, 0, 0)).xyz.length();
  const rockMat = (kind: string) =>
    made(
      new THREE.MeshStandardNodeMaterial({
        roughness: 0.95,
        flatShading: true,
      }),
      kind,
      rockCol.mul(rockFoot(along(1, 0), along(0, 1))),
      0.22,
    );
  const kits: Record<string, ScatterKit> = {
    pebble: {
      lods: [rockGeometry(3.1, 0)],
      material: rockMat("pebble"),
      shadow: false,
    },
    rock: {
      lods: plainer(rockGeometry, [7.7, 1], [7.7, 0]),
      material: rockMat("rock"),
      shadow: true,
    },
    boulder: {
      lods: plainer(rockGeometry, [1.3, 2], [1.3, 1]),
      material: rockMat("boulder"),
      shadow: true,
    },
  };
  if (bodyLook === "terra") {
    // Lambert: grass is rough and matte, so the full PBR lighting model is wasted on it.
    const grass = made(
      new THREE.MeshLambertNodeMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
      }),
      "grass",
      null,
      0.25,
    );
    // Wind: blades sway with their own height above the root (the raw geometry y, not the
    // instance-transformed position, which is in tile coordinates), each tuft in its own phase.
    const ph = hash(plantNumber).mul(6.28);
    const sway = sin(time.mul(1.7).add(ph))
      .mul(0.06)
      .add(sin(time.mul(3.1).add(ph.mul(2))).mul(0.02));
    grass.positionNode = positionLocal.add(
      vec3(sway, float(0), sway.mul(0.6)).mul(positionGeometry.y),
    );
    kits.grass = { lods: [grassGeometry()], material: grass, shadow: false };
    const shrub = made(
      new THREE.MeshStandardNodeMaterial({
        vertexColors: true,
        roughness: 0.85,
      }),
      "shrub",
      null,
      0.3,
    );
    kits.shrub = {
      lods: plainer(shrubGeometry, [1], [0]),
      material: shrub,
      shadow: true,
    };
  }
  Object.assign(kits, floraKits(made, flora));
  // (After the wind, which moves the whole shape.)
  for (const [kind, { material }] of Object.entries(kits))
    shrinks(
      material as THREE.MeshStandardNodeMaterial,
      SCATTER_RANGE[kind],
      kind,
      reach[kind] && ownReach(kind, reach[kind], along(1, 0), stoneShort),
    );
  return kits;
}

// ---- GPU-driven path (gpuScatter.ts): per-instance culling, one indirect draw per kind and LOD ----

/** Instances resident at once per kind (grass and pebbles are dense). */
const CAP: Record<string, number> = {
  pebble: 131072,
  grass: 131072,
  shrub: 16384,
  rock: 16384,
  boulder: 8192,
  tree: 32768,
  pine: 32768,
  mushroom: 32768,
  plume: 32768,
  spire: 8192,
  icespike: 32768,
  icetower: 16384,
  crystal: 32768,
  crystaltree: 32768,
  geyser: 8192,
  cactus: 32768,
  lamp: 1024,
  pole: 1024,
  lampPole: 512,
  wire: 1024,
};

/** leafy: snow only tops it, so its leaves show. after: moves the placed, swayed vertex further (p, plant height); lods: the levels this material is for. */

export interface FinishOptions {
  after?: (p: any, height: any) => any;
  lods?: number[];
  leafy?: boolean;
}

/** Per-instance variation as in finish(), keyed by a stable seed (instances draw in culled order) and bound to the pool's transform. */

function finishPool(
  pool: ScatterPool,
  mat: THREE.MeshStandardNodeMaterial | THREE.MeshLambertNodeMaterial,
  base: any,
  spread: number,
  sway = 0,
  opt: FinishOptions = {},
) {
  const seed: any = varying(pool.seed);
  const tint = float(1 - spread).add(hash(seed.add(17)).mul(spread * 2));
  const bare = vec3(base ?? vertexColor())
    .mul(tint)
    .mul(mix(vec3(1), vec3(1.05, 1, 0.9), hash(seed.add(3))));
  // Fallen snow lies on what faces up; blades of grass catch a little all over.
  const catches =
    sway === 1
      ? positionGeometry.y.mul(0.8)
      : opt.leafy
        ? smoothstep(0.45, 0.95, normalGeometry.y).mul(0.75)
        : smoothstep(0.2, 0.75, normalGeometry.y).mul(0.85);
  // Grass and shrubs dry out in the cold half of the year.
  const own =
    sway && !opt.leafy ? mix(bare, color(STRAW).mul(0.7), WILT.mul(0.8)) : bare;
  const soil = pool.spec.kind in ROADSIDE ? null : pool.soil;
  const lit = soil ? settled(own, soil) : own;
  // (the half of it that is the ground's colour is not made stronger)
  strongly(mat, greenery(hash(seed.add(29))).mul(soil ? 0.5 : 1));
  const grown = castsHere(pool.spec.kind)
    ? lit.mul(plantShade(positionWorld, pool.transform(vec3(0))))
    : lit;
  mat.colorNode = mix(grown, SNOW_COLOR, varying(catches).mul(SNOW));
  // At the end of its range it shrinks into the ground (a dithered fade left holes in what stood close by).
  const range = pool.spec.range;
  const away = pool.transform(vec3(0)).sub(pool.eye).length();
  // sway: how much of the wind and of the vessel's blast it yields to (grass: all of it).

  const after =
    sway || opt.after
      ? (p: any, root: any, h: any) => {
          let q = p;
          if (sway) {
            const { bend } = lean(root, hash(pool.seed));
            q = p.add(
              bent(bend.xyz.mul(sway), positionGeometry.y.clamp(0, 1), h),
            );
            if (sway === 1) q = mix(q, root, bend.w.mul(0.85)); // grass also burns down and gets crushed
          }
          return opt.after ? opt.after(q, h) : q;
        }
      : undefined;
  const reach = pool.spec.reach?.(pool.width, pool.short);
  const size = reach
    ? smoothstep(reach, reach.mul(grownTo(pool.spec.kind)), away)
    : smoothstep(range, range * HANDS_OVER, away);
  pool.bind(groundLit(mat), positionGeometry.mul(size), after, opt.lods);
}

/** What makes pools and their materials, for scenery from plugins (scenery.ts) too. */
export interface PoolMaker {
  pool: (
    kind: string,
    lods: THREE.BufferGeometry[],
    shadow: boolean,
    switches?: number[],
    by?: string, // (the kind it stands in for: a stone's is drawn as far as that one, and nothing low is knocked over)
  ) => ScatterPool;
  finish: typeof finishPool;
}
export function scatterPools(
  g: ScatterGPU,
  bodyLook: "terra" | "moon",
  flora?: ReadonlySet<string>,
  rockColor?: number,
  reach: Reach = {},
): Record<string, ScatterPool> {
  const pool = (
    kind: string,
    lods: THREE.BufferGeometry[],
    shadow: boolean,
    switches?: number[],
    by = kind,
  ) =>
    new ScatterPool(g, {
      kind,
      by,
      lods,
      shadow,
      switches,
      range: SCATTER_RANGE[kind],
      reach:
        reach[by] &&
        ((wide: any, short: any) => ownReach(by, reach[by], wide, short)),
      lodSwitch: LOD_SWITCH,
      cap: CAP[kind] ?? 4096,
    });
  const rockCol = color(
    rockColor ?? (bodyLook === "moon" ? 0x7c7870 : 0x77716a),
  );
  const rock = (
    kind: string,
    lods: THREE.BufferGeometry[],
    shadow: boolean,
  ) => {
    const p = pool(kind, lods, shadow);
    finishPool(
      p,
      new THREE.MeshStandardNodeMaterial({
        roughness: 0.95,
        flatShading: true,
      }),
      rockCol.mul(rockFoot(p.width, p.height)),
      0.22,
    );
    return p;
  };
  const pools: Record<string, ScatterPool> = {
    pebble: rock("pebble", [rockGeometry(3.1, 0)], false),
    rock: rock("rock", plainer(rockGeometry, [7.7, 1], [7.7, 0]), true),
    boulder: rock("boulder", plainer(rockGeometry, [1.3, 2], [1.3, 1]), true),
  };
  if (bodyLook === "terra") {
    const grass = pool("grass", [grassGeometry()], false);
    const far = new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide }); // (vertexColors would multiply the colour in twice)
    far.normalNode = cameraViewMatrix.mul(vec4(UP, 0)).xyz; // lit like the ground, from either side
    finishPool(grass, far, null, 0.25, 1);
    pools.grass = grass;
    const shrub = pool("shrub", plainer(shrubGeometry, [1], [0]), true, [
      SHRUB_PLAIN,
    ]);
    finishPool(
      shrub,
      new THREE.MeshStandardNodeMaterial({
        vertexColors: true,
        roughness: 0.85,
      }),
      null,
      0.3,
      0.3,
    );
    pools.shrub = shrub;
    Object.assign(pools, roadsidePools({ pool, finish: finishPool }));
  }
  Object.assign(pools, floraPools({ pool, finish: finishPool }, flora));
  Object.assign(
    pools,
    sceneryPools({ pool, finish: finishPool }, Object.keys(pools)),
  );
  return pools;
}
