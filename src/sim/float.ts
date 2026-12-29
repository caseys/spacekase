/**
 * A ship in the water. Every piece of its hull pushes up where it is under, its weight pulls at its middle, and the water holds
 * back what moves through it: so it goes under when it comes down, comes up again, rocks, and lies in the end as its shape and
 * load have it, on its side or upside down as well. On a sea that has waves it rides those that are drawn (Waves, from the page).
 * All in the turning planet's frame.
 */
import { partDef } from "../vessel/catalog";
import type { Compiled } from "../vessel/craft";
import { isCapsule } from "./bags";
import type { Hull } from "./hull";
import type { MassProps } from "./massprops";
import {
  add,
  cross,
  dot,
  len,
  norm,
  qNorm,
  qRotate,
  qmul,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "./vec";

/** The longest waves of the sea that is drawn, in its flat chart about O: a list of [kx, kz, turns in rad/s, height m, phase]. */
export interface Waves {
  body: number;
  O: Vec3;
  ex: Vec3;
  ez: Vec3;
  /** s to add to the game's time to have the sea's. */ at: number;
  list: readonly (readonly number[])[];
  /** How bad the weather is over it, 0..1: its waves are higher (inStorm). */ rough: number;
}
/** What the worst weather adds to waves of this wave number, as a share of their height: long ones grow most, ripples little. */
export const inStorm = (k: number) => {
  const x = Math.max(0, Math.min(1, ((2 * Math.PI) / k - 12) / 38));
  return 0.3 + 0.9 * x * x * (3 - 2 * x);
};
/** How it moves on the water, kept in the save. */
export interface Floating {
  /** m/s of its middle, and rad/s. */ v: Vec3;
  w: Vec3;
  /** s in the water. */ age: number;
  /** All of it is or has been under, and it hasn't come up again yet. */ under: boolean;
  /** s it has hardly moved. */ calm: number;
}
/** What it is, where it is, and what it is in. pf, q: as Flight has them (the bottom of the stack). */
export interface Afloat {
  pf: Vec3;
  q: Quat;
  /** The bottom of the stack in the ship's own axes, m up from their origin. */ bottom: number;
  mp: MassProps;
  bits: Bits;
  /** Balls blown up round a capsule's nose (bags.ts), as big as they are now. */
  bags: { c: Vec3; r: number }[];
  /** The planet's radius: sea level. */ R: number;
  g: number;
  depth: number;
  /** How much of the waves is left here: near a shore they die down (shoreOf in atSea.ts). */ calm: number;
  /** Next to water. */ density: number;
  t: number;
  waves: Waves | null;
}

/** A hull cut into little blocks: middle (ship's axes), m³, and half its size each way. */
interface Bit {
  c: Vec3;
  vol: number;
  half: Vec3;
  /** m² it has against the water. */ face: number;
}
export interface Bits {
  list: Bit[];
  vol: number;
  /** m, end to end. */ size: number;
}

const WATER = 1000; // kg/m³
/** All of it under, it is pushed up with this many times its weight at least (no ship sinks), and at most (an empty one lies deeper than it would). */
const LIFTS = [1.7, 4];
/** Water that moves along with it, as a share of its own mass. */
const DRAGGED = 0.5;
/** 1/s: how fast the water takes the motion out of what is in it, slow and (Cd) fast. */
const HOLD = 0.55;
const CD = 0.9;
/** And its rocking this many times harder: it drags water round with it. */
const HOLD_TURN = 2.5;
const HARDEST = 15; // m/s; faster than this it goes no deeper (a survival pod stands any fall)
/** s from flat water to the whole height of the waves. */
const RISE = 4;
const STEP = 1 / 90;

/** Directions a hull's points are asked about, to tell what lies inside it. */
const ROUND: Vec3[] = [
  [0, 1, 0],
  [0, -1, 0],
];
for (let up = -75; up <= 75; up += 15)
  for (let k = 0; k < 16; k++) {
    const [a, b] = [(up * Math.PI) / 180, (k * Math.PI) / 8];
    const flat = Math.cos(a);
    ROUND.push([flat * Math.cos(b), Math.sin(a), flat * Math.sin(b)]);
  }

/** Blocks a whole ship is cut into, about: enough for how it lies, few enough for a slow computer. */
const MANY = 700;
/** few: how much coarser than it would be by itself, 0 to 1. */
function cutUp(h: Hull, few = 1): Bit[] {
  const lo: Vec3 = [Infinity, Infinity, Infinity];
  const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of h.pts)
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], p[k]);
      hi[k] = Math.max(hi[k], p[k]);
    }
  const size = sub(hi, lo);
  const cell = Math.max(...size) / 7;
  // (Four across at least, or a round one would be a square one.)
  const n = size.map((s) =>
    s < 0.3
      ? 1
      : Math.max(
          1,
          Math.round(few * Math.max(4, Math.min(7, Math.round(s / cell)))),
        ),
  );
  const d = size.map((s, k) => s / n[k]) as Vec3;
  const vol = d[0] * d[1] * d[2];
  if (!(vol > 0)) return [];
  const far = ROUND.map((r) => Math.max(...h.pts.map((p) => dot(p, r))));
  const out: Bit[] = [];
  for (let i = 0; i < n[0]; i++)
    for (let j = 0; j < n[1]; j++)
      for (let k = 0; k < n[2]; k++) {
        const c: Vec3 = [
          lo[0] + (i + 0.5) * d[0],
          lo[1] + (j + 0.5) * d[1],
          lo[2] + (k + 0.5) * d[2],
        ];
        if (ROUND.some((r, m) => dot(c, r) > far[m])) continue;
        out.push({ c, vol, half: scale(d, 0.5), face: 0 });
      }
  const all = vol * out.length;
  for (const b of out) b.face = vol / Math.cbrt(all);
  return out;
}
/** What of it pushes the water away. on: which parts are still there; else: a plain round body, from bottom to top, if the hull isn't known. */
export function bitsOf(
  hulls: readonly Hull[],
  on: (part: number) => boolean,
  or: { bottom: number; top: number; area: number },
  floats: (part: number) => number = () => 1,
): Bits {
  const there = hulls.filter((h) => h.part < 0 || on(h.part));
  // (what its part says of how it floats, PartDef.floats: more or less of its size counts)
  const cut = (h: Hull, few: number) => {
    const k = h.part < 0 ? 1 : floats(h.part);
    const bits = k > 0 ? cutUp(h, few) : [];
    if (k !== 1) for (const b of bits) b.vol *= k;
    return bits;
  };
  // (Some hundred blocks each, if there are only a few.)
  const first =
    there.length > 12 ? Math.cbrt(MANY / (100 * there.length)) * 1.3 : 1;
  let list = there.flatMap((h) => cut(h, first));
  // (By the third root, as they are cut three ways: a few rounds, since they are whole blocks.)
  for (let few = first, k = 0; list.length > MANY && k < 4; k++) {
    few *= Math.cbrt((0.8 * MANY) / list.length);
    list = there.flatMap((h) => cut(h, few));
  }
  if (!list.length) {
    const r = Math.sqrt(or.area / Math.PI);
    const pts: Vec3[] = [];
    for (let k = 0; k < 12; k++) {
      const a = (k / 6) * Math.PI;
      for (const y of [or.bottom, or.top])
        pts.push([r * Math.cos(a), y, r * Math.sin(a)]);
    }
    list = cutUp({ part: -1, pts });
  }
  const vol = list.reduce((s, b) => s + b.vol, 0);
  // Of very many the biggest stand for all.
  if (list.length > MANY)
    list = list.sort((a, b) => b.vol - a.vol).slice(0, MANY);
  const kept = list.reduce((s, b) => s + b.vol, 0);
  for (const b of list) b.vol *= vol / kept;
  let size = 0;
  for (const b of list) size = Math.max(size, len(sub(b.c, list[0].c)));
  return { list, vol, size };
}

