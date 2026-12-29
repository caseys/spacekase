import * as THREE from "three/webgpu";
import { isOnline } from "../plugins/choices";
import {
  attribute,
  float,
  floor,
  fract,
  fwidth,
  hash,
  length,
  mix,
  positionLocal,
  positionView,
  smoothstep,
  step,
  texture,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import {
  mergeGeometries,
  toCreasedNormals,
} from "three/addons/utils/BufferGeometryUtils.js";
import {
  RUNWAYS,
  type PadKind,
  type Runway,
  type RunwayKind,
} from "../terrain/ground";
import {
  Kit,
  LAMP,
  NIGHT,
  bank,
  isCoarse,
  post,
  turned,
  wheels,
  type Lamp,
  type Model,
  type Way,
} from "./buildings";
import type { Winch } from "../terrain/winch";
import { paved, pixelSize } from "./groundNoise";
import { SNOW, SNOW_COLOR } from "./snowfall";
import { shackAt, type Light, type Outfit } from "./runway";
/** Where the winch stands, in its runway's own axes. */
export type Truck = Pick<Winch, "x" | "z" | "way">;

/**
 * How a base begins, where bases are earned: the camp and the field station, with their pads, their strips and the tracks
 * between. (buildings.ts and this file use each other, so nothing of it may be used here before it is called.)
 */
type P3 = [number, number, number];
const CREAM = 0xe8dfc6;
const ORANGE = 0xd9702a;
const WHITE = 0xe9e9e4;
const DARK = 0x2c3136;
const STEEL = 0x7b8288;
const WOOD = 0x8a6a48;
const OLD = 0x6f6353;
const RED = 0xb23a2e;
const GLASS = 0x3d6680;
const RUBBER = 0x1b1c1e;
const YELLOW = 0xe0b021;
const PINK = 0xee6f9a;
const CONCRETE = 0xa5a29a;
const GOLD = 0xc9973a;
const WATER = 0x2a8fb5;
const TIN = 0xb4b8b6;
const RUST = 0x8a4a2c;
const DIM = { rough: 0.15, metal: 0.1 };
const METAL = { rough: 0.45, metal: 0.55 };
const TRIM = { tint: 1, rough: 0.6 };
const CLOTH = { rough: 1 };

// ---- Bare ground, gravel and mown grass ---------------------------------------------------------------------
/** What lane's z stands for in the material of tracks and strips. */
export const DIRT = 0;
export const GRAVEL = 1;
export const MOWN = 2;
/** The lamps along a plain strip: m from one to the next (its corners have theirs besides), how far off its surface they stand; and the pool of light each throws: m across half of it, and how bright. */
const EDGE = {
  gravel: { gap: 50, off: 1.9, wide: 5, bright: 1.1 },
  grass: { gap: 80, off: 1.9, wide: 5, bright: 1.6 },
};
/** Red beacons on both sides of the way in to a plain strip: how far out from its threshold, m (inside what keepClear holds free). */
const BEACONS = [30, 50, 70];
const soils = new Map<string, THREE.MeshStandardNodeMaterial>();
/**
 * Trodden ground that frays out at its edges. lane: m in from its edge, m across from its middle, and what it is.
 * green: where grass grows; elsewhere all of it is dust and stones.
 * verge: the edge of a runway instead. lane: how solid it is (0..1 frays), m out from the runway's surface, and whose
 * (VERGE). Its fraying calms down from far off, and snow lies on it.
 * strip: the plain strip it is of, or the verge of, whose lamps light it at night.
 * solid: for what lies too far in to fray: nothing is cut out of it, so it hides what is behind it cheaply.
 */
export function soil(
  green: boolean,
  verge = false,
  strip?: RunwayKind,
  solid = false,
): THREE.MeshStandardNodeMaterial {
  const { half, tar, plain } = strip ? RUNWAYS[strip] : ({} as Partial<Runway>);
  const key = `${green} ${verge} ${plain ? strip : ""} ${solid}`;
  const had = soils.get(key);
  if (had) return had;
  const m = new THREE.MeshStandardNodeMaterial();
  const l = attribute("lane", "vec3") as any;
  const p = positionLocal.xz as any;
  const glow = attribute("glow", "float") as any;
  soils.set(key, m);
  // m of ground to a pixel, for the noise. (px, further down, is wider at a slant.)
  const size = pixelSize().toVar();
  const near = smoothstep(140, 20, positionView.z.negate()) as any;
  const noise = (k: number, o: number, weight?: any) =>
    paved(vec3(p.x.mul(k), p.y.mul(k), o), size.mul(k), weight);
  const wide = noise(0.07, 3);
  const mid = noise(0.7, 5);
  const fine = noise(5, 8, near);
  const grit = noise(17, 2, near);
  const dirt = mix(
    vec3(0.115, 0.082, 0.05),
    vec3(0.2, 0.155, 0.105),
    wide.mul(0.6).add(mid.mul(0.5)).add(0.5).clamp(0, 1),
  ) as any;
  const stones = mix(
    vec3(0.17, 0.16, 0.145),
    vec3(0.3, 0.285, 0.26),
    mid.mul(0.5).add(grit.mul(0.7)).add(wide.mul(0.3)).add(0.5).clamp(0, 1),
  ) as any;
  // Wheels keep to two ruts, and something always grows between them.
  const rut = smoothstep(0.55, 0.15, l.y.abs().sub(0.85).abs()) as any;
  const lanes = hash(floor(l.y.div(2.4)).add(50)) as any;
  const stripe = step(0.5, fract(l.y.div(4.8))) as any;
  const mown = mix(
    vec3(0.07, 0.108, 0.022),
    vec3(0.15, 0.196, 0.05),
    stripe.mul(0.7).add(lanes.mul(0.15)).add(mid.mul(0.22)).clamp(0, 1),
  ) as any;
  const worn = smoothstep(
    0.1,
    0.75,
    wide
      .mul(0.9)
      .add(mid.mul(0.45))
      .add(float(0.42).sub(l.y.abs().mul(0.085))),
  ) as any;
  const isDirt = step(l.z, 0.5) as any;
  const isMown = step(1.5, l.z) as any;
  let c = mix(stones, dirt.mul(rut.mul(-0.22).add(1)), isDirt) as any;
  c = mix(c, green ? mix(mown, dirt, worn.mul(0.55)) : dirt, isMown);
  if (!green) {
    c = vec3(0.23, 0.22, 0.205).mul(
      c
        .dot(vec3(2.2, 2.2, 2.2))
        .mul(0.35)
        .add(0.72),
    );
  }
  // How much ground a pixel takes in, m.
  const px = length(fwidth(p)) as any;
  if (verge) {
    // m out from the surface, its border wandering.
    const out = l.y;
    const ragged = out.add(mid.mul(1.4)).add(fine.mul(0.5));
    const earth = (lo: number, hi: number, more: any) =>
      smoothstep(lo, hi, wide.mul(0.5).add(mid.mul(0.6)).add(more)) as any;
    const pale = mix(
      vec3(0.085, 0.115, 0.03),
      vec3(0.2, 0.19, 0.075),
      mid.mul(0.6).add(fine.mul(0.5)).add(wide.mul(0.4)).add(0.45).clamp(0, 1),
    ) as any;
    // Beside grass, grass gone long and pale, worn to the earth here and there.
    const rough = mix(
      green ? pale : dirt.mul(1.25),
      dirt,
      earth(0.05, 0.4, float(0.45).sub(out.abs().mul(0.3))),
    ) as any;
    // Beside gravel, trodden earth strewn with what has spilled off it, fewer stones the further out.
    const strewn = smoothstep(
      0.0,
      0.35,
      mid
        .mul(0.6)
        .add(fine.mul(0.9))
        .add(grit.mul(0.6))
        .sub(out.mul(0.13))
        .add(0.12),
    ) as any;
    const spill = mix(dirt.mul(0.9), stones, strewn) as any;
    // Beside the short runway, a graded band of darker gravel and earth, and bare earth past it.
    const graded = mix(
      mix(stones.mul(0.7), dirt, earth(-0.2, 0.4, float(-0.1))),
      dirt.mul(0.85),
      smoothstep(4.2, 4.8, ragged),
    ) as any;
    // Beside the long one, a mown band (bare worlds: raked dust) behind a concrete edge.
    const rows = mix(
      step(0.5, fract(out.div(2.6))),
      float(0.5),
      smoothstep(0.6, 2, px),
    ) as any;
    const mownBand = green
      ? mix(
          vec3(0.075, 0.125, 0.024),
          vec3(0.135, 0.195, 0.048),
          rows.mul(0.75).add(mid.mul(0.2)).add(0.1).clamp(0, 1),
        )
      : dirt.mul(rows.mul(0.45).add(0.85));
    const neat = mix(
      mownBand,
      green ? pale : dirt,
      smoothstep(6.6, 7.8, ragged),
    ) as any;
    const pixel = fwidth(out).max(0.02);
    const kerb = float(0.7)
      .sub(out)
      .div(pixel)
      .add(0.5)
      .clamp(0, 1)
      .mul(float(0.7).div(pixel).min(1)) as any;
    const joint = step(0.02, fract(p.x.add(p.y).div(3))).max(
      smoothstep(0.02, 0.1, px),
    ) as any;
    const concrete = vec3(0.5, 0.49, 0.45).mul(
      joint.mul(0.45).add(0.55).add(mid.mul(0.1)),
    );
    c = mix(rough, spill, step(0.5, l.z));
    c = mix(c, graded, step(1.5, l.z));
    c = mix(c, neat, step(2.5, l.z));
    // Where water runs off a surface the earth is dark: it sets the two apart.
    c = c.mul(
      float(1).sub(smoothstep(1.1, 0.2, out.abs().add(mid.mul(0.3))).mul(0.3)),
    );
    if (!green)
      c = vec3(0.23, 0.22, 0.205).mul(
        c
          .dot(vec3(2.2, 2.2, 2.2))
          .mul(0.35)
          .add(0.72),
      );
    c = mix(c, concrete, kerb.mul(step(2.5, l.z)));
  }
  c = c.mul(fine.mul(0.28).add(grit.mul(0.14)).add(1));
  if (verge)
    c = mix(
      c,
      SNOW_COLOR.mul(0.85),
      smoothstep(-0.3, 0.3, wide.add(mid.mul(0.5)).add(SNOW).sub(0.6)).mul(
        smoothstep(0, 0.2, SNOW),
      ),
    );
  m.colorNode = c;
  m.roughnessNode = float(0.97);
  m.metalnessNode = float(0);
  let lit = glow;
  if (half && tar && plain) {
    // The pools of its lamps: of the nearest along the edge, and of the corner's.
    const { gap, off, wide: w, bright } = EDGE[plain.of];
    const side = p.y.abs().sub(tar[1]);
    const n = p.x.div(gap).add(0.5).floor();
    // (None where the track comes in.)
    const none = step(n.abs(), 0.5).mul(step(0, p.y)).mul(1e3);
    const along = p.x
      .sub(n.mul(gap))
      .abs()
      .add(none)
      .min(p.x.abs().sub(half).abs());
    const d = length(vec2(along, side.sub(off))) as any;
    lit = float(bright)
      .div(d.div(w).pow(2).add(1).pow(1.5))
      .mul(smoothstep(4.4, off, side)); // gone where the verge ends
  }
  m.emissiveNode = c.mul(uniform(LAMP)).mul(lit).mul(NIGHT);
  if (solid) return m;
  // (A verge breaks up into clumps and single stones.)
  const fray = mid
    .mul(0.5)
    .add(fine.mul(0.35))
    .add(verge ? grit.mul(0.25) : float(0));
  m.opacityNode = step(
    0,
    l.x.add(verge ? fray.mul(smoothstep(2.5, 0.7, px)) : fray).sub(0.45),
  );
  m.alphaTest = 0.5;
  return m;
}
/** m in from its edge past which the fraying never reaches. */
export const SOLID_IN = 1.6;
/** The two soils of a mesh of it, in the order of solidFirst's groups. */
export const soils2 = (green: boolean, strip?: RunwayKind) => [
  soil(green, false, strip, true),
  soil(green, false, strip),
];
/** Its triangles in two groups: first those wholly further in than SOLID_IN, then those along the edge. */
export function solidFirst(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const lane = g.attributes.lane;
  const index = g.index;
  const inner: number[] = [];
  const edge: number[] = [];
  const n = index ? index.count : lane.count;
  for (let i = 0; i < n; i += 3) {
    const t = [i, i + 1, i + 2].map((j) => (index ? index.getX(j) : j));
    // (A hair short of it: the floats of a corner that stands just there.)
    (t.every((v) => lane.getX(v) > SOLID_IN - 0.01) ? inner : edge).push(...t);
  }
  g.setIndex([...inner, ...edge]);
  g.clearGroups();
  if (inner.length) g.addGroup(0, inner.length, 0);
  if (edge.length) g.addGroup(inner.length, edge.length, 1);
  return g;
}
/** A round or oblong patch of it, half hx × hz. */
function patch(hx: number, hz: number, kind: number): THREE.BufferGeometry {
  const pos: number[] = [];
  const lane: number[] = [];
  const idx: number[] = [];
  // (One ring where the fraying ends, so all inside it is solid.)
  const rings = [0, 0.25, 0.5, 0.75, 1 - SOLID_IN / Math.min(hx, hz), 1];
  const N = 40;
  for (let r = 0; r < rings.length; r++) {
    for (let i = 0; i <= N; i++) {
      const t = (i / N) * 2 * Math.PI;
      const k = rings[r];
      const c = Math.cos(t);
      const s = Math.sin(t);
      const sq = (v: number) => Math.sign(v) * Math.abs(v) ** 0.6;
      pos.push(sq(c) * hx * k, 0, sq(s) * hz * k);
      lane.push((1 - k) * Math.min(hx, hz), 9, kind);
      if (r && i) {
        const a = r * (N + 1) + i;
        const b = a - N - 1;
        idx.push(b - 1, a, a - 1, b - 1, b, a);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("lane", new THREE.Float32BufferAttribute(lane, 3));
  g.setIndex(idx);
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}
/** The surface of a plain strip, sloping into the ground at its edges. plain: for who is far off. */
export function plainStrip(
  kind: RunwayKind,
  far = false,
): THREE.BufferGeometry {
  const {
    tar: [L, W],
    plain,
  } = RUNWAYS[kind] as Runway & { plain: NonNullable<Runway["plain"]> };
  const y = plain.thick;
  const of = plain.of === "grass" ? MOWN : GRAVEL;
  const pos: number[] = [];
  const lane: number[] = [];
  const idx: number[] = [];
  const across = [-W - 1.6, -W, 0, W, W + 1.6];
  const n = far ? 24 : Math.round(L / 4);
  for (let i = 0; i <= n; i++) {
    const x = -L + (2 * L * i) / n;
    across.forEach((z, k) => {
      pos.push(x, k % 4 ? y : -0.05, z);
      lane.push(Math.min(W + 1.6 - Math.abs(z), L - Math.abs(x)), z, of);
    });
    if (i) {
      for (let k = 0; k < 4; k++) {
        const q = (i - 1) * 5 + k;
        idx.push(q, q + 1, q + 5, q + 1, q + 6, q + 5);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("lane", new THREE.Float32BufferAttribute(lane, 3));
  g.setIndex(idx);
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  flat.setAttribute(
    "glow",
    new THREE.BufferAttribute(
      new Float32Array(flat.attributes.position.count),
      1,
    ),
  );
  return solidFirst(flat);
}

// ---- Painted boards ---------------------------------------------------------------------------------------------
const SAYS: [text: string[], back: string, ink: string][] = [
  [["SPACE", "CENTER"], "#e8dcc0", "#b5431f"],
  [["SPLASHDOWN", "ZONE"], "#2a7fa8", "#fff6da"],
  [["DOCKING", "BAY 1"], "#d9cba8", "#2c3136"],
  [["FIELD", "STATION"], "#e9e9e4", "#1f4f7a"],
  [["CAFÉ", "APOGEE"], "#3a2c22", "#ffd68a"],
  [["USS MAYBE"], "#f2f0e8", "#1f3f66"],
  [["COWS HAVE", "RIGHT OF WAY"], "#f0c33a", "#1b1c1e"],
  [["DAYS SINCE", "LAST BANG: 0"], "#f4f4f0", "#b3140f"],
];
const SIGN = {
  center: 0,
  pool: 1,
  loo: 2,
  field: 3,
  cafe: 4,
  boat: 5,
  cows: 6,
  days: 7,
};
let painted: THREE.MeshStandardNodeMaterial | null = null;
export function paint() {
  if (painted) return painted;
  const c = document.createElement("canvas");
  const g = c.getContext("2d")!;
  const W = 512;
  const H = 256;
  c.width = 2 * W;
  c.height = 4 * H;
  SAYS.forEach(([text, back, ink], i) => {
    const x = (i % 2) * W;
    const y = Math.floor(i / 2) * H;
    const size = text.length > 1 ? 92 : 120;
    g.save();
    g.beginPath();
    g.rect(x, y, W, H);
    g.clip();
    g.fillStyle = back;
    g.fillRect(x, y, W, H);
    // Planks, and a brush that ran dry here and there.
    g.globalAlpha = 0.16;
    g.fillStyle = "#000";
    for (let k = 1; k < 4; k++) g.fillRect(x, y + (k * H) / 4 - 2, W, 3);
    g.globalAlpha = 1;
    g.fillStyle = ink;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.font = `bold ${size}px "Marker Felt", "Comic Sans MS", "Chalkboard SE", sans-serif`;
    text.forEach((t, k) => {
      const w = Math.min(1, (W - 50) / g.measureText(t).width);
      const cy = y + H / 2 + (k - (text.length - 1) / 2) * 104;
      let at = x + W / 2 - (g.measureText(t).width * w) / 2;
      [...t].forEach((ch, n) => {
        const cw = g.measureText(ch).width * w;
        g.save();
        g.translate(at + cw / 2, cy + Math.sin(n * 2.3 + i) * 5);
        g.rotate(Math.sin(n * 1.7 + i * 2) * 0.05);
        g.scale(w, 1);
        g.fillText(ch, 0, 0);
        g.restore();
        at += cw;
      });
    });
    g.restore();
  });
  const map = new THREE.CanvasTexture(c);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  painted = new THREE.MeshStandardNodeMaterial({ roughness: 0.85 });
  const ink = texture(map) as any;
  painted.colorNode = ink.rgb;
  painted.emissiveNode = ink.rgb.mul(NIGHT).mul(0.18);
  return painted;
}
/** A board w wide, its middle at x, y, z, facing +z turned by ry: its wood into k, its face into faces. */
function board(
  k: Kit,
  faces: THREE.BufferGeometry[],
  cell: number,
  w: number,
  x: number,
  y: number,
  z: number,
  ry = 0,
  h = w / 2,
) {
  const q = new THREE.PlaneGeometry(w, h);
  const uv = q.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(
      i,
      ((cell % 2) + uv.getX(i)) / 2,
      (3 - Math.floor(cell / 2) + uv.getY(i)) / 4,
    );
  }
  faces.push(q.translate(0, 0, 0.045).rotateY(ry).translate(x, y, z));
  k.add(
    new THREE.BoxGeometry(w + 0.06, h + 0.06, 0.07)
      .rotateY(ry)
      .translate(x, y, z),
    OLD,
    CLOTH,
  );
}

// ---- What things are made of --------------------------------------------------------------------------------
/** Everything f puts into k goes to x, y, z, turned by ry. */
function put(
  k: Kit,
  x: number,
  y: number,
  z: number,
  ry: number,
  f: () => void,
) {
  const was = k.place;
  k.place = new THREE.Matrix4().makeRotationY(ry).setPosition(x, y, z);
  if (was) k.place.premultiply(was);
  f();
  k.place = was;
}
export const ball = (
  k: Kit,
  r: P3,
  x: number,
  y: number,
  z: number,
  color: number,
  f = {},
  n = 18,
) =>
  k.add(
    new THREE.SphereGeometry(
      1,
      isCoarse() ? 8 : n,
      isCoarse() ? 6 : Math.round(n * 0.7),
    )
      .scale(...r)
      .translate(x, y, z),
    color,
    f,
  );
/** A bent tube through these. */
export const bent = (
  k: Kit,
  pts: P3[],
  r: number,
  color: number,
  f = {},
  sides = 8,
) =>
  k.add(
    new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))),
      isCoarse() ? 4 : pts.length * 5,
      r,
      isCoarse() ? 4 : sides,
    ),
    color,
    f,
  );
/** Cloth, seen from both sides: at(u, v) with both from 0 to 1. */
export function sheet(
  k: Kit,
  nu: number,
  nv: number,
  at: (u: number, v: number) => P3,
  color: number,
  f: object = CLOTH,
) {
  const pos: number[] = [];
  const idx: number[] = [];
  if (isCoarse()) {
    nu = Math.min(nu, 3);
    nv = Math.min(nv, 3);
  }
  for (let i = 0; i <= nu; i++)
    for (let j = 0; j <= nv; j++) pos.push(...at(i / nu, j / nv));
  for (let i = 0; i < nu; i++) {
    for (let j = 0; j < nv; j++) {
      const a = i * (nv + 1) + j;
      idx.push(a, a + 1, a + nv + 1, a + 1, a + nv + 2, a + nv + 1);
    }
  }
  for (const back of [false, true]) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(
      back
        ? idx.flatMap((_, i) => (i % 3 ? [] : [idx[i], idx[i + 2], idx[i + 1]]))
        : idx,
    );
    g.computeVertexNormals();
    k.add(g, color, f);
  }
}
/** An outline in y (up) and z, pushed out along x to w wide with rounded edges. */
function hull(pts: [z: number, y: number][], w: number, round: number) {
  const s = new THREE.Shape();
  pts.forEach(([z, y], i) => (i ? s.lineTo(z, y) : s.moveTo(z, y)));
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, {
    depth: w - 2 * round,
    bevelEnabled: true,
    bevelThickness: round,
    bevelSize: round,
    bevelOffset: -round,
    bevelSegments: isCoarse() ? 1 : 4,
    steps: 1,
  })
    .translate(0, 0, round - w / 2)
    .rotateY(-Math.PI / 2);
  return toCreasedNormals(g, 0.7);
}

