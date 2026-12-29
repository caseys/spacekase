import * as THREE from "three/webgpu";
import type { PartDef } from "../vessel/catalog";
import { patternOf, type PaintRole } from "./paints";

// Paint on what is flat: fins, wings and tails. A surface is cut where its colors change, not covered, so nothing lies on
// anything, and a control surface takes its share of the paint with it as it turns.

/** A patch of one color: from k0 to k1 of the way out along the span, between the shares u0 and u1 of the chord from the leading edge. */
interface Mark {
  role: PaintRole;
  k0: number;
  k1: number;
  u0?: number;
  u1?: number;
}
/** Its marks, the last on top, and how far further out each edge is at the trailing edge than at the leading one, as a share of the span: they are cut at a slant, as the chevrons and bars on the tanks are. */
export interface Livery {
  lean: number;
  marks: Mark[];
  /** How much further out the middle of the chord is than its two edges, as a share of the span: the cuts are Vs. */
  vee?: number;
  /** The marks' line along the chord at `taper[0]` runs out to `taper[1]` at the far end. */
  taper?: [number, number];
}
/** The dark line down the leading edge. */
const edge = (u1: number): Mark => ({
  role: "second",
  k0: -1,
  k1: 2,
  u0: 0,
  u1,
});
/** A rocket's fin: its outer part in the color, a dark line inside that, a short bar at its root. */
const FIN: Livery = {
  lean: 0.3,
  marks: [
    { role: "main", k0: 0.48, k1: 2 },
    { role: "second", k0: 0.35, k1: 0.42 },
    { role: "main", k0: 0.07, k1: 0.17, u0: 0.45, u1: 0.85 },
    edge(0.09),
  ],
};
/** A wing: its tip in the color, a dark line and half of another inside that. */
const WING: Livery = {
  lean: 0.08,
  marks: [
    { role: "main", k0: 0.74, k1: 2 },
    { role: "second", k0: 0.68, k1: 0.71 },
    { role: "second", k0: 0.63, k1: 0.645, u0: 0.35 },
    edge(0.07),
  ],
};
/** A tail, upright or level: a broad flash across it, a dark line, and its tip in the color. */
const TAIL: Livery = {
  lean: 0.25,
  marks: [
    { role: "main", k0: 0.3, k1: 0.56 },
    { role: "second", k0: 0.6, k1: 0.66 },
    { role: "main", k0: 0.76, k1: 2 },
    edge(0.08),
  ],
};
/** A patch of one color over a range of the span, and of the chord if given. */
const patch = (
  role: PaintRole,
  k0: number,
  k1: number,
  u0?: number,
  u1?: number,
): Mark => ({ role, k0, k1, u0, u1 });
/** A plane's wings and tail by the mode's bold shape, so that each reads from far off. Cut band's are WING and TAIL above. */
const PLANE: Record<string, { wing: Livery; tail: Livery }> = {
  // Vs across them, pointing out: a wide one in the color, a thin dark one, a thin one in the color.
  chevron: {
    wing: {
      lean: 0,
      vee: 0.14,
      marks: [
        patch("main", 0.42, 0.62),
        patch("second", 0.67, 0.71),
        patch("main", 0.76, 0.83),
        edge(0.07),
      ],
    },
    tail: {
      lean: 0,
      vee: 0.18,
      marks: [
        patch("main", 0.2, 0.48),
        patch("second", 0.54, 0.6),
        patch("main", 0.66, 0.75),
        edge(0.08),
      ],
    },
  },
  // The leading edges in the color, narrowing to the tip, a dark line behind.
  spear: {
    wing: {
      lean: 0,
      taper: [0.34, 0.09],
      marks: [patch("main", -1, 2, 0, 0.34), patch("second", -1, 2, 0.4, 0.45)],
    },
    tail: {
      lean: 0,
      taper: [0.4, 0.12],
      marks: [patch("main", -1, 2, 0, 0.4), patch("second", -1, 2, 0.47, 0.53)],
    },
  },
  // Dark blocks chequered toward the tips, one band in the color inside them.
  roll: {
    wing: {
      lean: 0,
      marks: [
        patch("main", 0.52, 0.62),
        patch("second", 0.68, 0.84, 0, 0.5),
        patch("second", 0.84, 2, 0.5, 1),
      ],
    },
    tail: {
      lean: 0,
      marks: [
        patch("main", 0.16, 0.32),
        patch("second", 0.42, 0.71, 0, 0.5),
        patch("second", 0.71, 2, 0.5, 1),
      ],
    },
  },
  // Whole in the color, one line of the body's, dark edges.
  solid: {
    wing: {
      lean: 0.08,
      marks: [
        patch("main", -1, 2),
        patch("body", 0.66, 0.71),
        edge(0.08),
        patch("second", -1, 2, 0.94, 1),
      ],
    },
    tail: {
      lean: 0.25,
      marks: [
        patch("main", -1, 2),
        patch("body", 0.55, 0.63),
        edge(0.09),
        patch("second", -1, 2, 0.93, 1),
      ],
    },
  },
};
/** The tail's paint, for what d wears. */
export const tailOf = (d: PartDef) =>
  PLANE[patternOf(d)?.flash ?? ""]?.tail ?? TAIL;
