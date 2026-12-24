import { FIT } from "./fit";
import { girth } from "./surfaces";
import { CTRLS, FINS, WINGS, squash } from "./stockParts";
import { PART, type PartDef } from "../vessel/catalog";
import {
  add,
  conj,
  cross,
  dot,
  norm,
  qFromBasis,
  qRotate,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "../sim/vec";
import { MOST_SLOTS, type Slot } from "../vessel/shapedWing";

// A plane's wings and tail surfaces from KSP: the outline of each of its panels at our size, the outline of the panels that make
// one wing together, and where that goes: its root on the side of the hull, a control surface on the trailing edge of its wing.
// Outlines come from KSP's own parts where the player has converted them (in this browser); they are never kept here.
// Where they haven't, an outline of the area KSP's has (stockParts.ts WINGS, CTRLS, FINS), of the shape its kind has.

/**
 * A panel's outline at our size, in its own axes: x out from the root (0) to span, y from the trailing edge at the root (0)
 * to its leading edge there (root). at: where the KSP part's own origin is in them; x, y: which of the KSP part's axes those are.
 * guessed: not from KSP's part, so which way along them it reaches is not known.
 */
export interface Outline {
  root: number;
  tip: number;
  span: number;
  sweep: number;
  at: [number, number];
  x: Vec3;
  y: Vec3;
  /** KSP's share of it that turns. */ flap?: number;
  guessed?: true;
}
/** Of the KSP parts converted here: by their names (squashed). */
export function kspOutlines(): Map<string, Outline> {
  const out = new Map<string, Outline>();
  for (const d of PART.values()) {
    const f = d.fin;
    if (!d.plugin?.startsWith("ksp-") || !d.origin || f?.shape !== "plate")
      continue;
    // (one sized here has its figures at our size already)
    const s = d.origin.fit ? 1 : FIT;
    const tq = conj(d.origin.turn);
    out.set(squash(d.id.slice(d.id.indexOf(".") + 1)), {
      root: d.h * s,
      tip: f.tip * s,
      span: f.span * s,
      sweep: f.sweep * s,
      at: [d.origin.at[0] * s, d.origin.at[1] * s],
      x: qRotate(tq, [1, 0, 0]),
      y: qRotate(tq, [0, 1, 0]),
      ...(f.flap ? { flap: f.flap } : {}),
    });
  }
  return out;
}
/** Shapes of ours for a kind: span over mean chord, tip chord over root, how far the leading edge leans back (degrees). */
const LIKE = {
  straight: [2.6, 0.6, 3],
  swept: [2.2, 0.45, 30],
  delta: [1.1, 0.12, 52],
  ctrl: [3, 1, 0],
  fin: [1.2, 0.3, 40],
} as const;
/** Where KSP has none converted: an outline of the area it says, of the shape of its kind; its origin at its root (a wing or fin) or at its hinge (a control surface). */
export function guessOutline(key: string): Outline | undefined {
  const w = WINGS.get(key);
  const fin = FINS.get(key);
  if (w?.plan) {
    const [root, tip, span, sweep] = w.plan.map((x) => x * FIT);
    return {
      root,
      tip,
      span,
      sweep,
      at: [0, 0.45 * root],
      x: [1, 0, 0],
      y: [0, 1, 0],
      guessed: true,
    };
  }
  const c = CTRLS.get(key);
  const a = w?.area ?? fin ?? c?.area;
  if (!a) return undefined;
  const [ar, taper, lean] = LIKE[w?.shape ?? (fin ? "fin" : "ctrl")];
  const area = a * FIT ** 2;
  const span = c ? c.long * FIT : Math.sqrt(area * ar);
  const root = (2 * area) / span / (1 + taper);
  return {
    root,
    tip: root * taper,
    span,
    sweep: span * Math.tan((lean * Math.PI) / 180),
    at: w || fin ? [0, 0.45 * root] : [span / 2, root],
    x: [1, 0, 0],
    y: [0, 1, 0],
    ...(w || fin ? {} : { flap: 1 }),
    guessed: true,
  };
}
/** Of one of ours: its own fin's outline, its origin in the middle of its root. */
export function fixedOutline(d: PartDef): Outline | undefined {
  const f = d.fin;
  if (f?.shape !== "plate") return undefined;
  return {
    root: d.h,
    tip: f.tip,
    span: f.span,
    sweep: f.sweep,
    at: [0, d.h / 2],
    x: [1, 0, 0],
    y: [0, 1, 0],
    guessed: true,
  };
}

/** A surface's axes, craft space: out along its span, toward its leading edge, and u × c. */
export interface Frame {
  u: Vec3;
  c: Vec3;
  n: Vec3;
}
const neg = (v: Vec3): Vec3 => [-v[0], -v[1], -v[2]];
/** As the file has it turned (q, then to craft space by dir). One guessed reaches away from what it hangs on (out) and leads toward ahead. */
export function frameOf(
  o: Outline,
  q: Quat,
  dir: (v: Vec3) => Vec3,
  out: Vec3,
  ahead: Vec3,
): Frame {
  let u = norm(dir(qRotate(q, o.x)));
  let c = norm(dir(qRotate(q, o.y)));
  if (o.guessed) {
    if (dot(u, out) < 0) u = neg(u);
    if (dot(c, ahead) < 0) c = neg(c);
  }
  return { u, c, n: cross(u, c) };
}
/** Its corners, craft space, with the KSP part's origin at O: the root's trailing and leading edge, the tip's leading and trailing edge. */
export function cornersOf(o: Outline, f: Frame, O: Vec3): Vec3[] {
  const P = (x: number, y: number) =>
    add(O, add(scale(f.u, x - o.at[0]), scale(f.c, y - o.at[1])));
  return [
    P(0, 0),
    P(0, o.root),
    P(o.span, o.root - o.sweep),
    P(o.span, o.root - o.sweep - o.tip),
  ];
}
/** A wing's outline, in its frame: chords at the root and tip, span, and the leading edge's sweep back at the tip. */
export interface Planform {
  root: number;
  tip: number;
  span: number;
  sweep: number;
}
/** Where the line s out along u crosses a four-cornered outline, as far toward the leading edge (along c) as lo to hi; null: it doesn't. */
function across(q: [number, number][], s: number): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (let k = 0; k < q.length; k++) {
    const [a, b] = [q[k], q[(k + 1) % q.length]];
    if ((a[0] - s) * (b[0] - s) > 0 || a[0] === b[0]) continue;
    const y = a[1] + ((s - a[0]) / (b[0] - a[0])) * (b[1] - a[1]);
    lo = Math.min(lo, y);
    hi = Math.max(hi, y);
  }
  return lo <= hi ? [lo, hi] : null;
}
/**
 * The outline of panels together as one wing in frame f: as near their leading and trailing edges as two straight lines go that end
 * where the outermost does, so that it narrows as they do, and of their area. te: its root's trailing edge, craft space. */
