import * as THREE from "three/webgpu";
import { Q } from "../quality";
import { MeshoptSimplifier } from "meshoptimizer";
import { counted, levelAt, simplifies } from "./merge";

/**
 * Something large that stands still, drawn as plainly as its distance allows: section by section along its longest side,
 * so that the far end of a long hangar, or the top of a tall one, is plain while the wall one stands at is not. All its
 * sections in all their levels share one set of points, and what is drawn of them is a list written anew when a section
 * changes level: it stays one draw, however many sections there are.
 */
/** A section is about so long, m, and there are at most so many. */
const LONG = 20;
const MOST = 12;
/** From how far off a section is drawn with less detail, m from its edge, on the screen GIVEN is for. */
export const FROM = [45, 300];
/** With more asked for than the level's triangles (Q().tris), a metre counts for so many times more, at most this. */
const CROWD_MOST = 2.5;
let crowd = 1;
let goal = 1;
let weighed = -Infinity;
let eased = 0;
/** Once a frame. asked: triangles of the ships in view. It rises only past a tenth, and gets there in about a second. */
export function weigh(asked: number, now: number) {
  if (now - weighed >= 250) {
    weighed = now;
    const to = Math.min(CROWD_MOST, Math.max(1, asked / Q().tris));
    if (to > goal * 1.1 || to < goal) goal = to;
  }
  crowd += (goal - crowd) * Math.min(1, (now - eased) / 350);
  eased = now;
}
/**
 * The screen the distances of detail are given for: 1080 dots high, 60° of view, 1.5 dots of error allowed. In dots of it
 * that a radian has, for each dot of error. On another screen or level a metre counts for more or less.
 */
const GIVEN = 1080 / (Math.PI / 3) / 1.5;
/** Dots of what is drawn to a radian of the view. */
let perRadian = 1080 / (Math.PI / 3);
let high = 0;
let wide = 0;
let worn = false;
/**
 * Glare, stars and specks are sized in pixels of the flat page: this is one of them in m, 1 m off, at the camera's fov.
 * In a headset the page says nothing of what is seen: there it is a 1080 high page's at 60°, 0.061°.
 */
export const glarePx = (fov: number) =>
  worn
    ? (2 * Math.tan(Math.PI / 6)) / 1080
    : (2 * Math.tan((fov * Math.PI) / 360)) / innerHeight;
/** Once a frame. dots: how many high the picture drawn is (one eye's, in a headset); fov: the angle it sees from top to bottom, degrees. */
export function onScreen(dots: number, fov: number, headset: boolean) {
  worn = headset;
  if ((dots === high && fov === wide) || !(dots > 0 && fov > 0)) return;
  high = dots;
  wide = fov;
  perRadian = dots / ((fov * Math.PI) / 180);
}
/** How many dots a radian of the view has, against the usual screen (1080 dots high, 60° of view). */
export const finer = () => perRadian / (1080 / (Math.PI / 3));
/** The angle one dot takes up: at so many m away, this many times that in m. */
export const dotAngle = () => 1 / perRadian;
/** How many times as far off as on the screen GIVEN is for a thing keeps a level of detail, on this screen at this level. */
export const sharp = () => perRadian / Q().pixels / GIVEN;
/** How much a metre counts for: less on a finer screen or level, more with much in view. times: 1 for what is never drawn plainer for a crowd. */
export const metreFor = (times = crowd) => times / sharp();

