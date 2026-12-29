import { Vec3, add, cross, dot, len, norm, scale, sub } from "./vec";

/**
 * Convex pieces of a ship and the geometry between two of them: GJK for how far apart they are (Ericson, "Real-Time
 * Collision Detection", 9.5), and the faces that meet, clipped, for the places they touch.
 */

/** A piece of a ship, craft space. part: whose it is (-1: a fairing's or other cover's). */
export interface Hull {
  part: number;
  /** Which of the joints in its part it goes with (none: it stays with the part). */ link?: number;
  pts: Vec3[];
}
/** A piece where it is now: points, middle and the radius about it. */
export interface Shape {
  part: number;
  pts: Vec3[];
  c: Vec3;
  r: number;
}

export function shapeOf(part: number, pts: Vec3[]): Shape {
  let c: Vec3 = [0, 0, 0];
  for (const p of pts) c = add(c, p);
  c = scale(c, 1 / pts.length);
  let r = 0;
  for (const p of pts) r = Math.max(r, len(sub(p, c)));
  return { part, pts, c, r };
}

/** The point furthest along d. */
function support(s: Shape, d: Vec3): Vec3 {
  let best = s.pts[0];
  let far = -Infinity;
  for (const p of s.pts) {
    const x = p[0] * d[0] + p[1] * d[1] + p[2] * d[2];
    if (x > far) {
      far = x;
      best = p;
    }
  }
  return best;
}

/** A point of A − B, with where it came from on each. */
interface V {
  w: Vec3;
  a: Vec3;
  b: Vec3;
}
/** n: from B to A (unit). a, b: the nearest points. d: the gap, m; below 0, how deep they are in each other. */
export interface Gap {
  d: number;
  n: Vec3;
  a: Vec3;
  b: Vec3;
}

/** The nearest point to the origin on a simplex, keeping only the corners that carry it. */
function nearest(s: V[]): { p: Vec3; s: V[]; l: number[] } {
  if (s.length === 1) return { p: s[0].w, s, l: [1] };
  if (s.length === 2) {
    const [a, b] = s;
    const ab = sub(b.w, a.w);
    const L = dot(ab, ab);
    const t = L > 0 ? -dot(a.w, ab) / L : 0;
    if (t <= 0) return nearest([a]);
    if (t >= 1) return nearest([b]);
    return { p: add(a.w, scale(ab, t)), s, l: [1 - t, t] };
  }
  if (s.length === 3) {
    const [a, b, c] = s;
    const ab = sub(b.w, a.w);
    const ac = sub(c.w, a.w);
    const ap = scale(a.w, -1);
    const d1 = dot(ab, ap);
    const d2 = dot(ac, ap);
    if (d1 <= 0 && d2 <= 0) return nearest([a]);
    const bp = scale(b.w, -1);
    const d3 = dot(ab, bp);
    const d4 = dot(ac, bp);
    if (d3 >= 0 && d4 <= d3) return nearest([b]);
    const vc = d1 * d4 - d3 * d2;
    if (vc <= 0 && d1 >= 0 && d3 <= 0) return nearest([a, b]);
    const cp = scale(c.w, -1);
    const d5 = dot(ab, cp);
    const d6 = dot(ac, cp);
    if (d6 >= 0 && d5 <= d6) return nearest([c]);
    const vb = d5 * d2 - d1 * d6;
    if (vb <= 0 && d2 >= 0 && d6 <= 0) return nearest([a, c]);
    const va = d3 * d6 - d5 * d4;
    if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return nearest([b, c]);
    const sum = va + vb + vc;
    if (!(sum > 1e-30)) return nearest([a, b]);
    const v = vb / sum;
    const w = vc / sum;
    return {
      p: add(a.w, add(scale(ab, v), scale(ac, w))),
      s,
      l: [1 - v - w, v, w],
    };
  }
  // A tetrahedron: the nearest of the faces the origin is outside of; inside all of them, it holds the origin.
  let best: { p: Vec3; s: V[]; l: number[] } | null = null;
  let least = Infinity;
  for (const [i, j, k, o] of [
    [0, 1, 2, 3],
    [0, 1, 3, 2],
    [0, 2, 3, 1],
    [1, 2, 3, 0],
  ]) {
    const n = cross(sub(s[j].w, s[i].w), sub(s[k].w, s[i].w));
    const side = dot(n, sub(s[o].w, s[i].w));
    if (Math.abs(side) > 1e-12 && -dot(n, s[i].w) * side >= 0) continue;
    const r = nearest([s[i], s[j], s[k]]);
    const d = dot(r.p, r.p);
    if (d < least) {
      least = d;
      best = r;
    }
  }
  return best ?? { p: [0, 0, 0], s, l: [0.25, 0.25, 0.25, 0.25] };
}

