// Close-up grass, within a few dozen metres of the camera. Nothing is stored or uploaded per tuft:
// each frame one compute pass walks the cells of the finest terrain tiles around the camera, grows tufts
// from a hash on the very triangles the ground draws, drops those out of view and thins them with distance,
// and a single indirect draw renders what is left. Farther out the sparse tufts of scatterMesh.ts carry on.
import * as THREE from "three/webgpu";
import { VIVID, strongly } from "./vivid";
import {
  Fn,
  If,
  Loop,
  Return,
  atomicAdd,
  atomicLoad,
  atomicStore,
  cameraViewMatrix,
  color,
  cos,
  cross,
  dot,
  float,
  hash,
  instanceIndex,
  length,
  max,
  min,
  mix,
  normalize,
  positionGeometry,
  sin,
  smoothstep,
  storage,
  uint,
  uniform,
  uniformArray,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import { groundLit } from "./sharedLights";
import { treeShade } from "./treeShadow";
import { UP, bent, landChart, lean } from "./windPush";
import { Flowers } from "./flowers";
import { vnoise } from "./shore";
import { Q } from "../quality";
import { CHUNK_N, OF_H, onRoad } from "../terrain/cube";
import { grassAt, meadowAt } from "../terrain/scatter";
import type { ScatterGPU } from "./gpuScatter";
import { SNOW, SNOW_COLOR, STRAW, WILT } from "./snowfall";
import type { Vec3 } from "../sim/vec";

type Node = any;

const TILES = 16;
const VERTS = (CHUNK_N + 1) ** 2;
const CELLS = CHUNK_N * CHUNK_N;
const CAP = 24576; // tufts drawn at once
const BLADES = 5;

export interface GrassTile {
  key: string;
  ix: number;
  iy: number;
  face: number;
  position: Float32Array;
  hdat: Float32Array;
  road: Float32Array;
  normal: Float32Array;
  pdir: Float32Array;
  pos: Vec3;
}

/** 1 − the cosine of the slope at corner v of a tile. */
export function steepness(t: GrassTile, v: number) {
  const P = v * 3;
  const up =
    t.normal[P] * t.pdir[P] +
    t.normal[P + 1] * t.pdir[P + 1] +
    t.normal[P + 2] * t.pdir[P + 2];
  return 1 - Math.abs(up);
}

/** The finest tiles round the camera, on the GPU, for what grows on them: this grass, and flowers.ts and alienFlowers.ts. */
export class NearTiles {
  private readonly corners = new THREE.StorageBufferAttribute(
    new Float32Array(TILES * VERTS * 4),
    4,
  );
  private readonly thick = new THREE.StorageBufferAttribute(
    new Float32Array(TILES * VERTS),
    1,
  );
  /** Each corner: tile-local position, how grassy. */
  readonly verts: Node = storage(
    this.corners,
    "vec4",
    TILES * VERTS,
  ).toReadOnly();
  /** How much of a meadow each corner is (scatter.ts meadowAt). */
  readonly beds: Node = storage(
    this.thick,
    "float",
    TILES * VERTS,
  ).toReadOnly();
  /** Render-space centre, buffer slot. */
  readonly tiles = uniformArray(
    Array.from({ length: TILES }, () => new THREE.Vector4()),
    "vec4",
  );
  /** Cell offset. */
  readonly ids = uniformArray(
    Array.from({ length: TILES }, () => new THREE.Vector4()),
    "vec4",
  );
  private readonly slots: { key: string; used: number; meadow: boolean }[] =
    Array.from({ length: TILES }, () => ({ key: "", used: 0, meadow: false }));
  private frame = 0;

  /** grows: how grassy a tile's corner v is, and how much of a meadow. */
  constructor(
    private readonly grows: (
      t: GrassTile,
      v: number,
      R: number,
    ) => [grassy: number, bed: number],
  ) {}

  /** near: nearest first, placed in render space. Gives how many are in use, and whether there is a meadow on them. */
  load(near: GrassTile[], R: number) {
    this.frame++;
    const use = near.slice(0, TILES);
    for (const t of use) {
      const s = this.slots.find((x) => x.key === t.key);
      if (s) s.used = this.frame;
    }
    use.forEach((t, k) => {
      let s = this.slots.findIndex((x) => x.key === t.key);
      if (s < 0) {
        // at most a few kB, only when the camera reaches a new tile
        s = this.slots.reduce(
          (a, x, i) => (x.used < this.slots[a].used ? i : a),
          0,
        );
        this.slots[s] = { key: t.key, used: this.frame, meadow: false };
        this.fill(t, s, R);
      }
      (this.tiles.array[k] as THREE.Vector4).set(...t.pos, s);
      (this.ids.array[k] as THREE.Vector4).set(
        t.ix * CHUNK_N,
        t.iy * CHUNK_N,
        t.face,
        0,
      );
    });
    return {
      count: use.length,
      meadow: this.slots.some((s) => s.used === this.frame && s.meadow),
    };
  }

  private fill(t: GrassTile, s: number, R: number) {
    const a = this.corners.array as Float32Array;
    const beds = this.thick.array as Float32Array;
    const o = s * VERTS * 4;
    for (let v = 0; v < VERTS; v++) {
      const [grassy, bed] = this.grows(t, v, R);
      a.set(t.position.subarray(v * 3, v * 3 + 3), o + v * 4);
      a[o + v * 4 + 3] = grassy;
      beds[s * VERTS + v] = bed;
      if (bed % 1 > 0.03) this.slots[s].meadow = true;
    }
    this.corners.addUpdateRange(o, VERTS * 4);
    this.corners.needsUpdate = true;
    this.thick.addUpdateRange(s * VERTS, VERTS);
    this.thick.needsUpdate = true;
  }

  dispose() {
    this.corners.dispose();
    this.thick.dispose();
  }
}

export class Grass {
  /** Dev switch. */
  static enabled = true;
  private readonly ground = new NearTiles((t, v, R) => {
    const P = v * 3;
    const [dx, dy, dz] = [t.pdir[P], t.pdir[P + 1], t.pdir[P + 2]];
    // (None on a road: a tile's corners lie a few metres apart.)
    const grassy =
      onRoad(t.road, v, 1.5) || t.hdat[v * OF_H + 2] > 0.25
        ? 0
        : grassAt(dx, dy, dz, t.hdat[v * OF_H], steepness(t, v), R);
    return [grassy, meadowAt(dx, dy, dz, R, grassy)];
  });
  private readonly flowers: Flowers;
  private readonly inst = new THREE.StorageBufferAttribute(
    new Float32Array(CAP * 8),
    4,
  ); // root + height; seed, lushness, distance
  private readonly draw = new THREE.IndirectStorageBufferAttribute(
    new Uint32Array(4),
    4,
  );
  private readonly uRange = uniform(40);
  private readonly uPer = uniform(8); // tufts per cell where it is thickest
  private readonly kernel: Node;
  private readonly clamp: Node;
  readonly mesh: THREE.Mesh;

  constructor(g: ScatterGPU) {
    const vR = this.ground.verts;
    const out = storage(this.inst, "vec4", CAP * 2);
    const cnt = storage(this.draw, "uint", 4).toAtomic();
    const rot = (p: Node): Node => g.uTurn.mul(p);
    this.kernel = Fn(() => {
      const t = instanceIndex.div(CELLS);
      const c = instanceIndex.mod(CELLS);
      const i = c.div(CHUNK_N).toVar();
      const j = c.mod(CHUNK_N).toVar();
      const T: Node = this.ground.tiles.element(t);
      const id: Node = this.ground.ids.element(t);
      const at = (a: Node, b: Node) =>
        vR.element(
          uint(T.w)
            .mul(VERTS)
            .add(a.mul(CHUNK_N + 1))
            .add(b),
        );
      const v00 = at(i, j).toVar();
      const v11 = at(i.add(1), j.add(1)).toVar();
      const mid = rot(v00.xyz.add(v11.xyz).mul(0.5)).add(T.xyz).toVar();
      const d = length(mid.sub(g.uCam)).toVar();
      If(d.greaterThan(this.uRange), () => {
        Return();
      });
      for (let k = 0; k < 6; k++) {
        const p: Node = g.planes.element(k);
        If(dot(p.xyz, mid).add(p.w).lessThan(-2.6), () => {
          Return();
        });
      }
      const v10 = at(i.add(1), j).toVar();
      const v01 = at(i, j.add(1)).toVar();
      const thick = max(max(v00.w, v11.w), max(v10.w, v01.w));
      If(thick.lessThan(0.02), () => {
        Return();
      });
      // Thinner with distance, where tufts overlap on screen anyway.
      const x = d.div(this.uRange);
      const fall = mix(float(1), float(0.16), smoothstep(0.12, 0.75, x));
      const n = this.uPer.mul(fall).toVar();
      const base = i
        .add(uint(id.x))
        .mul(7919)
        .add(j.add(uint(id.y)).mul(104729))
        .add(uint(id.z).mul(31))
        .toVar();
      Loop(
        { start: uint(0), end: uint(n.ceil()), type: "uint" },
        ({ i: k }: { i: Node }) => {
          const s = base.add(k.mul(1299709)).toVar();
          const a = hash(s).toVar();
          const b = hash(s.add(1)).toVar();
          const e = hash(s.add(2)).toVar();
          // The same two triangles the ground mesh draws (diagonal (i+1, j)–(i, j+1)).
          const w = (
            a
              .add(b)
              .lessThanEqual(1)
              .select(
                v00.mul(float(1).sub(a).sub(b)).add(v10.mul(a)).add(v01.mul(b)),
                v11
                  .mul(a.add(b).sub(1))
                  .add(v01.mul(float(1).sub(a)))
                  .add(v10.mul(float(1).sub(b))),
              ) as Node
          ).toVar();
          // Each tuft grows in as its turn comes, so none pop.
          const grow = min(n.sub(float(k)), 1)
            .mul(smoothstep(0, 0.12, w.w.sub(e.mul(0.85))))
            .mul(smoothstep(1, 0.8, x))
            .toVar();
          If(grow.greaterThan(0.05), () => {
            const slot = atomicAdd(cnt.element(1), uint(1)).toVar();
            If(slot.lessThan(CAP), () => {
              const p = rot(w.xyz).add(T.xyz);
              out
                .element(slot.mul(2))
                .assign(
                  vec4(
                    p,
                    grow.mul(e.mul(0.3).add(0.24)).mul(w.w.mul(0.4).add(0.7)),
                  ),
                );
              out.element(slot.mul(2).add(1)).assign(vec4(e, w.w, d, b));
            });
          });
        },
      );
    })().compute(TILES * CELLS, [64]);
    this.clamp = Fn(() => {
      const n: Node = atomicLoad(cnt.element(1));
      atomicStore(cnt.element(1), min(n, uint(CAP) as Node));
    })().compute(1, [1]);

    // ---- one tuft: blades of three triangles, shaped in the vertex shader ----
    const pos: number[] = [];
    for (let b = 0; b < BLADES; b++) {
      const v = (s: number, t: number) => pos.push(s, t, b);
      v(-1, 0);
      v(1, 0);
      v(0.8, 0.5);
      v(-1, 0);
      v(0.8, 0.5);
      v(-0.8, 0.5);
      v(-0.8, 0.5);
      v(0.8, 0.5);
      v(0, 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    (this.draw.array as Uint32Array)[0] = pos.length / 3;
    geo.setIndirect(this.draw, 0);
    const I = storage(this.inst, "vec4", CAP * 2).toReadOnly();
    const mat = groundLit(
      new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide }),
    );
    const vCol = varying(vec3(0), "vGrassCol") as Node;
    const vN = varying(vec3(0), "vGrassN") as Node;
    mat.positionNode = Fn(() => {
      const q = I.element(instanceIndex.mul(2)).toVar();
      const m = I.element(instanceIndex.mul(2).add(1)).toVar();
      const root = q.xyz;
      const t = positionGeometry.y;
      const b = positionGeometry.z;
      const far = m.z;
      const s = hash(
        m.x.mul(8191).add(m.w.mul(131071)).add(b.mul(17)).toUint(),
      ).toVar();
      const s2 = hash(m.w.mul(65521).add(b.mul(29)).add(5).toUint()).toVar();
      const ang = b.mul(2.39996).add(m.x.mul(6.28));
      const e1 = normalize(cross(UP, vec3(0.3, 0.5, 0.81)));
      const e2 = cross(UP, e1);
      const dir = e1
        .mul(cos(ang))
        .add(e2.mul(sin(ang)))
        .toVar();
      const { bend, gust, char } = lean(root, m.x);
      const patchy = vnoise(landChart(root), 1 / 19).b;
      const burn = bend.w;
      const H = q.w
        .mul(s.mul(0.55).add(0.65))
        .mul(burn.mul(0.8).oneMinus())
        .mul(WILT.mul(0.45).oneMinus())
        .toVar();
      const l = dir.mul(s2.mul(0.5).add(0.18)).add(bend.xyz).toVar();
      // Blades turn their flat side to the eye, so fewer are needed, and widen with distance to stay over a pixel.
      const view = normalize(root.sub(g.uCam));
      const side = normalize(cross(UP, view).add(dir.mul(0.45)));
      const wide = float(0.006).add(q.w.mul(0.013)).mul(far.div(16).add(1));
      const p = root
        .add(dir.mul(s2.mul(0.13).add(0.03)))
        .add(UP.mul(H.mul(t).sub(0.03)))
        .add(bent(l, t, H))
        .add(side.mul(positionGeometry.x.mul(wide)));
      // Colour: the ground's own green at the root, so the grass melts into it; lighter, warmer tips, in drifting patches.
      const tip = mix(
        color(0x55803a),
        color(0x8f9450),
        smoothstep(0.45, 0.8, patchy).mul(0.7).add(s.mul(0.15)),
      );
      const green = mix(
        mix(color(0x243f1a), tip, t.mul(0.9).add(0.03)),
        color(STRAW).mul(t.mul(0.7).add(0.45)),
        WILT,
      )
        .mul(gust.mul(t).mul(0.3).add(0.9))
        .mul(s.mul(0.25).add(0.88));
      vCol.assign(
        mix(
          mix(
            green,
            SNOW_COLOR,
            SNOW.mul(t.mul(0.75).add(0.1)).mul(s.mul(0.5).add(0.5)),
          ),
          color(0x17120d),
          char.mul(0.85),
        ).mul(treeShade(root, true)),
      );
      vN.assign(
        normalize(
          UP.add(side.mul(positionGeometry.x.mul(0.35))).add(l.mul(0.25)),
        ),
      );
      return p;
    })();
    mat.colorNode = vCol;
    strongly(mat, VIVID.land);
    mat.normalNode = normalize(cameraViewMatrix.mul(vec4(vN, 0)).xyz);
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    g.group.add(this.mesh);
    this.flowers = new Flowers(g, this.ground, CHUNK_N);
  }

  /** Its own and the flowers', to have their shaders built before there are any. */
  get kernels(): Node[] {
    return [this.kernel, this.clamp, ...this.flowers.kernels];
  }
  get meshes() {
    return [this.mesh, ...this.flowers.meshes];
  }

  /** The finest tiles around the camera (nearest first, placed in render space). Returns the kernels to run, if any. */
  prepare(near: GrassTile[], R: number): Node[] {
    const q = Q();
    this.mesh.visible = Grass.enabled && q.grass > 0 && near.length > 0;
    if (!this.mesh.visible) return this.flowers.prepare(0, 0, false);
    const { count, meadow } = this.ground.load(near, R);
    this.uRange.value = q.grassRange;
    this.uPer.value = q.grass;
    (this.draw.array as Uint32Array)[1] = 0;
    this.draw.needsUpdate = true;
    this.kernel.count = count * CELLS;
    return [
      this.kernel,
      this.clamp,
      ...this.flowers.prepare(count, CHUNK_N, meadow),
    ];
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.kernel.dispose();
    this.clamp.dispose();
    this.flowers.dispose();
    this.ground.dispose();
    this.inst.dispose();
    this.draw.dispose();
  }
}