export function unite(f: Frame, quads: Vec3[][]): { plan: Planform; te: Vec3 } {
  const O = quads[0][0];
  const flat = quads.map((q) =>
    q.map(
      (p) => [dot(sub(p, O), f.u), dot(sub(p, O), f.c)] as [number, number],
    ),
  );
  const ss = flat.flat().map((p) => p[0]);
  const s0 = Math.min(...ss);
  const s1 = Math.max(...ss);
  const span = Math.max(0.05, s1 - s0);
  const N = 40;
  const at: [number, number, number][] = [];
  for (let k = 0; k < N; k++) {
    const s = s0 + ((k + 0.5) / N) * span;
    let lo = Infinity;
    let hi = -Infinity;
    for (const q of flat) {
      const x = across(q, s);
      if (x) [lo, hi] = [Math.min(lo, x[0]), Math.max(hi, x[1])];
    }
    if (lo <= hi) at.push([s - s0, lo, hi]);
  }
  // the least squares line through each edge, from where it is at the tip
  const n = at.length;
  const end = at[n - 1] ?? [span, 0, 0.05];
  const slope = (k: 1 | 2) => {
    const d = at.reduce((a, p) => a + (p[0] - end[0]) ** 2, 0);
    return d > 1e-9
      ? at.reduce((a, p) => a + (p[0] - end[0]) * (p[k] - end[k]), 0) / d
      : 0;
  };
  const [bt, bl] = [slope(1), slope(2)];
  const edge = (k: 1 | 2, b: number, s: number) => end[k] + b * (s - end[0]);
  // as much area as they have, by the chord at the root; where that is more than any of them has, by the tip's
  const mean = at.reduce((a, p) => a + p[2] - p[1], 0) / (n || 1);
  const most = Math.max(0.05, ...at.map((p) => p[2] - p[1]));
  let tip = Math.max(0, edge(2, bl, span) - edge(1, bt, span));
  const root = Math.max(0.05, Math.min(most, 2 * mean - tip));
  const more = Math.max(0, 2 * mean - root) - tip;
  const lead = edge(2, bl, span) + more / 2;
  tip += more;
  const mid = (edge(1, bt, 0) + edge(2, bl, 0)) / 2;
  return {
    plan: { root, tip, span, sweep: mid + root / 2 - lead },
    te: add(O, add(scale(f.u, s0), scale(f.c, mid - root / 2))),
  };
}
/** A wing as it is put: its frame, outline and root's trailing edge (craft space). */
export interface Laid {
  f: Frame;
  plan: Planform;
  te: Vec3;
}
/** How far back the trailing edge is s out along a wing's span, from its root's (its own y). */
const edgeAt = (p: Planform, s: number) => {
  const k = Math.max(0, Math.min(1, s / p.span));
  return p.root - p.sweep * k - (p.root + (p.tip - p.root) * k);
};
/**
 * A control surface (its outline, and its corners, craft space) on the trailing edge of the wing w it hangs on: as far out
 * along w as the file has it, its chords its own, its leading edge along w's trailing edge, within w's span (where it fits).
 * null: it lies across w's span, not along it.
 */