/** By how much the shape of a section may be off at each level, m. */
const OFF = [0, 0.012, 0.08];
/** Fewer triangles on the same points; its edge stays, where the next section meets it, and so does the lamplight on it. */
function simpler(list: Uint32Array, out: Map<string, number[]>, off: number) {
  const glow = out.get("glow");
  if (!off || !glow || !list.length || !simplifies()) return list;
  // (only the points of this list: all of them would be looked at for each section)
  const own = Uint32Array.from(new Set(list));
  const at = new Map(Array.from(own, (p, i) => [p, i]));
  const pos = out.get("position")!;
  const nor = out.get("normal")!;
  const points = new Float32Array(own.length * 3);
  const more = new Float32Array(own.length * 4);
  own.forEach((p, i) => {
    for (let c = 0; c < 3; c++) {
      points[i * 3 + c] = pos[p * 3 + c];
      more[i * 4 + c] = nor[p * 3 + c];
    }
    more[i * 4 + 3] = glow[p];
  });
  const [l] = MeshoptSimplifier.simplifyWithAttributes(
    list.map((p) => at.get(p)!),
    points,
    3,
    more,
    4,
    [off / 2, off / 2, off / 2, off * 8],
    null,
    0,
    off,
    ["LockBorder", "ErrorAbsolute"],
  );
  return l.map((i) => own[i]);
}

/** The shape of all sections in all levels. */
export interface Sections {
  attributes: THREE.BufferGeometry["attributes"];
  sphere: THREE.Sphere;
  boxes: THREE.Box3[];
  /** By level, then by section: which points make its triangles. */
  lists: Uint32Array[][];
  /** By level: what is only there when no section is nearer than that level (doors, dishes: near by they move by themselves). */
  rest: (Uint32Array | null)[];
  /** Triangles of the whole of it at each level. */
  tris: number[];
}

type Axis = "x" | "y" | "z";
/** Cut the triangles of g at these places along an axis (exactly there, or two levels would not meet): a list for each section. */
function cutUp(
  g: THREE.BufferGeometry,
  axis: number,
  at: number[],
  out: Map<string, number[]>,
  kinds: Map<string, number>,
): number[][] {
  const index = counted(g).index!;
  const base = out.get("position")!.length / 3;
  for (const [k, size] of kinds) {
    const a = g.attributes[k];
    const to = out.get(k)!;
    for (let i = 0; i < a.count; i++)
      for (let c = 0; c < size; c++) to.push(a.getComponent(i, c));
  }
  const pos = out.get("position")!;
  const along = (i: number) => pos[i * 3 + axis];
  const between = new Map<string, number>();
  /** The point of the edge a–b that lies at p. */
  const point = (a: number, b: number, p: number) => {
    if (a > b) [a, b] = [b, a];
    const key = `${a} ${b} ${p}`;
    let i = between.get(key);
    if (i === undefined) {
      i = pos.length / 3;
      between.set(key, i);
      const t = (p - along(a)) / (along(b) - along(a));
      for (const [k, size] of kinds) {
        const to = out.get(k)!;
        for (let c = 0; c < size; c++) {
          const from = to[a * size + c];
          to.push(from + (to[b * size + c] - from) * t);
        }
      }
    }
    return i;
  };
  const lists: number[][] = [...at, 0].map(() => []);
  const put = (a: number, b: number, c: number, n: number) => {
    for (; n < at.length; n++) {
      const p = at[n];
      const over = [a, b, c].map((i) => along(i) > p + 1e-4);
      const many = +over[0] + +over[1] + +over[2];
      if (!many) break;
      const under = [a, b, c].some((i) => along(i) < p - 1e-4);
      if (!under) continue;
      // Turned so that the one alone on its side comes first.
      const lone = over.indexOf(many === 1);
      const [u, v, w] = [a, b, c, a, b].slice(lone, lone + 3);
      const flat = (i: number) => Math.abs(along(i) - p) <= 1e-4;
      const uv = flat(v) ? v : point(u, v, p);
      const uw = flat(w) ? w : point(u, w, p);
      const [tip, foot] = many === 1 ? [n + 1, n] : [n, n + 1];
      put(u, uv, uw, tip);
      if (uv !== v) put(uv, v, w, foot);
      if (uw !== w) put(uv, w, uw, foot);
      return;
    }
    lists[n].push(a, b, c);
  };
  for (let i = 0; i < index.count; i += 3)
    put(
      base + index.getX(i),
      base + index.getX(i + 1),
      base + index.getX(i + 2),
      0,
    );
  return lists;
}

