import { BODIES } from "../sim/bodies";
import { add, cross, dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { isRunway } from "./base";
import { outside, planOf, SMALL, streetEnds, streetHalf } from "./cityPlan";
import { LAMPS, OF_ROAD } from "./cube";
import { cities, natural, sampleTerrain, type City } from "./height";
import { ROADS } from "./roadList";
import { LOT, inShackAt } from "./shack";
import type { Placed } from "./sites";
import { alongOf, towns } from "./towns";

/**
 * The roads of Tellus: country roads from town to town and from the radio shack of every base to the town that is easiest to
 * get to, and highways out of the cities, on through the towns to the next city. A way is looked for over the ground, which
 * keeps to gentle slopes and off the water. For the places that are always there that was done once (roadList.ts, written by
 * test/fly/roads.ts), so that here only its turns are read; for a base it is done when its ground is made. A road is only
 * paint on the ground (chunkWorker.ts gives each corner of a tile how far it is from the middle of one). Pure maths.
 */
const R = BODIES[0].radius;
/** Of a country road and of a highway. half: m from its middle to its edge. steep: the most the ground under it may slope, any way. */
export const KINDS = [
  { half: 2.9, steep: 0.15 },
  { half: 6.6, steep: 0.1 },
] as const;
export type Kind = 0 | 1;
/** m: no road is longer than this as the crow flies, unless it joins two networks that would hang apart. */
export const LONGEST = 60_000;
/** Lower than this the ground is too near the water. */
const DRY = 2.5;

export interface Road {
  kind: Kind;
  /** Points along its middle, unit directions, some 100 m apart; and how far along each is, m. */
  at: Vec3[];
  s: number[];
  /** m of it at either end that lie under the streets of a place. */
  under: [number, number];
  /** m from the middle of a highway to its edge where it goes over into the street at either end. */
  ends: [number, number];
  /** A ball that holds it: its middle, and how far it reaches, m. */
  mid: Vec3;
  reach: number;
}

export const apart = (a: Vec3, b: Vec3) => len(sub(a, b)) * R;

/** 0 to 1, by place, over a km or two: what a road goes round where the ground itself gives no reason to wind. */
const whim = ([x, y, z]: Vec3) =>
  0.5 +
  0.25 * Math.sin((x * R) / 410 + 2 * Math.sin((y * R) / 730)) +
  0.25 * Math.sin((z * R) / 530 + 2 * Math.sin((x * R) / 610));

/** How much the ground at d slopes, whichever way: 0.1 is 10 m in 100. */
export function slopeAt(d: Vec3, h = natural(0, d, R).h) {
  const by = 30;
  const e = norm(cross([0, 1, 0], d));
  const n = cross(d, e);
  const up = (v: Vec3) => natural(0, norm(add(d, scale(v, by / R))), R).h - h;
  return Math.hypot(up(e), up(n)) / by;
}

/** The sixteen ways a road can go on from a point of its grid: to the eight round it, and to the eight a knight could go to. */
const TURNS: [number, number][] = [];
for (let i = -2; i <= 2; i++)
  for (let j = -2; j <= 2; j++)
    if (Math.abs(i) + Math.abs(j) <= 3 && (i % 2 || j % 2)) TURNS.push([i, j]);

/** A grid laid along the line from a to b. */
function gridOf(a: Vec3, b: Vec3) {
  const L = apart(a, b);
  const cell = Math.min(420, Math.max(110, L / 64));
  const past = 10; // cells round the ends
  const nu = Math.ceil(L / cell) + 2 * past + 1;
  const nv = 2 * Math.ceil((0.38 * L) / cell + past) + 1;
  const mid = (nv - 1) / 2;
  const up = norm(add(a, b));
  const u = norm(sub(b, a));
  const v = cross(up, u);
  const step = L / Math.round(L / cell);
  const goal = [past + Math.round(L / step), mid] as const;
  const dirOf = (i: number, j: number) =>
    norm(
      add(
        a,
        add(
          scale(u, ((i - past) * step) / R),
          scale(v, ((j - mid) * step) / R),
        ),
      ),
    );
  return { L, nu, nv, step, start: [past, mid] as const, goal, dirOf };
}
/** The points of a way from a to b, by its turns. */
export function follow(a: Vec3, b: Vec3, turns: number[]): Vec3[] {
  const { start, dirOf } = gridOf(a, b);
  let [i, j] = start;
  const out = [a];
  for (const t of turns.slice(0, -1)) {
    i += TURNS[t][0];
    j += TURNS[t][1];
    out.push(dirOf(i, j));
  }
  return [...out, b];
}
/** The way from a to b by the cheapest steps: its turns, or null: there is none on ground that slopes no more than this. */
export function way(
  a: Vec3,
  b: Vec3,
  steep: number,
  shut?: (d: Vec3) => boolean,
  far = 9000,
): number[] | null {
  const { L, nu, nv, step, start, goal, dirOf } = gridOf(a, b);
  if (L < 500) return [0];
  const H = new Float32Array(nu * nv).fill(NaN);
  /** Its height; -1: no road there. */
  const height = (k: number) => {
    if (Number.isNaN(H[k])) {
      const d = dirOf(Math.floor(k / nv), k % nv);
      const h = shut?.(d) ? -1 : natural(0, d, R).h;
      H[k] = h >= DRY && slopeAt(d, h) > steep ? -1 : h;
    }
    return H[k];
  };
  const best = new Float32Array(nu * nv).fill(Infinity);
  const by = new Int8Array(nu * nv).fill(-1);
  const from0 = start[0] * nv + start[1];
  const to = goal[0] * nv + goal[1];
  best[from0] = 0;
  // A heap of [cost so far and at least to go, where].
  const heap: [number, number][] = [[0, from0]];
  const push = (x: [number, number]) => {
    let i = heap.push(x) - 1;
    while (i && heap[(i - 1) >> 1][0] > heap[i][0]) {
      const p = (i - 1) >> 1;
      [heap[p], heap[i]] = [heap[i], heap[p]];
      i = p;
    }
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      heap[0] = last;
      for (let i = 0; ;) {
        let m = i;
        for (const c of [2 * i + 1, 2 * i + 2])
          if (c < heap.length && heap[c][0] < heap[m][0]) m = c;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]];
        i = m;
      }
    }
    return top;
  };
  // (Where there is none, that is found out by looking everywhere: not for long.)
  for (let looked = 0; heap.length && looked < far;) {
    const [f, k] = pop();
    const left = Math.hypot(goal[0] - Math.floor(k / nv), goal[1] - (k % nv));
    if (f > best[k] + left * step + 0.01) continue; // (a cheaper way there has been found since)
    looked++;
    if (k === to) {
      const out: number[] = [];
      for (let q = k; q !== from0;) {
        out.push(by[q]);
        q -= TURNS[by[q]][0] * nv + TURNS[by[q]][1];
      }
      return out.reverse();
    }
    const [i, j] = [Math.floor(k / nv), k % nv];
    const h = k === from0 ? natural(0, a, R).h : height(k);
    TURNS.forEach(([di, dj], t) => {
      const [x, y] = [i + di, j + dj];
      if (x < 0 || y < 0 || x >= nu || y >= nv) return;
      const q = x * nv + y;
      if (best[q] <= best[k]) return;
      const hq = q === to ? natural(0, b, R).h : height(q);
      if (hq < DRY && q !== to) return;
      const m = Math.hypot(di, dj) * step;
      const grade = Math.abs(hq - h) / m;
      if (grade > steep) return;
      const cost =
        best[k] +
        m *
          (1 +
            0.45 * whim(dirOf(x, y)) +
            (grade / (0.3 * steep)) ** 2 +
            Math.max(0, hq - 900) / 400);
      if (cost >= best[q]) return;
      best[q] = cost;
      by[q] = t;
      push([cost + Math.hypot(goal[0] - x, goal[1] - y) * step, q]);
    });
  }
  return null;
}
/** From p to q in three steps, without q: the straight piece on which every road on this side of a town leaves it, so that they part at a junction. */
const lead = (p: Vec3, q: Vec3) =>
  [0, 1 / 3, 2 / 3].map((t) => norm(add(scale(p, 1 - t), scale(q, t))));
