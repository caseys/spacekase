import * as THREE from "three/webgpu";
import { Q } from "../quality";
import { WRAP } from "./groundNoise";
import { add, len, sub, type Vec3 } from "../sim/vec";
import { CHUNK_N, OF_H, chunkIndex } from "../terrain/cube";
import { fixedToWorld } from "../sim/axis";
import { setTurn } from "./turn";
import { freeObjects } from "./free";
import { postRound, type Post } from "./hidden";
import type { Body } from "../sim/bodies";

/** A tile of the ground that is drawn: its place in the quadtree, its shape, and where its points are counted from. */
export interface Tile {
  face: number;
  level: number;
  ix: number;
  iy: number;
  mesh: THREE.Mesh | null;
  center: Vec3 | null; // planet-fixed
  /** It has no sea or beach, and has a road (terrain.ts): it may be drawn without what is worked out for the others. */ inland: boolean;
  road: boolean;
  /** How plainly it is drawn: every 2nd, 4th or 8th line of its grid (0: all). */ plain: number;
}

/** What is lost where a tile is drawn with every 2nd, 4th, 8th line only. */
export interface Losses {
  steps: {
    /** m its ground is off. */ off: number;
    /** How far its light is (0..1 or so), and its colors where they go by the tile. */ light: number;
    color: number;
  }[];
  /** It has a shoreline, which would move. */ shore: boolean;
}
const LEVELS = 3;
const V = CHUNK_N + 1;
export function lossesOf(g: THREE.BufferGeometry): Losses {
  const of = (k: string) => g.attributes[k].array;
  const [p, q, h, road] = ["position", "normal", "hdat", "road"].map(of);
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < V * V; i++) {
    lo = Math.min(lo, h[i * OF_H]);
    hi = Math.max(hi, h[i * OF_H]);
    // a road would lose its edges, and a hole its shape
    if (road[i * 4 + 1] > 0 || h[i * OF_H + 2] > 0)
      return { steps: [], shore: false };
  }
  const steps: Losses["steps"] = [];
  for (let l = 1; l <= LEVELS; l++) {
    const s = 1 << l;
    let off = 0;
    let light = 0;
    let n = 0;
    let color = 0;
    for (let i = 0; i < V; i++)
      for (let j = 0; j < V; j++) {
        if (!(i % s) && !(j % s)) continue;
        // What the larger triangle has there, as chunkIndex cuts it.
        const ci = Math.min(i - (i % s), CHUNK_N - s);
        const cj = Math.min(j - (j % s), CHUNK_N - s);
        const u = (i - ci) / s;
        const v = (j - cj) / s;
        const under = u + v <= 1;
        const a = under ? ci * V + cj : (ci + s) * V + cj + s;
        const b = (ci + s) * V + cj;
        const c = ci * V + cj + s;
        const wa = Math.abs(1 - u - v);
        const wb = under ? u : 1 - v;
        const wc = under ? v : 1 - u;
        const k = i * V + j;
        n++;
        const lost = (from: ArrayLike<number>, n: number, x: number) =>
          wa * from[a * n + x] +
          wb * from[b * n + x] +
          wc * from[c * n + x] -
          from[k * n + x];
        let d = 0;
        let turn = 0;
        for (let x = 0; x < 3; x++) {
          d += lost(p, 3, x) * q[k * 3 + x];
          turn += lost(q, 3, x) ** 2;
        }
        off = Math.max(off, Math.abs(d));
        // (Height and the field beside it are what its colors go by: how deep the water is, where snow begins.)
        const high =
          Math.abs(lost(h, OF_H, 0)) / Math.max(40, Math.abs(h[k * OF_H]));
        const field =
          Math.abs(lost(h, OF_H, 1)) / (1 + Math.abs(h[k * OF_H + 1]));
        light += turn;
        color = Math.max(color, high / 2, field / 2);
      }
    // (what is usual of the light: one sharp crest isn't worth the whole tile)
    steps.push({ off, light: 2 * Math.sqrt(light / n), color });
  }
  return { steps, shore: lo < 0 && hi > 0 };
}