/** The water at a place: m over sea level, how it slopes there (a vector along the ground), and how it moves, m/s (round and round, as in any wave). */
interface Water {
  h: number;
  slope: Vec3;
  flow: Vec3;
}
const FLAT: Water = { h: 0, slope: [0, 0, 0], flow: [0, 0, 0] };
/** The waves as something of this size feels them: what is shorter doesn't tilt or lift the whole of it. (The last asked for are kept.) */
let felt: { of: Waves["list"]; size: number; list: number[][] }[] = [];
function feltBy(of: Waves["list"], size: number) {
  const has = felt.find((x) => x.of === of && x.size === size);
  if (has) return has.list;
  const list = of.flatMap(([kx, kz, w, a, phase]) => {
    const n = Math.hypot(kx, kz);
    const amp = a * Math.exp(-((n * size * 0.45) ** 2));
    return amp < 1e-3 ? [] : [[kx, kz, w, amp, phase, w / n, inStorm(n)]];
  });
  felt = [{ of, size, list }, ...felt].slice(0, 6);
  return list;
}
function waterAt(
  f: Pick<Afloat, "waves" | "calm" | "R" | "t"> & { bits: { size: number } },
  at: Vec3,
  share: number,
): Water {
  const s = f.waves;
  const high = share * f.calm;
  if (!s || !(high > 0)) return FLAT;
  const foot = sub(scale(norm(at), f.R), scale(s.O, f.R));
  const [x, z] = [dot(foot, s.ex), dot(foot, s.ez)];
  const t = f.t + s.at;
  let [h, sx, sz, rise, fx, fz] = [0, 0, 0, 0, 0, 0];
  for (const [kx, kz, w, a, phase, c, more] of feltBy(s.list, f.bits.size)) {
    const amp = a * (1 + s.rough * more);
    const th = kx * x + kz * z - w * t + phase;
    const sin = Math.sin(th) * amp;
    const cos = Math.cos(th) * amp;
    h += cos;
    const on = c * cos;
    fx += kx * on;
    fz += kz * on;
    sx -= kx * sin;
    sz -= kz * sin;
    rise += w * sin;
  }
  return {
    h: h * high,
    slope: scale(add(scale(s.ex, sx), scale(s.ez, sz)), high),
    flow: scale(
      add(add(scale(s.ex, fx), scale(s.ez, fz)), scale(norm(at), rise)),
      high,
    ),
  };
}