/** What a fin, wing or tail is painted, if it wears the flash: by what moves on it, and on a plane by the mode. */
export function liveryOf(d: PartDef): Livery | undefined {
  const pat = patternOf(d);
  if (pat?.id.split(".")[1] !== "flash" || !d.fin) return undefined;
  const flap = d.fin.flap ?? 0;
  if (!flap && !d.fin.slots) return FIN;
  const of = PLANE[pat.flash ?? ""];
  return flap < 0.25 ? (of?.wing ?? WING) : (of?.tail ?? TAIL);
}

/** A piece of one color; base: what no mark is on. */
export type Coat = [PaintRole | "base", THREE.BufferGeometry];
const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
/**
 * One face of a surface, painted: from xa to xb out along a span of `span`, between the shares from(x) and to(x) of its
 * chord. at: its point at x and u. flip: faces the other way from x cross u.
 */
export function paintSheet(
  l: Livery,
  at: (x: number, u: number) => number[],
  uv: (p: number[]) => [number, number],
  flip: boolean,
  [xa, xb]: [number, number],
  span: number,
  from: (x: number) => number,
  to: (x: number) => number,
): Coat[] {
  const N = 20;
  const us = [
    ...new Set([
      ...Array.from(
        { length: N + 1 },
        (_, i) => (1 - Math.cos((Math.PI * i) / N)) / 2,
      ),
      ...l.marks.flatMap((m) => [m.u0 ?? 0, m.u1 ?? 1]),
    ]),
  ].sort((a, b) => a - b);
  const vee = l.vee ?? 0;
  const back = l.lean + vee;
  const shift = (u: number) => l.lean * u + vee * (1 - Math.abs(2 * u - 1));
  // A mark's line along the chord, moved as far as it has run by x.
  const warp = (U: number, x: number) => {
    if (!l.taper) return U;
    const [at, tip] = l.taper;
    const b = at + (tip - at) * clamp(x / span, 0, 1);
    return U < at ? (U * b) / at : b + ((U - at) * (1 - b)) / (1 - at);
  };
  // Rows go out along the span, each at a slant (w: how far out it is at the leading edge): one on every edge of a mark, more
  // between, and close together at the far end, which may be round.
  const ws = [
    ...new Set([
      -back,
      1,
      ...Array.from({ length: 25 }, (_, i) => -back + ((1 + back) * i) / 24),
      ...Array.from({ length: 12 }, (_, i) => 0.86 + 0.012 * i),
      ...l.marks.flatMap((m) => [m.k0, m.k1]),
    ]),
  ]
    .filter((w) => w >= -back && w <= 1)
    .sort((a, b) => a - b);
  const [kA, kB] = [xa / span, xb / span];
  const pos: number[] = [];
  const uvs: number[] = [];
  const grid = ws.map((w) =>
    us.map((U) => {
      let x = (xa + xb) / 2;
      let u = U;
      for (let i = 0; i < 3; i++) {
        u = clamp(warp(U, x), from(x), to(x));
        x = clamp(w + shift(u), kA, kB) * span;
      }
      const p = at(x, u);
      pos.push(...p);
      uvs.push(...uv(p));
      return { x, u };
    }),
  );
  const by = new Map<PaintRole | "base", number[]>();
  const all: number[] = [];
  const n = us.length;
  const onTop = [...l.marks].reverse();
  for (let j = 0; j + 1 < ws.length; j++)
    for (let i = 0; i + 1 < n; i++) {
      const [p, q, r, s] = [
        grid[j][i],
        grid[j][i + 1],
        grid[j + 1][i],
        grid[j + 1][i + 1],
      ];
      // (clamped to nothing)
      if ((p.x === r.x && q.x === s.x) || (p.u === q.u && r.u === s.u))
        continue;
      const w = (ws[j] + ws[j + 1]) / 2;
      const u = (us[i] + us[i + 1]) / 2;
      const role =
        onTop.find(
          (m) => w > m.k0 && w < m.k1 && u > (m.u0 ?? 0) && u < (m.u1 ?? 1),
        )?.role ?? "base";
      const a = j * n + i;
      const tris = flip
        ? [a, a + n, a + 1, a + 1, a + n, a + n + 1]
        : [a, a + 1, a + n, a + n, a + 1, a + n + 1];
      let of = by.get(role);
      if (!of) by.set(role, (of = []));
      of.push(...tris);
      all.push(...tris);
    }
  // One set of points for all of it, so that the light runs on over the edges between colors.
  const whole = new THREE.BufferGeometry();
  whole.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  whole.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  whole.setIndex(all);
  whole.computeVertexNormals();
  return [...by].map(([role, index]) => {
    const g = new THREE.BufferGeometry();
    for (const [k, v] of Object.entries(whole.attributes)) g.setAttribute(k, v);
    g.setIndex(index);
    return [role, g];
  });
}
/**
 * A rocket's flat fin, painted: from x = gap to its span, its leading and trailing edges at(x), th thick and rounded at both.
 */
