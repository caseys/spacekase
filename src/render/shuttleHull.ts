import * as THREE from "three/webgpu";
import { painted, paintOf } from "./merge";
import { mirrorsCrew } from "./crewMirror";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { PartDef } from "../vessel/catalog";
import { endFace } from "./endCaps";
import { tinted } from "./flightDeck";
import { setPoser } from "./models";
import { patternOf } from "./paints";
import {
  adapterSec,
  CARGO_HALF,
  noseSec,
  noseX,
  RAMP,
  ROUND_HALF,
  TAIL_SECS,
  WEDGE_HALF,
  type P2,
  type Sec,
} from "../vessel/hullSection";
import type { Bag, Laid, Mats } from "./partshapes";

// The spaceplanes' hulls: one cross-section a family, for every part of it. The cargo plane's is 5.5 m across the chines and
// 4.3 m tall round the 3.7 m stack: round shoulders, a flat tiled belly and a sharp chine. The small plane's is 3.6 by 2.1 m round
// the 1.8 m stack, of flat facets: a flat top, a slope, an upright side that takes wheels and the like, a chamfer and a flat
// belly. White on top, black tiles below, the player's colour as a line down each side. Stack joints
// are round, inside the section. Drawn in its own axes (x out, y up, z ahead), then turned to the part's (+Y ahead up the
// stack, −Z the top).

type Geo = THREE.BufferGeometry;
/** A patch of skin: round it from, to (in the section's points), along it from, to (0 to 1). */
type Patch = [number, number, number, number];
const TURN = Math.PI * 2;
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
export const span = (a: number, b: number, n: number) =>
  Array.from({ length: n + 1 }, (_, i) => lerp(a, b, i / n));
/** Its own axes to the part's: x stays, up goes to −Z, ahead to +Y. */
export const TO_PART = new THREE.Matrix4().makeBasis(
  new THREE.Vector3(1, 0, 0),
  new THREE.Vector3(0, 0, -1),
  new THREE.Vector3(0, 1, 0),
);

interface HullSpec {
  /** Half the section, (out, up) m: from the top of the middle round the right side to the middle of the belly. */
  half: P2[];
  /** Places round it, counted in its points: the bay doors' hinge, the chine, where the black begins, the side line. */
  hinge: number;
  chine: number;
  black: number;
  line: P2;
  /** Where the section breaks from one facet to the next, in its points: the skin is drawn apart there, so each stays flat. */
  edges: number[];
  /** How big its fittings are beside the cargo plane's. */
  k: number;
  /** Where the nose's tip is, m up: below the middle, so it droops. */
  tip: number;
  /** The flight deck's floor: how high, and how far out where the nose is still full width. */
  deck: P2;
  /** The nose's windows, their posts clear of the way ahead from each seat (crew.sit); its crew hatch (left), thrusters and vent. */
  panes: Patch[];
  hatch: Patch;
  rcs: Patch;
  vent: Patch;
  /** A crew cabin's windows, a row down each side, and its hatch (left). */
  cabin?: { panes: Patch[]; hatch: Patch };
  /** A body flap under the tail adapter, that trims the plane and shades the engines. */
  flap?: boolean;
}
/** A hull's section, and its places by point (hi, 0 to its last). */
class Hull {
  readonly nh: number;
  private readonly xs: number[];
  private readonly ys: number[];
  private readonly arc: number[];
  constructor(readonly s: HullSpec) {
    const h = s.half;
    this.nh = h.length - 1;
    this.xs = h.map((p) => p[0]);
    this.ys = h.map((p) => p[1]);
    this.arc = h.reduce<number[]>(
      (a, p, i) =>
        a.concat(
          i ? a[i - 1] + Math.hypot(p[0] - h[i - 1][0], p[1] - h[i - 1][1]) : 0,
        ),
      [],
    );
  }
  private along(l: readonly number[], hi: number) {
    const h = clamp(hi, 0, this.nh);
    const a = Math.min(this.nh - 1, Math.floor(h));
    return lerp(l[a], l[a + 1], h - a);
  }
  at(hi: number): P2 {
    return [this.along(this.xs, hi), this.along(this.ys, hi)];
  }
  /** m round the section to there. */
  round(hi: number) {
    return this.along(this.arc, hi);
  }
  /** The point of the section so many m round it. */
  atRound(m: number) {
    let i = 1;
    while (i < this.nh && this.arc[i] < m) i++;
    const [a, b] = [this.arc[i - 1], this.arc[i]];
    return i - 1 + clamp((m - a) / (b - a || 1), 0, 1);
  }
}

const CARGO = new Hull({
  half: CARGO_HALF,
  hinge: 9,
  chine: 19,
  black: 18.55,
  line: [16.15, 16.42],
  edges: [],
  k: 1,
  tip: -0.85,
  deck: [-0.15, 2.45],
  // the windscreen in three panes a side and down past the nose; one overhead, one beside each seat
  panes: [
    [0.12, 3.5, 0.6, 0.8],
    [3.75, 5.6, 0.6, 0.8],
    [5.85, 7.4, 0.6, 0.78],
    [0.35, 1.9, 0.47, 0.53],
    [8.4, 10.8, 0.54, 0.66],
  ],
  hatch: [12.2, 14.6, 0.12, 0.3],
  rcs: [11.5, 14.8, 0.8, 0.88],
  vent: [7.6, 8.6, 0.25, 0.3],
  flap: true,
});
/** Points along straight facets, from each corner to the next in so many steps. */
const facets = (corners: P2[], steps: number[]): P2[] =>
  corners.slice(1).reduce<P2[]>(
    (p, c, i) =>
      p.concat(
        span(0, 1, steps[i])
          .slice(1)
          .map((f): P2 => [
            lerp(corners[i][0], c[0], f),
            lerp(corners[i][1], c[1], f),
          ]),
      ),
    [corners[0]],
  );
