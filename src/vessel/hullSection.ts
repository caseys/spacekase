import type { PartDef } from "./catalog";
import type { Vec3 } from "../sim/vec";
import { scaleOf } from "./scaleName";

// The spaceplanes' hulls across: what render/shuttleHull.ts draws, and what a part fixed to one meets. Half of each, (out, up) m,
// from the top of the middle round the right side to the middle of the belly; the part's axes have out as +X and up as −Z.

export type P2 = [number, number];

/** The small plane's: a flat top, a slope, an upright side (its parts' flatSide), a chamfer and a flat belly. */
export const WEDGE_HALF: P2[] = [
  [0, 1.05],
  [0.7, 1.05],
  [1.8, 0.35],
  [1.8, -0.45],
  [1.4, -1.05],
  [0, -1.05],
];
/** The cargo plane's: round shoulders, a sharp chine and a flat tiled belly. */
export const CARGO_HALF: P2[] = (() => {
  const p: P2[] = [];
  const e = 2 / 2.6;
  for (let i = 0; i <= 16; i++) {
    const a = (i / 16) * (Math.PI / 2);
    p.push([2.6 * Math.sin(a) ** e, 0.15 + 2 * Math.cos(a) ** e]);
  }
  p.push([2.6, -0.5], [2.62, -1.15], [2.78, -1.5], [2.55, -1.82]);
  p.push([2.1, -2.0], [1.4, -2.08], [0.7, -2.11], [0, -2.12]);
  return p;
})();

/** A light plane's 1.8 m round fuselage, for its tail that sweeps up. */
export const ROUND_HALF: P2[] = Array.from({ length: 25 }, (_, i): P2 => {
  const a = (i / 24) * Math.PI;
  return [0.9 * Math.sin(a), 0.9 * Math.cos(a)];
});

/** How a part's section changes along it, t 0 (bottom) to 1 (top). The rest keep it. */
export type Sec = (t: number, q: P2) => P2;
/** How wide the nose is at t, of the hull's width. */
export const noseX = (t: number) => Math.max(0.006, (1 - t ** 2.1) ** 0.52);
/** A nose, its tip `tip` m up: below the middle, so it droops. */
export const noseSec =
  (tip: number): Sec =>
  (t, [x, y]) => {
    const up = y > tip;
    const sy = Math.max(0.006, (1 - t ** (up ? 2.5 : 1.6)) ** (up ? 0.6 : 0.5));
    return [x * noseX(t), tip + (y - tip) * sy];
  };
const smooth = (t: number) => t * t * (3 - 2 * t);
/** From a round joint r m across at its bottom to the hull at its top. */
export const adapterSec =
  (r: number): Sec =>
  (t, [x, y]) => {
    const l = Math.hypot(x, y) || 1;
    const k = smooth(t);
    return [
      (r * x) / l + (x - (r * x) / l) * k,
      (r * y) / l + (y - (r * y) / l) * k,
    ];
  };
/** A tail: from the hull at its top to a round end r m across at its bottom, `up` m above the middle. */
const coneSec =
  (r: number, up: number): Sec =>
  (t, [x, y]) => {
    const l = Math.hypot(x, y) || 1;
    const k = (1 - t) ** 1.5;
    return [x + ((r * x) / l - x) * k, y + (up + (r * y) / l - y) * k];
  };
/** A tail to a flat edge: w and h times as wide and as thick as the hull, `up` m above the middle. */
const edgeSec =
  (w: number, h: number, up: number): Sec =>
  (t, [x, y]) => {
    const k = (1 - t) ** 1.4;
    return [x * (1 + (w - 1) * k), y + (up + y * h - y) * k];
  };
/** The small hull's section the same way out from the middle as q is on the cargo plane's. */
const onWedge = ([x, y]: P2): P2 => {
  for (let i = 1; i < WEDGE_HALF.length; i++) {
    const [ax, ay] = WEDGE_HALF[i - 1];
    const [bx, by] = WEDGE_HALF[i];
    const d = x * (by - ay) - y * (bx - ax);
    if (Math.abs(d) < 1e-9) continue;
    const k = (ax * (by - ay) - ay * (bx - ax)) / d;
    const s = (ax * y - ay * x) / d;
    if (k > 0 && s >= -1e-6 && s <= 1 + 1e-6) return [k * x, k * y];
  }
  return [0, 0];
};
/** From the cargo plane's hull at its bottom to the small one's at its top. */
const stepSec: Sec = (t, q) => {
  const k = smooth(t);
  const w = onWedge(q);
  return [q[0] + (w[0] - q[0]) * k, q[1] + (w[1] - q[1]) * k];
};
/** Where a cargo ramp has its hinge, as a share of its hull's length, and how high its end is when it is shut. */
export const RAMP = { hinge: 0.62, end: 0.35, belly: -2.12 };
/** The belly rises from the hinge to the end, in a straight line that the ramp closes; the rest draws in a little. */
const rampSec: Sec = (t, [x, y]) => {
  const u = Math.max(0, 1 - t / RAMP.hinge);
  const k = u * u;
  const floor = RAMP.belly + (RAMP.end - RAMP.belly) * u;
  return [
    x * (1 - 0.18 * k),
    Math.max(u > 0 ? floor : -9, y > 0 ? y * (1 - 0.15 * k) : y),
  ];
};
/** The sections of the tail pieces, by shape. */
export const TAIL_SECS: Partial<Record<string, Sec>> = {
  shuttletail: coneSec(0.5, 1.35),
  shuttlestep: stepSec,
  shuttleramp: rampSec,
  wedgetail: edgeSec(0.8, 0.1, 0.3),
  uptail: coneSec(0.32, 0.5),
};
/** Each family: its half section, and where its nose droops to. */
const FAMILY = {
  wedge: { half: WEDGE_HALF, tip: -0.42 },
  shuttle: { half: CARGO_HALF, tip: -0.85 },
  round: { half: ROUND_HALF, tip: 0 },
};
const familyOf = (d: PartDef) =>
  d.shape?.startsWith("wedge")
    ? FAMILY.wedge
    : d.shape?.startsWith("shuttle")
      ? FAMILY.shuttle
      : d.shape === "uptail"
        ? FAMILY.round
        : null;