/** All of a road, from its gate in one place to its gate in the other. */
export const course = (
  [a0, a1]: readonly Vec3[],
  [b0, b1]: readonly Vec3[],
  turns: number[],
  /** The ways from their streets out to a1 and b1, if they aren't straight. */
  a?: Vec3[],
  b?: Vec3[],
) =>
  eased([
    ...(a ?? lead(a0, a1)),
    ...follow(a1, b1, turns),
    ...[...(b ?? lead(b0, b1))].reverse(),
  ]);
/** Where along these points the ground slopes too much, or is too near the water: looked at every 40 m. Its ends are in a town, on ground made level. */
export function tooSteep(at: Vec3[], steep: number): Vec3[] {
  const bad: Vec3[] = [];
  const last = at[at.length - 1];
  for (let i = 0; i + 1 < at.length; i++) {
    const n = Math.max(1, Math.round(apart(at[i], at[i + 1]) / 40));
    for (let t = 0; t < n; t++) {
      const d = norm(add(scale(at[i], 1 - t / n), scale(at[i + 1], t / n)));
      if (Math.min(apart(d, at[0]), apart(d, last)) < 300) continue;
      const { h } = natural(0, d, R);
      if (h < DRY * 0.6 || slopeAt(d, h) > steep * 1.35) bad.push(d);
    }
  }
  return bad;
}
/** The same way looked for again, round whatever turned out too steep between the points of the grid. a0, b0: where it comes from and goes to beyond them. */
export function gentle(
  [a0, a1]: Vec3[],
  [b0, b1]: Vec3[],
  steep: number,
  tries: number,
  shut?: (d: Vec3) => boolean,
  far?: number,
): number[] | null {
  const no: Vec3[] = [];
  for (let n = 0; n < tries; n++) {
    const w = way(
      a1,
      b1,
      steep,
      (d) => !!shut?.(d) || no.some((x) => apart(x, d) < 160),
      far,
    );
    if (!w) return null;
    const bad = tooSteep(course([a0, a1], [b0, b1], w), steep);
    if (!bad.length) return w;
    no.push(...bad);
  }
  return null;
}