/** The ridge tent: open at the front, its sides a little slack. w × d, middle of its floor at the origin. */
function tent(k: Kit, w: number, d: number, stripes: [number, number]) {
  const H = 3.5;
  const E = 1.75;
  const hw = w / 2;
  const hd = d / 2;
  const n = 8;
  const roof = (u: number) =>
    E + (H - E) * (1 - u) - 0.22 * Math.sin(Math.PI * u); // u: 0 ridge .. 1 eave
  for (const s of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      sheet(
        k,
        8,
        3,
        (u, v) => {
          const t = (i + v) / n;
          const slack = 0.12 * Math.sin(Math.PI * t);
          return [
            s * u * (hw + 0.35),
            roof(u) - slack,
            -hd - 0.2 + (d + 0.5) * t,
          ];
        },
        stripes[i % 2],
      );
    }
    sheet(
      k,
      6,
      4,
      (u, v) => [
        s * (hw - 0.1 * Math.sin(Math.PI * u) * Math.sin(Math.PI * v)),
        v * E,
        -hd + d * u,
      ],
      stripes[0],
    );
    // The front: a wall on either side, with the flap tied back.
    sheet(
      k,
      5,
      4,
      (u, v) => {
        const x = 1.25 + (hw - 1.25) * u;
        return [s * x, v * Math.min(2.2, roof(x / hw)), hd];
      },
      stripes[0],
    );
    sheet(
      k,
      6,
      6,
      (u, v) => {
        const pinch = 1 - 0.75 * Math.exp(-(((v - 0.45) / 0.22) ** 2));
        return [
          s * (1.25 + 0.55 * u * pinch),
          v * 2.15,
          hd + 0.06 + 0.1 * Math.sin(u * 9) * pinch,
        ];
      },
      stripes[1],
    );
    k.tube(0.05, 0.05, E, s * hw, 0, hd, WOOD, {}, 8);
    for (const z of [-hd, -hd / 3, hd / 3, hd]) {
      k.bar(
        [s * (hw + 0.3), E - 0.05, z],
        [s * (hw + 1.35), 0, z * 1.08],
        0.018,
        CREAM,
      );
      k.bar(
        [s * (hw + 1.3), 0.16, z * 1.08],
        [s * (hw + 1.42), -0.05, z * 1.08],
        0.05,
        WOOD,
      );
    }
  }
  for (const z of [-hd, hd]) {
    sheet(
      k,
      12,
      3,
      (u, v) => {
        const x = -hw + w * u;
        const top = roof(Math.abs(x) / hw);
        const lo = z < 0 ? 0 : Math.min(top, 2.15);
        return [x, lo + (top - lo) * v, z];
      },
      stripes[0],
    );
  }
  k.tube(0.06, 0.05, H + 0.7, 0, 0, hd + 0.12, WOOD, {}, 10);
  sheet(
    k,
    8,
    2,
    (u, v) => [
      1.1 * u,
      H + 0.62 - 0.22 * u + (v - 0.5) * 0.42 * (1 - u),
      hd + 0.12 + 0.1 * Math.sin(u * 7),
    ],
    WHITE,
    TRIM,
  );
  // Inside: a rug, a camp bed, and a desk whose lamp never goes out.
  k.box(w - 0.4, 0.04, d - 0.4, 0, 0.02, 0, 0x7a5c44, CLOTH);
  k.box(0.9, 0.12, 2, -hw + 0.8, 0.4, -0.4, 0x4f6148, CLOTH).box(
    0.7,
    0.12,
    0.4,
    -hw + 0.8,
    0.52,
    -1.1,
    WHITE,
    CLOTH,
  );
  k.box(2, 0.08, 0.8, 0.4, 0.75, -hd + 0.9, WOOD)
    .box(0.1, 0.75, 0.7, -0.5, 0, -hd + 0.9, WOOD)
    .box(0.1, 0.75, 0.7, 1.3, 0, -hd + 0.9, WOOD);
  ball(k, [0.13, 0.13, 0.13], 1.1, 1.15, -hd + 0.9, 0xffd890, { lit: 3 });
}
/** The van, its nose to +z, on its wheels. tired: it isn't going anywhere any more. */
function van(k: Kit, tired: boolean) {
  const low: [number, number][] = [
    [-2.4, 0.42],
    [2.2, 0.42],
    [2.5, 0.62],
    [2.48, 1.05],
    [2.4, 1.22],
    [-2.48, 1.22],
    [-2.5, 0.6],
  ];
  const top: [number, number][] = [
    [-2.46, 1.18],
    [2.4, 1.18],
    [1.98, 1.98],
    [1.7, 2.08],
    [-2.2, 2.08],
    [-2.4, 1.95],
  ];
  k.add(hull(low, 1.9, 0.12), WHITE, { tint: 1, rough: 0.4, metal: 0.1 }).add(
    hull(top, 1.82, 0.14),
    CREAM,
    {
      rough: 0.45,
    },
  );
  k.box(1.94, 0.05, 4.8, 0, 1.18, 0, WHITE, { rough: 0.3, metal: 0.5 });
  for (const s of [-1, 1]) {
    for (const [z, l] of [
      [1.2, 0.8],
      [0.15, 0.95],
      [-0.95, 0.95],
      [-1.95, 0.7],
    ]) {
      k.box(
        0.05,
        0.5,
        l,
        s * 0.9,
        1.36,
        z,
        GLASS,
        z < 1 ? { rough: 0.15, metal: 0.1, lit: 0.5 } : DIM,
      );
    }
    k.box(0.04, 0.95, 0.03, s * 0.94, 0.5, 0.7, DARK)
      .box(0.04, 0.95, 0.03, s * 0.94, 0.5, -0.4, DARK)
      .box(0.05, 0.04, 0.16, s * 0.96, 1.02, 0.55, WHITE, METAL);
    k.add(
      new THREE.CylinderGeometry(0.15, 0.15, 0.08, 18)
        .rotateX(Math.PI / 2)
        .translate(s * 0.62, 0.86, 2.5),
      0xfff3d0,
      { rough: 0.2, lit: 0.5 },
    ).add(
      new THREE.TorusGeometry(0.16, 0.025, 8, 20).translate(
        s * 0.62,
        0.86,
        2.53,
      ),
      WHITE,
      METAL,
    );
    k.box(0.2, 0.28, 0.04, s * 0.74, 0.72, -2.5, RED, {
      lit: 0.2,
      rough: 0.3,
    }).box(0.05, 0.22, 0.16, s * 1.06, 1.35, 1.75, DARK);
  }
  k.add(
    new THREE.BoxGeometry(1.45, 0.6, 0.04)
      .rotateX(-0.48)
      .translate(0, 1.6, 2.22),
    GLASS,
    DIM,
  ).box(1.4, 0.45, 0.04, 0, 1.42, -2.46, GLASS, DIM);
  k.box(1.8, 0.14, 0.12, 0, 0.42, 2.56, WHITE, METAL)
    .box(1.8, 0.14, 0.12, 0, 0.42, -2.56, WHITE, METAL)
    .add(
      new THREE.TorusGeometry(0.17, 0.03, 8, 24).translate(0, 1.0, 2.5),
      WHITE,
      METAL,
    );
  if (tired) {
    // bricks, where its wheels were on one side, and weeds
    for (const z of [-1.45, 1.45]) {
      for (let i = 0; i < 4; i++)
        k.box(
          0.4,
          0.1,
          0.22,
          0.75,
          i * 0.105,
          z + (i % 2) * 0.03,
          0x9a4a35,
          CLOTH,
        );
      wheels(k, -0.82, z, 0, [0], 0.34, 0.22, 0);
    }
    for (let i = 0; i < 14; i++) {
      k.add(
        new THREE.ConeGeometry(0.035, 0.35 + (i % 4) * 0.12, 5)
          .rotateZ(Math.sin(i * 4) * 0.35)
          .translate(1.02 + 0.12 * Math.sin(i * 3), 0.2, -2.3 + i * 0.36),
        0x5f7d3a,
        CLOTH,
      );
    }
  } else wheels(k, 0, 0, 0.82, [-1.45, 1.45], 0.34, 0.22, 0);
  // On its roof: a rack, a board, the whip antenna, and a kitchen's wok for a dish.
  for (const x of [-0.75, 0.75])
    k.bar([x, 2.2, -2], [x, 2.2, 1.4], 0.05, STEEL, METAL);
  for (const z of [-1.9, -0.8, 0.3, 1.3]) {
    k.bar([-0.75, 2.2, z], [0.75, 2.2, z], 0.04, STEEL, METAL)
      .bar([-0.75, 2.05, z], [-0.75, 2.2, z], 0.04, STEEL)
      .bar([0.75, 2.05, z], [0.75, 2.2, z], 0.04, STEEL);
  }
  ball(k, [0.28, 0.045, 1.35], -0.36, 2.28, -0.25, 0xf2c14a, { rough: 0.3 });
  k.box(0.05, 0.02, 2.2, -0.36, 2.315, -0.25, RED);
  bent(
    k,
    [
      [0.7, 2.05, -2.1],
      [0.71, 3.4, -2.12],
      [0.78, 4.8, -2.25],
      [0.95, 6.2, -2.6],
    ],
    0.022,
    WHITE,
    METAL,
    6,
  );
  ball(k, [0.06, 0.06, 0.06], 0.95, 6.22, -2.6, RED, { lit: 1.5 });
  k.tube(0.07, 0.04, 0.35, 0.7, 2.05, -2.1, DARK, {}, 10);
  put(k, 0.35, 2.55, 0.55, 0.5, () => {
    const dish = new THREE.LatheGeometry(
      [0, 0.1, 0.2, 0.3, 0.4, 0.47].map(
        (r) => new THREE.Vector2(Math.max(0.001, r), 0.9 * r * r),
      ),
      28,
    );
    const back = dish.clone();
    back.setIndex([...back.index!.array].reverse());
    const nn = back.attributes.normal;
    for (let i = 0; i < nn.count; i++)
      nn.setXYZ(i, -nn.getX(i), -nn.getY(i), -nn.getZ(i));
    for (const g of [dish, back])
      k.add(g.rotateX(0.8), 0x5b6064, { rough: 0.3, metal: 0.7 });
    k.bar([0, -0.35, 0], [0, 0, 0], 0.06, STEEL)
      .bar([0, 0, 0], [0, 0.36, 0.37], 0.03, STEEL)
      .bar([0.45, 0.16, 0.1], [0.75, 0.2, 0.1], 0.06, WOOD);
  });
}
/** A wooden privy with a moon in its door. */
function loo(k: Kit, faces: THREE.BufferGeometry[], x: number, z: number) {
  for (let i = 0; i < 5; i++)
    k.box(
      0.31,
      2.1,
      1.5,
      x - 0.64 + i * 0.32,
      0.1,
      z,
      i % 2 ? WOOD : 0x7d5f40,
      CLOTH,
    );
  k.box(1.7, 0.1, 1.7, x, 0, z, OLD).add(
    new THREE.BoxGeometry(1.95, 0.07, 1.95).rotateX(0.16).translate(x, 2.38, z),
    TIN,
    METAL,
  );
  k.box(0.85, 1.85, 0.06, x, 0.16, z + 0.77, 0x9a7a55, CLOTH).add(
    new THREE.CylinderGeometry(0.03, 0.03, 0.06, 8)
      .rotateX(Math.PI / 2)
      .translate(x + 0.32, 1.05, z + 0.83),
    DARK,
  );
  const moon = new THREE.Shape();
  moon.absarc(0, 0, 0.16, 0.9, 2 * Math.PI - 0.9, false);
  moon.absarc(0.12, 0, 0.126, 2 * Math.PI - 1.6, 1.6, true);
  k.add(
    new THREE.ShapeGeometry(moon, 16).translate(x - 0.02, 1.6, z + 0.81),
    0xffe2a0,
    { lit: 2.5 },
  );
  board(k, faces, SIGN.loo, 0.95, x, 2.62, z + 0.86);
}
function flamingo(k: Kit, x: number, z: number, ry: number) {
  put(k, x, 0, z, ry, () => {
    ball(k, [0.13, 0.15, 0.26], 0, 0.72, 0, PINK, { rough: 0.5 });
    ball(k, [0.06, 0.09, 0.16], 0, 0.76, -0.24, PINK, { rough: 0.5 });
    bent(
      k,
      [
        [0, 0.78, 0.2],
        [0, 0.95, 0.34],
        [0, 1.12, 0.26],
        [0, 1.25, 0.22],
        [0, 1.3, 0.32],
      ],
      0.035,
      PINK,
      { rough: 0.5 },
    );
    ball(k, [0.055, 0.055, 0.07], 0, 1.29, 0.34, PINK, { rough: 0.5 });
    k.add(
      new THREE.ConeGeometry(0.03, 0.14, 8)
        .rotateX(2.2)
        .translate(0, 1.25, 0.43),
      DARK,
    )
      .bar([0.04, 0, 0], [0.04, 0.62, 0], 0.02, STEEL, METAL)
      .bar([-0.04, 0.35, 0.1], [-0.04, 0.6, 0], 0.02, STEEL, METAL);
  });
}
/** He keeps watch. His hat goes over the helmet. */
function gnome(k: Kit, x: number, y: number, z: number, ry: number) {
  put(k, x, y, z, ry, () => {
    k.tube(0.19, 0.14, 0.34, 0, 0.08, 0, 0x2f5d8a, CLOTH, 18).tube(
      0.2,
      0.2,
      0.05,
      0,
      0.2,
      0,
      DARK,
      {},
      18,
    );
    for (const s of [-1, 1]) {
      ball(k, [0.09, 0.07, 0.14], s * 0.1, 0.06, 0.06, DARK);
      ball(k, [0.06, 0.15, 0.07], s * 0.2, 0.3, 0.02, 0x2f5d8a, CLOTH);
    }
    ball(k, [0.19, 0.19, 0.19], 0, 0.56, 0, WHITE, { rough: 0.25 });
    ball(k, [0.15, 0.12, 0.08], 0, 0.6, 0.13, GOLD, { rough: 0.1, metal: 0.8 });
    k.add(
      new THREE.ConeGeometry(0.12, 0.26, 14)
        .rotateX(Math.PI)
        .translate(0, 0.36, 0.13),
      WHITE,
      CLOTH,
    ).add(
      new THREE.ConeGeometry(0.17, 0.42, 18)
        .rotateX(-0.12)
        .translate(0, 0.9, -0.03),
      RED,
      CLOTH,
    );
  });
}
/** The pool where splashdowns are rehearsed, with a capsule and the recovery duck. */
function pool(k: Kit, faces: THREE.BufferGeometry[], x: number, z: number) {
  const ring = (y: number, color: number) =>
    k.add(
      new THREE.TorusGeometry(1.5, 0.17, 12, 44)
        .rotateX(Math.PI / 2)
        .translate(x, y, z),
      color,
      { rough: 0.35 },
    );
  ring(0.17, 0x3d8fd0);
  ring(0.44, 0xf4d24a);
  k.tube(1.45, 1.45, 0.36, x, 0.04, z, WATER, { rough: 0.06, lit: -0.15 }, 36);
  k.tube(
    0.3,
    0.13,
    0.36,
    x - 0.5,
    0.36,
    z - 0.35,
    WHITE,
    { rough: 0.4 },
    20,
  ).tube(0.31, 0.3, 0.07, x - 0.5, 0.32, z - 0.35, DARK, {}, 20);
  ball(k, [0.22, 0.17, 0.28], x + 0.55, 0.5, z + 0.3, 0xf7cf2e, {
    rough: 0.35,
  });
  ball(k, [0.14, 0.14, 0.14], x + 0.55, 0.74, z + 0.44, 0xf7cf2e, {
    rough: 0.35,
  });
  k.add(
    new THREE.ConeGeometry(0.06, 0.13, 10)
      .rotateX(Math.PI / 2)
      .translate(x + 0.55, 0.72, z + 0.62),
    ORANGE,
  );
  k.tube(0.05, 0.05, 1.5, x - 1.9, 0, z - 1.2, WOOD, {}, 8);
  board(k, faces, SIGN.pool, 1.1, x - 1.9, 1.5, z - 1.14, 0.15);
}
/** A folding chair, facing +z. */
function chair(k: Kit, x: number, z: number, ry: number, color: number) {
  put(k, x, 0, z, ry, () => {
    sheet(
      k,
      3,
      4,
      (u, v) => [
        -0.25 + 0.5 * u,
        0.42 - 0.07 * Math.sin(Math.PI * u),
        -0.22 + 0.46 * v,
      ],
      color,
    );
    sheet(
      k,
      3,
      3,
      (u, v) => [
        -0.25 + 0.5 * u,
        0.48 + 0.42 * v,
        -0.24 - 0.13 * v - 0.05 * Math.sin(Math.PI * u),
      ],
      color,
    );
    for (const s of [-0.27, 0.27]) {
      k.bar([s, 0, 0.26], [s, 0.95, -0.38], 0.035, STEEL, METAL)
        .bar([s, 0, -0.3], [s, 0.64, 0.24], 0.035, STEEL, METAL)
        .bar([s, 0.64, 0.26], [s, 0.64, -0.2], 0.05, WOOD);
    }
  });
}
function fire(k: Kit, x: number, z: number) {
  for (let i = 0; i < 9; i++) {
    const a = (i * 2 * Math.PI) / 9;
    k.add(
      new THREE.IcosahedronGeometry(0.17, 0)
        .scale(1.1, 0.8, 1)
        .rotateY(i)
        .translate(x + Math.cos(a) * 0.62, 0.08, z + Math.sin(a) * 0.62),
      0x77726a,
      CLOTH,
    );
  }
  for (let i = 0; i < 4; i++) {
    const a = i * 0.8;
    k.bar(
      [x - Math.cos(a) * 0.45, 0.08, z - Math.sin(a) * 0.45],
      [x + Math.cos(a) * 0.2, 0.36, z + Math.sin(a) * 0.2],
      0.1,
      0x4a3524,
      CLOTH,
    );
  }
  k.add(new THREE.ConeGeometry(0.24, 0.75, 12).translate(x, 0.5, z), 0xff8a2a, {
    lit: 1.6,
  }).add(
    new THREE.ConeGeometry(0.14, 0.5, 10).translate(x + 0.12, 0.45, z + 0.1),
    0xffc45a,
    { lit: 2.2 },
  );
  // A kettle on three sticks.
  for (let i = 0; i < 3; i++) {
    const a = (i * 2 * Math.PI) / 3 + 0.4;
    k.bar(
      [x + Math.cos(a) * 0.85, 0, z + Math.sin(a) * 0.85],
      [x - Math.cos(a) * 0.08, 1.75, z - Math.sin(a) * 0.08],
      0.04,
      WOOD,
    );
  }
  k.bar([x, 1.15, z], [x, 1.65, z], 0.015, DARK);
  ball(k, [0.17, 0.15, 0.17], x, 1.05, z, 0x2f5d8a, { rough: 0.3, metal: 0.3 });
  bent(
    k,
    [
      [x + 0.14, 1.04, z],
      [x + 0.25, 1.1, z],
      [x + 0.28, 1.18, z],
    ],
    0.025,
    0x2f5d8a,
    METAL,
  );
}
/** The washing: somebody's only pressure suit, and the socks that go with it. From z0 to z1. */
function washing(k: Kit, x: number, z0: number, z1: number) {
  const H = 2.5;
  const dip = (t: number) => H - 0.1 - 0.9 * t * (1 - t);
  const suit = { rough: 0.75 };
  for (const z of [z0, z1]) {
    k.tube(0.06, 0.05, H, x, 0, z, WOOD, {}, 8).bar(
      [x - 0.35, H - 0.1, z],
      [x + 0.35, H - 0.1, z],
      0.05,
      WOOD,
    );
  }
  bent(
    k,
    Array.from({ length: 9 }, (_, i): P3 => [
      x,
      dip(i / 8),
      z0 + ((z1 - z0) * i) / 8,
    ]),
    0.012,
    CREAM,
    {},
    5,
  );
  const at = (t: number) => z0 + (z1 - z0) * t;
  {
    const z = at(0.5);
    const y = dip(0.5);
    for (const s of [-1, 1]) {
      bent(
        k,
        [
          [x, y, z + s * 0.62],
          [x, y - 0.14, z + s * 0.42],
          [x, y - 0.3, z + s * 0.2],
        ],
        0.09,
        WHITE,
        suit,
        12,
      );
      ball(k, [0.08, 0.1, 0.07], x, y + 0.02, z + s * 0.66, STEEL);
      bent(
        k,
        [
          [x, y - 0.9, z + s * 0.12],
          [x + 0.03, y - 1.25, z + s * 0.15],
          [x, y - 1.62, z + s * 0.14],
        ],
        0.115,
        WHITE,
        suit,
        12,
      );
      ball(k, [0.13, 0.08, 0.1], x + 0.05, y - 1.72, z + s * 0.14, DARK);
      k.add(
        new THREE.TorusGeometry(0.118, 0.018, 8, 18)
          .rotateX(Math.PI / 2)
          .translate(x + 0.02, y - 1.3, z + s * 0.15),
        ORANGE,
      );
    }
    ball(k, [0.17, 0.4, 0.27], x, y - 0.6, z, WHITE, suit);
    k.box(0.1, 0.2, 0.26, x + 0.14, y - 0.66, z, 0x2f5d8a).add(
      new THREE.TorusGeometry(0.13, 0.03, 8, 20)
        .rotateX(Math.PI / 2)
        .translate(x, y - 0.21, z),
      STEEL,
      METAL,
    );
  }
  for (const [t, c] of [
    [0.14, RED],
    [0.2, RED],
    [0.82, 0x3d8fd0],
  ] as const) {
    const z = at(t);
    const y = dip(t);
    bent(
      k,
      [
        [x, y, z],
        [x, y - 0.28, z],
        [x + 0.03, y - 0.38, z],
        [x + 0.14, y - 0.42, z],
      ],
      0.045,
      c,
      CLOTH,
      8,
    );
  }
  sheet(
    k,
    4,
    4,
    (u, v) => [
      x + 0.04 * Math.sin(v * 4 + u * 3),
      dip(0.28) - 0.02 - 0.5 * v,
      at(0.27) + 0.75 * u,
    ],
    0xf4d24a,
  );
}
/** Bulbs on a wire. */
function bulbs(k: Kit, lamps: Lamp[], a: P3, b: P3, drop: number) {
  const n = Math.round(Math.hypot(b[0] - a[0], b[2] - a[2]) / 1.1);
  const at = (t: number): P3 => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t - 4 * drop * t * (1 - t),
    a[2] + (b[2] - a[2]) * t,
  ];
  bent(
    k,
    Array.from({ length: 7 }, (_, i) => at(i / 6)),
    0.015,
    DARK,
    {},
    5,
  );
  for (let i = 1; i < n; i++) {
    const [x, y, z] = at(i / n);
    ball(k, [0.08, 0.1, 0.08], x, y - 0.11, z, 0xfff0cf, { lit: 2.4 }, 10);
  }
  const m = at(0.5);
  lamps.push([m[0], m[1] - 0.1, m[2], 3.5]);
}
function parasol(k: Kit, x: number, z: number) {
  k.tube(0.03, 0.03, 2.5, x, 0, z, WHITE, METAL, 8);
  for (let i = 0; i < 10; i++) {
    sheet(
      k,
      3,
      2,
      (u, v) => {
        const a = ((i + v) * 2 * Math.PI) / 10;
        const r = 1.5 * u;
        return [x + Math.cos(a) * r, 2.55 - 0.42 * u * u, z + Math.sin(a) * r];
      },
      i % 2 ? CREAM : RED,
    );
  }
}
const cone = (k: Kit, x: number, y: number, z: number) => {
  k.box(0.42, 0.04, 0.42, x, y, z, ORANGE)
    .tube(0.15, 0.03, 0.6, x, y + 0.04, z, ORANGE, {}, 18)
    .tube(0.105, 0.075, 0.14, x, y + 0.28, z, WHITE, {}, 18);
};
const drum = (k: Kit, x: number, z: number, color: number, y = 0) => {
  k.tube(0.3, 0.3, 0.88, x, y, z, color, { rough: 0.5, metal: 0.4 }, 22);
  for (const h of [0.28, 0.58]) {
    k.add(
      new THREE.TorusGeometry(0.3, 0.018, 6, 22)
        .rotateX(Math.PI / 2)
        .translate(x, y + h, z),
      color,
      METAL,
    );
  }
};
const trodden = (lamps: Lamp[], g: THREE.BufferGeometry) =>
  solidFirst(new Kit("lane").add(g.translate(0, 0.05, 0), WOOD).done(lamps));