interface Joined {
  of: THREE.Mesh[];
  tiles: Tile[];
  center: Vec3;
  mesh: THREE.Mesh;
  /** Of a wide one: how plainly each is drawn in its list of triangles. */ plain?: number[];
}
/** What lies one way from the viewer, to be drawn as one. */
interface Way {
  tiles: Tile[];
  /** Their groups in `made`, which it takes the place of. */ keys: string[];
  /** Since when they are the same (ms). */ since: number;
  room: THREE.BufferGeometry | null;
  /** How many are in it. */ put: number;
  joined: Joined | null;
}

const indexes = new Map<string, THREE.BufferAttribute>();
const grids = Array.from({ length: LEVELS + 1 }, (_, l) => chunkIndex(1 << l));
const POINTS = V * V + 4 * CHUNK_N;
/** The triangles of tiles drawn so plainly, one after another. */
export function indexOf(plain: number[]) {
  const key = plain.join();
  let all = indexes.get(key);
  if (!all) {
    // (far more than are in use at once: what is dropped lives on while it is drawn)
    if (indexes.size > 300) indexes.clear();
    const list = new Uint32Array(
      plain.reduce((n, l) => n + grids[l].length, 0),
    );
    let n = 0;
    plain.forEach((l, k) => {
      for (const i of grids[l]) list[n++] = i + k * POINTS;
    });
    indexes.set(key, (all = new THREE.BufferAttribute(list, 1)));
  }
  return all;
}

/** The points of these tiles in one shape, counted from one place: room for them, put() for each, then join(). */
function roomFor(tiles: Tile[]) {
  const g = new THREE.BufferGeometry();
  const { attributes } = tiles[0].mesh!.geometry;
  for (const [name, { count, itemSize }] of Object.entries(attributes))
    g.setAttribute(
      name,
      new THREE.BufferAttribute(
        new Float32Array(tiles.length * count * itemSize),
        itemSize,
      ),
    );
  return g;
}
function put(g: THREE.BufferGeometry, t: Tile, k: number, center: Vec3) {
  for (const [name, a] of Object.entries(t.mesh!.geometry.attributes)) {
    const list = g.attributes[name].array;
    const at = k * a.array.length;
    (list as Float32Array).set(a.array, at);
    if (name !== "position") continue;
    for (let i = 0; i < a.array.length; i++)
      list[at + i] += t.center![i % 3] - center[i % 3];
  }
}
function join(
  tiles: Tile[],
  material: THREE.Material,
  center: Vec3,
  g: THREE.BufferGeometry,
): Joined {
  const of = tiles.map((t) => t.mesh!);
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
  mesh.userData.post = postRound(
    of.map((m, k) => ({
      post: m.userData.post as Post,
      at: tiles[k].center!.map((x, a) => x - center[a]),
    })),
  );
  mesh.userData.wrap = new THREE.Vector3(
    ...center.map((x) => x - Math.round(x / WRAP) * WRAP),
  );
  return { of, tiles, center, mesh };
}

/**
 * A wide one's triangles, in a list of its own with room for more: with so many tiles in it hardly two are ever the same.
 * False: there is no room for them any more.
 */
function relist(j: Joined, spare = 0) {
  const plain = j.tiles.map((t) => t.plain);
  if (j.plain?.every((l, k) => l === plain[k])) return true;
  const g = j.mesh.geometry;
  const n = plain.reduce((n, l) => n + grids[l].length, 0);
  if (spare)
    g.setIndex(new THREE.BufferAttribute(new Uint32Array(n * spare), 1));
  const index = g.index!;
  if (n > index.count) return false;
  let at = 0;
  plain.forEach((l, k) => {
    for (const i of grids[l]) index.array[at++] = i + k * POINTS;
  });
  index.needsUpdate = true;
  g.setDrawRange(0, n);
  j.plain = plain;
  return true;
}