export function onEdge(w: Laid, o: Outline, quad: Vec3[]): Laid | null {
  const along = (p: Vec3) => dot(sub(p, w.te), w.f.u);
  const s0 = (along(quad[0]) + along(quad[1])) / 2;
  const s1 = (along(quad[2]) + along(quad[3])) / 2;
  if (Math.abs(s1 - s0) < 0.7 * o.span) return null;
  const turned = s1 < s0;
  const [r, t] = turned ? [o.tip, o.root] : [o.root, o.tip];
  const span = w.plan.span;
  const a = Math.max(0, Math.min(Math.min(s0, s1), span - o.span));
  return {
    f: w.f,
    plan: {
      root: Math.max(0.05, r),
      tip: Math.max(0.05, t),
      span: o.span,
      sweep: ((edgeAt(w.plan, 0) - edgeAt(w.plan, span)) * o.span) / span,
    },
    te: add(w.te, add(scale(w.f.u, a), scale(w.f.c, edgeAt(w.plan, a) - r))),
  };
}
/** The slots in a wing's trailing edge for its control surfaces (at: which is in which), and how much deeper the wing is for them, as a share of its chord. */
export interface Row {
  slots: Slot[];
  deeper: number;
  at: Map<number, number>;
}
const r2 = (x: number) => Math.round(x * 100) / 100;
/** Where a control surface has its hinge on a wing (both as the file has them): how far out it starts, and how far its middle is ahead of the trailing edge, as a share of the wing's chord there. null: it lies across the wing. */
export function hingeOn(
  w: Laid,
  o: Outline,
  quad: Vec3[],
): { from: number; ahead: number } | null {
  const [a, b] = [quad[1], quad[2]].map((p) => {
    const d = sub(p, w.te);
    return [dot(d, w.f.u), dot(d, w.f.c)];
  });
  if (Math.abs(b[0] - a[0]) < 0.6 * o.span) return null;
  const s = (a[0] + b[0]) / 2;
  const at = Math.max(0, Math.min(w.plan.span, s));
  const chord =
    w.plan.root + ((w.plan.tip - w.plan.root) * at) / w.plan.span || 1;
  return {
    from: s - o.span / 2,
    ahead: ((a[1] + b[1]) / 2 - edgeAt(w.plan, at)) / chord,
  };
}
/** One left out of the trailing edge's row and farther ahead than this share of the chord is on the leading edge; one farther than the other never is in the row. (Where the wing's shape is a guess, so is this: what tells most is whether another is behind it.) */
const FRONT = 0.6;
const NEVER = 0.9;
export const inFront = (h: { ahead: number }) => h.ahead > FRONT;
/**
 * The control surfaces on one wing's trailing edge, each in a slot of its own size where the file has it. The wing is deeper by
 * what they have together, more where it is deep, so that its trailing edge and theirs are one line. What lies over another there is left out.
 * short: they stop short of its tip, which has a winglet. null: none goes there.
 */