/** Rounded off, with its ends kept, and not into the water. */
export function eased(p: Vec3[]): Vec3[] {
  let at = p;
  for (let n = 0; n < 4; n++)
    at = at.map((d, i) => {
      if (!i || i === at.length - 1) return d;
      const e = norm(add(scale(d, 2), add(at[i - 1], at[i + 1])));
      return natural(0, e, R).h < DRY ? d : e;
    });
  for (let n = 0; n < 2; n++)
    at = at.flatMap((d, i) => {
      const e = at[i + 1];
      if (!e) return [d];
      const cut = (t: number) => norm(add(scale(d, 1 - t), scale(e, t)));
      return i
        ? i === at.length - 2
          ? [cut(0.25)] // (its end comes by itself)
          : [cut(0.25), cut(0.75)]
        : [d, cut(0.75)];
    });
  return at;
}
function made(
  points: Vec3[],
  kind: Kind,
  under: [number, number],
  ends: [number, number] = [STREET, STREET],
): Road {
  const s = [0];
  for (let i = 1; i < points.length; i++)
    s.push(s[i - 1] + apart(points[i - 1], points[i]));
  const mid = points[points.length >> 1];
  return {
    kind,
    at: points,
    s,
    under,
    ends,
    mid,
    reach: points.reduce((m, d) => Math.max(m, apart(d, mid)), 0) + 10,
  };
}

/** The streets of a small town end somewhere between these shares of its size: a road starts under them and is seen from there on. */
const STREETS = [0.65, 0.9];
const under = (c: City) =>
  c.r >= SMALL ? 0 : planOf(c).edge * (STREETS[1] - STREETS[0]);