const DIRS: Vec3[] = [];
for (const x of [-1, 0, 1]) {
  for (const y of [-1, 0, 1])
    for (const z of [-1, 0, 1]) if (x || y || z) DIRS.push(norm([x, y, z]));
}
/** How deep two that are in each other are: the least overlap over a spread of directions. */
function deep(A: Shape, B: Shape): Gap {
  let d = Infinity;
  let n: Vec3 = [0, 1, 0];
  const mid = sub(A.c, B.c);
  const tryOut = (u: Vec3) => {
    const over = dot(support(B, u), u) - dot(support(A, scale(u, -1)), u);
    if (over < d) {
      d = over;
      n = u;
      return true;
    }
    return false;
  };
  for (const u of len(mid) > 1e-6 ? [norm(mid), ...DIRS] : DIRS) tryOut(u);
  // Turned from the best of them until no turn helps: a wide flat face is metres out a few degrees off.
  const turnIn = () => {
    for (let turn = 0.4, i = 0; turn > 0.001 && i < 60; i++) {
      const e1 = norm(cross(Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], n));
      const e2 = cross(n, e1);
      const from = n;
      let better = false;
      for (const e of [e1, scale(e1, -1), e2, scale(e2, -1)])
        better = tryOut(norm(add(from, scale(e, turn)))) || better;
      if (!better) turn /= 2;
    }
  };
  turnIn();
  // Then each one's first two edges and the face between them, both ways: of a box, all its faces. The turning can stick
  // metres out on a wide one. After it, so that the answer is never deeper than without them.
  const stuck = d;
  for (const { pts } of [A, B]) {
    if (pts.length < 3) continue;
    const [e, f] = [sub(pts[1], pts[0]), sub(pts[2], pts[0])];
    for (const u of [e, f, cross(e, f)]) {
      if (len(u) < 1e-9) continue;
      tryOut(norm(u));
      tryOut(norm(scale(u, -1)));
    }
  }
  if (d < stuck) turnIn();
  const a = support(A, scale(n, -1));
  const b = add(a, scale(n, d));
  return { d: -Math.max(0, d), n, a, b };
}

/** How far apart two pieces are. */
export function gap(A: Shape, B: Shape): Gap {
  const at = (d: Vec3): V => {
    const a = support(A, scale(d, -1));
    const b = support(B, d);
    return { a, b, w: sub(a, b) };
  };
  let s: V[] = [at(sub(A.c, B.c))];
  let p = s[0].w;
  let l = [1];
  for (let i = 0; i < 32; i++) {
    const dd = dot(p, p);
    if (dd < 1e-10) return deep(A, B);
    const v = at(p);
    if (
      dd - dot(p, v.w) <= 1e-6 * dd + 1e-10 ||
      s.some((x) => x.w[0] === v.w[0] && x.w[1] === v.w[1] && x.w[2] === v.w[2])
    ) {
      break;
    }
    const next = nearest([...s, v]);
    if (next.s.length === 4) return deep(A, B);
    if (dot(next.p, next.p) >= dd) break;
    ({ p, s, l } = next);
  }
  const d = len(p);
  if (d < 1e-5) return deep(A, B);
  let a: Vec3 = [0, 0, 0];
  let b: Vec3 = [0, 0, 0];
  s.forEach((x, i) => {
    a = add(a, scale(x.a, l[i]));
    b = add(b, scale(x.b, l[i]));
  });
  return { d, n: scale(p, 1 / d), a, b };
}