/** Joined at most in a frame, so that flying low and fast isn't held up: until its turn comes, a tile is drawn by itself. */
const A_FRAME = 3;
/**
 * The rings of tiles beyond the two finest are joined again, each eighth of the way round as one: there are some 14 rings,
 * of three or four groups in view each (at the base 49 things drawn became 23, a fifth of the time to hand over a picture).
 * Only what stayed the same so long (ms), and so many tiles copied in a frame: in fast flight they stay as they were.
 */
const WAYS = 8;
const BEYOND = 2;
const CALM = 1500;
const COPIED = 6;
/** m the middle of the ways stays put for: else they would all change with each step. */
const STAYS = 3000;

/**
 * The ground's tiles that are neighbours, drawn as one: each thing drawn costs the processor, and the tiles are hundreds
 * (773 on Ochre took 3.3 ms, joined 2.2). The same points, so it looks the same. A tile's own mesh
 * stays where it is, on no layer: what grows on it hangs from it.
 */
export class GroundJoin {
  readonly group = new THREE.Group();
  private readonly made = new Map<string, Joined>();

  private ways = new Map<string, Way>();
  private middle: Vec3 | null = null;

  /**
   * lookOf: what the ground of these tiles is drawn with now. wide: near and far are drawn with the same, so that they
   * can go together.
   */
  constructor(
    private readonly lookOf: (tiles: Tile[]) => THREE.Material,
    private readonly wide: () => boolean,
  ) {}

  /** The meshes of the tiles last gathered: the same ones again need no looking over. */
  private last: THREE.Mesh[] = [];
  private even: boolean[] = [];
  private waiting = new Map<string, Tile[]>();

  /** drawn: placed already, each by itself. */
  show(drawn: Tile[], bodyRel: Vec3, body: Body, spinAngle: number) {
    if (
      drawn.length !== this.last.length ||
      drawn.some(
        (t, i) => t.mesh !== this.last[i] || smooth(t) !== this.even[i],
      )
    )
      this.gather(drawn);
    this.joinSome();
    this.widen();
    this.group.visible = true;
    for (const w of this.ways.values())
      if (w.joined && !relist(w.joined)) this.narrow(w);
    const wide = [...this.ways.values()].flatMap((w) => w.joined ?? []);
    for (const j of [...this.made.values(), ...wide]) {
      const p = add(bodyRel, fixedToWorld(body, j.center, spinAngle));
      j.mesh.position.set(p[0], p[1], p[2]);
      setTurn(j.mesh, body, spinAngle);
      j.mesh.material = this.lookOf(j.tiles);
      if (j.plain) continue;
      const index = indexOf(j.tiles.map((t) => t.plain));
      if (j.mesh.geometry.index !== index) j.mesh.geometry.setIndex(index);
    }
  }