/** Where a road from `toward` comes into a place: along its highway, or up to the edge of a city. And a point before that, to come in straight. */
export function gate(c: City, toward: Vec3): [Vec3, Vec3] {
  const g = planOf(c);
  if (c.r >= SMALL) {
    const w = sub(toward, c.dir);
    const out = norm(sub(w, scale(c.dir, dot(w, c.dir))));
    return [
      norm(add(c.dir, scale(out, (g.edge * 0.9) / R))),
      norm(add(c.dir, scale(out, (g.edge + 500) / R))),
    ];
  }
  const x = alongOf(c);
  const z = cross(c.dir, x);
  const k = dot(x, sub(toward, c.dir)) < 0 ? -1 : 1;
  const on = (m: number) =>
    norm(add(c.dir, add(scale(x, (k * m) / R), scale(z, (0.5 * g.pitch) / R))));
  return [on(g.edge * STREETS[0]), on(g.edge + 350)];
}

/** A way from the end of a street of a city: its points, m of it that lie under the street, and m from the middle of that street to its edge. */
interface Way {
  at: Vec3[];
  under: number;
  half: number;
}
/** m further than the nearest street that a highway goes for a parkway. */
const FOR_WIDE = 1500;
/** m a road goes straight on from its street before it turns. */
const STRAIGHT = 90;
const ways = new Map<string, Way | null>();
/**
 * How a road that comes to the point `from` outside a city goes on into it: in a bend round to the end of one of its streets,
 * and straight on into that. A highway rather to a parkway. Null: into a small town, or there is no way (it then goes
 * straight for the middle, `gate`).
 */
function into(c: City, from: Vec3, kind: Kind): Way | null {
  if (c.r < SMALL) return null;
  const key = `${c.seed} ${kind} ${from.join()}`;
  const had = ways.get(key);
  if (had !== undefined) return had;
  const g = planOf(c);
  const x = alongOf(c);
  const z = cross(c.dir, x);
  const to = sub(from, c.dir);
  const P = [dot(to, x) * R, dot(to, z) * R];
  const far = Math.hypot(P[0], P[1]);
  const on = ([u, v]: number[]) =>
    norm(add(c.dir, add(scale(x, u / R), scale(z, v / R))));
  const free = ([u, v]: number[]) => {
    for (const a of [-18, 18])
      for (const b of [-18, 18])
        if (
          !outside(
            c,
            g,
            Math.round((u + a) / g.pitch),
            Math.round((v + b) / g.pitch),
          )
        )
          return false;
    return true;
  };
  const picks = streetEnds(c)
    .map((e) => {
      const m = Math.hypot(P[0] - e.u, P[1] - e.v);
      const wide = g.wide[e.way].has(e.k);
      const o = e.way ? [0, e.out] : [e.out, 0];
      // (Back round to a street that leaves the other way is a longer way than it looks.)
      const turn = 1 - (o[0] * (P[0] - e.u) + o[1] * (P[1] - e.v)) / m;
      return {
        e,
        o,
        m,
        wide,
        cost: m + 500 * turn + (kind && !wide ? FOR_WIDE : 0),
      };
    })
    .sort((a, b) => a.cost - b.cost);
  let best: Way | null = null;
  for (const { e, o, m, wide } of picks.slice(0, 40)) {
    const p0 = [e.u + o[0] * STRAIGHT, e.v + o[1] * STRAIGHT];
    for (const pull of [0.35, 0.6, 0.9]) {
      const p1 = [p0[0] + o[0] * m * pull, p0[1] + o[1] * m * pull];
      const p2 = P.map((q) => q - (q / far) * m * 0.35);
      const n = Math.max(4, Math.ceil(m / 90));
      const bend = Array.from({ length: n }, (_, i) => {
        const t = i / n;
        const w = [
          (1 - t) ** 3,
          3 * t * (1 - t) ** 2,
          3 * t * t * (1 - t),
          t ** 3,
        ];
        return [0, 1].map(
          (a) => w[0] * p0[a] + w[1] * p1[a] + w[2] * p2[a] + w[3] * P[a],
        );
      });
      const clear = [...bend, P].every((q, i, all) => {
        const r = all[i - 1] ?? q;
        return (
          [0.5, 1].every((t) =>
            free([0, 1].map((a) => r[a] + (q[a] - r[a]) * t)),
          ) && natural(0, on(q), R).h >= DRY
        );
      });
      if (!clear) continue;
      const back = [g.pitch, g.pitch / 2, 0, -STRAIGHT / 2].map((s) =>
        on([e.u - o[0] * s, e.v - o[1] * s]),
      );
      best = {
        at: [...back, ...bend.map(on)],
        under: g.pitch,
        half: wide
          ? streetHalf(g, e.way, e.k)
          : Math.min(streetHalf(g, e.way, e.k), KINDS[1].half),
      };
      break;
    }
    if (best) break;
  }
  ways.set(key, best);
  return best;
}
/** m from the middle of the street a highway comes in on, to its edge. */
const comes = (c: City, w: Way | null) =>
  w?.half ??
  (c.r < SMALL && planOf(c).wide[0].has(0)
    ? streetHalf(planOf(c), 0, 0)
    : STREET);