const WEDGE = new Hull({
  // the top, the slope, the upright side (its parts' flatSide, where wheels and the like go), the chamfer, the belly
  half: facets(WEDGE_HALF, [4, 8, 4, 3, 6]),
  hinge: 8,
  chine: 16,
  black: 15.75,
  line: [13.2, 13.8],
  edges: [4, 12, 16, 19],
  k: 0.6,
  tip: -0.42,
  deck: [-0.75, 1.55],
  panes: [
    [0.1, 2.3, 0.5, 0.8],
    [2.6, 6.8, 0.5, 0.8],
    [7.1, 8.6, 0.5, 0.76],
    [0.3, 2.0, 0.37, 0.44],
    [8.8, 11.6, 0.38, 0.52],
  ],
  hatch: [10, 15, 0.12, 0.3],
  rcs: [12.3, 15.2, 0.8, 0.88],
  vent: [6, 7, 0.25, 0.3],
  cabin: {
    panes: [
      [7.8, 10.2, 0.18, 0.32],
      [7.8, 10.2, 0.43, 0.57],
      [7.8, 10.2, 0.68, 0.82],
    ],
    hatch: [10.5, 15, 0.38, 0.62],
  },
});

/** The light plane's round fuselage: only its tail that sweeps up is drawn from a section. */
const ROUND = new Hull({
  ...WEDGE.s,
  half: ROUND_HALF,
  line: [7, 8], // in line with the one on its other parts
  edges: [],
});

const tailSec = (d: PartDef) => TAIL_SECS[d.shape!]!;
/** Each shape's hull, and how its section changes along it. */
const FORMS: Record<string, { hull: Hull; sec?: (d: PartDef) => Sec }> = {
  shuttlenose: { hull: CARGO, sec: () => noseSec(CARGO.s.tip) },
  shuttlebay: { hull: CARGO },
  shuttleadapter: { hull: CARGO, sec: (d) => adapterSec(d.rBot) },
  wedgenose: { hull: WEDGE, sec: () => noseSec(WEDGE.s.tip) },
  wedgecabin: { hull: WEDGE },
  wedgebody: { hull: WEDGE },
  wedgebay: { hull: WEDGE },
  wedgeadapter: { hull: WEDGE, sec: (d) => adapterSec(d.rBot) },
  wedgetwin: { hull: WEDGE },
  shuttlemount: { hull: CARGO },
  shuttleramp: { hull: CARGO, sec: tailSec },
  shuttletail: { hull: CARGO, sec: tailSec },
  shuttlestep: { hull: CARGO, sec: tailSec },
  wedgetail: { hull: WEDGE, sec: tailSec },
  uptail: { hull: ROUND, sec: tailSec },
};

interface SheetOpts {
  nh?: number;
  nt?: number;
  /** Where the rows round it and along it must fall: at the edges of what is cut out. */
  cuts?: { h?: number[]; t?: number[] };
  /** Its own rows along it, to be dense where it narrows. */
  ts?: number[];
  /** m out along the skin's normal (less than 0: inside). */
  off?: number;
  /** Seen from inside. */
  inward?: boolean;
  /** Left out: a cell with its middle here. */
  skip?: (hi: number, t: number) => boolean;
}
const rows = (base: number[], extra: number[] = [], a: number, b: number) => {
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  const all = [...base, ...extra.filter((v) => v > lo && v < hi)].sort(
    (p, q) => p - q,
  );
  return all.filter((v, i) => !i || v - all[i - 1] > 1e-6);
};

