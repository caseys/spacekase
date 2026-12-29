import * as THREE from "three/webgpu";
import {
  hash,
  Fn,
  If,
  Return,
  atomicAdd,
  dot,
  instanceIndex,
  int,
  length,
  max,
  normalLocal,
  normalize,
  positionGeometry,
  select,
  storage,
  uint,
  uniform,
  uniformArray,
  varying,
  vec3,
} from "three/tsl";
import { quatOf } from "./turn";
import type { Body } from "../sim/bodies";
import { toppled } from "./windPush";

// GPU-driven ground scatter. Every loaded instance of a kind lives in one GPU pool; each frame a
// compute pass culls them one by one (range, frustum, the tile being drawn) and picks the LOD,
// appending survivors to a per-LOD list whose length goes straight into an indirect draw. The CPU
// never touches instances after a tile is uploaded: one draw call per kind and LOD, and only
// what's on screen and in range reaches the vertex shader (the old path drew whole tiles).

type Node = any;

const MAX_TILES = 2048;
/** A stone's own number, the same whichever tile carries it: its width, from its place in a list of matrices. */
export const stoneNumber = (m: ArrayLike<number>, o: number) =>
  Math.floor(Math.hypot(m[o], m[o + 1], m[o + 2]) * 1000);

/** First-fit range allocator over [0, cap). */
class Ranges {
  private free: [number, number][];
  hi = 0;
  constructor(cap: number) {
    this.free = [[0, cap]];
  }
  alloc(n: number): number {
    const k = this.free.findIndex(([, l]) => l >= n);
    if (k < 0) return -1;
    const [s, l] = this.free[k];
    if (l === n) this.free.splice(k, 1);
    else this.free[k] = [s + n, l - n];
    this.hi = Math.max(this.hi, s + n);
    return s;
  }
  release(s: number, n: number) {
    this.free.push([s, n]);
    this.free.sort((a, b) => a[0] - b[0]);
    const m: [number, number][] = [];
    for (const r of this.free) {
      const last = m[m.length - 1];
      if (last && last[0] + last[1] === r[0]) last[1] += r[1];
      else m.push([r[0], r[1]]);
    }
    this.free = m;
    const tail = m[m.length - 1];
    if (tail && tail[0] + tail[1] >= this.hi)
      this.hi = Math.min(this.hi, tail[0]);
  }
}

/** Per body: the tile table (render-space centre, drawn flag) and this frame's camera. */
export class ScatterGPU {
  readonly group = new THREE.Group();
  private readonly tileAttr = new THREE.StorageBufferAttribute(
    new Float32Array(MAX_TILES * 4),
    4,
  );
  readonly tiles = storage(this.tileAttr, "vec4", MAX_TILES).toReadOnly();
  readonly uCam = uniform(new THREE.Vector3());
  readonly uFwd = uniform(new THREE.Vector3(0, 0, -1)); // camera forward: range is by view depth, like the material's fade
  /** From the planet-fixed frame to the render frame: the world's turn, and its lean. */
  readonly uTurn = uniform(new THREE.Matrix3());
  readonly planes = uniformArray(
    Array.from({ length: 6 }, () => new THREE.Vector4()),
    "vec4",
  );
  private readonly slots = new Ranges(MAX_TILES);
  private shown: number[] = [];
  private readonly frustum = new THREE.Frustum();
  private readonly m4 = new THREE.Matrix4();
  readonly pools: ScatterPool[] = [];

  /** soil: the ground's colour under a place, render space, on worlds whose plants and rocks take some of it. */
  constructor(
    readonly renderer: THREE.WebGPURenderer,
    readonly soil?: (p: Node) => Node,
  ) {
    this.group.frustumCulled = false;
  }

  dispose() {
    for (const p of this.pools) p.dispose();
    this.tileAttr.dispose();
  }

  allocTile() {
    return this.slots.alloc(1);
  }
  releaseTile(s: number) {
    const a = this.tileAttr.array as Float32Array;
    a[s * 4 + 3] = 0;
    this.slots.release(s, 1);
  }