let hubs: City[] | null = null;
export const every = () => (hubs ??= [...cities(), ...towns()]);
/** The places nearest to d, the nearest first. */
export function nearest(d: Vec3, many: number, but?: City): City[] {
  const out: { c: City; k: number }[] = [];
  for (const c of every()) {
    if (c === but) continue;
    const k = dot(c.dir, d);
    if (out.length === many && k <= out[many - 1].k) continue;
    out.push({ c, k });
    out.sort((p, q) => q.k - p.k);
    if (out.length > many) out.pop();
  }
  return out.map((x) => x.c);
}

interface Link {
  a: City;
  b: City;
  kind: Kind;
  turns: string;
  mid: Vec3;
  reach: number;
}
let links: Link[] | null = null;
/** Which places have a road between them: in the list, two places, the kind, and its turns as letters. */
function linked() {
  return (links ??= ROADS.map(([i, j, kind, turns]) => {
    const [a, b] = [every()[i], every()[j]];
    return {
      a,
      b,
      kind,
      turns,
      mid: norm(add(a.dir, b.dir)),
      reach: apart(a.dir, b.dir) * 0.75 + 5000,
    };
  }));
}
const kept = new Map<string, Road | null>();
function once(key: string, make: () => Road | null) {
  const had = kept.get(key);
  if (had !== undefined) return had;
  const r = make();
  kept.set(key, r);
  return r;
}
const A = "A".charCodeAt(0);
const between = ({ a, b, kind, turns }: Link) => {
  const w = [...turns].map((x) => x.charCodeAt(0) - A);
  const [g, h] = [gate(a, b.dir), gate(b, a.dir)];
  const [p, q] = [into(a, g[1], kind), into(b, h[1], kind)];
  return made(
    course(g, h, w, p?.at, q?.at),
    kind,
    [p?.under ?? under(a), q?.under ?? under(b)],
    [comes(a, p), comes(b, q)],
  );
};

/** From the parking lot of a site's radio shack to a town. */
function fromShack(s: Placed): Road | null {
  const strip = s.built?.find((b) => isRunway(b));
  if (!strip || !isRunway(strip)) return null;
  return once(JSON.stringify([s.dir, strip.n, strip.e, strip.turn]), () => {
    const at = (x: number, z: number) =>
      norm(inShackAt(s, strip, 0, { x, z }, { x, z: z - 1 }).at);
    const out = [at(LOT.x, LOT.z), at(LOT.x, -120), at(LOT.x, -420)];
    // (Not over the strip or through the base: 700 m round its middle.)
    const shut = (d: Vec3) => apart(d, s.dir) < 380;
    for (const c of nearest(s.dir, 4)) {
      if (apart(c.dir, s.dir) > 2 * LONGEST) break;
      const [c0, c1] = gate(c, s.dir);
      const w = gentle([out[1], out[2]], [c0, c1], KINDS[0].steep, 3, shut);
      const q = into(c, c1, 0);
      if (w)
        return made(
          eased([
            out[0],
            out[1],
            ...follow(out[2], c1, w),
            ...[...(q?.at ?? lead(c0, c1))].reverse(),
          ]),
          0,
          [0, q?.under ?? under(c)],
        );
    }
    return null;
  });
}

