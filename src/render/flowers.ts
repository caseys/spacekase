// Meadows close up: real flowers in the grass, on stems, with petals. Like the grass (grass.ts), nothing is stored per
// flower: one compute pass walks the same cells of ground, grows them from a hash where there is a meadow
// (terrain/scatter.ts meadowAt), and sorts what is in view into two lists: the few within a few metres, whose petals
// are curved, and the rest, whose petals are flat. Each list is one indirect draw. What moves and shades a flower is
// worked out once for each, in that pass, and where there is no meadow none of it runs.
//
// The petals' pictures (petals/petals.webp, made smaller) and their shapes are from Inkwell's flowers, by James and
// Inkwell contributors (https://github.com/siliconjungle/inkwell-webgpu-flowers), under the MIT license:
// src/pages/licenses/inkwell-flowers.txt.
import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  Loop,
  Return,
  array,
  atomicAdd,
  atomicLoad,
  atomicStore,
  cameraViewMatrix,
  color,
  cos,
  cross,
  dot,
  float,
  floor,
  fract,
  hash,
  instanceIndex,
  length,
  min,
  mix,
  normalize,
  positionGeometry,
  sin,
  smoothstep,
  step,
  storage,
  texture,
  uint,
  uniform,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import { VIVID, strong } from "./vivid";
import { groundLit } from "./sharedLights";
import { treeShade } from "./treeShadow";
import { UP, bent, lean } from "./windPush";
import { Q } from "../quality";
import type { ScatterGPU } from "./gpuScatter";
import { FLOWERS, SNOW } from "./snowfall";
import petals from "./petals/petals.webp";

type Node = any;

/** Kinds, in the order of the picture's columns: how many petals, how long and wide they are, how they rise toward the tip and arch (shares of a head's size), and how big a head is, m. */
const KINDS = [
  [8, 0.37, 0.105, 0.005, 0.055, 0.3], // white
  [5, 0.35, 0.16, 0.13, 0.055, 0.28], // orange
  [5, 0.34, 0.15, -0.015, 0.07, 0.27], // pale blue
  [6, 0.42, 0.13, 0.015, 0.04, 0.27], // pink
  [8, 0.37, 0.105, 0.005, 0.055, 0.2], // yellow
  [5, 0.34, 0.11, -0.015, 0.07, 0.24], // blue
  [9, 0.36, 0.09, 0.06, 0.045, 0.25], // teal
  [5, 0.35, 0.16, 0.13, 0.055, 0.28], // red
];
const MOST = 9; // petals
const CLOSE = 6; // m, within which their petals are curved
/** What grows together: mostly the first, then the second, here and there the third. */
export const MIXES = [
  [0, 4, 3],
  [5, 3, 0],
  [7, 5, 4],
  [3, 0, 2],
  [4, 1, 0],
];
const STEM = 20;
const HEART = 21;

/** One flower's triangles: which part each corner is of, how far along it, and how far across. */
function shape(long: number, across: number, stem: number, heart: number) {
  const p: number[] = [];
  const strip = (part: number, n: number, m: number) => {
    for (let i = 0; i < n; i++)
      for (let j = 0; j < m; j++) {
        const at = (a: number, b: number) =>
          p.push(part, (i + a) / n, ((j + b) / m) * 2 - 1);
        at(0, 0);
        at(1, 0);
        at(0, 1);
        at(0, 1);
        at(1, 0);
        at(1, 1);
      }
  };
  strip(STEM, stem, 1);
  for (let k = 0; k < MOST; k++) strip(k, long, across);
  for (let k = 0; k < heart; k++)
    p.push(HEART, 0, 0, HEART, 1, k / heart, HEART, 1, (k + 1) / heart);
  return p;
}

