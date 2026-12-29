import * as THREE from "three/webgpu";
import type { CrewMember } from "../crew/roster";

/**
 * The shape and the colors of a Nebulin's head, for both of its faces: the sculpted one (crewFace.ts) and the light one
 * (crewFaceLight.ts). Origin in the middle of the head, +Y up, +Z ahead. Places on the skin are (a, e): yaw toward +X
 * and pitch up, rad.
 */
export interface Expression {
  /** −1 (a frown) … 1 (a grin), and how far the mouth is open, 0..1. */
  smile: number;
  open: number;
  /** Lids: 0 shut, 1 at rest (the upper one lies over the top of the iris), 1.4 wide. squint: the lower ones pushed up by the cheeks, 0..1. */
  lids: number;
  squint: number;
  /** Brows: up (−1..1), and knit: inner ends down (1) or up (−1). */
  brow: number;
  knit: number;
  /** Where they look: −1..1. */
  x: number;
  y: number;
  /** One side of the mouth higher, −1..1. */
  smirk: number;
}
export const CALM: Expression = {
  smile: 0.35,
  open: 0,
  lids: 1,
  squint: 0.1,
  brow: 0,
  knit: 0,
  x: 0,
  y: 0,
  smirk: 0,
};

const A = 0.189;
const B = 0.167;
const C = 0.172; // the head, before it is sculpted
export const EYE = { a: 0.4, e: 0.015, r: 0.057, in: 0.116 };
const { sin, cos, exp, abs, min, max, hypot, PI, sqrt } = Math;
export const gauss = (x: number, s: number) => exp(-(x * x) / (s * s));
export const step = (a: number, b: number, x: number) => {
  const t = min(1, max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const toward = (
  a: number,
  e: number,
  r: number,
  to = new THREE.Vector3(),
) => to.set(sin(a) * cos(e) * r, sin(e) * r, cos(a) * cos(e) * r);
export const egg = (a: number, e: number) =>
  1 /
  sqrt(
    ((sin(a) * cos(e)) / A) ** 2 +
      (sin(e) / B) ** 2 +
      ((cos(a) * cos(e)) / C) ** 2,
  );

/** The mouth: how far inside its opening a place is (below 0: how far outside), and how near the line between the lips. */
export function mouth(x: Expression, a: number, e: number) {
  const W =
    0.25 +
    0.13 * max(0, x.smile) +
    0.02 * x.open -
    0.06 * x.open * (1 - max(0, x.smile));
  const t = a / W;
  const t2 = min(1, t * t);
  const mid =
    -0.46 +
    0.15 * x.smile * min(1.6, t * t) +
    x.smirk * 0.07 * max(-1.2, min(1.2, t)) -
    0.03 * x.smile;
  const arch = sqrt(1 - t2);
  const up = mid + 0.07 * x.open * arch;
  const down = mid - 0.36 * x.open * arch;
  const out = max(0, abs(t) - 1) * W;
  const d = abs(t) < 1 ? min(up - e, e - down) : -hypot(out, e - mid);
  return {
    d,
    W,
    up,
    down,
    line: abs(t) < 1 ? 1 : gauss(out, 0.03),
    full: abs(t) < 1 ? 0.3 + 0.7 * (1 - t2 * t2) : 0.3 * gauss(out, 0.03),
  };
}
/** Where a row of the skin runs at this yaw: rows near the mouth follow the edges of the lips, however it is open, or those would come out ragged. */
function row(m: { up: number; down: number }, e: number) {
  const gap = m.up - m.down;
  const a = min(0.004, gap * 0.1);
  const b = min(0.034, gap * 0.4);
  const from = [-1.35, -0.54, -0.51, -0.48, -0.44, -0.41, -0.38, 0.05];
  const to = [
    -1.35,
    m.down - 0.03,
    m.down + a,
    m.down + b,
    m.up - b,
    m.up - a,
    m.up + 0.03,
    0.05,
  ];
  for (let i = 1; i < from.length; i++) {
    if (e >= from[0] && e < from[i]) {
      return (
        to[i - 1] +
        ((to[i] - to[i - 1]) * (e - from[i - 1])) / (from[i] - from[i - 1])
      );
    }
  }
  return e;
}
export function skinAt(x: Expression, a: number, e: number) {
  const s = abs(a);
  const grin = max(0, x.smile);
  const m = mouth(x, a, e);
  let r = egg(a, e);
  r +=
    0.013 *
    gauss(s - 0.66, 0.3) *
    gauss(e + 0.34 - 0.06 * grin, 0.24) *
    (1 + 0.9 * grin); // cheeks
  r += 0.006 * gauss(a, 0.42) * gauss(e + 0.9 + 0.14 * x.open, 0.3); // chin
  r += 0.009 * gauss(a, 0.36) * gauss(e + 0.46, 0.2); // muzzle
  r += 0.019 * gauss(a, 0.085) * gauss(e + 0.165, 0.068); // nose
  r -= 0.027 * exp(-(((s - EYE.a) / 0.27) ** 4) - ((e - EYE.e) / 0.29) ** 4); // sockets
  const be = 0.375 + 0.08 * x.brow - 0.22 * x.knit * (0.42 - s);
  r += 0.011 * gauss(s - 0.4, 0.27) * gauss(e - be, 0.085); // brow ridge
  r -= 0.005 * gauss(a, 0.05) * gauss(e - 0.28, 0.1) * max(0, x.knit); // the furrow between
  if (grin > 0) {
    const f = m.W + 0.07;
    r -= 0.0045 * grin * gauss(s - f, 0.035) * gauss(e + 0.36, 0.14);
  } // folds beside a smile
  const plain = r;
  // Lips: a soft roll round the opening, a crease where they meet, and the hollow behind.
  const lip = m.d < 0 ? gauss(m.d + 0.032, 0.036) * m.full : 0;
  r +=
    0.0065 * lip -
    0.008 * gauss(m.d, 0.017) * m.line * (1 - min(1, x.open * 6)) -
    0.07 * step(0.003, 0.03, m.d);
  return { r, m, lip, plain };
}

/** A sheet of points, n by m, kept to be moved about. */
export function sheet(n: number, m: number, colored = false) {
  const g = new THREE.BufferGeometry();
  const idx: number[] = [];
  const w = n + 1;
  g.setAttribute(
    "position",
    new THREE.BufferAttribute(new Float32Array(w * (m + 1) * 3), 3),
  );
  if (colored)
    g.setAttribute(
      "color",
      new THREE.BufferAttribute(new Float32Array(w * (m + 1) * 3), 3),
    );
  for (let j = 0; j < m; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * w + i;
      idx.push(k, k + 1, k + w, k + 1, k + w + 1, k + w);
    }
  }
  g.setIndex(idx);
  return g;
}

/** The colors of somebody's head, and their freckles: where, and how big, rad. */
export function tintsOf(who: CrewMember) {
  const base = new THREE.Color(who.skin);
  const hsl = base.getHSL({ h: 0, s: 0, l: 0 });
  const at = (dh: number, ds: number, l: number) =>
    new THREE.Color().setHSL((hsl.h + dh + 1) % 1, min(1, hsl.s * ds), l);
  const tint = {
    skin: base,
    light: base.clone().lerp(new THREE.Color("#fff6e8"), 0.4),
    deep: at(-0.015, 1.15, hsl.l * 0.42),
    blush: base.clone().lerp(new THREE.Color("#ff4f74"), 0.55),
    lip: at(0, 1.1, hsl.l * 0.62).lerp(new THREE.Color("#d0405c"), 0.3),
    in: new THREE.Color("#2c0812"),
  };
  const spots: [number, number, number][] = who.freckles
    ? (
        [
          [100, 46, 5],
          [122, 34, 4],
          [142, 48, 6],
          [160, 36, 3],
          [116, 60, 3],
          [134, 66, 4],
        ] as const
      ).map(([x, y, r]) => [
        (x - 128) / 128,
        PI / 2 - 0.748 - (y / 256) * 1.75,
        r / 128,
      ])
    : [];
  return { ...tint, at, l: hsl.l, spots };
}
export type Tints = ReturnType<typeof tintsOf>;

/** The skin for an expression, N by M: where its points are, which way they face, their colors. lift: how far out it is at least, for the light face, which has what is finest (lips, freckles) painted on. */
export function skinOf(
  tints: Tints,
  x: Expression,
  N: number,
  M: number,
  lift?: (a: number, e: number) => number,
): [Float32Array, Float32Array, Float32Array] {
  const made = sheet(N, M, true);
  const { skin, light, deep, blush, lip: lipC, in: inC } = tints;
  const p = made.attributes.position as THREE.BufferAttribute;
  const k = made.attributes.color as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const c = new THREE.Color();
  for (let j = 0, n = 0; j <= M; j++) {
    const w = (j / M) * 2 - 1;
    const level =
      -0.42 + w * 0.8 + w ** 3 * (w > 0 ? PI / 2 - 0.38 : PI / 2 - 1.22); // closer together round the face
    for (let i = 0; i <= N; i++, n++) {
      const u = (i / N) * 2 - 1;
      const a = u * 0.85 + u ** 5 * (PI - 0.85);
      const s = abs(a);
      const e = lift ? level : row(mouth(x, a, 0), level);
      const at = skinAt(x, a, e);
      const { m } = at;
      toward(a, e, lift ? max(at.plain, lift(a, e)) : at.r, v);
      p.setXYZ(n, v.x, v.y, v.z);
      c.copy(skin).lerp(
        light,
        0.35 * gauss(a, 0.5) * gauss(e + 0.5, 0.32) +
          0.22 * gauss(a, 0.5) * gauss(e - 0.75, 0.35),
      );
      c.lerp(deep, 0.5 * step(0.6, 1.5, s) * 0.6 + 0.15 * step(-0.6, -1.3, e));
      const eye = hypot((s - EYE.a) / 1, (e - EYE.e) / 1.1);
      c.lerp(deep, 0.62 * step(0.36, 0.24, eye));
      c.lerp(
        blush,
        (0.42 + 0.25 * max(0, x.smile)) *
          gauss(s - 0.68, 0.2) *
          gauss(e + 0.3, 0.15) +
          0.22 * gauss(a, 0.1) * gauss(e + 0.16, 0.08),
      );
      if (!lift) {
        for (const [X, Y, r] of tints.spots)
          c.lerp(light, 0.8 * step(r * 1.25, r * 0.75, hypot(a - X, e - Y)));
        c.lerp(lipC, 0.75 * at.lip);
        c.lerp(deep, 0.85 * gauss(m.d, 0.016) * m.line);
        c.lerp(inC, step(-0.009, 0.003, m.d));
      }
      k.setXYZ(n, c.r, c.g, c.b);
    }
  }
  made.computeVertexNormals();
  return [
    p.array as Float32Array,
    made.attributes.normal.array as Float32Array,
    k.array as Float32Array,
  ];
}
/** How the lids are: the edges of the upper and the lower one (pitch on the ball, rad), how they slant, and the lashes' thickness, m. */
export function lidsOf(who: CrewMember, x: Expression) {
  const heavy =
    who.role === "commander" ? 0.09 : who.role === "engineer" ? 0.06 : 0;
  const shut = min(1, x.lids);
  const wide = max(0, x.lids - 1);
  // They go a little way with the eyes, up and down.
  const top = -0.2 + (0.64 - heavy + 0.16 * x.y) * shut + 0.95 * wide;
  const bottom =
    -0.2 - (0.34 - 0.2 * x.squint - 0.08 * x.y) * shut - 0.3 * wide;
  const tilt = who.role === "engineer" ? 0.14 : 0;
  return {
    top,
    bottom,
    tilt,
    thick: who.role === "scientist" ? 0.0042 : 0.0032,
  };
}
/** The light in the eyes: where on the ball, and how big, rad. */
export const SPARKS = [
  [0.22, 0.14, 0.15],
  [-0.2, -0.24, 0.07],
] as const;