/** levels: the thing in full, and plainer and plainer. rest: what goes with each of them. */
export function sections(
  levels: THREE.BufferGeometry[],
  rest: (THREE.BufferGeometry | null)[] = [],
): Sections {
  const [full] = levels;
  full.computeBoundingBox();
  const box = full.boundingBox!;
  const size = box.getSize(new THREE.Vector3());
  const axis = [0, 1, 2].sort(
    (a, b) => size.getComponent(b) - size.getComponent(a),
  )[0];
  const name = "xyz"[axis] as Axis;
  const long = size[name];
  // (up to twice that long it is one)
  const n = long < 2 * LONG + 1 ? 1 : Math.min(MOST, Math.round(long / LONG));
  const at = Array.from(
    { length: n - 1 },
    (_, i) => box.min[name] + (long * (i + 1)) / n,
  );
  const kinds = new Map(
    Object.entries(full.attributes).map(([k, a]) => [k, a.itemSize]),
  );
  const out = new Map([...kinds.keys()].map((k) => [k, [] as number[]]));
  const lists = levels.map((g, i) =>
    cutUp(g, axis, at, out, kinds).map((l) =>
      simpler(new Uint32Array(l), out, OFF[i]),
    ),
  );
  const others = levels.map((_, i) => {
    const g = rest[i];
    return g ? new Uint32Array(cutUp(g, axis, [], out, kinds)[0]) : null;
  });
  const attributes: Sections["attributes"] = {};
  for (const [k, v] of out)
    attributes[k] = new THREE.BufferAttribute(
      new Float32Array(v),
      kinds.get(k)!,
    );
  const whole = new THREE.Box3().setFromBufferAttribute(
    attributes.position as THREE.BufferAttribute,
  );
  const sphere = whole.getBoundingSphere(new THREE.Sphere());
  const boxes = lists[0].map((_, i) => {
    const b = box.clone();
    if (i) b.min[name] = at[i - 1];
    if (i < at.length) b.max[name] = at[i];
    return b;
  });
  const tris = lists.map(
    (l, i) => l.reduce((n, x) => n + x.length, others[i]?.length ?? 0) / 3,
  );
  return { attributes, sphere, boxes, lists, rest: others, tris };
}

/** One such thing in the world. */
export class Sectioned {
  readonly geometry = new THREE.BufferGeometry();
  private readonly levels: number[];
  private had = "";
  constructor(private readonly s: Sections) {
    this.levels = s.boxes.map(() => 0);
    for (const [k, a] of Object.entries(s.attributes))
      this.geometry.setAttribute(k, a);
    this.geometry.boundingSphere = s.sphere;
    this.geometry.userData.tris = s.tris;
    const room = s.boxes.reduce(
      (sum, _, i) => sum + Math.max(...s.lists.map((l) => l[i].length)),
      Math.max(...s.rest.map((r) => r?.length ?? 0)),
    );
    this.geometry.setIndex(
      new THREE.BufferAttribute(new Uint32Array(room), 1).setUsage(
        THREE.DynamicDrawUsage,
      ),
    );
  }
  /** Seen from there (in its own axes); k: metres count for so many. still: nothing of it moves. The level of its nearest section, 0 if something moves. */
  look(eye: THREE.Vector3, k: number, still = true): number {
    const { s, levels } = this;
    s.boxes.forEach((b, i) => {
      levels[i] = levelAt(b.distanceToPoint(eye) * k, levels[i], FROM);
    });
    const least = still ? Math.min(...levels) : 0;
    const key = `${levels.join()} ${least}`;
    if (key === this.had) return least;
    this.had = key;
    const index = this.geometry.index!;
    const to = index.array as Uint32Array;
    let n = 0;
    const put = (l: Uint32Array | null) => {
      if (!l) return;
      to.set(l, n);
      n += l.length;
    };
    levels.forEach((l, i) => put(s.lists[l][i]));
    put(s.rest[least]);
    index.needsUpdate = true;
    this.geometry.setDrawRange(0, n);
    return least;
  }
}