// ---- The camp -----------------------------------------------------------------------------------------------
export function camp(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const faces: THREE.BufferGeometry[] = [];
  put(k, -7, 0, -5.3, 0, () => tent(k, 8, 5.4, [CREAM, ORANGE]));
  put(k, 5.5, 0, -6, -Math.PI / 2, () => van(k, false));
  // Launch control: a table, a screen, a mug, a megaphone and an egg timer.
  k.box(2.4, 0.06, 0.8, -8, 0.74, 0.5, 0xc9b48a);
  for (const x of [-9.05, -6.95]) {
    k.bar([x, 0, 0.2], [x, 0.74, 0.8], 0.05, STEEL, METAL).bar(
      [x, 0, 0.8],
      [x, 0.74, 0.2],
      0.05,
      STEEL,
      METAL,
    );
  }
  k.box(0.62, 0.5, 0.5, -8.2, 0.8, 0.4, CREAM, { rough: 0.5 })
    .box(0.46, 0.34, 0.03, -8.2, 0.9, 0.14, 0x5fd08a, { lit: 1.6, rough: 0.2 })
    .box(0.55, 0.05, 0.22, -8.2, 0.8, -0.02, DARK);
  k.tube(0.05, 0.05, 0.12, -7.6, 0.8, 0.35, RED, {}, 14);
  ball(k, [0.09, 0.1, 0.09], -8.85, 0.89, 0.5, 0xf4efe2, { rough: 0.4 });
  k.add(
    new THREE.TorusGeometry(0.09, 0.012, 6, 18)
      .rotateX(Math.PI / 2)
      .translate(-8.85, 0.89, 0.5),
    RED,
  );
  k.add(
    new THREE.CylinderGeometry(0.16, 0.04, 0.4, 18)
      .rotateZ(Math.PI / 2)
      .translate(-7.2, 0.96, 0.5),
    WHITE,
    TRIM,
  );
  chair(k, -8.1, -0.9, 0, 0x2f5d8a);
  parasol(k, -9.4, 0.9);
  board(k, faces, SIGN.days, 1.5, -8, 1.5, 1.05, 0, 0.6);
  for (const x of [-8.6, -7.4]) k.bar([x, 0.75, 1], [x, 1.8, 1], 0.05, WOOD);
  fire(k, 0.6, 4.2);
  for (const [a, c] of [
    [0.5, ORANGE],
    [2.2, 0x4f7a4a],
    [4.1, 0x2f5d8a],
  ] as const) {
    chair(k, 0.6 + Math.sin(a) * 2, 4.2 + Math.cos(a) * 2, a + Math.PI, c);
  }
  pool(k, faces, 10.6, 4.6);
  loo(k, faces, 13.5, -9);
  washing(k, -14, -8, 1.5);
  for (const [x, z, r] of [
    [13.6, 8.6, 0.6],
    [14.4, 7.4, 2.6],
    [12.9, 9.7, -0.6],
  ]) {
    flamingo(k, x, z, r);
  }
  gnome(k, -6.6, 0, 9.9, 0.35);
  // The way in: the sign, and the flag.
  for (const x of [-5.4, -2.6])
    k.tube(0.08, 0.07, 2.6, x, 0, 10.35, WOOD, {}, 10);
  board(k, faces, SIGN.center, 3, -4, 1.85, 10.42);
  k.tube(0.07, 0.04, 7, 4.2, 0, 9.6, WHITE, METAL, 12);
  ball(k, [0.1, 0.1, 0.1], 4.2, 7.05, 9.6, GOLD, METAL);
  sheet(
    k,
    10,
    4,
    (u, v) => [
      4.25 + 2.2 * u,
      5.55 + 1.3 * v - 0.12 * u,
      9.6 + 0.16 * Math.sin(u * 7 + v),
    ],
    WHITE,
    TRIM,
  );
  for (const [x, z] of [
    [8.8, -8.9],
    [9.5, -8.9],
  ]) {
    drum(k, x, z, RUST);
  }
  k.box(0.9, 0.5, 0.6, 1.6, 0, -8, 0x4f6148).box(
    0.7,
    0.45,
    0.5,
    0.6,
    0,
    -8.2,
    WOOD,
  );
  const pole: P3 = [-1.4, 3, 7.6];
  k.tube(0.05, 0.04, 3, pole[0], 0, pole[2], WOOD, {}, 8);
  bulbs(k, lamps, [-7, 3.4, -2.5], pole, 0.45);
  bulbs(k, lamps, pole, [5.5, 2.2, -3.6], 0.5);
  const all: Lamp[] = [
    ...lamps,
    [0.6, 0.9, 4.2, 5],
    [-6, 1.4, -6.6, 4],
    [-8.2, 1.3, 0, 2.5],
    [13.5, 2.2, -7.6, 2],
  ];
  return {
    still: k.done(all),
    ground: trodden(all, patch(15.4, 12.6, DIRT)),
    boards: mergeGeometries(faces),
    lamps,
    beacons: [],
    turning: [],
    doors: [],
  };
}
/** Its pad: a slab somebody poured on a Saturday, with the stand on it (padGear.ts). The gear's frame: y 0 is what the ship stands on. */
export function campPad({ half: W, raise, slab = 0.3 }: PadKind): Way {
  const k = new Kit();
  const y = slab - raise;
  const f = { rough: 0.95 };
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      k.box(
        W - 0.02,
        slab + 0.5,
        W - 0.02,
        (x * W) / 2,
        y - slab - 0.5,
        (z * W) / 2,
        x * z > 0 ? CONCRETE : 0x9c998f,
        f,
      );
    }
  }
  k.tube(2.9, 2.9, 0.012, 0, y, 0, 0x4a4743, { rough: 1 }, 40); // where it has been hot
  k.add(
    new THREE.RingGeometry(4.3, 4.75, 56)
      .rotateX(-Math.PI / 2)
      .translate(0, y + 0.014, 0),
    WHITE,
    {
      tint: 1,
      rough: 0.8,
    },
  );
  for (const s of [-1, 1]) {
    k.box(0.3, 0.012, 1, s * 5.4, y, 0, YELLOW);
    k.box(1, 0.012, 0.3, 0, y, s * 5.4, YELLOW);
  }
  for (const [x, z] of [
    [W - 0.5, W - 0.5],
    [-W + 0.5, W - 0.5],
    [W - 0.5, 0.9 - W],
  ]) {
    cone(k, x, y, z);
  }
  // All the fire service there is: an extinguisher, a bucket of sand and a watering can.
  put(k, -W + 0.8, y, 3.2 - W, -1.2, () => {
    k.tube(0.1, 0.1, 0.5, 0, 0, 0, RED, { rough: 0.3 }, 16)
      .tube(0.04, 0.03, 0.12, 0, 0.5, 0, DARK, {}, 10)
      .tube(0.13, 0.17, 0.3, 0.5, 0, 0.1, RED, { rough: 0.4 }, 18)
      .tube(0.15, 0.15, 0.02, 0.5, 0.27, 0.1, 0xc8b17a, {}, 18);
    k.tube(0.16, 0.14, 0.32, 1, 0, 0, 0x4f7a4a, { rough: 0.4, metal: 0.4 }, 18);
    bent(
      k,
      [
        [1.12, 0.1, 0],
        [1.3, 0.26, 0],
        [1.46, 0.44, 0],
      ],
      0.025,
      0x4f7a4a,
      METAL,
    );
    bent(
      k,
      [
        [0.88, 0.1, 0],
        [0.74, 0.22, 0],
        [0.88, 0.34, 0],
      ],
      0.018,
      0x4f7a4a,
      METAL,
    );
  });
  return { geo: k.done([]), lamps: [] };
}