/** A spaceplane hull's outline y up it, all the way round, in its own axes (x, z); null for any other part. */
export function sectionAt(d: PartDef, y: number): P2[] | null {
  const f = familyOf(d);
  if (!f) return null;
  const k = scaleOf(d.id);
  const t = Math.max(0, Math.min(1, y / d.h));
  const sec = d.shape!.endsWith("nose")
    ? noseSec(f.tip)
    : d.shape!.endsWith("adapter")
      ? adapterSec(d.rBot / k)
      : (TAIL_SECS[d.shape!] ?? null);
  const half = f.half.map((q) => (sec ? sec(t, q) : q));
  const all = [
    ...half,
    ...half
      .slice(1, -1)
      .reverse()
      .map(([x, u]): P2 => [-x, u]),
  ];
  return all.map(([x, u]) => [x * k, -u * k]);
}

/** The nearest point to q on a closed outline, the way out of it there, and how far q is outside it (less than 0 inside). */
function nearOutline(
  P: P2[],
  q: P2,
): { at: P2; n: P2; out: number; edge: [P2, P2] } {
  let best = {
    at: P[0],
    n: [1, 0] as P2,
    d: Infinity,
    edge: [P[0], P[0]] as [P2, P2],
  };
  let inside = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const a = P[j];
    const b = P[i];
    const ex = b[0] - a[0];
    const ez = b[1] - a[1];
    const ll = ex * ex + ez * ez || 1;
    const t = Math.max(
      0,
      Math.min(1, ((q[0] - a[0]) * ex + (q[1] - a[1]) * ez) / ll),
    );
    const at: P2 = [a[0] + ex * t, a[1] + ez * t];
    const d = Math.hypot(q[0] - at[0], q[1] - at[1]);
    if (d < best.d) {
      const l = Math.sqrt(ll);
      best = { at, n: [ez / l, -ex / l], d, edge: [a, b] };
    }
    if (a[1] > q[1] !== b[1] > q[1] && q[0] < a[0] + ((q[1] - a[1]) * ex) / ez)
      inside = !inside;
  }
  // (the outline goes round clockwise seen from +Y: each edge's right is out)
  const c = P.reduce((s, p) => [s[0] + p[0], s[1] + p[1]], [0, 0]);
  const mid: P2 = [c[0] / P.length, c[1] / P.length];
  if ((best.at[0] - mid[0]) * best.n[0] + (best.at[1] - mid[1]) * best.n[1] < 0)
    best.n = [-best.n[0], -best.n[1]];
  return {
    at: best.at,
    n: best.n,
    out: inside ? -best.d : best.d,
    edge: best.edge,
  };
}

/**
 * The nearest place on a part's side to l (its own axes), level with l but no further up or down than the part goes: a
 * spaceplane hull's facets, a box's faces, or a round one's skin at its width there. And the way out of it there (level, but
 * on a cone's skin, that leans), how far l is out from it, level (less than 0 inside), and on a flat face, its two ends across.
 */
export function sideNear(
  d: PartDef,
  l: Vec3,
): { at: Vec3; n: Vec3; out: number; edge?: [P2, P2] } {
  const y = Math.max(0, Math.min(d.h, l[1]));
  const sec = sectionAt(d, y);
  if (sec) {
    const s = nearOutline(sec, [l[0], l[2]]);
    return {
      at: [s.at[0], y, s.at[1]],
      n: [s.n[0], 0, s.n[1]],
      out: s.out,
      edge: s.edge,
    };
  }
  if (d.box) {
    const [hx, hz] = d.box;
    const P: P2[] = [
      [hx, -hz],
      [hx, hz],
      [-hx, hz],
      [-hx, -hz],
    ];
    const s = nearOutline(P, [l[0], l[2]]);
    return {
      at: [s.at[0], y, s.at[1]],
      n: [s.n[0], 0, s.n[1]],
      out: s.out,
      edge: s.edge,
    };
  }
  const r = d.rBot + ((d.rTop - d.rBot) * y) / (d.h || 1);
  const h = Math.hypot(l[0], l[2]);
  const u: [number, number] = h > 1e-6 ? [l[0] / h, l[2] / h] : [1, 0];
  // (a cone's skin leans in toward its narrow end)
  const a = Math.atan2(d.rBot - d.rTop, d.h || 1);
  return {
    at: [u[0] * r, y, u[1] * r],
    n: [u[0] * Math.cos(a), Math.sin(a), u[1] * Math.cos(a)],
    out: h - r,
  };
}

/** The nearest point to l (a part's axes) on a flat face of its side (sideNear's edge), at l's height there. */
export function onFace(edge: [P2, P2], l: Vec3, y: number): Vec3 {
  const [a, b] = edge;
  const ex = b[0] - a[0];
  const ez = b[1] - a[1];
  const t = Math.max(
    0,
    Math.min(
      1,
      ((l[0] - a[0]) * ex + (l[2] - a[1]) * ez) / (ex * ex + ez * ez || 1),
    ),
  );
  return [a[0] + ex * t, y, a[1] + ez * t];
}