/** The waves at a place, as something of this size (m) feels them. calm: as in Afloat. */
export const wavesAt = (
  waves: Waves,
  at: Vec3,
  R: number,
  calm: number,
  t: number,
  size: number,
) => waterAt({ waves, calm, R, t, bits: { size } }, at, 1);

/** m sideways that the waves have carried the water there from where it would lie in a calm. */
export function swayAt(s: Waves, at: Vec3, R: number, t: number, size: number) {
  const foot = sub(scale(norm(at), R), scale(s.O, R));
  const [x, z] = [dot(foot, s.ex), dot(foot, s.ez)];
  let [dx, dz] = [0, 0];
  for (const [kx, kz, w, amp, phase, , more] of feltBy(s.list, size)) {
    const by =
      (-Math.sin(kx * x + kz * z - w * (t + s.at) + phase) *
        amp *
        (1 + s.rough * more)) /
      Math.hypot(kx, kz);
    dx += kx * by;
    dz += kz * by;
  }
  return add(scale(s.ex, dx), scale(s.ez, dz));
}

/** How low a capsule's weight lies in the water, as a share of its height below its middle: as it is, and with its bags full. */
const LOW = [0.28, 0.42];
/**
 * Capsules carry what is heavy low, by the heat shield: m from the ship's middle down to where it is with that. Alone it is not
 * enough, and one that came in badly lies on its side. The bags (blown: how full they are, 0 to 1) roll it up: the balls out of
 * the water can't, so as they fill its weight goes down.
 */
export function ballast(
  def: Compiled,
  on: (part: number) => boolean,
  m: number,
  blown: number,
) {
  const share = LOW[0] + (LOW[1] - LOW[0]) * blown;
  let low = 0;
  def.parts.forEach((p, i) => {
    const d = partDef(p.def);
    if (isCapsule(p.def) && on(i)) low += share * d.h * d.mass;
  });
  return low / Math.max(1, m);
}

