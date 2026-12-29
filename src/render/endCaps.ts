import * as THREE from "three/webgpu";
import {
  attribute,
  float,
  floor,
  fract,
  fwidth,
  materialColor,
  materialRoughness,
  max,
  mix,
  mod,
  normalMap,
  normalView,
  select,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import type { PartDef } from "../vessel/catalog";
import { mirrorsBy } from "./crewMirror";
import { glossy, mirrored } from "./shine";
import { isStrong, strongOut } from "./vivid";

// The ends of parts: what a tank's, a joint's or a hatch's face looks like. No geometry of its own: one small texture,
// made here by code, on the materials the ends already have, so it costs no draw.

export type EndKind = "tank" | "plate" | "deck" | "hatch";
const KINDS: EndKind[] = ["tank", "plate", "deck", "hatch"];
/** The radius each row of the texture is drawn for, so that bolts and seams keep about their size from 0.6 to 6 m. */
const DRAWN = [0.55, 1.2, 2.6];
const CELL = 256;
const TAU = Math.PI * 2;

/** Where an end's UVs start, out of the way of every other surface's: a whole number, so a painted picture lies as before. */
const BASE = 64;

/** Gives a flat or domed end its place in the texture, from above or below. `from`: the first vertex of the end. */
export function endFace<G extends THREE.BufferGeometry>(
  g: G,
  kind: EndKind,
  from = 0,
): G {
  const p = g.getAttribute("position");
  const n = g.getAttribute("normal");
  const t = g.getAttribute("uv") as THREE.BufferAttribute;
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (let i = from; i < p.count; i++)
    box.expandByPoint(v.fromBufferAttribute(p, i));
  const c = box.getCenter(new THREE.Vector3());
  const R = (box.max.x - box.min.x) / 2;
  const row = kind === "hatch" || R < 0.75 ? 0 : R < 1.6 ? 1 : 2;
  const u = BASE + 4 * (row * KINDS.length + KINDS.indexOf(kind));
  for (let i = from; i < p.count; i++) {
    const up = n.getY(i) < 0 ? -1 : 1;
    t.setXY(
      i,
      u + 0.5 + (p.getX(i) - c.x) / (2 * R),
      0.5 - (up * (p.getZ(i) - c.z)) / (2 * R),
    );
  }
  return g;
}

/**
 * A row of bolt heads round a ring about the part's axis, y the height of their middles: drawn in its surface, as an
 * end's are. About 20 cm apart, and as big as that asks.
 */
export function bolted<G extends THREE.LatheGeometry>(
  g: G,
  r: number,
  y: number,
): G {
  const p = g.getAttribute("position");
  const t = g.getAttribute("uv") as THREE.BufferAttribute;
  const n = Math.max(12, Math.round((r * TAU) / 0.2));
  const apart = (r * TAU) / n;
  // (The other way from the ends' places: under none, so that no other surface comes there either.)
  for (let i = 0; i < p.count; i++)
    t.setXY(i, -BASE - t.getX(i) * n, (p.getY(i) - y) / apart);
  return g;
}
/** The radius of a bolt head, where they are 1 apart. */
const HEAD = 0.09;

/** What one point of an end is like: height (m), how light (1: as the material) and how rough (1: as it). */
interface Spot {
  h: number;
  s: number;
  r: number;
}

// The point being made, held here and not handed about: a quarter of a million of them are made at load.
let x = 0;
let y = 0;
let d = 0;
let a = 0;
let px = 1;
const o: Spot = { h: 0, s: 1, r: 1 };

/** 1 inside a shape whose edge is at distance 0, over about a texel. */
const fill = (e: number, soft = px) => {
  const k = 0.5 - e / soft;
  return k <= 0 ? 0 : k >= 1 ? 1 : k;
};
const paint = (e: number, s: number, r = 1) => {
  const k = fill(e);
  if (!k) return;
  o.s += (s - o.s) * k;
  o.r += (r - o.r) * k;
};
/** Raised (or, below 0, sunk) by `high`, with a sloped side. */
const lift = (e: number, high: number) => {
  o.h += high * fill(e, Math.max(px * 1.5, Math.abs(high) * 1.5));
};
const ring = (r: number, w: number) => Math.abs(d - r) - w / 2;
/** The nearest of n points round at r: distance to it. */
const round = (n: number, r: number, turn = 0) => {
  const step = TAU / n;
  const b = Math.round((a - turn) / step) * step + turn;
  const u = x - r * Math.cos(b);
  const v = y - r * Math.sin(b);
  return Math.sqrt(u * u + v * v);
};
const spoke = (n: number, turn = 0) => {
  const step = TAU / n;
  const b = a - turn - Math.round((a - turn) / step) * step;
  return Math.abs(Math.sin(b) * d);
};
const bolts = (n: number, r: number, size: number, turn = 0) => {
  if (Math.abs(d - r) > size * 2 + px * 2) return;
  const e = round(n, r, turn) - size;
  lift(e - size * 0.5, -0.003);
  paint(e - size * 0.5, 0.72);
  lift(e, size * 0.9);
  paint(e, 0.95, 0.6);
};
const port = (cx: number, cy: number, r: number, holes: number) => {
  const q = Math.hypot(x - cx, y - cy);
  if (q > r * 1.25 + px * 2) return;
  paint(q - r * 1.25, 0.7);
  lift(q - r, r * 0.22);
  paint(q - r, 0.9, 0.7);
  for (let i = 0; i < holes; i++) {
    const b = (i / holes) * TAU;
    const e =
      Math.hypot(
        x - cx - r * 0.76 * Math.cos(b),
        y - cy - r * 0.76 * Math.sin(b),
      ) -
      r * 0.11;
    paint(e, 0.45);
    lift(e, r * 0.09);
  }
  lift(q - r * 0.5, r * 0.25);
  paint(q - r * 0.5, 0.42, 0.55);
  paint(q - r * 0.22, 0.75, 0.5);
};
const around = (R: number, n: number) =>
  Math.max(8, Math.round((n * R * TAU) / 8) * 4);

/** The point (atX, atY) m from the middle of an end of radius R; texel: a texel's size. */
function at(kind: EndKind, R: number, atX: number, atY: number, texel: number) {
  x = atX;
  y = atY;
  px = texel;
  d = Math.sqrt(x * x + y * y);
  a = Math.atan2(y, x);
  o.h = 0;
  o.s = 1;
  o.r = 1;
  const row = DRAWN.indexOf(R);
  if (kind === "tank") {
    // The bulkhead: gores welded to a crown, the seam round them, the stringer ring at the joint.
    const gores = [4, 6, 8][row];
    const gore = Math.max(
      spoke(gores, 0.25) - 0.014,
      R * 0.2 - d,
      d - R * 0.76,
    );
    lift(gore, 0.006);
    paint(gore - 0.01, 0.84);
    paint(ring(R * 0.77, 0.075), 0.8);
    lift(ring(R * 0.77, 0.04), 0.012);
    paint(ring(R * 0.77, 0.022), 1.02, 0.65);
    paint(R * 0.875 - d < 0 ? -1 : 1, 0.86);
    lift(ring(R * 0.885, 0.035), 0.02);
    bolts(around(R, 5), R * 0.94, 0.013);
    paint(ring(R * 0.985, R * 0.02), 0.6);
    port(0, 0, Math.min(0.2, R * 0.17), 8);
    port(
      R * 0.5 * Math.cos(-0.7),
      R * 0.5 * Math.sin(-0.7),
      Math.min(0.17, R * 0.19),
      6,
    );
    port(
      R * 0.52 * Math.cos(2.45),
      R * 0.52 * Math.sin(2.45),
      Math.min(0.08, R * 0.09),
      4,
    );
  } else if (kind === "plate") {
    // A ribbed plate: a bolted rim, pockets milled between ribs, and a boss in the middle.
    const n = [6, 8, 12][row];
    const pocket = Math.max(
      R * 0.27 - d,
      d - R * 0.8,
      0.035 + Math.min(0.03, R * 0.02) - spoke(n),
      Math.abs(d - R * 0.54) * -1 + 0.035,
    );
    lift(pocket, -0.02);
    paint(pocket, 0.82);
    lift(ring(R * 0.92, R * 0.1), 0.014);
    paint(ring(R * 0.858, 0.014), 0.55);
    paint(ring(R * 0.987, R * 0.018), 0.6);
    bolts(around(R, 3.2), R * 0.92, 0.018);
    port(0, 0, Math.min(0.24, R * 0.2), 6);
  } else if (kind === "deck") {
    // A separation face: the clamp ring in its segments, pusher pistons, and the plugs across the joint.
    const n = [4, 8, 12][row];
    lift(d - R * 0.8, -0.018);
    paint(ring(R * 0.805, 0.025), 0.5);
    lift(ring(R * 0.9, R * 0.12), 0.025);
    paint(ring(R * 0.9, R * 0.12), 0.88, 0.65);
    paint(Math.max(spoke(n) - 0.012, ring(R * 0.9, R * 0.13)), 0.35);
    const lug = Math.max(spoke(n) - 0.07, ring(R * 0.9, R * 0.085));
    lift(lug, 0.02);
    paint(lug, 0.62, 0.55);
    paint(Math.max(spoke(n) - 0.01, lug), 0.3);
    bolts(around(R, 3), R * 0.745, 0.015);
    for (let i = 0; i < 4; i++) {
      const b = (i / 4) * TAU + TAU / 8;
      port(
        R * 0.58 * Math.cos(b),
        R * 0.58 * Math.sin(b),
        Math.min(0.11, R * 0.11),
        0,
      );
    }
    for (const s of [-1, 1]) {
      const plug = Math.max(
        Math.abs(x - s * R * 0.5) - R * 0.07,
        Math.abs(y) - R * 0.11,
      );
      lift(plug, 0.03);
      paint(plug, 0.55, 0.8);
      paint(
        Math.max(Math.abs(x - s * R * 0.5) - R * 0.035, Math.abs(y) - R * 0.07),
        0.3,
      );
    }
    lift(ring(R * 0.27, 0.05), 0.014);
    paint(ring(R * 0.32, 0.012), 0.6);
    bolts(8, R * 0.19, 0.016, 0.2);
  } else {
    // A hatch: its frame, the seal's gap, the door with a porthole and a hand wheel, hinges on one side.
    lift(d - R, 0.02);
    paint(d - R, 0.86, 0.6);
    paint(ring(R * 0.97, R * 0.06), 0.4);
    bolts(16, R * 0.875, R * 0.032);
    lift(ring(R * 0.745, R * 0.05), -0.03);
    paint(ring(R * 0.745, R * 0.07), 0.16);
    lift(d - R * 0.71, 0.012);
    lift(ring(R * 0.45, R * 0.07), 0.028);
    paint(ring(R * 0.45, R * 0.09), 0.3, 0.45);
    const arm = Math.max(spoke(3, 0.5) - R * 0.028, d - R * 0.45, R * 0.2 - d);
    lift(arm, 0.022);
    paint(arm, 0.35, 0.45);
    lift(ring(R * 0.2, R * 0.06), 0.02);
    paint(ring(R * 0.2, R * 0.06), 0.7, 0.5);
    lift(d - R * 0.17, -0.012);
    paint(d - R * 0.17, 0.13, 0.2);
    for (const s of [-1, 1]) {
      const hinge = Math.max(
        Math.abs(x - s * R * 0.3) - R * 0.09,
        Math.abs(y + R * 0.74) - R * 0.1,
      );
      lift(hinge, 0.03);
      paint(hinge, 0.6, 0.6);
    }
  }
  return o;
}

/** A hatch on each end of a part that has one, as wide as it really is, just proud of the end. */
export function hatchFaces(d: PartDef): THREE.BufferGeometry[] {
  return (["top", "bottom"] as const).flatMap((end) => {
    const wide = d.hatches?.[end];
    if (!wide) return [];
    const up = end === "top" ? 1 : -1;
    const r = Math.min((up > 0 ? d.rTop : d.rBot) * 0.85, wide * 0.65);
    const g = new THREE.CircleGeometry(r, 40)
      .rotateX((-up * Math.PI) / 2)
      .translate(0, up > 0 ? d.h + 0.003 : -0.003, 0);
    return [endFace(g, "hatch")];
  });
}

let MAP: THREE.DataTexture | null = null;
/** All the ends in one texture: the normal's x and y, how light, how rough. */
function atlas(): THREE.DataTexture {
  if (MAP) return MAP;
  const W = CELL * KINDS.length;
  const data = new Uint8Array(W * CELL * DRAWN.length * 4);
  const h = new Float32Array(CELL * CELL);
  DRAWN.forEach((drawn, row) => {
    KINDS.forEach((kind, col) => {
      if (kind === "hatch" && row) return; // hatches are all about one size
      // (a hatch comes in two sizes only, and both are small: one row)
      const R = kind === "hatch" ? 0.5 : drawn;
      const px = (2 * R) / CELL;
      const o = (i: number, j: number) =>
        ((row * CELL + j) * W + col * CELL + i) * 4;
      for (let j = 0; j < CELL; j++)
        for (let i = 0; i < CELL; i++) {
          const spot = at(kind, R, (i + 0.5) * px - R, (j + 0.5) * px - R, px);
          // A little swelled, so that light runs across a flat end as it does round a hull.
          const q = Math.min(
            1,
            Math.hypot((i + 0.5) * px - R, (j + 0.5) * px - R) / R,
          );
          h[j * CELL + i] =
            spot.h + (kind === "hatch" ? 0 : 0.07 * R * (1 - q * q));
          data[o(i, j) + 2] = Math.min(255, (spot.s / 1.6) * 255);
          data[o(i, j) + 3] = Math.min(255, (spot.r / 2) * 255);
        }
      const H = (i: number, j: number) =>
        h[
          Math.max(0, Math.min(CELL - 1, j)) * CELL +
            Math.max(0, Math.min(CELL - 1, i))
        ];
      for (let j = 0; j < CELL; j++)
        for (let i = 0; i < CELL; i++) {
          const nx = (H(i - 1, j) - H(i + 1, j)) / (2 * px);
          const ny = (H(i, j - 1) - H(i, j + 1)) / (2 * px);
          const l = Math.hypot(nx, ny, 1);
          data[o(i, j)] = 127.5 + (127.5 * nx) / l;
          data[o(i, j) + 1] = 127.5 + (127.5 * ny) / l;
        }
    });
  });
  MAP = new THREE.DataTexture(data, W, CELL * DRAWN.length);
  MAP.generateMipmaps = true;
  MAP.minFilter = THREE.LinearMipmapLinearFilter;
  MAP.magFilter = THREE.LinearFilter;
  MAP.anisotropy = 4;
  MAP.needsUpdate = true;
  return MAP;
}

type Node = any;
/** What the texture says at this point of an end, and whether this is one. has: whether this point's material has ends. */
function sampled(has: Node) {
  const raw = uv();
  const far = raw.x.greaterThan(BASE - 1);
  const on = has ? far.and(has) : far;
  const cell = floor(raw.x.sub(BASE - 1).div(4));
  const local = vec2(raw.x.sub(BASE).sub(cell.mul(4)), raw.y).clamp(0, 1);
  const place = vec2(mod(cell, 4), floor(cell.div(4)));
  const tex = texture(
    atlas(),
    select(on, place.add(local).div(vec2(KINDS.length, DRAWN.length)), vec2(0)),
  );
  return { on, tex };
}

/** How much of this point is a bolt head's, and which way the head's edge slopes there. */
function boltHere(has: Node) {
  const raw = uv();
  const far = raw.x.lessThan(1 - BASE);
  const on = has ? far.and(has) : far;
  const p = vec2(fract(raw.x).sub(0.5), raw.y);
  const off = p.length();
  const px = max(fwidth(raw.x), fwidth(raw.y));
  const near = float(1).sub(smoothstep(0.1, 0.4, px));
  const head = float(1).sub(
    smoothstep(px.mul(-0.7), px.mul(0.7), off.sub(HEAD)),
  );
  // (From afar they run together: their share of the ring.)
  const much = select(on, mix(0.07, head, near), 0);
  const slope = p.div(off.max(1e-4)).mul(
    smoothstep(HEAD * 0.55, HEAD * 0.95, off)
      .mul(head)
      .mul(near),
  );
  return { on, much, slope };
}

/**
 * A material that draws the ends given to it by endFace and the rings of bolted, and everything else of it as before. Its shader is put together
 * as it is built and no node is left on it: a material holding one has every mesh it is on worked out afresh each frame.
 */
class EndMaterial extends THREE.MeshStandardNodeMaterial {
  /** A dark surface shows little: its ends are lighter, gunmetal, and their marks stronger. */
  dim = false;

  /** A shape without UVs has no ends. */
  private bare = false;

  copy(from: this) {
    this.dim = from.dim;
    return super.copy(from);
  }
  setup(builder: THREE.NodeBuilder) {
    this.bare = !builder.geometry?.hasAttribute("uv");
    super.setup(builder);
  }
  customProgramCacheKey() {
    return `${super.customProgramCacheKey()} ends ${this.dim}`;
  }
  /** What it is like here but for its ends. has: are there any (null: yes)? */
  protected here(): { color: Node; rough: Node; has: Node; dim: Node } {
    return {
      color: materialColor,
      rough: materialRoughness,
      has: null,
      dim: this.dim,
    };
  }
  setupDiffuseColor(builder: THREE.NodeBuilder) {
    if (this.bare) return super.setupDiffuseColor(builder);
    const { color, has, dim } = this.here();
    const { on, tex } = sampled(has);
    const shade = tex.z.mul(1.6);
    const dark = (a: Node, b: Node): Node =>
      typeof dim === "boolean" ? (dim ? a : b) : select(dim, a, b);
    const seen = dark(shade.sub(1).mul(2.5).add(1.9).max(0.3), shade);
    // Dark bolts, or on dark metal bright ones.
    const bolt = mix(1, dark(float(9), float(0.12)), boltHere(has).much);
    this.colorNode = color.mul(select(on, seen, bolt));
    super.setupDiffuseColor(builder);
    this.colorNode = null;
  }
  setupVariants(builder: THREE.NodeBuilder) {
    if (this.bare) return super.setupVariants(builder);
    const { rough, has } = this.here();
    const { on, tex } = sampled(has);
    this.roughnessNode = rough.mul(select(on, tex.w.mul(2), 1));
    super.setupVariants(builder);
    this.roughnessNode = null;
  }
  setupNormal() {
    if (this.bare) return super.setupNormal();
    const { has } = this.here();
    const { on, tex } = sampled(has);
    const bolt = boltHere(has);
    const at = select(on, vec2(tex.x, tex.y), bolt.slope.mul(0.4).add(0.5));
    this.normalNode = select(
      on.or(bolt.on),
      normalMap(vec3(at, 1)),
      normalView,
    );
    const normal = super.setupNormal();
    this.normalNode = null;
    return normal;
  }
}

export function withEnds(m: THREE.MeshStandardMaterialParameters, dim = false) {
  const mat = new EndMaterial();
  mat.setValues(m);
  mat.dim = dim;
  return mat as unknown as THREE.MeshStandardMaterial; // (it is one, to whoever asks)
}

/** What `coatOf` says of a material, at each point: its color; how rough, how metallic, how strong its color is shown, and what it mirrors (shine.ts mirrored) + 4 × its ends (0: none, 1, 2: dim), /255. */
class CoatMaterial extends EndMaterial {
  private said(): Node {
    return attribute("finish", "vec4");
  }
  protected here() {
    const kind = floor(
      this.said()
        .w.mul(255 / 4)
        .add(0.1),
    ); // (a mirror's 3/4 stays below 1)
    return {
      color: attribute("paint", "vec3") as Node,
      rough: this.said().x,
      has: kind.greaterThan(0.5),
      dim: kind.greaterThan(1.5),
    };
  }
  customProgramCacheKey() {
    return `${super.customProgramCacheKey()} coat`;
  }
  setupVariants(builder: THREE.NodeBuilder) {
    this.metalnessNode = this.said().y;
    super.setupVariants(builder);
    this.metalnessNode = null;
  }
  setupOutput(builder: THREE.NodeBuilder, out: THREE.Node<"vec4">) {
    const { renderer } = builder as unknown as { renderer: unknown };
    return super.setupOutput(builder, strongOut(renderer, out, this.said().z));
  }
}
let coat: THREE.MeshStandardMaterial | null = null;
/** The one material of pieces in many plain paints, whose points say what each is like (attributes "paint" and "finish", from `coatOf`). */
export function coatLook() {
  return (coat ??= coatAnew());
}
/** Another of the same, for whoever draws it otherwise (oneCoat.ts, the paint of the ship flown). */
export function coatAnew() {
  const m = new CoatMaterial() as unknown as THREE.MeshStandardMaterial;
  glossy(m, 0.2, 0.3, false);
  const what = floor((attribute("finish", "vec4") as Node).w.mul(255).add(0.5));
  mirrorsBy(m, mod(what, 2), floor(mod(what, 4).div(2)));
  return m;
}
/** What a material may have of its own and still be drawn with `coatLook`; the rest must be as in a new one. */
const TOLD = new Set(
  "uuid name version userData defines _listeners color roughness metalness envMap envNode envMapIntensity envMapRotation dim bare".split(
    " ",
  ),
);
const news: Record<string, THREE.Material> = {};
export interface Worn {
  paint: number[];
  /** Bytes. */
  finish: number[];
}
/** What the points of a piece in this material are told, to be drawn with `coatLook`; null: it has more to it (a picture, two sides, a glow). */
export function coatOf(m: THREE.Material): Worn | null {
  const ends = m instanceof EndMaterial;
  if (m instanceof CoatMaterial || m.userData.glows) return null;
  if (!ends && m.constructor !== THREE.MeshStandardMaterial) return null;
  const fresh = (news[String(ends)] ??= ends
    ? new EndMaterial()
    : new THREE.MeshStandardMaterial()) as unknown as Record<string, unknown>;
  const strong = isStrong(m);
  for (const [k, v] of Object.entries(m)) {
    if (TOLD.has(k)) continue;
    if (strong && (k === "customProgramCacheKey" || k === "setupOutput"))
      continue;
    const own = fresh[k] as { equals?(o: unknown): boolean } | undefined;
    if (v !== own && !(v && own?.equals?.(v))) return null;
  }
  const x = m as unknown as THREE.MeshStandardMaterial;
  const mirrors = mirrored(x);
  if (mirrors === null) return null;
  return {
    paint: x.color.toArray(),
    finish: [
      Math.round(255 * x.roughness),
      Math.round(255 * x.metalness),
      strong ? 255 : 0,
      mirrors + 4 * (ends ? 1 + +m.dim : 0),
    ],
  };
}