/** One hull part's skin, by place round it (hi) and along it (t). */
export class Skin {
  readonly L: number;
  readonly hull: Hull;
  private readonly sec: Sec | undefined;
  constructor(readonly d: PartDef) {
    const f = FORMS[d.shape!];
    this.L = d.h;
    this.hull = f.hull;
    this.sec = f.sec?.(d);
  }
  get nh() {
    return this.hull.nh;
  }
  /** Its section changes along it: what lies on it has to follow. */
  get bends() {
    return !!this.sec;
  }
  /** A point of the skin, its own axes. s: the side, 1 or −1. */
  at(hi: number, s: number, t: number) {
    let q = this.hull.at(hi);
    if (this.sec) q = this.sec(clamp(t, 0, 1), q);
    return new THREE.Vector3(s * q[0], q[1], t * this.L);
  }
  /** The same, off m out along its normal. */
  out(hi: number, s: number, t: number, off: number) {
    const p = this.at(hi, s, t);
    if (!off) return p;
    const e = 0.01;
    const a = this.at(hi + e, s, t).sub(this.at(hi - e, s, t));
    const b = this.at(hi, s, t + e).sub(this.at(hi, s, t - e));
    const n = a.cross(b).normalize();
    const c = (this.at(0, s, t).y + this.at(this.nh, s, t).y) / 2;
    if (n.x * p.x + n.y * (p.y - c) < 0) n.negate();
    return p.addScaledVector(n, off);
  }
  /** A piece of the skin from h0 to h1 round it and t0 to t1 along it, in the part's axes: in pieces where the section breaks. */
  sheet(
    s: number,
    h0: number,
    h1: number,
    t0: number,
    t1: number,
    o: SheetOpts = {},
  ): Geo {
    const lo = Math.min(h0, h1);
    const hi = Math.max(h0, h1);
    const at = this.hull.s.edges.filter((e) => e > lo + 1e-6 && e < hi - 1e-6);
    if (!at.length) return this.piece(s, h0, h1, t0, t1, o);
    const ends = [lo, ...at, hi];
    return mergeGeometries(
      ends.slice(1).map((b, i) => {
        const a = ends[i];
        const nh =
          o.nh && Math.max(1, Math.round((o.nh * (b - a)) / (hi - lo)));
        return this.piece(s, a, b, t0, t1, { ...o, nh });
      }),
    );
  }
  private piece(
    s: number,
    h0: number,
    h1: number,
    t0: number,
    t1: number,
    o: SheetOpts,
  ): Geo {
    const nh = o.nh ?? Math.max(2, Math.ceil(Math.abs(h1 - h0) * 3));
    const nt =
      o.nt ?? Math.max(2, Math.ceil((t1 - t0) * this.L * (this.sec ? 7 : 1.2)));
    const hs = rows(span(h0, h1, nh), o.cuts?.h, h0, h1);
    const ts = rows(
      o.ts
        ? [t0, ...o.ts.filter((t) => t > t0 && t < t1), t1]
        : span(t0, t1, nt),
      o.cuts?.t,
      t0,
      t1,
    );
    const pos: number[] = [];
    const uv: number[] = [];
    const ix: number[] = [];
    for (const t of ts) {
      for (const hi of hs) {
        pos.push(...this.out(hi, s, t, o.off ?? 0).toArray());
        uv.push(this.hull.round(hi) / 1.2, (t * this.L) / 1.2);
      }
    }
    const w = hs.length;
    const back = s > 0 !== !!o.inward; // drawn the other way round, so it faces out (or in)
    for (let j = 0; j < ts.length - 1; j++) {
      for (let i = 0; i < w - 1; i++) {
        if (o.skip?.((hs[i] + hs[i + 1]) / 2, (ts[j] + ts[j + 1]) / 2))
          continue;
        const a = j * w + i;
        ix.push(
          ...(back
            ? [a, a + w, a + 1, a + 1, a + w, a + w + 1]
            : [a, a + 1, a + w, a + 1, a + w + 1, a + w]),
        );
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(ix);
    g.computeVertexNormals();
    return g.applyMatrix4(TO_PART);
  }
  /** Both sides. */
  both(h0: number, h1: number, t0: number, t1: number, o: SheetOpts = {}) {
    return [1, -1].map((s) => this.sheet(s, h0, h1, t0, t1, o));
  }
  /** Its end at t, filled: facing out of the part, or (inward) into it. */
  cap(t: number, inward = false, off = 0) {
    const pts: THREE.Vector2[] = [];
    const nh = this.nh;
    for (let i = 0; i < nh * 2; i++) {
      const p = this.at(i <= nh ? i : 2 * nh - i, i <= nh ? 1 : -1, t);
      pts.push(new THREE.Vector2(p.x, p.y));
    }
    const g: Geo = new THREE.ShapeGeometry(new THREE.Shape(pts), 24);
    if (t < 0.5 !== inward) g.rotateY(Math.PI); // (the section is the same both sides)
    return g.translate(0, 0, t * this.L + off).applyMatrix4(TO_PART);
  }
}

/** The hull's own surfaces: tiles, white and black, the grey of the nose cap and leading edges, the radiators, and the inside. */
let LOOK: Record<
  "white" | "black" | "grey" | "rad" | "liner",
  THREE.Material
> | null = null;
const tex = (draw: (g: CanvasRenderingContext2D) => void, w = 256, h = 256) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
};
export function looks() {
  if (LOOK) return LOOK;
  // grey seams on a white tile, which the colour multiplies
  const tile = tex((g) => {
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        const k = Math.sin(i * 12.9898 + j * 78.233) * 43758.5453;
        g.fillStyle = `rgba(0,0,0,${(k - Math.floor(k)) * 0.05})`;
        g.fillRect(i * 64, j * 64, 64, 64);
      }
    }
    g.fillStyle = "rgba(0,0,0,.16)";
    for (let x = 0; x < 256; x += 64) {
      g.fillRect(x, 0, 1.5, 256);
      g.fillRect(0, x, 256, 1.5);
    }
    g.fillStyle = "rgba(0,0,0,.32)";
    g.fillRect(0, 0, 256, 2.5);
    g.fillRect(0, 0, 2.5, 256);
  });
  const rad = tex(
    (g) => {
      g.fillStyle = "#dfe4ea";
      g.fillRect(0, 0, 64, 256);
      g.fillStyle = "#b5bcc6";
      for (let y = 0; y < 256; y += 16) g.fillRect(0, y, 64, 3);
    },
    64,
    256,
  );
  const std = (o: THREE.MeshStandardMaterialParameters, name: string) => {
    const m = new THREE.MeshStandardMaterial(o);
    m.name = name;
    return m;
  };
  return (LOOK = {
    white: mirrorsCrew(
      std(
        { map: tile, color: 0xe6e7e9, roughness: 0.48, metalness: 0.06 },
        "skin",
      ),
    ),
    black: std(
      { map: tile, color: 0x1d1f23, roughness: 0.8, metalness: 0.06 },
      "tiles",
    ),
    grey: std(
      { map: tile, color: 0x55585e, roughness: 0.6, metalness: 0.1 },
      "tiles",
    ),
    rad: std({ map: rad, roughness: 0.4, metalness: 0.3 }, "radiator"),
    liner: std({ color: 0x8d9096, roughness: 0.85, metalness: 0.2 }, "lining"),
  });
}
let GLASS: THREE.Material | null = null;