/** The roads that come within m metres of d. */
export function roadsBy(d: Vec3, m: number, sites: Placed[]): Road[] {
  const near = (o: { mid: Vec3; reach: number } | null) =>
    !!o && apart(o.mid, d) < o.reach + m;
  const out: (Road | null)[] = linked()
    .filter(near)
    .map((l) => once(`${l.a.seed} ${l.b.seed}`, () => between(l)));
  for (const s of sites)
    if (apart(s.dir, d) < 2.2 * LONGEST + m) out.push(fromShack(s));
  return out.filter((r): r is Road => near(r));
}

/** How far a way goes along with the one kept for corner o: 1 the same, -1 the other way. */
const along = (w: Vec3, runs: Float32Array, o: number) =>
  w[0] * runs[o * 3] + w[1] * runs[o * 3 + 1] + w[2] * runs[o * 3 + 2];

/** m over which a highway narrows, or widens, to the street it comes in on. */
const NARROWS = 250;
const STREET = 4.6;
/** m from the middle of a road to its edge, s m along it. */
function halfAt(r: Road, s: number) {
  const { half } = KINDS[r.kind];
  if (!r.kind) return half;
  const last = r.s[r.s.length - 1] - r.under[1] - s;
  const first = s - r.under[0];
  const [m, end] = first < last ? [first, r.ends[0]] : [last, r.ends[1]];
  return half + (end - half) * Math.min(1, Math.max(0, 1 - m / NARROWS));
}
/** m past their edges that two roads which cross are one junction: no lines there. */
const JUNCTION = 5;

/**
 * For each corner of an n x n tile m metres wide: how far it is from the middle of the nearest road, whether that is near
 * enough to go by, how far along it, and how wide the road is there. Between corners these are even slopes, so the edges of a
 * road are sharp however far apart the corners lie. False: no road comes near.
 */