/** Flowers of one list. */
class List {
  readonly inst: THREE.StorageBufferAttribute;
  readonly draw = new THREE.IndirectStorageBufferAttribute(
    new Uint32Array(4),
    4,
  );
  readonly out: Node;
  readonly count: Node;
  readonly mesh: THREE.Mesh;
  constructor(
    readonly cap: number,
    corners: number[],
    curved: boolean,
    map: THREE.Texture,
  ) {
    this.inst = new THREE.StorageBufferAttribute(new Float32Array(cap * 12), 4);
    this.out = storage(this.inst, "vec4", cap * 3);
    this.count = storage(this.draw, "uint", 4).toAtomic();
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(corners, 3));
    (this.draw.array as Uint32Array)[0] = corners.length / 3;
    geo.setIndirect(this.draw, 0);
    this.mesh = new THREE.Mesh(geo, this.look(curved, map));
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
  }

  private look(curved: boolean, map: THREE.Texture) {
    const I = storage(this.inst, "vec4", this.cap * 3).toReadOnly();
    const mat = groundLit(
      new THREE.MeshLambertNodeMaterial({ side: THREE.DoubleSide }),
    );
    const vN = varying(vec3(0), "vFlowerN") as Node;
    const vUv = varying(vec3(0), "vFlowerUv") as Node; // z: whether it is of a petal
    const vCol = varying(vec3(0), "vFlowerCol") as Node;
    const table = array(
      KINDS.map(([n, l, w, r, a]) => vec4(l, w, r, a + n)),
    ) as Node;
    const sizes = array(KINDS.map((k) => float(k[5]))) as Node;
    mat.positionNode = Fn(() => {
      const at = instanceIndex.mul(3);
      const q = I.element(at).toVar();
      const m = I.element(at.add(1)).toVar();
      const w = I.element(at.add(2)).toVar();
      const part = positionGeometry.x;
      const t = positionGeometry.y;
      const x = positionGeometry.z;
      const root = q.xyz;
      const H = q.w;
      const kind = m.y.add(0.5).toUint();
      const own = (k: number): Node => hash(m.x.mul(1e6).toUint().add(k));
      const a = own(1).mul(6.283).toVar();
      const e1 = normalize(cross(UP, vec3(0.3, 0.5, 0.81))).toVar();
      const e2 = cross(UP, e1).toVar();
      const tilt = e1
        .mul(cos(a))
        .add(e2.mul(sin(a)))
        .mul(own(2).mul(0.4).add(0.15))
        .toVar();
      const stem = (s: Node): Node =>
        root
          .add(UP.mul(H.mul(s)))
          .add(tilt.mul(H.mul(s.mul(s))))
          .add(bent(w.xyz, s, H));
      const axis = normalize(UP.add(tilt.mul(2.4)).add(w.xyz)).toVar();
      const ax = normalize(cross(axis, e2)).toVar();
      const az = cross(ax, axis).toVar();
      // (Wider farther off, so that it stays over a pixel.)
      const size = sizes
        .element(kind)
        .mul(own(3).mul(0.5).add(0.75))
        .mul(m.z.div(45).add(1))
        .mul(smoothstep(0.1, 0.35, H))
        .toVar();
      const p = vec3(0).toVar();
      const n = axis.toVar();
      const onPicture = vec3(0).toVar();
      const tint = vec3(1).toVar();
      If(part.lessThan(MOST), () => {
        const T = table.element(kind).toVar();
        const many = floor(T.w).toVar();
        const variant = floor(own(4).mul(5)).toVar();
        const turn = part.div(many).mul(6.28319).toVar();
        const wild = sin(part.mul(12.99).add(variant.mul(7.31)).add(a));
        turn.addAssign(wild.mul(0.05));
        const out = ax
          .mul(cos(turn))
          .add(az.mul(sin(turn)))
          .toVar();
        const side = cross(axis, out).toVar();
        const s = t.mul(step(part.add(0.5), many)).toVar();
        const rise = T.z
          .mul(s.pow(1.55))
          .add(fract(T.w).mul(sin(s.mul(Math.PI))));
        // The near ones also cup across, and no two petals are quite alike.
        const more: Node = curved
          ? wild
              .mul(0.08)
              .mul(s.mul(s))
              .add(
                x
                  .mul(x)
                  .oneMinus()
                  .mul(0.02)
                  .mul(sin(s.mul(Math.PI)))
                  .negate(),
              )
          : float(0);
        p.assign(
          stem(float(1)).add(
            out
              .mul(s.mul(T.x).mul(wild.mul(0.06).add(1)).add(0.004))
              .add(
                side.mul(
                  x
                    .mul(T.y)
                    .mul(1.32)
                    .mul(step(0.001, s.add(t))),
                ),
              )
              .add(axis.mul(rise.add(more)))
              .mul(size),
          ),
        );
        n.assign(
          normalize(axis.add(out.mul(-0.35)).add(side.mul(x.mul(-0.25)))),
        );
        onPicture.assign(
          vec3(
            m.y.add(x.mul(0.47).add(0.5)).div(8),
            variant.add(t.oneMinus().mul(0.95).add(0.025)).div(5).oneMinus(),
            1,
          ),
        );
      })
        .ElseIf(part.lessThan(HEART - 0.5), () => {
          const c = stem(t).toVar();
          const across = normalize(
            cross(UP.add(tilt), c.sub(root.add(e1.mul(9)))).add(e1.mul(0.01)),
          );
          p.assign(
            c.add(
              across.mul(x.mul(mix(0.007, 0.004, t)).mul(m.z.div(14).add(1))),
            ),
          );
          n.assign(UP);
          tint.assign(mix(color(0x243f1a), color(0x5f8a3c), t));
        })
        .Else(() => {
          const b = x.mul(6.28319);
          p.assign(
            stem(float(1)).add(
              ax
                .mul(cos(b))
                .add(az.mul(sin(b)))
                .mul(t.mul(0.085))
                .add(axis.mul(t.oneMinus().mul(0.03).add(0.012)))
                .mul(size),
            ),
          );
          tint.assign(mix(color(0xc98a14), color(0x8a5a10), t));
        });
      tint.mulAssign(m.w.mul(w.w.mul(0.85).oneMinus()));
      vCol.assign(tint);
      vUv.assign(onPicture);
      vN.assign(n);
      return p;
    })();
    const petal = texture(map, vUv.xy) as Node;
    mat.colorNode = strong(
      vCol.mul(mix(vec3(1), petal.rgb, vUv.z)),
      VIVID.land,
    );
    mat.maskNode = petal.a.greaterThan(0.34).or(vUv.z.lessThan(0.5));
    mat.normalNode = normalize(cameraViewMatrix.mul(vec4(vN, 0)).xyz);
    return mat;
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.inst.dispose();
    this.draw.dispose();
  }
}