/** The skin round, top to belly, both sides: its white, its black under the chine, and the line along each side. */
function body(
  k: Skin,
  bag: Bag,
  m: Mats,
  o: { top?: boolean; to?: number; line?: number } & SheetOpts,
) {
  const L = looks();
  const { hinge, black, chine, line: band } = k.hull.s;
  const { top = true, to = 1, line = 1, ...rest } = o;
  // A pattern that is all in the color takes the white's place, and the line turns dark on it.
  const solid = !!patternOf(k.d)?.skin;
  const white = solid ? m.accent : L.white;
  if (top) bag.add(white, ...k.both(0, hinge, 0, to, rest));
  bag.add(white, ...k.both(hinge, black, 0, to, rest));
  bag.add(
    L.black,
    ...k.both(black, chine, 0, to, rest),
    ...k.both(chine, k.nh, 0, to, rest),
  );
  // (a mode's variant has lines of its own: hullPaint)
  if (!patternOf(k.d)?.flash)
    bag.add(
      solid ? m.second : m.accent,
      ...k
        .both(band[0], band[1], 0, line, {
          nh: 1,
          nt: rest.ts || k.bends ? undefined : 2,
          ts: rest.ts,
          off: 0.01,
        })
        .map(painted),
    );
}
/** A dark line round it at t. */
const seam = (k: Skin, t: number, w = 0.05 * k.hull.s.k) =>
  k.both(0, k.nh, t - w / k.L / 2, t + w / k.L / 2, {
    nt: 1,
    nh: k.nh * 2,
    off: 0.008,
  });
/** A round stack joint r m across on an end, x m out from the middle and y m up: a metal ring and a dark face inside the section. */
function joint(k: Skin, t: number, bag: Bag, m: Mats, r: number, x = 0, y = 0) {
  const z = t * k.L + (t < 0.5 ? -0.012 : 0.012);
  const face = new THREE.CircleGeometry(r * 0.973, 64);
  if (t < 0.5) face.rotateY(Math.PI);
  bag.add(
    m.dark,
    endFace(face.translate(x, y, z).applyMatrix4(TO_PART), "plate"),
  );
  bag.add(
    m.metal,
    new THREE.TorusGeometry(r * 0.989, 0.03 * k.hull.s.k, 8, 96)
      .translate(x, y, z)
      .applyMatrix4(TO_PART),
  );
}
/** Both ends shut, each with its stack joint. */
function ends(k: Skin, d: PartDef, bag: Bag, m: Mats) {
  bag.add(m.dark, ...seam(k, 0.004), ...seam(k, 0.996));
  for (const t of [0, 1]) {
    bag.add(m.cap, endFace(k.cap(t), "plate"));
    joint(k, t, bag, m, t ? d.rTop : d.rBot);
  }
}

/** Windows: holes in the skin, a dark frame round each and glass that only shows from outside, so that from inside one sees out. */
const inAny = (panes: Patch[]) => (hi: number, t: number) =>
  panes.some(([h0, h1, t0, t1]) => hi > h0 && hi < h1 && t > t0 && t < t1);