export function paint(
  out: Float32Array,
  pdir: Float32Array,
  n: number,
  middle: Vec3,
  m: number,
  sites: Placed[],
): boolean {
  const cell = m / (n - 1);
  if (cell > 420) return false;
  const near = cell * 2.2 + 12;
  const list = roadsBy(middle, m * 0.8, sites);
  if (!list.length) return false;
  const span = (m * 0.75 + near + 150) / R;
  const nn = n * n;
  // The road each corner goes by: m to its edge, and which way it runs there. And the same of the one that is being laid.
  const seen = new Float32Array(nn).fill(near);
  const runs = new Float32Array(nn * 3);
  const laid = new Uint8Array(nn);
  const mine = new Float32Array(nn);
  const piece = new Int16Array(nn);
  const told = new Float32Array(nn * 3);
  let some = false;
  for (const r of list) {
    const { half } = KINDS[r.kind];
    mine.fill(near);
    piece.fill(-1);
    for (let i = 0; i + 1 < r.at.length; i++) {
      const [a, b] = [r.at[i], r.at[i + 1]];
      const e = sub(b, a);
      if (len(sub(a, middle)) > span + len(e)) continue;
      const l2 = dot(e, e);
      const side = cross(middle, e);
      const sl = len(side);
      for (let o = 0; o < nn; o++) {
        const x = pdir[o * 3] - a[0];
        const y = pdir[o * 3 + 1] - a[1];
        const z = pdir[o * 3 + 2] - a[2];
        const on = (x * e[0] + y * e[1] + z * e[2]) / l2;
        const t = Math.max(0, Math.min(1, on));
        const d = Math.hypot(x - t * e[0], y - t * e[1], z - t * e[2]) * R;
        if (d - half >= mine[o]) continue;
        mine[o] = d - half;
        piece[o] = i;
        const over = (x * side[0] + y * side[1] + z * side[2]) / sl;
        told[o * 3] = over < 0 ? -d : d;
        // (Past its end there is none, though nothing else is nearer.)
        told[o * 3 + 1] =
          (on < 0 && !i) || (on > 1 && i + 2 === r.at.length) ? 0 : 1;
        told[o * 3 + 2] = r.s[i] + t * (r.s[i + 1] - r.s[i]);
      }
    }
    // Which side of it is told as below 0. Between two roads both must say the same, or there would be a 0, so a road, where
    // the one gives way to the other. Where they run side by side they are told the same way round: one road from far off.
    const way = r.at.map((a, i) => norm(sub(r.at[i + 1] ?? a, a)));
    let [close, apartBy] = [Infinity, Infinity];
    let [back, turned] = [1, 0];
    for (let o = 0; o < nn; o++) {
      if (piece[o] < 0 || !laid[o]) continue;
      const by = mine[o] + seen[o];
      if (by >= Math.max(close, apartBy)) continue;
      const one = along(way[piece[o]], runs, o);
      const same = Math.sign(told[o * 3]) * Math.sign(out[o * OF_ROAD]) || 1;
      if (one * same < 0 && mine[o] > 0 && seen[o] > 0) {
        if (by < apartBy) [apartBy, turned] = [by, same];
      } else if (by < close) [close, back] = [by, one < 0 ? -1 : 1];
    }
    if (turned) back = turned;
    for (let o = 0; o < nn; o++) {
      if (piece[o] < 0) continue;
      const [P, Q] = [o * 3, o * OF_ROAD];
      const w = way[piece[o]];
      const one = along(w, runs, o);
      const joins = laid[o] && Math.abs(one) < 0.97;
      const junction = joins && mine[o] < JUNCTION && seen[o] < JUNCTION;
      // Where two run side by side the first is the road: each would take its own left for the other's right.
      if (mine[o] >= seen[o] - (laid[o] && !joins ? 2 * half : 0)) {
        if (junction && told[P + 1]) out[Q + 1] = 2;
        continue;
      }
      some = true;
      laid[o] = 1;
      seen[o] = mine[o];
      for (let c = 0; c < 3; c++) runs[P + c] = w[c] * back;
      const s = told[P + 2];
      out[Q] = told[P] * back;
      out[Q + 1] = junction && out[Q + 1] ? 2 : told[P + 1];
      out[Q + 2] = s;
      out[Q + 3] = halfAt(r, s);
    }
  }
  // Where roads part or cross, not every corner can be told the right side. Two next to each other that say there is a road
  // between them, though both are too far from one for that: the farther tells of none.
  const part = (a: number, b: number) => {
    const [p, q] = [a * OF_ROAD, b * OF_ROAD];
    if (out[p] * out[q] >= 0 || !out[p + 1] || !out[q + 1]) return;
    if (Math.abs(out[p]) + Math.abs(out[q]) < 1.7 * cell) return;
    out[(seen[a] > seen[b] ? p : q) + 1] = 0;
  };
  if (some)
    for (let o = 0; o < nn; o++) {
      if ((o + 1) % n) part(o, o + 1);
      if (o + n >= nn) continue;
      part(o, o + n);
      if (o % n) part(o, o + n - 1); // (the slanting side of the ground's triangles)
    }
  return some;
}

/** m from one power pole to the next, how high they and the lamps are, where the wires hang and how far they hang through. */
const POLES = 50;
const TALL = 9;
const WIRES = 8.72;
const SAG = 1.1;
/** m from the edge of a road to its power poles (country road, highway), and to the lamps of a highway. */
const POLE_OFF = [2.3, 5];
const LAMP_OFF = 1.6;

/** Where r is m metres along, and the way it runs there. */
function placeOn(r: Road, m: number): { at: Vec3; way: Vec3 } {
  const on = (s: number) => {
    let [i, j] = [0, r.s.length - 1];
    while (j - i > 1) {
      const k = (i + j) >> 1;
      if (r.s[k] > s) j = k;
      else i = k;
    }
    const t = (s - r.s[i]) / (r.s[j] - r.s[i]);
    return norm(add(scale(r.at[i], 1 - t), scale(r.at[j], t)));
  };
  return { at: on(m), way: norm(sub(on(m + 5), on(m - 5))) };
}