  /** Begin a frame's tile table: hide last frame's tiles. */
  begin(body: Body, spinAngle: number) {
    const a = this.tileAttr.array as Float32Array;
    for (const s of this.shown) a[s * 4 + 3] = 0;
    this.shown = [];
    this.uTurn.value.setFromMatrix4(
      new THREE.Matrix4().makeRotationFromQuaternion(quatOf(body, spinAngle)),
    );
  }
  show(slot: number, x: number, y: number, z: number) {
    const a = this.tileAttr.array as Float32Array;
    a.set([x, y, z, 1], slot * 4);
    this.shown.push(slot);
  }

  /** Has the kernels built (ahead.ts), with others, before the ground needs them. */
  ask(others: Node[]) {
    void this.renderer.compute([...this.pools.map((p) => p.kernel), ...others]);
  }
  /** Upload the tile table and run each pool's cull. */
  cull(camera: THREE.Camera, extra: () => Node[] = () => []) {
    this.tileAttr.clearUpdateRanges();
    this.tileAttr.addUpdateRange(0, Math.max(1, this.slots.hi) * 4);
    this.tileAttr.needsUpdate = true;
    this.uCam.value.setFromMatrixPosition(camera.matrixWorld);
    camera.getWorldDirection(this.uFwd.value);
    this.frustum.setFromProjectionMatrix(
      this.m4.multiplyMatrices(
        camera.projectionMatrix,
        camera.matrixWorldInverse,
      ),
      camera.coordinateSystem,
      camera.reversedDepth,
    );
    this.frustum.planes.forEach((p, i) =>
      (this.planes.array[i] as THREE.Vector4).set(
        p.normal.x,
        p.normal.y,
        p.normal.z,
        p.constant,
      ),
    );
    // One compute call (one command buffer) for every pool that has instances.
    const ks = [
      ...this.pools.map((p) => p.prepare()).filter((k) => k),
      ...extra(),
    ];
    if (ks.length) void this.renderer.compute(ks);
  }
}

export interface PoolSpec {
  kind: string;
  by?: string; // (the kind it goes by, if not its own)
  lods: THREE.BufferGeometry[];
  range: number;
  /** Drawn to there, m, one so wide and so much short, if that changes (never past range). */
  reach?: (wide: Node, short: Node) => Node;
  lodSwitch: number; // fraction of range past which LOD 1 is drawn
  switches?: number[]; // or: the distance (m) where each next LOD takes over
  cap: number; // instances
  shadow: boolean; // LOD 0 casts shadows (cull with a margin so off-screen casters still cast)
}

/** One scatter kind: its instance pool, cull kernel and per-LOD indirect draws. */
/** What no blast knocks over. */
const LOW = new Set([
  ...["pebble", "rock", "boulder", "grass", "shrub", "geyser"],
  ...["lamp", "pole", "lampPole", "wire"], // (its wires would hang on in the air)
]);
export class ScatterPool {
  private readonly ranges: Ranges;
  private readonly inst: THREE.StorageBufferAttribute; // 4 vec4 per instance: tile-local matrix columns
  private readonly vis: THREE.StorageBufferAttribute; // per LOD: cap instance ids
  private readonly draw: THREE.IndirectStorageBufferAttribute;
  readonly kernel: Node;
  readonly meshes: THREE.Mesh[] = [];
  private warned = false;
  // Vertex-stage accessors for the material.
  readonly seed: Node;
  readonly transform: (local: Node) => Node;
  /** The camera, render space. */
  get eye(): Node {
    return this.g.uCam;
  }
  get fwd(): Node {
    return this.g.uFwd;
  }
  /** The ground's colour where each stands. */
  get soil(): Node | null {
    const { soil } = this.g;
    return soil ? varying(soil(this.transform(vec3(0)))) : null;
  }
  /** Instance scale along its up axis, m. */
  readonly height: Node;
  /** And across it. */
  readonly width: Node;
  /** m less far it is drawn, for where it lies (terrain.ts). */
  readonly short: Node;
  readonly transformNormal: (n: Node) => Node;