/** What sow reads of the ground (grass.ts NearTiles). */
export interface Bed {
  verts: Node;
  beds: Node;
  tiles: Node;
  ids: Node;
}
/**
 * The pass that grows flowers: walks the cells of the ground near the camera and calls `each` for every flower in a meadow in view.
 * per: how many a cell has where thickest. each: where it stands, a chance number of its own, how far it has grown in (0..1: they come
 * in one by one, and small far off), another chance number, and its cell's bed.
 */
export function sow(
  g: ScatterGPU,
  { verts, beds, tiles, ids }: Bed,
  cells: number,
  range: Node,
  per: () => Node,
  each: (p: Node, e: Node, grow: Node, pick: Node, bed: Node) => void,
): Node {
  const all = cells * cells;
  return Fn(() => {
    const c = instanceIndex.mod(all);
    const i = c.div(cells).toVar();
    const j = c.mod(cells).toVar();
    const T: Node = tiles.element(instanceIndex.div(all));
    const id: Node = ids.element(instanceIndex.div(all));
    const at = (a: Node, b: Node) =>
      uint(T.w)
        .mul((cells + 1) ** 2)
        .add(a.mul(cells + 1))
        .add(b);
    const bed = beds.element(at(i, j)).toVar();
    const thick = fract(bed).toVar();
    If(thick.lessThan(0.03), () => {
      Return();
    });
    const v00 = verts.element(at(i, j)).toVar();
    const v11 = verts.element(at(i.add(1), j.add(1))).toVar();
    const turned = (p: Node): Node => g.uTurn.mul(p).add(T.xyz);
    const mid = turned(v00.xyz.add(v11.xyz).mul(0.5)).toVar();
    const d = length(mid.sub(g.uCam)).toVar();
    If(d.greaterThan(range), () => {
      Return();
    });
    for (let k = 0; k < 6; k++) {
      const p: Node = g.planes.element(k);
      If(dot(p.xyz, mid).add(p.w).lessThan(-2.6), () => {
        Return();
      });
    }
    const v10 = verts.element(at(i.add(1), j)).toVar();
    const v01 = verts.element(at(i, j.add(1))).toVar();
    const far = d.div(range);
    const n = per()
      .mul(thick)
      .mul(mix(float(1), float(0.3), smoothstep(0.15, 0.8, far)))
      .toVar();
    const base = i
      .add(uint(id.x))
      .mul(6007)
      .add(j.add(uint(id.y)).mul(86243))
      .add(uint(id.z).mul(37))
      .toVar();
    Loop(
      { start: uint(0), end: uint(n.ceil()), type: "uint" },
      ({ i: k }: { i: Node }) => {
        const s = base.add(k.mul(1299721)).toVar();
        const a = hash(s).toVar();
        const b = hash(s.add(1)).toVar();
        const e = hash(s.add(2)).toVar();
        const p = turned(
          a
            .add(b)
            .lessThanEqual(1)
            .select(
              v00.xyz
                .mul(float(1).sub(a).sub(b))
                .add(v10.xyz.mul(a))
                .add(v01.xyz.mul(b)),
              v11.xyz
                .mul(a.add(b).sub(1))
                .add(v01.xyz.mul(float(1).sub(a)))
                .add(v10.xyz.mul(float(1).sub(b))),
            ),
        ).toVar();
        const grow = min(n.sub(float(k)), 1)
          .mul(smoothstep(1, 0.75, far))
          .toVar();
        each(p, e, grow, hash(s.add(3)).toVar(), bed);
      },
    );
  })().compute(all, [64]);
}