// ---- The field station ------------------------------------------------------------------------------------------
export function field(): Model {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const beacons: Lamp[] = [];
  const faces: THREE.BufferGeometry[] = [];
  const iron = { rough: 0.5, metal: 0.35 };
  // The shed, 12 × 8 m: corrugated walls and roof, wide open in front.
  {
    const X = -7;
    const Z = -7;
    const hw = 6;
    const hd = 4;
    const E = 3.4;
    const H = 4.9;
    const rib = isCoarse() ? 0 : 0.035;
    const wave = (a: number) => rib * Math.sin(a * 2 * Math.PI * 2.2);
    const N = isCoarse() ? 1 : 8;
    const wall = (
      l: number,
      at: (a: number, v: number, out: number) => P3,
      lo: (a: number) => number,
      hi: (a: number) => number,
      color = TIN,
    ) =>
      sheet(
        k,
        Math.round(l * 2.2 * N),
        2,
        (u, v) => {
          const a = l * u;
          return at(a, lo(a) + (hi(a) - lo(a)) * v, wave(a));
        },
        color,
        iron,
      );
    const gable = (a: number) => H - ((H - E) * Math.abs(a - hw)) / hw;
    k.box(2 * hw + 0.6, 0.3, 2 * hd + 0.6, X, -0.2, Z, CONCRETE, {
      rough: 0.95,
    });
    for (const s of [-1, 1]) {
      wall(
        2 * hd,
        (a, y, o) => [X + s * (hw + o), y, Z - hd + a],
        () => 0.1,
        () => E,
      );
    }
    wall(
      2 * hw,
      (a, y, o) => [X - hw + a, y, Z - hd - o],
      () => 0.1,
      gable,
    );
    wall(
      2 * hw,
      (a, y, o) => [X - hw + a, y, Z + hd + o],
      (a) => (a > 3.4 && a < 8.6 ? 2.9 : 0.1),
      gable,
    );
    for (const s of [-1, 1]) {
      sheet(
        k,
        Math.round((2 * hd + 1) * 2.2 * N),
        2,
        (u, v) => {
          const a = (2 * hd + 1) * u;
          return [
            X + s * (hw + 0.4) * v,
            H + 0.08 + wave(a) - (H - E) * v * 1.066,
            Z - hd - 0.5 + a,
          ];
        },
        RUST + 0x101010,
        iron,
      );
    }
    k.box(0.5, 0.1, 2 * hd + 1.1, X, H + 0.1, Z, TIN, iron);
    k.box(5.5, 0.35, 0.4, X, 2.85, Z + hd + 0.1, WHITE, TRIM);
    for (const x of [-2.65, 2.65])
      k.box(0.14, 2.9, 0.16, X + x, 0, Z + hd + 0.06, WHITE, TRIM);
    // Inside: the old desk, now with three screens, a glider's wing on trestles, shelves.
    k.box(4, 0.08, 1, X - 2.6, 0.8, Z - 3, WOOD)
      .box(0.1, 0.8, 0.9, X - 4.4, 0, Z - 3, WOOD)
      .box(0.1, 0.8, 0.9, X - 0.8, 0, Z - 3, WOOD);
    for (const x of [-3.8, -2.6, -1.4]) {
      k.box(0.8, 0.62, 0.5, X + x, 0.88, Z - 3.1, CREAM).box(
        0.62,
        0.44,
        0.03,
        X + x,
        0.98,
        Z - 2.84,
        0x5fd08a,
        {
          lit: -1,
        },
      );
    }
    ball(k, [2.6, 0.09, 0.5], X + 2.6, 1.05, Z - 1, WHITE, { rough: 0.4 });
    for (const x of [1.2, 4]) {
      k.bar([X + x - 0.3, 0.1, Z - 1], [X + x, 1, Z - 1], 0.07, WOOD).bar(
        [X + x + 0.3, 0.1, Z - 1],
        [X + x, 1, Z - 1],
        0.07,
        WOOD,
      );
    }
    for (const y of [0.7, 1.4, 2.1])
      k.box(0.5, 0.06, 5, X - hw + 0.4, y, Z + 0.3, WOOD);
    for (let i = 0; i < 9; i++) {
      k.box(
        0.34,
        0.2 + (i % 3) * 0.1,
        0.36,
        X - hw + 0.4,
        0.76 + (i % 3) * 0.7,
        Z - 1.8 + i * 0.5,
        [RED, 0x2f5d8a, CREAM, 0x4f6148][i % 4],
      );
    }
    board(k, faces, SIGN.days, 1.8, X + 4.4, 2, Z + hd + 0.12, 0, 0.72);
    // Round it: a hoop, a lean-to for firewood, a stovepipe.
    k.box(1.2, 0.8, 0.05, X - 4.4, 2.6, Z + hd + 0.35, WHITE)
      .add(
        new THREE.TorusGeometry(0.23, 0.018, 8, 24)
          .rotateX(Math.PI / 2)
          .translate(X - 4.4, 2.75, Z + hd + 0.63),
        ORANGE,
      )
      .box(0.06, 0.06, 0.3, X - 4.4, 2.9, Z + hd + 0.2, STEEL);
    ball(k, [0.12, 0.12, 0.12], X - 5.2, 0.12, Z + hd + 1.4, ORANGE);
    k.tube(0.11, 0.11, 1.6, X + 3.6, 3.9, Z - 2, DARK, METAL, 14).add(
      new THREE.ConeGeometry(0.22, 0.2, 16).translate(X + 3.6, 5.65, Z - 2),
      DARK,
      METAL,
    );
    for (let r = 0; r < 4; r++) {
      for (let i = 0; i < 9 - r; i++) {
        k.add(
          new THREE.CylinderGeometry(0.11, 0.11, 0.7, 10)
            .rotateX(Math.PI / 2)
            .translate(
              X - 2 + i * 0.23 + r * 0.115,
              0.12 + r * 0.2,
              Z - hd - 0.5,
            ),
          i % 3 ? 0x7a5c3d : 0x6a4f38,
          CLOTH,
        );
      }
    }
    for (const x of [-2, 2]) {
      k.add(
        new THREE.SphereGeometry(0.16, 14, 10).translate(
          X + x,
          3.35,
          Z + hd + 0.5,
        ),
        0xfff0cf,
        { lit: 2 },
      ).bar([X + x, 3.5, Z + hd], [X + x, 3.5, Z + hd + 0.5], 0.04, DARK);
    }
    lamps.push(
      [X - 2, 3.25, Z + hd + 0.55, 6],
      [X + 2, 3.25, Z + hd + 0.55, 6],
    );
  }
  // The mast: three-sided, banded, 20 m, on three wires.
  {
    const x = 14;
    const z = -10;
    const H = 20;
    const n = 12;
    const c = (y: number, i: number): P3 => {
      const a = (i * 2 * Math.PI) / 3 + 0.5;
      const r = 0.42;
      return [x + Math.cos(a) * r, y + 0.1, z + Math.sin(a) * r];
    };
    k.box(1.5, 0.3, 1.5, x, -0.1, z, CONCRETE);
    for (let b = 0; b < n; b++) {
      const y = (b * H) / n;
      const y1 = ((b + 1) * H) / n;
      const color = b % 4 < 2 ? 0xc0392b : 0xd9d9d5;
      for (let i = 0; i < 3; i++) {
        k.bar(c(y, i), c(y1, i), 0.07, color, METAL)
          .bar(c(y, i), c(y1, (i + 1) % 3), 0.035, color, METAL)
          .bar(c(y1, i), c(y1, (i + 1) % 3), 0.035, color, METAL);
      }
    }
    for (const [px, pz] of [
      [18.8, -14.8],
      [18.4, -3.6],
      [4.6, -14.8],
    ]) {
      for (const y of [12, 19])
        k.bar([x, y, z], [px, 0.1, pz], 0.02, STEEL, METAL);
      k.box(0.5, 0.35, 0.5, px, 0, pz, CONCRETE);
    }
    k.tube(0.04, 0.02, 4, x, H, z, WHITE, METAL, 8);
    for (let i = 0; i < 6; i++) {
      k.bar(
        [x - 0.9 + i * 0.06, 17.2 + i * 0.28, z + 0.5],
        [x + 0.9 - i * 0.06, 17.2 + i * 0.28, z + 0.5],
        0.03,
        WHITE,
        METAL,
      );
    }
    k.bar([x, 17, z + 0.5], [x, 18.8, z + 0.5], 0.04, WHITE, METAL);
    put(k, x + 0.5, 14.5, z + 0.3, 0.6, () =>
      k.add(
        new THREE.CylinderGeometry(0.6, 0.6, 0.4, 26)
          .rotateX(Math.PI / 2)
          .translate(0, 0, 0.4),
        0xf1f1ee,
        {
          rough: 0.5,
        },
      ),
    );
    beacons.push([x, H + 4.1, z], [x, 10.2, z + 0.5]);
  }
  // Fuel in a proper tank, on two saddles.
  k.add(
    new THREE.CapsuleGeometry(0.95, 3.4, 8, 30)
      .rotateZ(Math.PI / 2)
      .translate(6, 1.6, -12),
    WHITE,
    {
      rough: 0.4,
    },
  ).add(
    new THREE.CylinderGeometry(0.96, 0.96, 0.5, 30, 1, true)
      .rotateZ(Math.PI / 2)
      .translate(6, 1.6, -12),
    WHITE,
    TRIM,
  );
  for (const x of [4.7, 7.3]) k.box(0.35, 1.1, 1.6, x, 0, -12, CONCRETE);
  bent(
    k,
    [
      [7.8, 0.7, -11.2],
      [8.3, 0.3, -10.6],
      [8, 0.05, -9.8],
      [7.2, 0.05, -9.6],
    ],
    0.045,
    DARK,
  );
  for (const [x, z, c] of [
    [2.2, -12.4, RUST],
    [2.2, -11.7, 0x2f5d8a],
    [1.5, -12.2, RUST],
  ] as const) {
    drum(k, x, z, c);
  }
  for (let i = 0; i < 4; i++) {
    k.add(
      new THREE.TorusGeometry(0.28, 0.12, 10, 24)
        .rotateX(Math.PI / 2)
        .translate(1 + 0.03 * Math.sin(i * 5), 0.12 + i * 0.23, -9.4),
      RUBBER,
      CLOTH,
    );
  }
  put(k, 6.5, 0, 0, Math.PI / 2, () => van(k, true));
  loo(k, faces, 18, -2);
  // The tent has gone into catering.
  put(k, -14.5, 0, 6, Math.PI / 2, () => tent(k, 4.4, 5, [CREAM, 0x2f5d8a]));
  board(k, faces, SIGN.cafe, 1.7, -11.2, 1.2, 9.2, 0.9);
  k.bar([-11.2, 0, 9.2], [-11.2, 1.2, 9.15], 0.07, WOOD);
  for (const [x, z] of [
    [-8.4, 4.4],
    [-7.6, 8],
  ]) {
    k.box(1.9, 0.07, 0.75, x, 0.74, z, WOOD, CLOTH);
    for (const s of [-1, 1]) {
      k.box(1.9, 0.06, 0.28, x, 0.42, z + s * 0.7, WOOD, CLOTH);
      for (const e of [-0.7, 0.7])
        k.bar([x + e, 0, z + s * 0.6], [x + e, 0.74, z + s * 0.2], 0.06, WOOD);
    }
  }
  parasol(k, -7.6, 8);
  fire(k, -2.6, 6.4);
  chair(k, -1, 7.4, -2.1, ORANGE);
  chair(k, -4, 7.8, 2.4, 0x4f7a4a);
  // The recovery fleet, on its trailer.
  put(k, 13, 0, 7, Math.PI / 2, () => {
    const hullAt = (u: number, v: number): P3 => {
      const z = -2 + 4.4 * u;
      const wide =
        0.85 *
        Math.sqrt(Math.max(0, 1 - Math.max(0, (u - 0.35) / 0.65) ** 2.4));
      const a = (v - 0.5) * Math.PI;
      return [
        Math.sin(a) * wide,
        1.35 + 0.22 * u * u - Math.cos(a) * 0.7 * (1 - 0.25 * u),
        z,
      ];
    };
    sheet(k, 18, 12, hullAt, WHITE, { rough: 0.35 });
    sheet(
      k,
      1,
      6,
      (u, v) => {
        const p = hullAt(0, v);
        return [p[0] * u, p[1] * u + 1.35 * (1 - u), p[2]];
      },
      WHITE,
      { rough: 0.35 },
    );
    for (const s of [0, 1]) {
      bent(
        k,
        Array.from({ length: 10 }, (_, i) => hullAt(i / 9, s)),
        0.05,
        WHITE,
        TRIM,
      );
    }
    k.box(1.4, 0.06, 0.3, 0, 1.12, -0.5, WOOD).box(
      1.2,
      0.06,
      0.3,
      0,
      1.15,
      0.8,
      WOOD,
    );
    k.box(0.3, 0.45, 0.35, 0, 1.4, -2.15, DARK).bar(
      [0, 1.4, -2.2],
      [0, 0.5, -2.2],
      0.09,
      DARK,
    );
    for (const s of [-1, 1]) {
      k.bar([s * 0.5, 0.45, -1.9], [0, 0.45, 3], 0.08, STEEL, METAL);
      wheels(k, 0, -0.4, 0.9, [0], 0.3, 0.18, 0);
    }
  });
  board(k, faces, SIGN.boat, 1.3, 13.3, 1.1, 7.86, 0, 0.36);
  pool(k, faces, 6, 8.4);
  for (const [x, z, r] of [
    [9.4, 10.6, 0.6],
    [10.3, 11.4, 2.6],
    [8.7, 11.8, -0.6],
    [11, 12.4, 1.4],
    [9.7, 12.8, 0.1],
  ]) {
    flamingo(k, x, z, r);
  }
  // Promoted.
  k.tube(0.36, 0.3, 0.8, -7.2, 0, 13.6, CONCRETE, {}, 24).tube(
    0.38,
    0.38,
    0.07,
    -7.2,
    0.8,
    13.6,
    CONCRETE,
    {},
    24,
  );
  gnome(k, -7.2, 0.87, 13.6, 0.2);
  for (const x of [-5.9, -3.1])
    k.tube(0.09, 0.09, 2.7, x, 0, 14.35, STEEL, METAL, 12);
  board(k, faces, SIGN.field, 3, -4.5, 1.9, 14.43);
  k.tube(0.08, 0.04, 9, 4, 0, 13.6, WHITE, METAL, 12);
  ball(k, [0.11, 0.11, 0.11], 4, 9.05, 13.6, GOLD, METAL);
  sheet(
    k,
    10,
    4,
    (u, v) => [
      4.05 + 2.6 * u,
      7.2 + 1.6 * v - 0.12 * u,
      13.6 + 0.18 * Math.sin(u * 7 + v),
    ],
    WHITE,
    TRIM,
  );
  for (const [x, z] of [
    [2.4, 14.6],
    [10.6, -5.4],
    [-17.6, -2],
  ]) {
    post(k, lamps, x, z, 4.4);
  }
  bulbs(k, lamps, [-12.2, 3.3, 6], [-2, 3, 9.6], 0.5);
  k.tube(0.05, 0.04, 3.05, -2, 0, 9.6, WOOD, {}, 8);
  const all: Lamp[] = [
    ...lamps,
    [-2.6, 0.9, 6.4, 5],
    [-7, 2.9, -7, 7],
    [-14.5, 1.6, 6, 4],
  ];
  return {
    still: k.done(all),
    ground: trodden(all, patch(19.4, 16.6, GRAVEL)),
    boards: mergeGeometries(faces),
    lamps,
    beacons,
    turning: [],
    doors: [],
  };
}
/** Its pad: a steel deck on legs either side of a trench, with a ramp at both ends and stairs behind the tower. */
export function fieldPad({
  raise: H,
  half: W,
  trench: T,
  ramp,
  stairs,
}: PadKind): Way {
  const k = new Kit();
  const lamps: Lamp[] = [];
  const R = ramp!;
  const S = stairs!;
  const f = { rough: 0.6, metal: 0.45 };
  const deck = 0x6d747a;
  const beam = 0x565c62;
  const far = W + R.L;
  const base = -H - 0.5;
  const grate = { rough: 0.75, metal: 0.4 };
  k.box(2 * W + 12, 0.56, 2 * W + 2, 0, base, 0, CONCRETE, { rough: 0.95 }).box(
    2 * W + 12.2,
    0.02,
    2 * T,
    0,
    -H + 0.06,
    0,
    0x3d3a36,
    { rough: 1 },
  );
  // What turns the flame both ways down the trench.
  bank(
    k,
    "x",
    -6,
    6,
    -T,
    T,
    -H,
    (x) => -H + 0.06 + (H - 1.1) * Math.max(0, 1 - Math.abs(x) / 6) ** 1.6,
    0x3d3a36,
    {
      rough: 0.9,
      metal: 0.3,
    },
  );
  for (const s of [-1, 1]) {
    const z0 = s * T;
    const z1 = s * W;
    const mid = (z0 + z1) / 2;
    const d = W - T;
    // Plates with a seam between, on girders, on legs with braces.
    for (let i = 0; i < 4; i++) {
      k.box(
        W / 2 - 0.04,
        0.1,
        d,
        -W + W / 4 + (i * W) / 2,
        -0.1,
        mid,
        i % 2 ? deck : 0x757c82,
        grate,
      );
    }
    for (const z of [z0, mid, z1]) {
      const q = z - (z === mid ? 0 : Math.sign(z - mid) * 0.15);
      k.box(2 * W, 0.45, 0.1, 0, -0.55, q, beam, f).box(
        2 * W,
        0.05,
        0.3,
        0,
        -0.58,
        q,
        beam,
        f,
      );
    }
    for (let i = 0; i <= 4; i++) {
      const x = -W + 0.2 + (i * (2 * W - 0.4)) / 4;
      k.box(0.12, 0.4, d, x, -0.5, mid, beam, f);
      for (const z of [z0 + s * 0.2, mid, z1 - s * 0.2]) {
        k.box(0.24, H - 0.5, 0.24, x, -H + 0.04, z, beam, f).box(
          0.55,
          0.06,
          0.55,
          x,
          -H + 0.06,
          z,
          STEEL,
          f,
        );
      }
      if (i < 4) {
        const n = x + (2 * W - 0.4) / 4;
        for (const [a, b] of [
          [x, n],
          [n, x],
        ]) {
          k.bar(
            [a, 0.2 - H, z1 - s * 0.2],
            [b, -0.6, z1 - s * 0.2],
            0.08,
            beam,
            f,
          );
        }
      }
    }
    k.box(2 * W, 0.02, 0.35, 0, 0, z0 + s * 0.2, YELLOW).box(
      2 * W,
      0.02,
      0.35,
      0,
      0,
      z1 - s * 0.2,
      YELLOW,
    );
    for (const x of [-1, 1])
      k.tube(0.14, 0.12, 1.1, x * (W - 1.5), 0, s * (W - 1.5), YELLOW, {}, 14);
  }
  k.add(
    new THREE.RingGeometry(6.2, 6.8, 64, 1, 0.45, Math.PI - 0.9)
      .rotateX(-Math.PI / 2)
      .translate(0, 0.015, 0),
    WHITE,
    { tint: 1 },
  ).add(
    new THREE.RingGeometry(6.2, 6.8, 64, 1, Math.PI + 0.45, Math.PI - 0.9)
      .rotateX(-Math.PI / 2)
      .translate(0, 0.015, 0),
    WHITE,
    { tint: 1 },
  );
  for (const s of [-1, 1]) {
    const top = (x: number) =>
      -H * Math.max(0, Math.min(1, (Math.abs(x) - W) / R.L));
    const x0 = s < 0 ? -far : W;
    const x1 = s < 0 ? -W : far;
    bank(
      k,
      "x",
      x0,
      x1,
      -R.z1,
      -R.z0,
      (x) => Math.max(-H - 0.3, top(x) - 0.25),
      top,
      deck,
      grate,
    );
    for (const z of [-R.z1, -R.z0]) {
      bank(
        k,
        "x",
        x0,
        x1,
        z - 0.08,
        z + 0.08,
        (x) => Math.max(-H - 0.3, top(x) - 0.45),
        (x) => top(x) + 0.16,
        YELLOW,
      );
      for (const q of [0.5, 4.5, 8.5]) {
        const x = s * (W + q);
        const y = top(x) - 0.3;
        k.box(0.2, y + H, 0.2, x, -H, z, beam, f);
      }
    }
    for (let q = 0.8; q < R.L - 0.4; q += 0.8) {
      bank(
        k,
        "x",
        s * (W + q) - 0.04,
        s * (W + q) + 0.04,
        0.2 - R.z1,
        -R.z0 - 0.2,
        (x) => top(x) - 0.05,
        (x) => top(x) + 0.025,
        beam,
      );
    }
    for (const q of [1, R.L - 1])
      post(k, lamps, s * (W + q), -R.z1 - 0.7, 3.6 + H - (H * q) / R.L, -H, 8);
  }
  // Steel stairs up both halves, open underneath.
  const long = 2 * S.run + S.rest;
  const foot = -W - long;
  const tread = S.run / S.steps;
  const rise = H / 2 / S.steps;
  const up = (z: number) =>
    -H +
    (H / 2) *
      (Math.max(0, Math.min(1, (z - foot) / S.run)) +
        Math.max(0, Math.min(1, (z - foot - S.run - S.rest) / S.run)));
  for (const side of [0, Math.PI]) {
    turned(k, lamps, side, () => {
      for (let fl = 0; fl < 2; fl++) {
        for (let q = 0; q < S.steps; q++) {
          k.box(
            2 * S.half,
            0.07,
            tread + 0.04,
            0,
            -H + fl * (H / 2) + (q + 1) * rise - 0.07,
            foot + fl * (S.run + S.rest) + (q + 0.5) * tread,
            deck,
            grate,
          );
        }
      }
      k.box(
        2 * S.half,
        0.1,
        S.rest,
        0,
        -H / 2 - 0.1,
        foot + S.run + S.rest / 2,
        deck,
        grate,
      );
      for (const s of [-1, 1]) {
        const x = s * (S.half + 0.17);
        const marks = [foot, foot + S.run, foot + S.run + S.rest, -W];
        marks.forEach((z, q) => {
          const y = up(z);
          k.bar([x, y - 0.1, z], [x, y + 1.12, z], 0.06, YELLOW);
          if (!q) return;
          const p = marks[q - 1];
          const v = up(p);
          k.bar([x, v - 0.12, p], [x, y - 0.12, z], 0.16, beam, f);
          for (const h of [0.6, 1.1])
            k.bar([x, v + h, p], [x, y + h, z], 0.045, YELLOW);
        });
        for (const z of [marks[1], marks[2]])
          k.box(0.14, H / 2, 0.14, x, -H, z, beam, f);
      }
    });
  }
  return { geo: k.done(lamps), lamps };
}