  constructor(
    private g: ScatterGPU,
    readonly spec: PoolSpec,
  ) {
    const { cap } = spec;
    const lods = spec.lods.map((geo) => (geo.index ? geo.toNonIndexed() : geo));
    const L = lods.length;
    this.ranges = new Ranges(cap);
    this.inst = new THREE.StorageBufferAttribute(new Float32Array(cap * 16), 4);
    this.vis = new THREE.StorageBufferAttribute(new Uint32Array(cap * L), 1);
    this.draw = new THREE.IndirectStorageBufferAttribute(
      new Uint32Array(L * 4),
      4,
    );
    lods.forEach((geo, l) => {
      (this.draw.array as Uint32Array)[l * 4] = geo.attributes.position.count;
    });

    // ---- cull kernel ----
    lods[0].computeBoundingSphere();
    const bs = lods[0].boundingSphere!;
    const kitR = bs.center.length() + bs.radius;
    const instC = storage(this.inst, "vec4", cap * 4).toReadOnly();
    const visW = storage(this.vis, "uint", cap * L);
    const drawA = storage(this.draw, "uint", L * 4).toAtomic();
    const { range, lodSwitch } = spec;
    this.kernel = Fn(() => {
      const i = instanceIndex; // < count (= the pool's high-water mark): three adds that early return
      const c0 = instC.element(i.mul(4));
      const c1 = instC.element(i.mul(4).add(1));
      const c3 = instC.element(i.mul(4).add(3));
      const tile = int(c0.w).sub(1).toVar();
      If(tile.lessThan(0), () => {
        Return();
      });
      const T = g.tiles.element(tile).toVar();
      If(T.w.lessThan(0.5), () => {
        Return();
      });
      const p = g.uTurn.mul(c3.xyz).add(T.xyz).toVar();
      const rel = p.sub(g.uCam).toVar();
      const d = length(rel).toVar();
      const c2 = instC.element(i.mul(4).add(2)); // (w: terrain.ts lies())
      const past = spec.reach
        ? d.greaterThan(spec.reach(length(c0.xyz), c2.w))
        : dot(rel, g.uFwd).greaterThan(range); // (view depth)
      If(past, () => {
        Return();
      }); // past the fade
      const rad = max(length(c0.xyz), length(c1.xyz), length(c2.xyz))
        .mul(kitR * (spec.shadow ? 3 : 1))
        .add(spec.shadow ? 2 : 0)
        .toVar();
      for (let k = 0; k < 6; k++) {
        const pl: Node = g.planes.element(k);
        If(dot(pl.xyz, p).add(pl.w).lessThan(rad.negate()), () => {
          Return();
        });
      }
      // Counted up switch by switch; each tree switches at its own distance, so there's no line across a forest.
      let lod: Node = uint(0);
      const own = d.mul(
        c3.x.mul(12.9).add(c3.z.mul(7.3)).fract().mul(0.3).add(0.85),
      );
      (spec.switches ?? [range * lodSwitch])
        .slice(0, L - 1)
        .forEach((at, k) => {
          lod = select(own.greaterThan(at), uint(k + 1), lod);
        });
      lod = lod.toVar();
      const slot = atomicAdd(drawA.element(lod.mul(4).add(1)), uint(1)).toVar();
      visW.element(lod.mul(cap).add(slot)).assign(i);
    })().compute(cap, [64]);

    // ---- vertex-stage accessors ----
    const instR = storage(this.inst, "vec4", cap * 4).toReadOnly();
    const visR = storage(this.vis, "uint", cap * L).toReadOnly();
    const lodBase = uniform(0, "uint").onObjectUpdate(
      ({ object }) => object?.userData.lodBase ?? 0,
    );
    const id = visR.element(lodBase.add(instanceIndex));
    const col = (k: number) => instR.element(id.mul(4).add(k));
    this.seed = col(1).w;
    this.height = length(col(1).xyz);
    this.width = length(col(0).xyz);
    this.short = col(2).w;
    this.transform = (q: Node) => {
      const tile = g.tiles.element(int(col(0).w).sub(1));
      const loc = col(0)
        .xyz.mul(q.x)
        .add(col(1).xyz.mul(q.y))
        .add(col(2).xyz.mul(q.z))
        .add(col(3).xyz);
      return g.uTurn.mul(loc).add(tile.xyz);
    };
    // Inverse-transpose of an orthogonal basis with per-axis scale: column k / |column k|².
    this.transformNormal = (n: Node) => {
      const a = col(0).xyz;
      const b = col(1).xyz;
      const c = col(2).xyz;
      return normalize(
        g.uTurn.mul(
          a
            .mul(n.x.div(dot(a, a)))
            .add(b.mul(n.y.div(dot(b, b))))
            .add(c.mul(n.z.div(dot(c, c)))),
        ),
      );
    };

    lods.forEach((geo, l) => {
      const ig = geo.clone();
      ig.setIndirect(this.draw, l * 16);
      const m = new THREE.Mesh(ig);
      m.frustumCulled = false;
      m.userData.lodBase = l * cap;
      // (a shrub is plain so near by that its shadow would be missed)
      m.castShadow = spec.shadow && (l === 0 || spec.kind === "shrub");
      m.receiveShadow = true;
      this.meshes.push(m);
      g.group.add(m);
    });
    g.pools.push(this);
  }