export function rowOf(
  w: Laid,
  on: { c: number; o: Outline; from: number; ahead: number }[],
  short: boolean,
): Row | null {
  const span = w.plan.span;
  const most = Math.floor((span - (short ? 0.03 * span : 0)) * 100) / 100;
  const row: { c: number; from: number; long: number; area: number }[] = [];
  for (const x of [...on].sort((a, b) => a.ahead - b.ahead)) {
    if (x.ahead > NEVER || row.length === MOST_SLOTS) continue;
    const over = row.some(
      (y) =>
        Math.min(y.from + y.long, x.from + x.o.span) -
          Math.max(y.from, x.from) >
        0.5 * Math.min(y.long, x.o.span),
    );
    if (over) continue;
    row.push({
      c: x.c,
      from: x.from,
      long: x.o.span,
      area: ((x.o.root + x.o.tip) / 2) * x.o.span,
    });
  }
  if (!row.length) return null;
  row.sort((a, b) => a.from - b.from);
  // side by side: outward from the root, then back in from the tip; shorter only where they don't fit
  const k = Math.min(1, most / row.reduce((a, x) => a + x.long, 0));
  let end = 0;
  for (const x of row) {
    x.long *= k;
    x.from = Math.max(end, x.from);
    end = x.from + x.long;
  }
  end = most;
  for (const x of [...row].reverse()) {
    x.from = Math.max(0, Math.min(end - x.long, x.from));
    end = x.from;
  }
  const deeper =
    row.reduce((a, x) => a + x.area, 0) /
    ((span * (w.plan.root + w.plan.tip)) / 2);
  const slots: Slot[] = [];
  const at = new Map<number, number>();
  for (const x of row) {
    const from = Math.max(slots.at(-1)?.[1] ?? 0, r2(x.from));
    const to = Math.min(most, r2(x.from + x.long));
    const chord = Math.min(
      ...[from, to].map(
        (s) => w.plan.root + ((w.plan.tip - w.plan.root) * s) / span,
      ),
    );
    if (to - from < 0.1) continue;
    at.set(x.c, slots.length);
    slots.push([
      from,
      to,
      r2(Math.max(0.1, Math.min(x.area / x.long, 0.6 * chord * (1 + deeper)))),
    ]);
  }
  return slots.length ? { slots, deeper, at } : null;
}
/** One of that row, in its slot. */
export function inSlot(w: Laid, row: Row, c: number): Laid {
  const [a, b, deep] = row.slots[row.at.get(c)!];
  const { root, tip, span } = w.plan;
  const rear = (s: number) =>
    edgeAt(w.plan, s) - row.deeper * (root + ((tip - root) * s) / span);
  return {
    f: w.f,
    plan: {
      root: deep,
      tip: deep,
      span: b - a,
      sweep: rear(a) - rear(b),
    },
    te: add(w.te, add(scale(w.f.u, a), scale(w.f.c, rear(a)))),
  };
}
/** One in the middle of a wing: in its plane, and moved ahead where it would reach out behind (the wing's edge here is a straight line, KSP's needn't be). */
export function within(w: Laid, x: Laid): Laid {
  const { span, root, tip, sweep } = x.plan;
  const ends = [
    x.te,
    add(x.te, add(scale(x.f.u, span), scale(x.f.c, root - sweep - tip))),
  ];
  const short = ends.map((p) => {
    const d = sub(p, w.te);
    const s = Math.max(0, Math.min(w.plan.span, dot(d, w.f.u)));
    return edgeAt(w.plan, s) + 0.5 * root - dot(d, w.f.c);
  });
  return {
    ...x,
    te: add(
      x.te,
      add(
        scale(w.f.c, Math.max(0, ...short)),
        scale(w.f.n, dot(sub(w.te, x.te), w.f.n)),
      ),
    ),
  };
}
/** One on the leading edge: along it, a little proud of it. */
export function onFront(w: Laid, o: Outline, from: number): Laid {
  const long = Math.min(o.span, w.plan.span);
  const a = Math.max(0, Math.min(w.plan.span - long, from));
  const deep = (o.root + o.tip) / 2;
  const back = w.plan.sweep / w.plan.span;
  return {
    f: w.f,
    plan: { root: deep, tip: deep, span: long, sweep: back * long },
    te: add(
      w.te,
      add(scale(w.f.u, a), scale(w.f.c, w.plan.root - back * a - 0.85 * deep)),
    ),
  };
}
/**
 * How far along u the middle of a root (p, craft space) goes to meet the side of the hull it hangs on (pose and part): out of it
 * if it was inside, in to it if it was off. null: that way never meets its side.
 */