const cutsOf = (panes: Patch[]) => ({
  h: panes.flatMap((p) => [p[0], p[1]]),
  t: panes.flatMap((p) => [p[2], p[3]]),
});
function windows(k: Skin, bag: Bag, m: Mats, panes: Patch[]) {
  const f = 0.18; // round it, in its points
  const e = (0.102 * k.hull.s.k) / k.L;
  const fr = { nh: 2, nt: 2, off: 0.01 };
  for (const [h0, h1, t0, t1] of panes) {
    bag.add(
      m.dark,
      ...k.both(Math.max(0, h0 - f), h0, t0 - e, t1 + e, fr),
      ...k.both(h1, h1 + f, t0 - e, t1 + e, fr),
      ...k.both(h0, h1, t0 - e, t0, fr),
      ...k.both(h0, h1, t1, t1 + e, fr),
    );
    bag.add(
      (GLASS ??= tinted()),
      ...k.both(h0, h1, t0, t1, { nh: 4, nt: 4, off: 0.006 }),
    );
  }
}
/** A crew hatch on the left: a door in the skin, its edges and handle. */
function hatch(k: Skin, bag: Bag, m: Mats, [h0, h1, t0, t1]: Patch) {
  bag.add(
    m.cap,
    painted(k.sheet(-1, h0, h1, t0, t1, { nh: 4, nt: 4, off: 0.015 })),
  );
  const w = (0.0425 * k.hull.s.k) / k.L;
  for (const t of [t0, t1])
    bag.add(
      m.dark,
      painted(k.sheet(-1, h0, h1, t - w, t + w, { nh: 2, nt: 1, off: 0.02 })),
    );
  const mid = (h0 + h1) / 2;
  const tm = (t0 + t1) / 2;
  const dt = (0.17 * k.hull.s.k) / k.L;
  bag.add(
    m.accent,
    painted(
      k.sheet(-1, mid - 0.3, mid + 0.3, tm - dt, tm + dt, {
        nh: 1,
        nt: 1,
        off: 0.025,
      }),
    ),
  );
}
/** A floor y m up, from t0 to t1, w(t) m out each way. */
function floor(
  k: Skin,
  y: number,
  t0: number,
  t1: number,
  w: (t: number) => number,
): Geo {
  const pos: number[] = [];
  const ix: number[] = [];
  span(t0, t1, 24).forEach((t, j) => {
    pos.push(-w(t), y, t * k.L, w(t), y, t * k.L);
    if (j) {
      const a = 2 * j - 2;
      ix.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute(
    "uv",
    new THREE.Float32BufferAttribute(
      new Array((pos.length / 3) * 2).fill(0),
      2,
    ),
  );
  g.setIndex(ix);
  g.computeVertexNormals();
  return g.applyMatrix4(TO_PART);
}

// ---- Its paint -----------------------------------------------------------------------------------------------
/** A pattern's zones on a wall R wide from y0 to y1; livery: with a plane's lines and belly. */
export type HullLay = (
  R: number,
  y0: number,
  y1: number,
  livery: boolean,
) => Laid[];
/** How far up a nose its marks go: below its windows. */
const UNDER_PANES = 0.42;
/** What the paint goes round: windows, hatches, thrusters, a vent. */
function holesOf(d: PartDef, S: HullSpec): Patch[] {
  if (d.shape === "shuttlenose" || d.shape === "wedgenose")
    return [...S.panes, S.hatch, S.rcs, S.vent];
  if (d.shape === "wedgecabin") return [...S.cabin!.panes, S.cabin!.hatch];
  return [];
}
/**
 * A hull part's pattern: the zones of a round wall as wide as the section is round, laid on its skin from the top down to
 * the black (the light plane's tail all the way). A bay's top is its doors, each painted apart (o.s).
 */
export function hullPaint(
  d: PartDef,
  lay: HullLay,
  add: (mat: THREE.Material, g: Geo) => void,
  o: { s?: number; clip?: [number, number] } = {},
) {
  if (!patternOf(d)) return;
  const k = new Skin(d);
  const S = k.hull.s;
  const half = k.hull.round(k.nh);
  const R = half / Math.PI;
  const whole = d.shape === "uptail";
  const bay = d.shape === "shuttlebay" || d.shape === "wedgebay";
  const [h0, h1] = o.clip ?? [bay ? S.hinge : 0, whole ? k.nh : S.black];
  const nose = d.shape === "shuttlenose" || d.shape === "wedgenose";
  const end = nose ? UNDER_PANES : 1;
  const holes = holesOf(d, S);
  // How far from the top, in radians, is that place of the section; and the place so far from the top.
  const angle = (hi: number) => (k.hull.round(hi) / half) * Math.PI;
  const place = (a: number) => k.hull.atRound((a / Math.PI) * half);
  lay(R, 0.07, d.h * end - 0.07, whole).forEach(({ edges: e, mat }, layer) => {
    const off = 0.012 + layer * 2e-4;
    for (const s of o.s ? [o.s] : [1, -1])
      for (let turn = -2; turn <= 2; turn++) {
        // This side's angles as the zones count them: π at the top, up to it on the right and on from it on the left.
        const mid = Math.PI + turn * TURN;
        const t = (a: number) => mid - s * a;
        const ends = [t(angle(h0)), t(angle(h1))];
        const from = Math.max(e.a, Math.min(...ends));
        const to = Math.min(e.b, Math.max(...ends));
        if (to - from < 1e-4) continue;
        const cols = [
          from,
          to,
          ...e.bends,
          ...S.edges.map((x) => t(angle(x))),
          ...holes.flatMap(([a, b]) => [t(angle(a)), t(angle(b))]),
          ...span(from, to, Math.ceil((to - from) / 0.06)),
        ]
          .filter((v) => v >= from && v <= to)
          .sort((a, b) => a - b)
          .filter((v, i, all) => !i || v - all[i - 1] > 1e-5);
        for (let c = 1; c < cols.length; c++) {
          const [ta, tb] = [cols[c - 1], cols[c]];
          const [ha, hb] = [ta, tb].map((x) => place(Math.abs(x - mid)));
          const hm = (ha + hb) / 2;
          // What is left of the part's length between this column's holes.
          let bands: [number, number][] = [[0, d.h * end]];
          for (const [a, b, t0, t1] of holes)
            if (hm > a && hm < b)
              bands = bands.flatMap(([p, q]): [number, number][] => [
                [p, Math.min(q, t0 * d.h)],
                [Math.max(p, t1 * d.h), q],
              ]);
          for (const [p, q] of bands) {
            if (q - p < 0.01) continue;
            const at = [ta, tb].map((x) => [
              clamp(e.lo(x), p, q),
              clamp(e.hi(x), p, q),
            ]);
            const tall = Math.max(at[0][1] - at[0][0], at[1][1] - at[1][0]);
            if (tall < 1e-3) continue;
            const n = k.bends ? Math.ceil(tall * 5) : 1;
            const pos: number[] = [];
            const nor: number[] = [];
            const uv: number[] = [];
            const ix: number[] = [];
            for (let j = 0; j <= n; j++)
              [ha, hb].forEach((hi, i) => {
                const y = lerp(at[i][0], at[i][1], j / n);
                const v = y / d.h;
                pos.push(...k.out(hi, s, v, off).toArray());
                // (its normal from just inside the strip, so that a flat facet stays flat)
                const near = lerp(hi, hm, 0.02);
                nor.push(
                  ...k
                    .out(near, s, v, 1)
                    .sub(k.at(near, s, v))
                    .normalize()
                    .toArray(),
                );
                uv.push(k.hull.round(hi) / 1.2, y / 1.2);
              });
            // Right side and left are wound opposite ways: each faces out.
            const flip = s > 0 !== hb > ha;
            for (let j = 0; j < n; j++) {
              const a = j * 2;
              ix.push(
                ...(flip
                  ? [a, a + 1, a + 2, a + 1, a + 3, a + 2]
                  : [a, a + 2, a + 1, a + 1, a + 2, a + 3]),
              );
            }
            const g = new THREE.BufferGeometry();
            g.setAttribute(
              "position",
              new THREE.Float32BufferAttribute(pos, 3),
            );
            g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
            g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
            g.setIndex(ix);
            add(mat, painted(g).applyMatrix4(TO_PART));
          }
        }
      }
  });
}

// ---- The nose ------------------------------------------------------------------------------------------------
/** Rows along it, closer together toward its tip. */
const NOSE_TS = span(0, 1, 80).map((t) => 1 - (1 - t) ** 1.6);
/** Where the dark cap of the nose begins. */
const CAP = 0.955;

/** The flight deck: two seats side by side under the windscreen, with windows over and beside them, and a hatch on the left. */
function hullNose(d: PartDef, m: Mats, bag: Bag) {
  const k = new Skin(d);
  const S = k.hull.s;
  const L = looks();
  const o = { ts: NOSE_TS, cuts: cutsOf(S.panes), skip: inAny(S.panes) };
  body(k, bag, m, { ...o, to: CAP, line: 0.62 });
  bag.add(L.grey, ...k.both(0, k.nh, CAP, 1, { ts: NOSE_TS }));
  bag.add(m.dark, ...seam(k, 0.004));
  // Inside: the walls, with the same windows, a floor, the wall behind the seats and one where the nose grows too narrow.
  bag.add(
    L.liner,
    ...k.both(0, k.nh, 0.01, 0.92, { ...o, off: -0.04, inward: true }),
  );
  bag.add(L.liner, k.cap(0, true, 0.02), k.cap(0.92, true));
  bag.add(
    m.dark,
    floor(k, S.deck[0], 0.01, 0.85, (t) => S.deck[1] * noseX(t)),
  );
  bag.add(m.cap, endFace(k.cap(0), "plate"));
  joint(k, 0, bag, m, d.rBot);
  windows(k, bag, m, S.panes);
  // Thrusters by the nose, a vent, and the crew hatch.
  const [r0, r1, rt0, rt1] = S.rcs;
  bag.add(m.dark, ...k.both(r0, r1, rt0, rt1, { nh: 4, nt: 3, off: 0.01 }));
  const step = (r1 - r0 - 0.7) / 2.6;
  const tl = rt1 - rt0;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 2; j++) {
      const h = r0 + 0.4 + i * step;
      const t = rt0 + tl * (0.1875 + j * 0.4375);
      bag.add(
        L.black,
        ...k
          .both(h, h + 0.6 * step, t, t + tl * 0.3125, {
            nh: 1,
            nt: 1,
            off: 0.02,
          })
          .map(painted),
      );
    }
  const [v0, v1, vt0, vt1] = S.vent;
  bag.add(m.dark, ...k.both(v0, v1, vt0, vt1, { nh: 2, nt: 2, off: 0.01 }));
  hatch(k, bag, m, S.hatch);
}

// ---- A crew cabin ------------------------------------------------------------------------------------------------
/** Four seats in two rows, a row of windows down each side and a hatch on the left. */
function hullCabin(d: PartDef, m: Mats, bag: Bag) {
  const k = new Skin(d);
  const S = k.hull.s;
  const C = S.cabin!;
  const L = looks();
  const o = { cuts: cutsOf(C.panes), skip: inAny(C.panes) };
  body(k, bag, m, o);
  ends(k, d, bag, m);
  bag.add(
    L.liner,
    ...k.both(0, k.nh, 0.005, 0.995, { ...o, off: -0.04, inward: true }),
    k.cap(0.005, true),
    k.cap(0.995, true),
  );
  const [y, w] = S.deck;
  bag.add(
    m.dark,
    floor(k, y, 0.005, 0.995, () => w),
  );
  windows(k, bag, m, C.panes);
  hatch(k, bag, m, C.hatch);
  // The seats, facing ahead, each beside a window.
  const x = 0.55;
  for (const t of [0.3, 0.68])
    for (const s of [1, -1]) {
      const z = t * k.L;
      bag.add(
        m.dark,
        new THREE.BoxGeometry(0.5, 0.12, 0.5)
          .translate(s * x, y + 0.4, z)
          .applyMatrix4(TO_PART),
        new THREE.BoxGeometry(0.5, 0.75, 0.1)
          .translate(s * x, y + 0.8, z - 0.28)
          .applyMatrix4(TO_PART),
      );
    }
}

// ---- A plain section: a tank, or the probe core --------------------------------------------------------------------
function hullBody(d: PartDef, m: Mats, bag: Bag) {
  const k = new Skin(d);
  const L = looks();
  body(k, bag, m, {});
  ends(k, d, bag, m);
  // a seam where each 1.8 m (on the small hull) of it ends
  const n = Math.max(1, Math.round(d.h / (3 * k.hull.s.k)));
  for (let i = 1; i < n; i++) bag.add(m.dark, ...seam(k, i / n));
  if (d.kind !== "pod") return;
  // A probe core: an access panel on top, and the dark window of its star sensor.
  bag.add(
    m.cap,
    ...k.both(0, 3, 0.2, 0.8, { nh: 3, nt: 2, off: 0.012 }).map(painted),
  );
  bag.add(
    L.black,
    painted(k.sheet(1, 0.4, 1.4, 0.35, 0.65, { nh: 2, nt: 2, off: 0.02 })),
  );
}

// ---- The cargo bay -----------------------------------------------------------------------------------------
function hullBay(d: PartDef, m: Mats, bag: Bag) {
  const k = new Skin(d);
  const S = k.hull.s;
  const L = looks();
  body(k, bag, m, { top: false });
  bag.add(
    m.dark,
    ...k.both(S.hinge - 0.05, S.hinge + 0.05, 0, 1, { nh: 1, off: 0.01 }),
  );
  // Inside, seen with its doors open: the lining, a sill along each side and the frames across.
  bag.add(
    L.liner,
    ...k.both(S.hinge, k.nh, 0, 1, { off: -0.1 * S.k, inward: true }),
    k.cap(0.002, true),
    k.cap(0.998, true),
  );
  const n = Math.max(2, Math.round(d.h / S.k));
  for (let i = 1; i < n; i++)
    bag.add(
      m.metal,
      ...k.both(S.hinge + 0.6, k.nh, i / n - 0.005, i / n + 0.005, {
        nt: 1,
        off: -0.12 * S.k,
        inward: true,
      }),
    );
  for (const s of [1, -1]) {
    const [x, y] = k.hull.at(S.hinge + 0.6);
    bag.add(
      m.metal,
      new THREE.BoxGeometry(0.16 * S.k, 0.22 * S.k, d.h)
        .translate(s * (x - 0.16 * S.k), y, d.h / 2)
        .applyMatrix4(TO_PART),
    );
  }
  ends(k, d, bag, m);
}
/** How far the doors swing open, radians: over and down past the sills. */
const SWING = 2.55;
/** The bay's two doors, hinged at its shoulders, with the radiators inside them: apart from the rest, as they move (its deploy module). */
function bayDoors(g: THREE.Group, d: PartDef, m: Mats, lay: HullLay) {
  const k = new Skin(d);
  const S = k.hull.s;
  const L = looks();
  const [hx, hy] = k.hull.at(S.hinge);
  const panels = Math.max(2, Math.round(d.h / (2.25 * S.k)));
  const ribs = Math.max(4, Math.round((d.h / 0.75) * S.k));
  const doors = [1, -1].map((s) => {
    const bag = new Map<THREE.Material, Geo[]>();
    const add = (mat: THREE.Material, ...geo: Geo[]) =>
      bag.set(mat, [...(bag.get(mat) ?? []), ...geo]);
    add(patternOf(d)?.skin ? m.accent : L.white, k.sheet(s, 0, S.hinge, 0, 1));
    hullPaint(d, lay, add, { s, clip: [0, S.hinge] });
    add(
      L.rad,
      k.sheet(s, 0, S.hinge, 0.01, 0.99, {
        nt: 4,
        off: -0.07 * S.k,
        inward: true,
      }),
    );
    const line = { nt: 1, off: 0.01 };
    for (let i = 1; i < panels; i++)
      add(
        m.dark,
        k.sheet(s, 0, S.hinge, i / panels - 0.003, i / panels + 0.003, line),
      );
    add(m.dark, k.sheet(s, 0, 0.07, 0, 1, { nh: 1, off: 0.01 }));
    for (let i = 0; i < ribs; i++)
      add(
        m.dark,
        k.sheet(
          s,
          0.4,
          0.75,
          (i + 0.5) / ribs - 0.006,
          (i + 0.5) / ribs + 0.006,
          { nh: 1, nt: 1, off: 0.01 },
        ),
      );
    // It turns about the hinge line, along the bay.
    const hinge = new THREE.Group();
    hinge.position.set(s * hx, 0, -hy);
    for (const [mat, geos] of bag) {
      const geo = mergeGeometries(geos);
      paintOf(geos, geo);
      geo.translate(-s * hx, 0, hy);
      const o = new THREE.Mesh(geo, mat);
      o.castShadow = o.receiveShadow = true;
      hinge.add(o);
    }
    g.add(hinge);
    return { hinge, s };
  });
  setPoser(g, {
    deploy: (at) =>
      doors.forEach(({ hinge, s }) => (hinge.rotation.y = -s * SWING * at)),
  });
}
// ---- The adapters ------------------------------------------------------------------------------------------------
/** From the hull to a round joint, as wide as its bottom (rBot): the cargo plane's with a body flap under it. */
function hullAdapter(d: PartDef, m: Mats, bag: Bag) {
  const k = new Skin(d);
  body(k, bag, m, {});
  bag.add(m.dark, ...seam(k, 0.996));
  bag.add(m.cap, endFace(k.cap(1), "plate"), endFace(k.cap(0), "plate"));
  joint(k, 1, bag, m, d.rTop);
  joint(k, 0, bag, m, d.rBot);
  if (k.hull.s.flap) bodyFlap(bag);
}
/** Under the cargo plane's end: it trims the plane and shades the engines. */
function bodyFlap(bag: Bag) {
  const L = looks();
  const flap = (h: number, y: number) =>
    new THREE.BoxGeometry(3.6, h, 1.7)
      .translate(0, y, -0.75)
      .applyMatrix4(TO_PART);
  bag.add(L.black, flap(0.22, -1.66));
  bag.add(L.grey, flap(0.05, -1.53));
}
/** A short piece of hull with two round joints side by side at its bottom (its points bottom1 and bottom2). */
function hullTwin(d: PartDef, m: Mats, bag: Bag) {
  const k = new Skin(d);
  body(k, bag, m, {});
  bag.add(m.dark, ...seam(k, 0.004), ...seam(k, 0.996));
  bag.add(m.cap, endFace(k.cap(1), "plate"), endFace(k.cap(0), "plate"));
  joint(k, 1, bag, m, d.rTop);
  for (const p of Object.values(d.nodes ?? {}))
    joint(k, 0, bag, m, p.size, p.at[0]);
}

// ---- Tails ---------------------------------------------------------------------------------------------------
/** A short piece of hull with a flat back of tiles, a joint for each engine and the body flap under them. */
function hullMount(d: PartDef, m: Mats, bag: Bag) {
  const k = new Skin(d);
  body(k, bag, m, {});
  bag.add(m.dark, ...seam(k, 0.004), ...seam(k, 0.996));
  bag.add(m.cap, endFace(k.cap(1), "plate"));
  bag.add(looks().black, k.cap(0));
  joint(k, 1, bag, m, d.rTop);
  // (the one in the middle isn't marked: it lies across the rest)
  for (const { at, size } of Object.values(d.nodes ?? {}))
    if (at[0] || at[2]) joint(k, 0, bag, m, size, at[0], -at[2]);
  bodyFlap(bag);
}
/** From one hull to the other. */
function hullStep(d: PartDef, m: Mats, bag: Bag) {
  const k = new Skin(d);
  body(k, bag, m, {});
  ends(k, d, bag, m);
}
/** The hull drawn in to its end: round, with an exhaust in it, or a flat edge. */
function hullTail(d: PartDef, m: Mats, bag: Bag) {
  const k = new Skin(d);
  const L = looks();
  const round = d.shape === "uptail";
  if (round) {
    // (in the light plane's own white, its plates as big as on its other parts)
    for (const g of k.both(0, k.nh, 0, 1)) {
      const uv = g.getAttribute("uv") as THREE.BufferAttribute;
      for (let i = 0; i < uv.count; i++)
        uv.setXY(i, (uv.getX(i) * 1.2) / 2, (uv.getY(i) * 1.2) / 3.8);
      bag.add(patternOf(d)?.skin ? m.accent : m.white, g);
    }
    if (!patternOf(d))
      bag.add(
        m.accent,
        ...k.both(...k.hull.s.line, 0, 1, { nh: 1, off: 0.01 }),
      );
  } else body(k, bag, m, { line: 0.97 });
  bag.add(m.dark, ...seam(k, 0.996));
  bag.add(m.cap, endFace(k.cap(1), "plate"));
  bag.add(round ? m.white : L.grey, k.cap(0));
  joint(k, 1, bag, m, d.rTop);
  if (d.shape === "wedgetail") return;
  const top = k.at(0, 1, 0).y;
  const mid = (top + k.at(k.nh, 1, 0).y) / 2;
  joint(k, 0, bag, m, (top - mid) * 0.6, 0, mid);
}
/** The part of the belly that is the ramp, in the section's points. */
const RAMP_FROM = 21;
/** A hold whose belly rises to its end, open where the ramp is (rampDoor). */
function hullRamp(d: PartDef, m: Mats, bag: Bag) {
  const k = new Skin(d);
  const L = looks();
  const hole = {
    cuts: { h: [RAMP_FROM], t: [RAMP.hinge] },
    skip: (hi: number, t: number) => hi > RAMP_FROM && t < RAMP.hinge,
  };
  body(k, bag, m, hole);
  bag.add(
    L.liner,
    ...k.both(0, k.nh, 0.01, 0.995, { ...hole, off: -0.1, inward: true }),
    k.cap(0.01, true),
    k.cap(0.995, true),
  );
  const n = Math.round(d.h);
  for (let i = 1; i < n; i++)
    bag.add(
      m.metal,
      ...k.both(0, RAMP_FROM, i / n - 0.006, i / n + 0.006, {
        nt: 1,
        off: -0.12,
        inward: true,
      }),
    );
  bag.add(m.dark, ...seam(k, 0.004), ...seam(k, 0.996));
  bag.add(m.cap, endFace(k.cap(1), "plate"));
  bag.add(L.white, k.cap(0));
  joint(k, 1, bag, m, d.rTop);
}
/** How far the ramp swings down, radians: past level, to the ground. */
const LOWER = 0.72;
/** The ramp, hinged across the belly: apart from the rest, as it moves (its deploy module). */
function rampDoor(g: THREE.Group, d: PartDef, m: Mats) {
  const k = new Skin(d);
  const L = looks();
  const hinge = new THREE.Group();
  const y = RAMP.hinge * d.h;
  hinge.position.set(0, y, -RAMP.belly);
  const add = (mat: THREE.Material, geos: Geo[]) => {
    const o = new THREE.Mesh(
      mergeGeometries(geos).translate(0, -y, RAMP.belly),
      mat,
    );
    o.castShadow = o.receiveShadow = true;
    hinge.add(o);
  };
  const to = RAMP.hinge - 0.002;
  add(L.black, k.both(RAMP_FROM, k.nh, 0.002, to));
  add(L.rad, k.both(RAMP_FROM, k.nh, 0.002, to, { off: -0.12, inward: true }));
  // treads across it, and a bright edge at its end
  add(
    m.metal,
    span(0.08, 0.56, 7).flatMap((t) =>
      k.both(RAMP_FROM + 0.1, k.nh, t - 0.004, t + 0.004, {
        nt: 1,
        off: -0.15,
        inward: true,
      }),
    ),
  );
  add(m.accent, [
    ...k.both(RAMP_FROM, k.nh, 0.002, 0.02, {
      nt: 1,
      off: -0.13,
      inward: true,
    }),
  ]);
  g.add(hinge);
  setPoser(g, { deploy: (at) => (hinge.rotation.x = -LOWER * at) });
}

/** The shapes of the hull families, by name. */
export const HULL_SHAPES = {
  shuttlenose: hullNose,
  shuttlebay: hullBay,
  shuttleadapter: hullAdapter,
  wedgenose: hullNose,
  wedgecabin: hullCabin,
  wedgebody: hullBody,
  wedgebay: hullBay,
  wedgeadapter: hullAdapter,
  wedgetwin: hullTwin,
  shuttlemount: hullMount,
  shuttleramp: hullRamp,
  shuttletail: hullTail,
  shuttlestep: hullStep,
  wedgetail: hullTail,
  uptail: hullTail,
};
/** What moves on a hull part, apart from the rest: a bay's doors, a ramp. */
export function hullMoves(g: THREE.Group, d: PartDef, m: Mats, lay: HullLay) {
  if (d.shape === "shuttlebay" || d.shape === "wedgebay")
    bayDoors(g, d, m, lay);
  if (d.shape === "shuttleramp") rampDoor(g, d, m);
}