export function paintedPlate(
  l: Livery,
  span: number,
  gap: number,
  th: number,
  at: (x: number) => readonly [number, number],
): Coat[] {
  const point = (x: number, u: number, side: number) => {
    const [lead, rear] = at(x);
    const round = Math.sqrt(Math.max(0, Math.min(1, u / 0.07, (1 - u) / 0.07)));
    return [x, lead + (rear - lead) * u, (side * th * round) / 2];
  };
  const uv = (p: number[]): [number, number] => [p[1] / 3.8, p[0] / 2];
  const out = [1, -1].flatMap((side) =>
    paintSheet(
      l,
      (x, u) => point(x, u, side),
      uv,
      side < 0,
      [gap, span],
      span,
      () => 0,
      () => 1,
    ),
  );
  // Its two ends: the root in the body's color, the tip in the main one.
  for (const [x, role] of [
    [gap, "base"],
    [span, "main"],
  ] as const) {
    const g = new THREE.PlaneGeometry(1, 1, 16, 1);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const u = (1 - Math.cos(Math.PI * (p.getX(i) + 0.5))) / 2;
      const side = p.getY(i) > 0 ? 1 : -1;
      const [, y, z] = point(x, u, x === gap ? -side : side);
      p.setXYZ(i, x, y, z);
    }
    g.computeVertexNormals();
    out.push([role, g]);
  }
  return out;
}