  dispose() {
    for (const m of this.meshes) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
    this.kernel.dispose();
    this.inst.dispose();
    this.vis.dispose();
    this.draw.dispose();
  }

  /** Install the GPU transform on a scatter material (all LODs share it). local: pre-instance position; after: moves the placed vertex (render space); lods: only these levels. */
  bind(
    mat: THREE.NodeMaterial,
    local: Node = positionGeometry,
    after?: (p: Node, root: Node, height: Node) => Node,
    lods?: number[],
  ) {
    // Position in positionNode: the shadow pass copies it onto its own material.
    const stands = !LOW.has(this.spec.by ?? this.spec.kind);
    mat.positionNode = Fn(() => {
      const root = this.transform(vec3(0));
      const p = after
        ? after(this.transform(local), root, this.height)
        : this.transform(local);
      return stands ? toppled(p, root, hash(this.seed.add(41))) : p;
    })();
    // Normals after the position setup (the main pass only; shadows don't need them).
    const base = (mat as Node).setupPosition.bind(mat);
    (mat as Node).setupPosition = (builder: Node) => {
      const r = base(builder);
      if (builder.geometry.hasAttribute("normal"))
        normalLocal.assign(this.transformNormal(normalLocal));
      return r;
    };
    this.meshes.forEach((m, l) => {
      if (!lods || lods.includes(l)) m.material = mat;
    });
  }

  /** Upload a tile's instances (16 floats each, column-major, tile-local). Returns its range or null. */
  add(
    matrices: Float32Array,
    tileSlot: number,
  ): { start: number; n: number } | null {
    const n = matrices.length / 16;
    const start = this.ranges.alloc(n);
    if (start < 0) {
      if (!this.warned) {
        this.warned = true;
        console.warn(
          `Scatter pool "${this.spec.kind}" full (${this.spec.cap}); some tiles go without`,
        );
      }
      return null;
    }
    const a = this.inst.array as Float32Array;
    a.set(matrices, start * 16);
    for (let i = 0; i < n; i++) {
      a[(start + i) * 16 + 3] = tileSlot + 1;
      // (its tint goes by this; a stone's must not change with its tile)
      a[(start + i) * 16 + 7] = this.spec.reach
        ? stoneNumber(matrices, i * 16)
        : i;
    }
    this.inst.addUpdateRange(start * 16, n * 16);
    this.inst.needsUpdate = true;
    return { start, n };
  }

  remove(r: { start: number; n: number }) {
    (this.inst.array as Float32Array).fill(
      0,
      r.start * 16,
      (r.start + r.n) * 16,
    );
    this.inst.addUpdateRange(r.start * 16, r.n * 16);
    this.inst.needsUpdate = true;
    this.ranges.release(r.start, r.n);
  }

  /**
   * Per frame: zero the instance counts (an upload, queued before the compute pass), size the
   * dispatch to the resident range, and hide the draws when the pool is empty. Returns the
   * kernel to run, or null.
   */
  prepare(): Node | null {
    const hi = this.ranges.hi;
    for (const m of this.meshes) m.visible = hi > 0;
    if (!hi) return null;
    const a = this.draw.array as Uint32Array;
    for (let l = 0; l < this.meshes.length; l++) a[l * 4 + 1] = 0;
    this.draw.needsUpdate = true;
    this.kernel.count = hi;
    return this.kernel;
  }
}

export const gpuScatterSupported = (r: THREE.WebGPURenderer) =>
  !!(r.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend;