/** Coming down on water at v, m/s in the turning planet's frame, turning at w. */
export function plunge(v: Vec3, w: Vec3, up: Vec3): Floating {
  const down = -dot(v, up);
  return {
    v: add(v, scale(up, Math.max(0, down - HARDEST))),
    // It never comes in quite level.
    w: add(
      w,
      scale(cross(up, norm([0.3, 0.2, 0.93])), 0.02 * Math.min(down, 8)),
    ),
    age: 0,
    under: false,
    calm: 0,
  };
}
export const adrift = (): Floating => ({
  v: [0, 0, 0],
  w: [0, 0, 0],
  age: 0,
  under: false,
  calm: 0,
});

/** One small step. True: it has just come up from under water. */
function step(m: Floating, f: Afloat, dt: number, share: number): boolean {
  const { mp, bits, q } = f;
  const mid = qRotate(q, sub(mp.com, [0, f.bottom, 0]));
  let at = add(f.pf, mid);
  const up = norm(at);
  const high = len(at) - f.R;
  const sea = waterAt(f, at, share);
  const full = WATER * f.density * bits.vol;
  const lift =
    Math.max(LIFTS[0] * mp.m, Math.min(LIFTS[1] * mp.m, full)) / bits.vol;
  const [X, Y, Z] = [
    qRotate(q, [1, 0, 0]),
    qRotate(q, [0, 1, 0]),
    qRotate(q, [0, 0, 1]),
  ];
  const tall = [X, Y, Z].map((a) => Math.abs(dot(a, up)));
  let push: Vec3 = scale(up, -mp.m * f.g);
  let twist: Vec3 = [0, 0, 0];
  let holds = 0;
  const turns: Vec3 = [0, 0, 0];
  let under = 0;
  // Written out in plain numbers: this is gone through for every block, 90 times a second.
  const lean = sub(up, sea.slope);
  let [px, py, pz, tx, ty, tz] = [0, 0, 0, 0, 0, 0];
  let [hx, hy, hz, ux, uy, uz] = [0, 0, 0, 0, 0, 0];
  for (const b of bits.list) {
    const [a, e, c] = [
      b.c[0] - mp.com[0],
      b.c[1] - mp.com[1],
      b.c[2] - mp.com[2],
    ];
    const rx = X[0] * a + Y[0] * e + Z[0] * c;
    const ry = X[1] * a + Y[1] * e + Z[1] * c;
    const rz = X[2] * a + Y[2] * e + Z[2] * c;
    const y = high + rx * up[0] + ry * up[1] + rz * up[2];
    const half =
      b.half[0] * tall[0] + b.half[1] * tall[1] + b.half[2] * tall[2];
    const deep =
      sea.h + sea.slope[0] * rx + sea.slope[1] * ry + sea.slope[2] * rz - y;
    // The bottom pushes too, harder the deeper it is in.
    const stuck = half - f.depth - y;
    const wet = Math.max(0, Math.min(1, (deep + half) / (2 * half)));
    if (!wet && !(stuck > 0)) continue;
    const floor =
      stuck > 0 ? (Math.min(stuck, 1) * 60 * mp.m * b.vol) / bits.vol : 0;
    const lifts = lift * b.vol * wet * f.g;
    const fx = up[0] * floor + lean[0] * lifts;
    const fy = up[1] * floor + lean[1] * lifts;
    const fz = up[2] * floor + lean[2] * lifts;
    px += fx;
    py += fy;
    pz += fz;
    tx += ry * fz - rz * fy;
    ty += rz * fx - rx * fz;
    tz += rx * fy - ry * fx;
    under += b.vol * wet;
    const vx = m.v[0] + m.w[1] * rz - m.w[2] * ry - sea.flow[0];
    const vy = m.v[1] + m.w[2] * rx - m.w[0] * rz - sea.flow[1];
    const vz = m.v[2] + m.w[0] * ry - m.w[1] * rx - sea.flow[2];
    const k =
      wet *
      (lift * b.vol * HOLD +
        0.5 *
          WATER *
          f.density *
          CD *
          b.face *
          Math.sqrt(vx * vx + vy * vy + vz * vz));
    hx -= k * vx;
    hy -= k * vy;
    hz -= k * vz;
    const kt = k * HOLD_TURN;
    ux -= kt * (ry * vz - rz * vy);
    uy -= kt * (rz * vx - rx * vz);
    uz -= kt * (rx * vy - ry * vx);
    holds += k;
    turns[0] += kt * (e * e + c * c);
    turns[1] += kt * (a * a + c * c);
    turns[2] += kt * (a * a + e * e);
  }
  push = add(push, [px, py, pz]);
  twist = add(twist, [tx, ty, tz]);
  const hold: Vec3 = [hx, hy, hz];
  const holdTwist: Vec3 = [ux, uy, uz];
  for (const b of f.bags) {
    const r = qRotate(q, sub(b.c, mp.com));
    const deep = sea.h + dot(sea.slope, r) - high - dot(r, up);
    const wet = Math.max(0, Math.min(1, (deep + b.r) / (2 * b.r)));
    if (!wet) continue;
    const kg = 4.19 * b.r ** 3 * WATER * f.density * wet;
    // (They drag through the water as well: k as for a block of the hull.)
    const v = sub(add(m.v, cross(m.w, r)), sea.flow);
    const p = add(scale(up, kg * f.g), scale(v, -kg * HOLD));
    push = add(push, p);
    twist = add(twist, cross(r, p));
  }
  const sunk = under / bits.vol;
  const mass = mp.m * (1 + DRAGGED * sunk);
  const I = mp.I.map((x) => x * (1 + DRAGGED * sunk));
  // However hard the water holds, it only slows things down.
  const soft = 1 / (1 + (holds * dt) / mass);
  m.v = add(m.v, scale(add(push, scale(hold, soft)), dt / mass));
  m.w = add(
    m.w,
    [X, Y, Z].reduce<Vec3>(
      (s, a, i) =>
        add(
          s,
          scale(
            a,
            ((dot(twist, a) +
              dot(holdTwist, a) / (1 + (turns[i] * dt) / I[i])) /
              I[i]) *
              dt,
          ),
        ),
      [0, 0, 0],
    ),
  );
  at = add(at, scale(m.v, dt));
  const h = dt / 2;
  f.q = qNorm(add4(q, qmul([m.w[0] * h, m.w[1] * h, m.w[2] * h, 0], q)));
  f.pf = sub(at, qRotate(f.q, sub(mp.com, [0, f.bottom, 0])));
  if (sunk > 0.995) m.under = true;
  else if (m.under && sunk < 0.8) {
    m.under = false;
    return true;
  }
  return false;
}
const add4 = (a: Quat, b: Quat): Quat => [
  a[0] + b[0],
  a[1] + b[1],
  a[2] + b[2],
  a[3] + b[3],
];

/** Most that is worked out in one go, s: while time goes fast it settles over a few of these, and then lies still. */
const MOST = 2;
/** dt s on; f.pf and f.q are moved. flat: the waves are left out (time goes fast). */
export function floatOn(m: Floating, f: Afloat, dt: number, flat: boolean) {
  let up = false;
  const t0 = f.t;
  const span = Math.min(dt, MOST);
  const n = Math.max(1, Math.ceil(span / STEP - 1e-6));
  for (let i = 0; i < n; i++) {
    f.t = t0 + (span * i) / n;
    m.age += span / n;
    up = step(m, f, span / n, flat ? 0 : Math.min(1, m.age / (2 * RISE))) || up;
  }
  const quiet = len(m.v) < 0.02 && len(m.w) < 0.006;
  m.calm = quiet ? m.calm + span : 0;
  return { up, still: (flat || !f.waves) && m.calm > 1 };
}
/** How fast the bottom of the stack moves. */
export const swayOf = (m: Floating, q: Quat, com: Vec3, bottom: number) =>
  sub(m.v, cross(m.w, qRotate(q, sub(com, [0, bottom, 0]))));