/** The gliding club's winch: an old lorry with a drum of cable behind its cab. Its cable goes off to -x from the drum at the origin, 1.6 m up. */
export function winchTruck(
  k: Kit,
  x: number,
  y: number,
  z: number,
  way: number,
) {
  put(k, x, y, z, way > 0 ? Math.PI / 2 : -Math.PI / 2, () => {
    // (its nose to +z)
    k.box(0.9, 0.22, 7, 0, 0.62, 1.9, DARK, METAL);
    wheels(k, 0, 0, 0.98, [-0.2, 0.95, 4.4], 0.48, 0.3, 0);
    // The cab, round and old, and its bonnet.
    k.add(
      hull(
        [
          [2.9, 0.75],
          [4.35, 0.75],
          [4.35, 1.7],
          [4.1, 2.5],
          [3.1, 2.55],
          [2.9, 2.4],
        ],
        2.1,
        0.16,
      ),
      ORANGE,
      { tint: 1, rough: 0.45, metal: 0.1 },
    ).add(
      hull(
        [
          [4.3, 0.75],
          [5.5, 0.8],
          [5.5, 1.45],
          [5.2, 1.62],
          [4.3, 1.7],
        ],
        1.5,
        0.16,
      ),
      ORANGE,
      { tint: 1, rough: 0.45, metal: 0.1 },
    );
    k.add(
      new THREE.BoxGeometry(1.75, 0.62, 0.05)
        .rotateX(-0.3)
        .translate(0, 2.07, 4.27),
      GLASS,
      DIM,
    ).box(1.5, 0.5, 0.05, 0, 1.75, 2.88, GLASS, DIM);
    for (const s of [-1, 1]) {
      k.box(0.05, 0.55, 0.85, s * 1.04, 1.75, 3.55, GLASS, DIM)
        .box(0.04, 1, 0.03, s * 1.06, 0.85, 3.1, DARK)
        .box(0.06, 0.05, 0.18, s * 1.07, 1.5, 3.3, WHITE, METAL);
      k.add(
        new THREE.TorusGeometry(0.56, 0.09, 8, 20, Math.PI)
          .rotateY(Math.PI / 2)
          .translate(s * 0.96, 0.5, 4.4),
        DARK,
        TRIM,
      );
      k.add(
        new THREE.CylinderGeometry(0.14, 0.14, 0.1, 18)
          .rotateX(Math.PI / 2)
          .translate(s * 0.55, 1.15, 5.52),
        0xfff3d0,
        { rough: 0.2, lit: 0.5 },
      );
      ball(k, [0.1, 0.14, 0.1], s * 1.2, 2, 4.2, DARK);
    }
    for (let i = 0; i < 4; i++)
      k.box(0.8, 0.05, 0.04, 0, 0.9 + i * 0.13, 5.52, WHITE, METAL);
    k.box(2, 0.16, 0.14, 0, 0.55, 5.6, WHITE, METAL);
    // The deck, the engine under its hood, and the cage over the winch driver's seat.
    k.box(2.2, 0.12, 4.1, 0, 0.84, 0.85, WOOD, CLOTH);
    k.box(1.1, 0.9, 1.1, 0.35, 0.96, 2.05, 0x4f7a4a, {
      tint: 1,
      rough: 0.5,
      metal: 0.2,
    }).tube(0.06, 0.06, 1.3, 0.7, 1.8, 2.3, STEEL, METAL, 12);
    k.box(0.5, 0.1, 0.5, -0.7, 1.35, 1.9, DARK)
      .box(0.5, 0.6, 0.08, -0.7, 1.4, 2.15, DARK)
      .box(0.1, 0.45, 0.1, -0.7, 0.95, 1.9, STEEL)
      .bar([-0.45, 0.96, 1.35], [-0.45, 1.6, 1.5], 0.05, RED);
    for (const [a, c] of [
      [-1.03, 1.2],
      [-0.35, 1.2],
      [-1.03, 2.4],
      [-0.35, 2.4],
    ]) {
      k.bar([a, 0.95, c], [a, 2.65, c], 0.06, YELLOW);
    }
    for (let i = 0; i < 6; i++)
      k.bar(
        [-1.03 + i * 0.136, 2.65, 1.2],
        [-1.03 + i * 0.136, 2.65, 2.4],
        0.03,
        YELLOW,
      );
    ball(k, [0.1, 0.13, 0.1], -0.7, 2.8, 1.8, 0xffa52a, { lit: 2.4 });
    // The drum, full of cable, and the rollers it runs out between.
    const side = (r: number, w: number, at: number, c: number, f = {}) =>
      k.add(
        new THREE.CylinderGeometry(r, r, w, 32)
          .rotateZ(Math.PI / 2)
          .translate(at, 1.6, 0.45),
        c,
        f,
      );
    side(0.42, 0.9, 0, 0x9aa0a6, { rough: 0.4, metal: 0.6 });
    for (const s of [-1, 1]) {
      side(0.62, 0.06, s * 0.48, YELLOW, { tint: 1, rough: 0.5 });
      k.bar([s * 0.62, 0.95, 0.1], [s * 0.62, 1.6, 0.45], 0.1, STEEL).bar(
        [s * 0.62, 0.95, 0.8],
        [s * 0.62, 1.6, 0.45],
        0.1,
        STEEL,
      );
    }
    for (let i = 0; i < 9; i++) {
      k.add(
        new THREE.TorusGeometry(0.43, 0.018, 6, 28)
          .rotateY(Math.PI / 2)
          .translate(-0.4 + i * 0.1, 1.6, 0.45),
        STEEL,
        METAL,
      );
    }
    for (const s of [-1, 1]) {
      k.bar(
        [s * 0.3, 0.95, -0.95],
        [s * 0.3, 2.1, -0.95],
        0.08,
        STEEL,
        METAL,
      ).tube(0.05, 0.05, 0.75, s * 0.1, 1.25, -0.95, WHITE, METAL, 12);
    }
    for (const h of [1.25, 2]) {
      k.add(
        new THREE.CylinderGeometry(0.05, 0.05, 0.6, 12)
          .rotateZ(Math.PI / 2)
          .translate(0, h, -0.95),
        WHITE,
        METAL,
      );
    }
    // Chocks, and a chair for whoever waits.
    for (const s of [-1, 1]) {
      k.add(
        hull(
          [
            [-1, 0],
            [-0.62, 0],
            [-0.62, 0.28],
          ],
          0.3,
          0.02,
        ).translate(s * 0.98, 0, 0),
        YELLOW,
      );
    }
    chair(k, 2.6, 1.2, 2.6, 0x2f5d8a);
    k.box(0.45, 0.4, 0.32, 3.3, 0, 1.6, RED, { rough: 0.5 });
  });
}

