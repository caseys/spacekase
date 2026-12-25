import * as THREE from "three/webgpu";
import { WRAP } from "./groundNoise";
import { add, type Vec3 } from "../sim/vec";
import { chunkIndex } from "../terrain/cube";
import { fixedToWorld } from "../sim/axis";
import { setTurn } from "./turn";
import { freeObjects } from "./free";
import type { Body } from "../sim/bodies";

/** A tile of the ground that is drawn: its place in the quadtree, its shape, and where its points are counted from. */
export interface Tile {
  face: number;
  level: number;
  ix: number;
  iy: number;
  mesh: THREE.Mesh | null;
  center: Vec3 | null; // planet-fixed
}

interface Joined {
  of: THREE.Mesh[];
  center: Vec3;
  mesh: THREE.Mesh;
}

const indexes = new Map<number, THREE.BufferAttribute>();
/** The triangles of this many tiles, one after another. */
function indexOf(n: number) {
  let all = indexes.get(n);
  if (!all) {
    const one = chunkIndex();
    let points = 0;
    for (const i of one) points = Math.max(points, i + 1);
    const list = new Uint32Array(one.length * n);
    for (let k = 0; k < n; k++)
      one.forEach((i, j) => (list[k * one.length + j] = i + k * points));
    indexes.set(n, (all = new THREE.BufferAttribute(list, 1)));
  }
  return all;
}

/** The points of these tiles in one shape, counted from one place. */
function join(tiles: Tile[], material: THREE.Material): Joined {
  const of = tiles.map((t) => t.mesh!);
  const center = [0, 1, 2].map(
    (a) => tiles.reduce((s, t) => s + t.center![a], 0) / tiles.length,
  ) as unknown as Vec3;
  const g = new THREE.BufferGeometry();
  for (const [name, first] of Object.entries(of[0].geometry.attributes)) {
    const size = first.itemSize;
    const list = new Float32Array(of.length * first.count * size);
    of.forEach((m, k) => {
      const from = m.geometry.attributes[name].array;
      const at = k * first.count * size;
      list.set(from, at);
      if (name !== "position") return;
      for (let i = 0; i < from.length; i++)
        list[at + i] += tiles[k].center![i % 3] - center[i % 3];
    });
    g.setAttribute(name, new THREE.BufferAttribute(list, size));
  }
  g.setIndex(indexOf(of.length));
  const sphere = new THREE.Sphere();
  sphere.makeEmpty();
  of.forEach((m, k) => {
    const s = m.geometry.boundingSphere!.clone();
    s.center.x += tiles[k].center![0] - center[0];
    s.center.y += tiles[k].center![1] - center[1];
    s.center.z += tiles[k].center![2] - center[2];
    if (sphere.isEmpty()) sphere.copy(s);
    else sphere.union(s);
  });
  g.boundingSphere = sphere;
  const mesh = new THREE.Mesh(g, material);
  mesh.receiveShadow = true;
  mesh.userData.wrap = new THREE.Vector3(
    ...center.map((x) => x - Math.round(x / WRAP) * WRAP),
  );
  return { of, center, mesh };
}

/** Joined at most in a frame, so that flying low and fast isn't held up: until its turn comes, a tile is drawn by itself. */
const A_FRAME = 3;

/**
 * The ground's tiles that are neighbours, drawn as one: each thing drawn costs the processor, and the tiles are hundreds
 * (773 on Ochre took 3.3 ms, joined 2.2). The same points and the same material, so it looks the same. A tile's own mesh
 * stays where it is, on no layer: what grows on it hangs from it.
 */
export class GroundJoin {
  readonly group = new THREE.Group();
  private readonly made = new Map<string, Joined>();

  constructor(private readonly material: THREE.Material) {}

  /** The meshes of the tiles last gathered: the same ones again need no looking over. */
  private last: THREE.Mesh[] = [];
  private waiting = new Map<string, Tile[]>();

  /** drawn: placed already, each by itself. */
  show(drawn: Tile[], bodyRel: Vec3, body: Body, spinAngle: number) {
    if (
      drawn.length !== this.last.length ||
      drawn.some((t, i) => t.mesh !== this.last[i])
    )
      this.gather(drawn);
    this.joinSome();
    this.group.visible = true;
    for (const j of this.made.values()) {
      const p = add(bodyRel, fixedToWorld(body, j.center, spinAngle));
      j.mesh.position.set(p[0], p[1], p[2]);
      setTurn(j.mesh, body, spinAngle);
    }
  }

  /** Which of them go together has changed. */
  private gather(drawn: Tile[]) {
    this.waiting.clear();
    for (const m of this.last) m.layers.set(0);
    this.last = drawn.map((t) => t.mesh!);
    const near = new Map<string, Tile[]>();
    for (const t of drawn) {
      const key = `${t.face} ${t.level} ${t.ix >> 1} ${t.iy >> 1}`;
      const list = near.get(key);
      if (list) list.push(t);
      else near.set(key, [t]);
    }
    for (const [key, j] of this.made)
      if (!same(j, near.get(key))) this.drop(key, j);
    for (const [key, tiles] of near) {
      if (tiles.length < 2) continue;
      const j = this.made.get(key);
      if (j) for (const m of j.of) m.layers.disableAll();
      else this.waiting.set(key, tiles);
    }
  }

  private joinSome() {
    let left = A_FRAME;
    for (const [key, tiles] of this.waiting) {
      if (!left--) return;
      this.waiting.delete(key);
      const j = join(tiles, this.material);
      this.made.set(key, j);
      this.group.add(j.mesh);
      for (const m of j.of) m.layers.disableAll();
    }
  }

  private drop(key: string, j: Joined) {
    this.group.remove(j.mesh);
    j.mesh.geometry.dispose();
    freeObjects(j.mesh); // (the ground's material lives on, and would hold on to it)
    this.made.delete(key);
  }

  dispose() {
    for (const [key, j] of this.made) this.drop(key, j);
  }
}
const same = (j: Joined, tiles: Tile[] | undefined) =>
  tiles?.length === j.of.length && tiles.every((t, i) => t.mesh === j.of[i]);