  /** Which of them go together has changed. */
  private gather(drawn: Tile[]) {
    this.waiting.clear();
    for (const m of this.last) m.layers.set(0);
    this.last = drawn.map((t) => t.mesh!);
    this.even = drawn.map(smooth);
    const near = new Map<string, Tile[]>();
    const finest = drawn.reduce((m, t) => Math.max(m, t.level), 0);
    for (const t of drawn) {
      // (Far ones of few triangles by up to sixteen: they seldom change. Of many, some would be drawn that are out of sight.)
      const by = finest - t.level > 3 && smooth(t) ? 2 : 1;
      const key = `${t.face} ${t.level} ${by} ${t.ix >> by} ${t.iy >> by} ${t.inland} ${t.road}`;
      const list = near.get(key);
      if (list) list.push(t);
      else near.set(key, [t]);
    }
    this.lookRound(near, finest);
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
      const center = [0, 1, 2].map(
        (a) => tiles.reduce((s, t) => s + t.center![a], 0) / tiles.length,
      ) as unknown as Vec3;
      const g = roomFor(tiles);
      tiles.forEach((t, k) => put(g, t, k, center));
      g.setIndex(indexOf(tiles.map((t) => t.plain)));
      const j = join(tiles, this.lookOf(tiles), center, g);
      this.made.set(key, j);
      this.group.add(j.mesh);
      for (const m of j.of) m.layers.disableAll();
    }
  }

  /** Which groups lie which way. Those of a way that is joined already, and still the same, are taken out of `near`. */
  private lookRound(near: Map<string, Tile[]>, finest: number) {
    const was = this.ways;
    this.ways = new Map();
    const here =
      this.last.length && this.wide() ? near : new Map<string, Tile[]>();
    let first: Tile | undefined;
    for (const [t] of here.values()) if (t.level === finest) first ??= t;
    if (first) {
      const at = first.center!;
      if (!this.middle || len(sub(at, this.middle)) > STAYS) this.middle = at;
      const up = new THREE.Vector3(...this.middle).normalize();
      const east = new THREE.Vector3(0, 1, 0).cross(up).normalize();
      const north = up.clone().cross(east);
      for (const [key, tiles] of here) {
        if (finest - tiles[0].level < BEYOND) continue;
        const to = new THREE.Vector3(...sub(tiles[0].center!, this.middle));
        const turn = Math.atan2(to.dot(east), to.dot(north)) / (2 * Math.PI);
        const way = `${Math.floor((turn + 1) * WAYS) % WAYS}`;
        const w = this.ways.get(way);
        if (w) {
          w.tiles.push(...tiles);
          w.keys.push(key);
        } else
          this.ways.set(way, {
            tiles: [...tiles],
            keys: [key],
            since: performance.now(),
            room: null,
            put: 0,
            joined: null,
          });
      }
    }
    for (const [way, w] of was) {
      const now = this.ways.get(way);
      if (
        now?.tiles.length === w.tiles.length &&
        now.tiles.every((t, i) => t.mesh === w.tiles[i].mesh)
      ) {
        this.ways.set(way, w);
        if (!w.joined) continue;
        for (const m of w.joined.of) m.layers.disableAll();
        for (const key of w.keys) near.delete(key);
      } else this.forget(w);
    }
  }

  /** The next way that has been the same for a while, a few of its tiles a frame. */
  private widen() {
    const now = performance.now();
    for (const w of this.ways.values()) {
      if (w.joined || w.tiles.length < 2 || now - w.since < CALM) continue;
      // Counted from its finest, so that what is close by is as exact as it was.
      const { center } = w.tiles.reduce((a, b) => (b.level > a.level ? b : a));
      w.room ??= roomFor(w.tiles);
      for (let i = 0; i < COPIED && w.put < w.tiles.length; i++, w.put++)
        put(w.room, w.tiles[w.put], w.put, center!);
      if (w.put < w.tiles.length) return;
      const j = join(w.tiles, this.lookOf(w.tiles), center!, w.room);
      w.room = null;
      w.joined = j;
      relist(j, 1.25);
      this.group.add(j.mesh);
      for (const m of j.of) m.layers.disableAll();
      for (const key of w.keys) {
        this.waiting.delete(key);
        const small = this.made.get(key);
        if (small) this.drop(key, small);
      }
      return;
    }
  }

  /** Back to its groups, to be joined again in a while. */
  private narrow(w: Way) {
    this.forget(w);
    w.since = performance.now();
    this.last = []; // (all are gathered anew in the next picture; till then each is drawn by itself)
  }
  private forget(w: Way) {
    w.room = null;
    w.put = 0;
    const j = w.joined;
    if (!j) return;
    w.joined = null;
    this.throwOut(j);
    for (const m of j.of) m.layers.set(0);
  }

  private drop(key: string, j: Joined) {
    this.throwOut(j);
    this.made.delete(key);
  }
  private throwOut(j: Joined) {
    this.group.remove(j.mesh);
    j.mesh.geometry.dispose();
    freeObjects(j.mesh); // (the ground's material lives on, and would hold on to it)
  }

  dispose() {
    for (const w of this.ways.values()) this.forget(w);
    for (const [key, j] of this.made) this.drop(key, j);
  }
}
/** Drawn with next to no lines; or on a device where each thing drawn costs more than what is in it. */
const smooth = (t: Tile) => t.plain > 1 || Q().ground >= 4;
const same = (j: Joined, tiles: Tile[] | undefined) =>
  tiles?.length === j.of.length && tiles.every((t, i) => t.mesh === j.of[i]);