// ---- The strips -------------------------------------------------------------------------------------------------
/** What stands by a plain strip: its markers, what shows the wind, and who else uses it. (See runwayOutfit.) */
export function plainOutfit(
  kind: RunwayKind,
  green: boolean,
  high: (x: number, z: number) => number,
  winch?: Truck,
  turn = 0,
): Outfit {
  const {
    half: HALF,
    tar: [, W],
    plain,
  } = RUNWAYS[kind] as Runway & { plain: NonNullable<Runway["plain"]> };
  const k = new Kit();
  const faces: THREE.BufferGeometry[] = [];
  const lights: Light[] = [];
  const Y = plain.thick;
  const warm = new THREE.Color(0xffd9a0);
  const red = new THREE.Color(0xff2a18);
  const grass = plain.of === "grass";
  for (const s of [-1, 1]) {
    for (let x = -HALF; x <= HALF; x += grass ? 40 : 50) {
      if (Math.abs(x) < 8 && s > 0) continue; // the track comes in here
      if (grass) {
        k.add(
          new THREE.TorusGeometry(0.34, 0.12, 10, 22).translate(
            x,
            0.08,
            s * (W + 1.9),
          ),
          Math.abs(x / 40) % 2 ? ORANGE : WHITE,
          { rough: 0.7 },
        ); // old tyres, half buried
        if (x % EDGE.grass.gap === 0) {
          // A lantern on every other one.
          const z = s * (W + EDGE.grass.off);
          k.tube(0.03, 0.03, 0.3, x, 0.2, z, STEEL, METAL, 6);
          ball(k, [0.09, 0.12, 0.09], x, 0.58, z, 0xffb35a, { lit: 2 }, 10);
          lights.push({
            at: new THREE.Vector3(x, 0.6, z),
            color: warm,
            size: 1,
          });
        }
      } else {
        k.tube(0.05, 0.05, 0.5, x, 0, s * (W + 1.9), STEEL, METAL, 8);
        ball(
          k,
          [0.12, 0.15, 0.12],
          x,
          0.6,
          s * (W + 1.9),
          0xffe0a8,
          { lit: 2, rough: 0.3 },
          12,
        );
        lights.push({
          at: new THREE.Vector3(x, 0.65, s * (W + 1.9)),
          color: warm,
          size: 1.3,
        });
      }
    }
    for (const e of [-1, 1]) {
      const x = e * HALF;
      const z = s * (W + 1.9);
      if (grass) {
        drum(k, x, z, ORANGE);
        ball(k, [0.2, 0.28, 0.2], x, 1, z, 0xff9a3a, { lit: 2.2 });
      } else {
        drum(k, x, z, ORANGE);
        cone(k, x - e * 4, 0, z);
      }
      lights.push({
        at: new THREE.Vector3(x, 1.15, z),
        color: grass ? warm : red,
        size: 1.8,
      });
    }
    // The way in: a red beacon on each side, three times over.
    for (const e of [-1, 1]) {
      for (const d of BEACONS) {
        const x = e * (HALF + d);
        const z = s * (W - 1);
        const g = high(x, z);
        const y = Math.max(g, Math.min(0, g + 12)); // level with the strip, unless the ground is above it or a long way down
        k.tube(0.05, 0.05, y - g + 0.8, x, g, z, STEEL, METAL, 8).box(
          0.5,
          0.12,
          0.5,
          x,
          g,
          z,
          CONCRETE,
        );
        // (Rough over 1 shines in its own red; what is lit shines warm white.)
        ball(k, [0.16, 0.2, 0.16], x, y + 0.92, z, 0xff2a18, { rough: 3 }, 12);
        lights.push({
          at: new THREE.Vector3(x, y + 0.95, z),
          color: red,
          size: 2,
        });
      }
    }
    // The threshold, in whitewash on boards.
    for (let i = 0; i < 3; i++) {
      for (const e of [-1, 1])
        k.box(7, 0.03, 0.7, e * (HALF - 5), Y, s * (2 + i * 3), WHITE, {
          rough: 0.9,
        });
    }
  }
  if (grass) {
    // The wind sock was too dear.
    const x = 34;
    const z = W + 3.4;
    k.tube(0.07, 0.05, 5, x, 0, z, WOOD, {}, 10)
      .bar([x, 4.8, z - 0.32], [x, 4.8, z + 0.32], 0.05, WOOD)
      .add(
        new THREE.TorusGeometry(0.3, 0.035, 8, 24)
          .scale(1, 0.75, 1)
          .rotateY(Math.PI / 2)
          .translate(x + 0.08, 4.8, z),
        0x5a3a22,
      );
    for (const s of [-1, 1]) {
      sheet(
        k,
        10,
        12,
        (u, v) => {
          const a = v * 2 * Math.PI;
          const r = 0.17 - 0.05 * u + 0.012 * Math.sin(u * 22);
          return [
            x + 0.1 + 1.7 * u,
            4.8 -
              0.35 * u * u +
              Math.sin(a) * r * 1.25 +
              s * 0.05 * Math.sin(u * 5),
            z + s * (0.15 + 0.16 * u) + Math.cos(a) * r,
          ];
        },
        0x3a5a8c,
      );
    }
    // Not in the online world: what lives there moves, or isn't there.
    if (green && !isOnline()) {
      for (const [cx, cz, ry, c] of [
        [118, -W - 3.2, 0.3, 0],
        [126, -W - 2.9, 2.5, 1],
        [-90, W + 3.1, 1.2, 0],
      ] as const) {
        cow(k, cx, high(cx, cz), cz, ry, c);
      }
      board(k, faces, SIGN.cows, 1.9, 14, 1.5, W + 3.6, Math.PI / 2 - 1.2);
      k.bar([14, 0, W + 3.6], [14, 1.2, W + 3.55], 0.08, WOOD);
    }
  } else {
    const x = 60;
    const z = -W - 3.4;
    k.tube(0.09, 0.06, 6, x, 0, z, WHITE, METAL, 12)
      .box(0.9, 0.2, 0.9, x, 0, z, CONCRETE)
      .add(
        new THREE.TorusGeometry(0.42, 0.03, 8, 26)
          .rotateY(Math.PI / 2)
          .translate(x + 0.15, 5.8, z),
        STEEL,
        METAL,
      );
    for (let i = 0; i < 5; i++) {
      sheet(
        k,
        2,
        18,
        (u, v) => {
          const a = v * 2 * Math.PI;
          const t = (i + u) / 5;
          const r = 0.42 - 0.2 * t;
          return [
            x + 0.15 + 3 * t,
            5.8 - 0.55 * t * t + Math.sin(a) * r,
            z + Math.cos(a) * r,
          ];
        },
        i % 2 ? WHITE : 0xf0641e,
      );
    }
    lights.push({ at: new THREE.Vector3(x, 6.2, z), color: red, size: 1 });
  }
  const door = shackAt(k, lights, kind, turn, high);
  if (winch) winchTruck(k, winch.x, high(winch.x, winch.z), winch.z, winch.way);
  if (!faces.length)
    faces.push(new THREE.PlaneGeometry(0.001, 0.001).translate(0, -1, 0));
  return {
    fittings: k.done([]),
    signs: mergeGeometries(faces),
    painted: true,
    taxis: null,
    lights,
    door,
  };
}
function cow(
  k: Kit,
  x: number,
  y: number,
  z: number,
  ry: number,
  brown: number,
) {
  const coat = brown ? 0x8a5232 : 0xefece4;
  const spot = brown ? 0xefe4d0 : 0x26221f;
  const f = CLOTH;
  put(k, x, y, z, ry, () => {
    ball(k, [0.38, 0.42, 0.85], 0, 1.05, 0, coat, f, 22);
    ball(k, [0.36, 0.38, 0.4], 0, 1.12, 0.55, coat, f);
    ball(k, [0.37, 0.38, 0.38], 0, 1.1, -0.55, coat, f);
    for (const [a, b, c, r] of [
      [0.2, 1.26, 0.3, 0.26],
      [-0.22, 1.2, -0.3, 0.3],
      [0.19, 1.2, -0.6, 0.24],
      [-0.2, 1.22, 0.55, 0.2],
    ]) {
      ball(k, [r * 0.8, r, r * 1.2], a, b, c, spot, f, 14);
    }
    for (const sx of [-0.2, 0.2]) {
      for (const sz of [-0.62, 0.6]) {
        k.tube(0.07, 0.1, 0.75, sx, 0.08, sz, coat, f, 12).tube(
          0.08,
          0.075,
          0.1,
          sx,
          0,
          sz,
          DARK,
          {},
          12,
        );
      }
    }
    ball(k, [0.14, 0.11, 0.16], 0, 0.7, -0.35, 0xe7a79c, f, 12);
    // Grazing.
    bent(
      k,
      [
        [0, 1.2, 0.8],
        [0, 1.05, 1.12],
        [0, 0.72, 1.35],
      ],
      0.17,
      coat,
      f,
      14,
    );
    ball(k, [0.15, 0.2, 0.17], 0, 0.55, 1.42, spot, f);
    ball(k, [0.12, 0.12, 0.13], 0, 0.36, 1.5, 0xe7a79c, f, 14);
    for (const s of [-1, 1]) {
      ball(k, [0.12, 0.045, 0.06], s * 0.22, 0.72, 1.36, coat, f, 10);
      bent(
        k,
        [
          [s * 0.08, 0.76, 1.42],
          [s * 0.15, 0.86, 1.47],
          [s * 0.13, 0.95, 1.5],
        ],
        0.022,
        CREAM,
        {},
        6,
      );
    }
    bent(
      k,
      [
        [0, 1.3, -0.88],
        [0, 1.1, -1.02],
        [0.03, 0.65, -1],
      ],
      0.022,
      coat,
      f,
      6,
    );
    ball(k, [0.04, 0.1, 0.04], 0.03, 0.6, -1, DARK, f, 8);
  });
}