/**
 * What stands beside the roads (render/roadside.ts) within m metres of a place: tell gets what each is and its matrix's four
 * columns, the last where it stands, m from Tellus's middle. A power line all along, on one side; lamps on both sides of a
 * highway, and on every third pole of a country road. None where shut says so, nor on another road; and where two run side
 * by side only those of the first.
 */
export function beside(
  middle: Vec3,
  m: number,
  sites: Placed[],
  shut: (d: Vec3) => boolean,
  tell: (kind: string, x: Vec3, y: Vec3, z: Vec3, at: Vec3) => void,
) {
  const list = roadsBy(middle, m + 2 * POLES + 50, sites);
  /** m from d to the middle of a road. */
  const off = (d: Vec3, r: Road) => {
    let best = Infinity;
    for (let i = 0; i + 1 < r.at.length; i++) {
      const w = sub(d, r.at[i]);
      const e = sub(r.at[i + 1], r.at[i]);
      const l2 = dot(e, e);
      if (dot(w, w) > 4 * l2 + 1e-9) continue;
      const t = Math.max(0, Math.min(1, dot(w, e) / l2));
      best = Math.min(best, len(sub(w, scale(e, t))) * R);
    }
    return best;
  };
  list.forEach((r, n) => {
    const { half } = KINDS[r.kind];
    const end = r.s[r.s.length - 1];
    /** What stands s along the road and x to its right: its foot, and the way to the road. */
    const foot = (s: number, x: number) => {
      if (s < r.under[0] + 40 || s > end - r.under[1] - 40) return null;
      const { at, way } = placeOn(r, s);
      const right = norm(cross(way, at));
      const more = Math.max(0, halfAt(r, s) - half); // (where it widens)
      const d = norm(add(at, scale(right, (x + Math.sign(x) * more) / R)));
      const taken = list.some(
        (q, k) =>
          q !== r &&
          (off(d, q) < KINDS[q.kind].half + 1.5 ||
            (k < n && off(at, q) < KINDS[q.kind].half + half + 4)),
      );
      if (taken || shut(d)) return null;
      const h = Math.max(0, sampleTerrain(0, d, R).h);
      return { d, at: scale(d, R + h), to: scale(right, -Math.sign(x)) };
    };
    const put = (kind: string, f: { d: Vec3; at: Vec3; to: Vec3 }) =>
      tell(
        kind,
        scale(f.to, TALL),
        scale(f.d, TALL),
        scale(cross(f.to, f.d), TALL),
        f.at,
      );
    /** The whole steps of so many metres along it that may be near. */
    const near = (step: number, f: (k: number) => void) => {
      let last = -1;
      for (let i = 0; i + 1 < r.at.length; i++) {
        const long = r.s[i + 1] - r.s[i];
        if (apart(r.at[i], middle) > m + long + 20) continue;
        const from = Math.max(last + 1, Math.ceil(r.s[i] / step));
        for (let k = from; k * step <= r.s[i + 1]; k++) f((last = k));
      }
    };
    if (r.kind)
      near(LAMPS[1], (k) => {
        for (const x of [-1, 1]) {
          const f = foot(k * LAMPS[1], x * (half + LAMP_OFF));
          if (f) put("lamp", f);
        }
      });
    const x = half + POLE_OFF[r.kind];
    near(POLES, (k) => {
      const f = foot(k * POLES, x);
      if (!f) return;
      const lit = !r.kind && (k * POLES) % LAMPS[0] === 0;
      put(lit ? "lampPole" : "pole", f);
      // (Over one that is missing the wires go on to the next.)
      const g = foot((k + 1) * POLES, x) ?? foot((k + 2) * POLES, x);
      if (!g) return;
      const top = (o: { at: Vec3; d: Vec3 }) => add(o.at, scale(o.d, WIRES));
      tell("wire", f.to, scale(f.d, SAG), sub(top(g), top(f)), top(f));
    });
  });
}