// ---- Where they touch ---------------------------------------------------------------------------------------------
/** m a corner may lie behind the foremost and still be of the face that meets. */
const FLAT = 0.03;
type P2 = [number, number];
/** The corners of the face of s that looks along n, in the plane's own axes, in order round it. */
function face(s: Shape, n: Vec3, e1: Vec3, e2: Vec3): P2[] {
  let top = -Infinity;
  for (const p of s.pts) top = Math.max(top, dot(p, n));
  const flat: P2[] = [];
  for (const p of s.pts)
    if (dot(p, n) > top - FLAT)
      flat.push([dot(sub(p, s.c), e1), dot(sub(p, s.c), e2)]);
  if (flat.length < 3) return flat;
  // Their hull (monotone chain).
  flat.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turn = (o: P2, a: P2, b: P2) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (pts: P2[]) => {
    const out: P2[] = [];
    for (const p of pts) {
      while (
        out.length > 1 &&
        turn(out[out.length - 2], out[out.length - 1], p) <= 1e-9
      )
        out.pop();
      out.push(p);
    }
    out.pop();
    return out;
  };
  const round = [...half(flat), ...half([...flat].reverse())];
  return round.length ? round : [flat[0]];
}
/** What of polygon (or line) a lies within convex polygon b. */
function clip(a: P2[], b: P2[]): P2[] {
  let out = a;
  for (let i = 0; i < b.length && out.length; i++) {
    const p = b[i];
    const q = b[(i + 1) % b.length];
    const side = (x: P2) =>
      (q[0] - p[0]) * (x[1] - p[1]) - (q[1] - p[1]) * (x[0] - p[0]);
    const next: P2[] = [];
    for (let k = 0; k < out.length; k++) {
      const x = out[k];
      const y = out[(k + 1) % out.length];
      const sx = side(x);
      const sy = side(y);
      if (sx >= -1e-6) next.push(x);
      if (sx * sy < -1e-12) {
        const t = sx / (sx - sy);
        next.push([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t]);
      }
    }
    out = next;
  }
  return out;
}
export interface Spot {
  p: Vec3;
  d: number;
}
/** The places two pieces that are close touch: where their faces overlap, else the nearest points. */
export function touches(A: Shape, B: Shape, g: Gap): Spot[] {
  const n = g.n;
  const mid = scale(add(g.a, g.b), 0.5);
  const e1 = norm(cross(Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], n));
  const e2 = cross(n, e1);
  const fb = face(B, n, e1, e2);
  const fa = face(A, scale(n, -1), e1, e2);
  if (fa.length >= 2 && fb.length >= 2 && (fa.length > 2 || fb.length > 2)) {
    // Both in B's frame of the plane.
    const off: P2 = [dot(sub(A.c, B.c), e1), dot(sub(A.c, B.c), e2)];
    const at = fa.map(([x, y]): P2 => [x + off[0], y + off[1]]);
    let in_ = fb.length > 2 ? clip(at, fb) : clip(fb, at);
    if (in_.length > 6)
      in_ = [0, 1, 2, 3, 4, 5].map(
        (i) => in_[Math.floor((i * in_.length) / 6)],
      );
    if (in_.length) {
      const m: P2 = [dot(sub(mid, B.c), e1), dot(sub(mid, B.c), e2)];
      return in_.map(([x, y]) => ({
        p: add(mid, add(scale(e1, x - m[0]), scale(e2, y - m[1]))),
        d: g.d,
      }));
    }
  }
  return [{ p: mid, d: g.d }];
}