export function toSide(
  p: Vec3,
  u: Vec3,
  body: { p: Vec3; q: Quat },
  d: PartDef,
): number | null {
  const l = qRotate(conj(body.q), sub(p, body.p));
  const v = qRotate(conj(body.q), u);
  if (d.box) {
    const [hx, hz] = d.box;
    let t = Infinity;
    if (Math.abs(v[0]) > 1e-6)
      t = Math.min(t, (Math.sign(v[0]) * hx - l[0]) / v[0]);
    if (Math.abs(v[2]) > 1e-6)
      t = Math.min(t, (Math.sign(v[2]) * hz - l[2]) / v[2]);
    if (!Number.isFinite(t)) return null;
    const x = l[0] + t * v[0];
    const z = l[2] + t * v[2];
    return Math.abs(x) <= hx + 0.05 && Math.abs(z) <= hz + 0.05 ? t : null;
  }
  const r = girth(d, l[1]);
  const a = v[0] * v[0] + v[2] * v[2];
  const b = 2 * (l[0] * v[0] + l[2] * v[2]);
  const c = l[0] * l[0] + l[2] * l[2] - r * r;
  const disc = b * b - 4 * a * c;
  if (a < 1e-6 || disc < 0) return null;
  return (-b + Math.sqrt(disc)) / (2 * a);
}
/** The pose of one of ours laid so: its root (x = -srfR) on the root's trailing edge. */
export const laidPose = (w: Laid, srfR: number) => ({
  p: add(w.te, scale(w.f.u, srfR)),
  q: qFromBasis(w.f.u, w.f.c, w.f.n),
});
/** Its mirror image left for right (across x = 0). */
export function mirrorOf(w: Laid): Laid {
  const m = (v: Vec3): Vec3 => [-v[0], v[1], v[2]];
  const u = m(w.f.u);
  const c = m(w.f.c);
  return { f: { u, c, n: cross(u, c) }, plan: w.plan, te: m(w.te) };
}