export class Flowers {
  private readonly map: THREE.Texture;
  private readonly near: List;
  private readonly far: List;
  private readonly uPer = uniform(6);
  private readonly uRange = uniform(40);
  private readonly kernel: Node;
  private readonly clamp: Node;

  /** The grass's ground: its corner points (with how grassy each is), how much of a meadow each is (as meadowAt), and its tiles; cells: along one side of a tile. */
  constructor(g: ScatterGPU, ground: Bed, cells: number) {
    this.map = new THREE.TextureLoader().load(petals);
    this.map.colorSpace = THREE.SRGBColorSpace;
    this.map.anisotropy = 4;
    this.near = new List(512, shape(3, 2, 4, 8), true, this.map);
    this.far = new List(8192, shape(1, 1, 1, 4), false, this.map);
    const mixes = array(MIXES.map(([a, b, c]) => vec3(a, b, c))) as Node;
    this.kernel = sow(
      g,
      ground,
      cells,
      this.uRange,
      () => this.uPer.mul(FLOWERS).mul(SNOW.oneMinus()),
      (p, e, grow, pick, bed) => {
        const kinds = mixes.element(floor(bed).toUint()).toVar();
        const kind = pick
          .lessThan(0.6)
          .select(kinds.x, pick.lessThan(0.9).select(kinds.y, kinds.z));
        const { bend, char } = lean(p, e);
        const high = e
          .mul(0.3)
          .add(0.3)
          .mul(grow)
          .mul(bend.w.mul(0.8).oneMinus())
          .toVar();
        If(high.greaterThan(0.1), () => {
          const dist = length(p.sub(g.uCam)).toVar();
          const put = (l: List) => {
            const slot = (
              atomicAdd(l.count.element(1), uint(1)) as Node
            ).toVar();
            If(slot.lessThan(l.cap), () => {
              const o = slot.mul(3);
              l.out.element(o).assign(vec4(p, high));
              l.out
                .element(o.add(1))
                .assign(vec4(e, kind, dist, treeShade(p, true)));
              l.out.element(o.add(2)).assign(vec4(bend.xyz, char));
            });
          };
          If(dist.lessThan(CLOSE), () => put(this.near)).Else(() =>
            put(this.far),
          );
        });
      },
    );
    this.clamp = Fn(() => {
      for (const l of [this.near, this.far]) {
        const n: Node = atomicLoad(l.count.element(1));
        atomicStore(l.count.element(1), min(n, uint(l.cap) as Node));
      }
    })().compute(1, [1]);
    g.group.add(this.near.mesh, this.far.mesh);
  }

  /** To have their shaders built before there are any (QuadTerrain.close). */
  get kernels(): Node[] {
    return [this.kernel, this.clamp];
  }
  get meshes() {
    return [this.near.mesh, this.far.mesh];
  }

  /** tiles: how many of the grass's are in use; any: whether there is a meadow on them. Gives the kernels to run, if any. */
  prepare(tiles: number, cells: number, any: boolean): Node[] {
    const q = Q();
    const on =
      any && q.flowers > 0 && FLOWERS.value > 0.01 && SNOW.value < 0.99;
    for (const l of [this.near, this.far]) {
      l.mesh.visible = on;
      if (!on) continue;
      (l.draw.array as Uint32Array)[1] = 0;
      l.draw.needsUpdate = true;
    }
    if (!on) return [];
    this.uPer.value = q.flowers;
    this.uRange.value = q.flowerRange;
    this.kernel.count = tiles * cells * cells;
    return [this.kernel, this.clamp];
  }

  dispose() {
    this.near.dispose();
    this.far.dispose();
    this.map.dispose();
    this.kernel.dispose();
    this.clamp.dispose();
  }
}
