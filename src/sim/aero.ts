import { density, soundSpeed, type Body } from "./bodies";
import { dot, type Vec3 } from "./vec";

/**
 * Air on a ship, in its own axes (+Y the nose): its hull and each wing or fin. Nothing here knows about the world, so a
 * script can run it. Parachutes, and the hull's drag straight against the wind, are in flight.ts (accel).
 */
export interface Surface {
  i: number;
  pos: Vec3;
  /** square to it */ n: Vec3;
  area: number;
  /** m from its root out to where the wind's push is on it */ reach: number;
  steer: boolean;
  /** lift per radian */ slope: number;
  aspect: number;
  /** rad */ stall: number;
  /** how far its flap turns, rad, and as how much the wind feels that */ swing: number;
  turn: number;
  /** its flap is put out: as how much the wind feels that, rad, + as it turns */ trim?: number;
  /** how far that flap stands out now, rad, + as it turns: it takes time (flapTo) */ out?: number;
  /** the share of its area that is flap */ share?: number;
  /** what it steers: pitch, roll, yaw (all), and with how much of its swing (1) */ steers?: [
    boolean,
    boolean,
    boolean,
  ];
  most?: number;
  /** of all the way, a second: how fast its flap turns (none: at once) */ rate?: number;
  /** times the air's push an ordinary flap turns all the way in (1) */ strong?: number;
  /** m along the hull: past the speed of sound it lifts farther back by a share of that (shiftBack) */ chord?: number;
  /** an upright fin across a tailplane's tip: it is never put out as a flap */ end?: boolean;
  /** a hull that lifts (PartDef.lift): its own drag is the hull's */ body?: boolean;
}
/** An airbrake. */
export interface Brake {
  i: number;
  pos: Vec3;
  /** all the way out, m² */ cdA: number;
  /** how far that is, rad */ turn: number;
  /** how far it is out, 0 to 1 */ out: number;
  /** an unfolded wheel: as far out as it is unfolded, not told to by B, and nothing turns */ gear?: boolean;
}
/** Out or in over h seconds: half a second does it. */
export const swing = (b: Brake, out: boolean | undefined, h: number) => {
  b.out += Math.max(-2 * h, Math.min(2 * h, (out ? 1 : 0) - b.out));
};
/** How far each flap and then each airbrake stands out, rad, as it is drawn. Hulls that lift have none. */
export const turned = (
  fins: Surface[],
  at: readonly number[],
  brakes: readonly Brake[],
) => [
  ...fins.flatMap((f, k) => (f.body ? [] : [at[k] ?? 0])),
  ...brakes.flatMap((b) => (b.gear ? [] : [b.out * b.turn])),
];
/** The ship's outline seen from +X and from +Z: area, m², and that times the height of each bit of it, and times its square. */
export interface Side {
  x: Vec3;
  z: Vec3;
  /** Where its hull widens into the wind, nose first and tail first: m², and that times the height of it. A hull meeting the air at an angle is pushed aside there. */
  nose?: [number, number];
  tail?: [number, number];
  /** What sticks out at its sides: its drag, m², and that times the height of it. High up it wants to turn the ship round. */
  bits?: [number, number];
  /** 0 for a stubby body, 1 for a long one: how far the push side on turns it. */ long?: number;
  /** A capsule's blunt end, when it leads: its drag, m², and the height that pulls at, above its mass, so that it comes down shield first by itself; then how far off the axis that is, x and z. */
  round?: [number, number, number?, number?];
}
export interface AirLoads {
  F: Vec3;
  tau: Vec3;
  /** the torque about each axis from turning about that one; what it gives about the others is in tau */ damp: Vec3;
  /** what each steerable one adds, turned all the way (the other way round: as much less) */ flaps: Flap[];
}
/** Turned by t of all the way it adds t × F, and t² × drag, whichever way it turns: without that it would push the ship along. What little the drag turns the ship is left out, as the steering doesn't reckon with it. */
export interface Flap {
  k: number;
  F: Vec3;
  tau: Vec3;
  drag: Vec3;
  steers?: Surface["steers"];
  /** the share of its swing the air lets it turn, where that isn't all of it */ give?: number;
}

const DEG = Math.PI / 180;
/** Drag end on grows towards the speed of sound and falls again past it: at these Mach numbers, times what it is when slow. */
const MACHS = [0.8, 1.05, 1.4, 2, 5];
/**
 * For a capsule, blunt end first: its drag rises at the speed of sound and stays up, as a real one's does (Apollo's: about 1.3 past Mach 5,
 * and at most 1.5; public figures, rounded). Times the 0.9 it has when slow: 0.9, 1.26, 1.35, 1.31 and 1.26.
 */
export const BLUNT_WAVE = [1, 1.4, 1.5, 1.45, 1.4];
/** For a wing, and whatever has no curve of its own (hullDrag). */
const WAVE = [1, 1.8, 1.66, 1.3, 1];
export function waveDrag(mach: number, wave: readonly number[] = WAVE) {
  if (!(mach > MACHS[0])) return 1;
  for (let i = 1; i < MACHS.length; i++) {
    if (mach < MACHS[i]) {
      const a = MACHS[i - 1];
      const u = (mach - a) / (MACHS[i] - a);
      return wave[i - 1] + (wave[i] - wave[i - 1]) * u * u * (3 - 2 * u);
    }
  }
  return wave[MACHS.length - 1];
}
/**
 * The drag of `cdA` m² at v m/s through the air of b so high up: N for each m/s, against the way it goes. wave: how it grows by the speed of sound
 * (undefined: as a wing's; null: it doesn't, as of a parachute or a loose piece). rho, sound: where they are known already.
 */
export function dragOf(
  b: Body,
  height: number,
  v: number,
  cdA: number,
  wave: readonly number[] | null | undefined,
  { rho = density(b, height), sound }: { rho?: number; sound?: number } = {},
) {
  if (!(rho > 0)) return 0;
  const grows =
    wave === null ? 1 : waveDrag(v / (sound ?? soundSpeed(b, height)), wave);
  return 0.5 * rho * v * cdA * grows;
}

/** Faster than sound a wing lifts less: by Mach, times what it does when slow. */
const THIN = [
  [0.9, 1],
  [2, 0.6],
  [5, 0.4],
];
export function waveLift(mach: number) {
  if (!(mach > THIN[0][0])) return 1;
  for (let i = 1; i < THIN.length; i++) {
    if (mach < THIN[i][0]) {
      const [a, b] = THIN[i - 1];
      return b + ((THIN[i][1] - b) * (mach - a)) / (THIN[i][0] - a);
    }
  }
  return THIN[THIN.length - 1][1];
}
/** And its lift moves back, from a quarter of the way along it toward the middle: by how much of its length. */
const shiftBack = (mach: number) =>
  0.2 * Math.max(0, Math.min(1, (mach - 0.9) / 0.5));
/** The air a wing meets: how thick, and what its speed does to drag and lift. */
interface Wind {
  rho: number;
  drag: number;
  lift: number;
  /** near the ground, the share of the lift's own drag that is left */ ground: number;
}

const SKIN = 0.01;
const OSWALD = 0.8; // drag of a wing that lifts nothing; how near the lift's own drag is to the least it can be
const SIDE_CD = 1.1; // a round hull, side on
/**
 * Flaps put out. A flap that turns by d moves the angle at which the wing lifts nothing by d times the root of the share of its area that
 * is flap: all of d up to EASY, and falling to WORN of it at 40°, as the air comes off the flap. BENT of that is how much later the
 * wing stalls, measured from there, so by its own angle to the wind it stalls a little sooner. Its drag grows by that share times
 * sin² d, and what it lifts more it lifts AFT of the chord farther back: the nose wants to go down.
 *
 * Where the figures come from. NACA 0012 with a plain flap of a fifth of the chord at 40° (Abbott and von Doenhoff, Theory of Wing
 * Sections, as told in Virginia Tech's Aerodynamics, appendix A): most lift from just under 1.6 to about 2.4, no lift at about -12°. For
 * any plain flap: 0.9 more (Arnedo, Fundamentals of Aerospace Engineering, table 3.1), and for the whole wing 0.92 of that times
 * the share of the wing behind which there is flap. Ours is an eighth of the wing: a quarter of the chord behind half of the span
 * (render/partmesh.ts), so 0.4 more and -6 to -9° (Raymer has -18° for a section landing). Here a straight wing at 30° gets 0.4 and
 * -7.6°, and less the more it is swept. Drag: McCormick, as others quote him, has 1.7 (flap's chord / chord)^1.38 (span share)
 * sin² d, which is 0.12 sin² d for that flap. AFT is ours: a section's own is about a fifth, and the wash of the flaps on the tail takes back part of it.
 */
const EASY = 15;
const WORN = 0.55;
const BENT = 0.7;
const AFT = 0.1;
/** Degrees that flaps are put out by, a step at a time: in, half, full. Farther is little more than drag. */
export const FLAP_STEPS = [0, 15, 30] as const;
/** rad/s: how fast they go out and in. */
const FLAP_RATE = (5 * Math.PI) / 180;
/** The flap of f on its way to standing out by `to`, rad, over h seconds (one just built or loaded is there at once). */
export function flapTo(f: Surface, to: number, h = Infinity) {
  const was = f.out ?? to;
  const by = FLAP_RATE * h;
  const out = Math.max(was - by, Math.min(was + by, to));
  const past = Math.max(
    0,
    Math.min(1, (Math.abs(out) / DEG - EASY) / (40 - EASY)),
  );
  f.out = out;
  f.trim = f.swing ? (out * (1 - (1 - WORN) * past) * f.turn) / f.swing : 0;
  return out;
}
const HULL_DAMP = 3; // how a hull resists turning, so a swing dies out in a few seconds

/** What a wing or fin of this span and area (m, m²) does, fixed to a hull that mirrors it. flap: the share of it that turns, by up to `turn` degrees. back: how far its tip's middle is behind its root's, for each m out: swept wings lift less. */
export function wingOf(
  span: number,
  area: number,
  grid: boolean,
  flap: number,
  turn: number,
  back = 0,
  tipUp = 0,
) {
  flap = Math.max(0, Math.min(1, flap));
  turn = Math.max(0, Math.min(45, turn));
  // A winglet as tall as tipUp of the span: the air spills round the tip less, as on a wing that much longer.
  const aspect = ((2 * span * span) / area) * (1 + Math.min(0.3, tipUp));
  return {
    aspect,
    share: flap,
    slope:
      (2 * Math.PI * aspect) /
      (2 + Math.sqrt(4 + aspect * aspect * (1 + back * back))),
    stall:
      (grid ? 40 : 15 + 15 * Math.max(0, Math.min(1, (3 - aspect) / 2.5))) *
      DEG, // stubby ones hold on longer
    swing: turn * DEG,
    turn: turn * DEG * Math.sqrt(flap),
  };
}

/** The angle to the wind at which a wing stalls, rad, flown belly to the wind. */
export const stallsAt = (f: Surface) =>
  f.stall - Math.max(0, (f.trim ?? 0) * Math.sign(f.n[2])) * (1 - BENT);

/** Of the wings still there that carry it when it flies level: m², and the angle at which the first stalls, rad (clean: with its flaps in). round: they are a rocket's fins, set all round it, with as much on edge as lies flat, or nearly. */
export function carriers(all: Surface[], there: (i: number) => boolean) {
  const out = { area: 0, stall: 0.5, clean: 0.5, round: false };
  let [flat, edge] = [0, 0];
  for (const f of all) {
    if (f.body || !there(f.i)) continue;
    flat += f.area * f.n[2] ** 2;
    edge += f.area * f.n[0] ** 2;
    if (Math.abs(f.n[2]) <= 0.7) continue;
    out.area += f.area;
    out.stall = Math.min(out.stall, stallsAt(f));
    out.clean = Math.min(out.clean, f.stall);
  }
  out.round = flat < 1.5 * edge;
  return out;
}

/** Lift and drag coefficients at an angle to the wind (0 to 90°, rad), turned by d: lift to the side it is pushed. */
function coefs(
  f: Surface,
  a: number,
  d: number,
  wind: Wind,
  out: [number, number],
) {
  const e = a + d;
  const b = Math.min(Math.PI / 2, Math.abs(e));
  const sn = Math.sin(b);
  const way = e < 0 ? -1 : 1;
  // A flap put out bends the wing: it lifts more before it stalls, though it does at a lower angle.
  const stall = f.stall + Math.max(0, way * (f.trim ?? 0)) * BENT;
  const u = Math.max(0, Math.min(1, (b - stall) / (8 * DEG)));
  const gone = u * u * (3 - 2 * u);
  const flat = 1.5 * sn * (1.7 - 0.7 * sn);
  const cl = f.slope * wind.lift * sn; // stalled, a flat plate
  out[0] = way * (cl + (flat * Math.cos(b) - cl) * gone);
  const skin = f.body ? 0 : SKIN;
  const held =
    skin * wind.drag +
    ((cl * cl) / (Math.PI * f.aspect * OSWALD)) * wind.ground;
  out[1] = held + (Math.max(skin, flat * sn) - held) * gone;
  if (f.out) out[1] += (f.share ?? 0) * Math.sin(f.out) ** 2;
}

const C: [number, number] = [0, 0];
/** Adds k × the force on a surface moving at v through the air to `to`. */
function push(
  f: Surface,
  vx: number,
  vy: number,
  vz: number,
  wind: Wind,
  d: number,
  k: number,
  to: Vec3,
) {
  const s = Math.hypot(vx, vy, vz);
  if (s < 0.5) return;
  const { n } = f;
  const sn = Math.max(-1, Math.min(1, (vx * n[0] + vy * n[1] + vz * n[2]) / s));
  const cs = Math.sqrt(1 - sn * sn);
  coefs(f, Math.asin(sn), d, wind, C);
  const q = 0.5 * wind.rho * s * s * f.area * k;
  const L = cs > 1e-6 ? (-C[0] * q) / cs : 0;
  const D = (-C[1] * q) / s;
  const w = (L * sn) / s;
  // Lift: along the normal, less what of that lies along the wind.
  to[0] += L * n[0] - w * vx + D * vx;
  to[1] += L * n[1] - w * vy + D * vy;
  to[2] += L * n[2] - w * vz + D * vz;
}

/** Pa of lift on a wing, as push has it, on a ship that goes through the air at v and turns at w about com (its own axes): what its spar carries. */
export function bears(
  f: Surface,
  v: Vec3,
  w: Vec3,
  com: Vec3,
  rho: number,
  mach: number,
) {
  const [x, y, z] = [f.pos[0] - com[0], f.pos[1] - com[1], f.pos[2] - com[2]];
  const vx = v[0] + w[1] * z - w[2] * y;
  const vy = v[1] + w[2] * x - w[0] * z;
  const vz = v[2] + w[0] * y - w[1] * x;
  const s = Math.hypot(vx, vy, vz);
  if (s < 0.5) return 0;
  const { n } = f;
  const sn = (vx * n[0] + vy * n[1] + vz * n[2]) / s;
  const wind = { rho, drag: 1, lift: waveLift(mach), ground: 1 };
  coefs(f, Math.asin(Math.max(-1, Math.min(1, sn))), f.trim ?? 0, wind, C);
  return Math.abs(C[0]) * 0.5 * rho * s * s;
}

/** Where the ground or water is: h, m the center of mass is above it, and which way is up, the ship's own axes. */
export interface Over {
  h: number;
  up: Vec3;
}
/** The ground keeps the air under a wing from going round its tip: at a sixteenth of its full span half the lift's drag is left, far up all of it. */
function groundEffect(f: Surface, height: number) {
  const x = (16 * Math.max(0, height)) / Math.sqrt(2 * f.aspect * f.area); // the span of the two halves
  return (x * x) / (1 + x * x);
}

const A: Vec3 = [0, 0, 0];
const B: Vec3 = [0, 0, 0];
const E: Vec3 = [0, 0, 0];
const turns = (to: Vec3, x: number, y: number, z: number, F: Vec3) => {
  to[0] += y * F[2] - z * F[1];
  to[1] += z * F[0] - x * F[2];
  to[2] += x * F[1] - y * F[0];
};
const mid = (o: Vec3) => (o[0] > 0 ? o[1] / o[0] : 0);
/**
 * v: its velocity through the air, and w: its turning, rad/s, both in its own axes. there: whether that part is still on it.
 * hull: how much of its usual drag side on it has (a mod may change its drag).
 */
export function airLoads(
  v: Vec3,
  w: Vec3,
  com: Vec3,
  rho: number,
  mach: number,
  side: Side,
  hull: number,
  surfaces: Surface[],
  there: (i: number) => boolean,
  brakes: readonly Brake[] = [],
  over?: Over,
  /** Pa: the air's push on a flap up to which it turns all the way; past that it holds no more than it did there. */
  holds = Infinity,
): AirLoads {
  const F: Vec3 = [0, 0, 0];
  const tau: Vec3 = [0, 0, 0];
  const damp: Vec3 = [0, 0, 0];
  const flaps: Flap[] = [];
  const wind = { rho, drag: waveDrag(mach), lift: waveLift(mach), ground: 1 };
  const across = Math.hypot(v[0], v[2]);
  const s = Math.hypot(across, v[1]);
  if (across > 0.1) {
    const k =
      (-0.5 *
        rho *
        SIDE_CD *
        hull *
        (side.x[0] * v[0] * v[0] + side.z[0] * v[2] * v[2])) /
      across;
    F[0] = k * v[0];
    F[2] = k * v[2];
    const long = side.long ?? 0;
    if (long) {
      turns(tau, -com[0], mid(side.x) - com[1], -com[2], [F[0] * long, 0, 0]);
      turns(tau, -com[0], mid(side.z) - com[1], -com[2], [0, 0, F[2] * long]);
    }
    // At a small angle it is where the hull widens that counts (Barrowman's rule): high up on a ship with a fat top, which then wants to swap ends.
    const [S, Sy] = (v[1] >= 0 ? side.nose : side.tail) ?? [0, 0];
    if (S > 0) {
      const p = -rho * S * Math.abs(v[1]) * hull;
      const N: Vec3 = [p * v[0], 0, p * v[2]];
      F[0] += N[0];
      F[2] += N[2];
      turns(tau, -com[0], Sy / S - com[1], -com[2], N);
    }
    // The drag of these two is counted in flight.ts; only how that turns the ship is here.
    if (side.bits) {
      const p = -0.5 * rho * s * wind.drag * side.bits[0] * hull;
      turns(tau, -com[0], side.bits[1] / side.bits[0] - com[1], -com[2], [
        p * v[0],
        0,
        p * v[2],
      ]);
    }
    if (side.round && v[1] < 0) {
      const p = 0.5 * rho * v[1] * side.round[0] * hull;
      // A real one has its heavy things packed low to be steady; one that is heavy on top here is let off.
      const least = 0.2 * Math.sqrt(side.round[0]);
      const [, , x = 0, z = 0] = side.round;
      turns(
        tau,
        x - com[0],
        Math.max(least, side.round[1] - com[1]),
        z - com[2],
        [p * v[0], 0, p * v[2]],
      );
    }
  }
  // Turning about X moves it along Z, so that is the outline seen from Z; and the other way round.
  const about = (o: Vec3) =>
    Math.max(0, o[2] - 2 * com[1] * o[1] + com[1] * com[1] * o[0]);
  const d = -0.5 * rho * s * HULL_DAMP * hull;
  damp[0] = d * about(side.z) * w[0];
  damp[2] = d * about(side.x) * w[2];
  for (const b of brakes) {
    if (!b.out || !there(b.i)) continue;
    const p = -0.5 * rho * s * wind.drag * b.cdA * b.out;
    const N: Vec3 = [p * v[0], p * v[1], p * v[2]];
    F[0] += N[0];
    F[1] += N[1];
    F[2] += N[2];
    turns(tau, b.pos[0] - com[0], b.pos[1] - com[1], b.pos[2] - com[2], N);
  }
  const shift = v[1] > 0 ? shiftBack(mach) : 0;
  for (const [k, f] of surfaces.entries()) {
    if (!there(f.i)) continue;
    const x = f.pos[0] - com[0];
    const y = f.pos[1] - com[1] - shift * (f.chord ?? 0);
    const z = f.pos[2] - com[2];
    const rest = f.trim ?? 0;
    const turn = f.turn * (f.most ?? 1);
    if (over) {
      const up = over.up;
      wind.ground = groundEffect(
        f,
        over.h +
          (f.pos[0] - com[0]) * up[0] +
          (f.pos[1] - com[1]) * up[1] +
          (f.pos[2] - com[2]) * up[2],
      );
    }
    A[0] = A[1] = A[2] = 0;
    push(f, v[0], v[1], v[2], wind, rest, 1, A);
    F[0] += A[0];
    F[1] += A[1];
    F[2] += A[2];
    turns(tau, x, y, z, A);
    if (rest && v[1] > 0) {
      const N =
        -0.5 * rho * s * s * f.area * f.slope * wind.lift * Math.sin(rest);
      const { n } = f;
      const aft = -AFT * (f.chord ?? 0);
      turns(tau, 0, aft, 0, [N * n[0], N * n[1], N * n[2]]);
    }
    const vx = v[0] + w[1] * z - w[2] * y;
    const vy = v[1] + w[2] * x - w[0] * z;
    const vz = v[2] + w[0] * y - w[1] * x;
    for (let a = 0; a < 3; a++) {
      // turning about one axis at a time
      const t = w[a];
      if (!t) continue;
      B[0] = B[1] = B[2] = E[0] = E[1] = E[2] = 0;
      push(
        f,
        v[0] + (a === 1 ? t * z : a === 2 ? -t * y : 0),
        v[1] + (a === 2 ? t * x : a === 0 ? -t * z : 0),
        v[2] + (a === 0 ? t * y : a === 1 ? -t * x : 0),
        wind,
        rest,
        1,
        B,
      );
      B[0] -= A[0];
      B[1] -= A[1];
      B[2] -= A[2];
      turns(E, x, y, z, B);
      for (let b = 0; b < 3; b++) {
        if (b === a) damp[b] += E[b];
        else tau[b] += E[b];
      }
    }
    if (f.steer && turn) {
      const press = 0.5 * rho * s * s * wind.lift;
      const can = holds * (f.strong ?? 1);
      const give = press > can ? can / press : 1;
      const to = turn * give;
      const own: Vec3 = [0, 0, 0];
      const by: Vec3 = [0, 0, 0];
      push(f, vx, vy, vz, wind, rest + to, 0.5, own);
      push(f, vx, vy, vz, wind, rest - to, -0.5, own);
      turns(by, x, y, z, own);
      // What each way of turning it, and leaving it, takes out of its flight; the curve through the three must never give anything.
      const takes = (F: Vec3) => -(F[0] * v[0] + F[1] * v[1] + F[2] * v[2]);
      const p0 = takes(A);
      B[0] = B[1] = B[2] = E[0] = E[1] = E[2] = 0;
      push(f, v[0], v[1], v[2], wind, rest + to, 1, B);
      push(f, v[0], v[1], v[2], wind, rest - to, 1, E);
      const p1 = takes(B);
      const p2 = takes(E);
      const odd = (p1 - p2) / 2;
      const more =
        p0 > 0
          ? Math.max(0, (p1 + p2) / 2 - p0, (odd * odd) / (4 * p0)) / (s * s)
          : 0;
      flaps.push({
        k,
        F: own,
        tau: by,
        drag: [-more * v[0], -more * v[1], -more * v[2]],
        ...(f.steers ? { steers: f.steers } : {}),
        ...(give < 1 ? { give } : {}),
      });
    }
  }
  return { F, tau, damp, flaps };
}

/** The torque each flap is asked for, about each axis, turned all the way. */
export function steersBy(flaps: Flap[]): Vec3[] {
  // What sits close to the middle is no elevator: to pitch with a wing's ailerons takes away its lift.
  const arm = flaps.map((f) => Math.abs(f.tau[0]) / (Math.hypot(...f.F) || 1));
  const far = 0.35 * Math.max(0, ...arm);
  // Nor is one asked for what it was told not to steer.
  return flaps.map((f, i): Vec3 => [
    arm[i] < far || f.steers?.[0] === false ? 0 : f.tau[0],
    f.steers?.[1] === false ? 0 : f.tau[1],
    f.steers?.[2] === false ? 0 : f.tau[2],
  ]);
}
/**
 * How far each flap turns, -1 to 1, for this much torque, about all three axes at once: together the least that does it. No flap is
 * an aileron or an elevator by name: where it sits says what it is good for. What can't be had is left out.
 * reach: how far down and up each can be by the end of the step, where some take time to turn. Two that are to turn against each
 * other would roll the ship on the way there, so what they give now is made as near to what is wanted as it can be.
 */
export function shareOut(
  flaps: Flap[],
  want: Vec3,
  reach?: [number, number][],
): number[] {
  const out = flaps.map(() => 0);
  const left: Vec3 = [...want];
  const taus = steersBy(flaps);
  for (let pass = 0; pass < 3 && flaps.length; pass++) {
    const free = flaps.flatMap((_, i) => (Math.abs(out[i]) < 1 ? [i] : []));
    if (!free.length) break;
    // (B·Bᵀ + a little)⁻¹ · what is left, B being the torque of each.
    let a = 0;
    let b = 0;
    let c = 0;
    let d = 0;
    let e = 0;
    let f = 0;
    for (const i of free) {
      const [x, y, z] = taus[i];
      a += x * x;
      b += x * y;
      c += x * z;
      d += y * y;
      e += y * z;
      f += z * z;
    }
    const soft = 1e-4 * (a + d + f) + 1e-9;
    a += soft;
    d += soft;
    f += soft;
    const A1 = d * f - e * e;
    const B1 = c * e - b * f;
    const C1 = b * e - c * d;
    const det = a * A1 + b * B1 + c * C1;
    if (!(Math.abs(det) > 0)) break;
    const [x, y, z] = left;
    const u = (A1 * x + B1 * y + C1 * z) / det;
    const v = (B1 * x + (a * f - c * c) * y + (b * c - a * e) * z) / det;
    const w = (C1 * x + (b * c - a * e) * y + (a * d - b * b) * z) / det;
    let full = false;
    for (const i of free) {
      const t = taus[i];
      const was = out[i];
      const to = Math.max(
        -1,
        Math.min(1, was + t[0] * u + t[1] * v + t[2] * w),
      );
      const by = to - was;
      if (Math.abs(to) === 1) full = true;
      out[i] = to;
      for (let x = 0; x < 3; x++) left[x] -= by * flaps[i].tau[x];
    }
    if (!full) break;
  }
  if (!reach) return out;
  const move = (i: number, to: number) => {
    const by = Math.max(reach[i][0], Math.min(reach[i][1], to)) - out[i];
    out[i] += by;
    for (let x = 0; x < 3; x++) left[x] -= by * taus[i][x];
  };
  for (let x = 0; x < 3; x++)
    left[x] = want[x] - taus.reduce((s, t, i) => s + out[i] * t[x], 0);
  for (const i of flaps.keys()) move(i, out[i]);
  for (let pass = 0; pass < 4; pass++)
    for (const [i, t] of taus.entries()) {
      const all = dot(t, t);
      if (all > 0) move(i, out[i] + dot(t, left) / all);
    }
  return out;
}

/** One piece of a hull: from y0 up to y1, as wide as r0 at the bottom and r1 at the top. column: which stack it is in. */
export interface Piece {
  y0: number;
  y1: number;
  r0: number;
  r1: number;
  column: string;
  /** where that stands */ x: number;
  z: number;
  /** Its top is an open intake: the air goes in there. */ open?: boolean;
  /** Its top is domed. */ domed?: boolean;
}
/** What sticks out at a hull's side, seen end on: as wide as a disc of radius r there, its middle y up. */
export interface Bit {
  x: number;
  z: number;
  r: number;
  y: number;
}
/** Kinder than real air, which gives 1: a top-heavy rocket flown gently still goes where it is steered, and one thrown about swaps ends. */
const KIND = 0.5;
const BOAT = 0.6; // how much of what a narrowing tail should take back it does: the air comes off it
const GENTLE = (15 * Math.PI) / 180; // past this slope it comes off at once
/** Where a hull widens into the wind, going down from its nose or (up) from its tail. A flat face or a step is no use to the wind, and what stands behind something wider isn't in it. */
export function widens(pieces: Piece[], up: boolean): [number, number] {
  let S = 0;
  let Sy = 0;
  const wide = new Map<string, number>();
  const along = [...pieces].sort((a, b) => (up ? a.y0 - b.y0 : b.y1 - a.y1));
  for (const p of along) {
    const tall = p.y1 - p.y0;
    if (!(tall > 1e-3)) continue;
    const from = up ? p.r0 : p.r1;
    const to = up ? p.r1 : p.r0;
    const was = wide.get(p.column) ?? 0;
    wide.set(p.column, Math.max(was, from, to));
    const slope = Math.abs(to - from) / tall;
    const a = Math.max(from, was);
    // What widens pushes as a cone does; what narrows gently, after the widest, pulls a little the other way.
    const k =
      to > a
        ? (to * to - a * a) / (1 + slope * slope)
        : to < from && from >= was - 1e-3
          ? (to * to - from * from) *
            BOAT *
            Math.max(0, 1 - Math.atan(slope) / GENTLE)
          : 0;
    S += Math.PI * k;
    Sy += (Math.PI * k * (p.y0 + p.y1)) / 2;
  }
  return S > 0 ? [S * KIND, Sy * KIND] : [0, 0];
}

const FRICTION = 0.003; // of smooth skin, for each m² of it
const FLAT = 0.6; // a flat face, for each m²: its edges are rounded
const ROUND = 0.6; // noses are rounder than the cones they are measured as
const BITS = 0.3; // what sticks out at the side, for each m² of it that nothing else hides
/** Points spread evenly over a disc of radius 1. */
const DISC = Array.from({ length: 48 }, (_, i) => {
  const r = Math.sqrt((i + 0.5) / 48);
  const a = i * Math.PI * (3 - Math.sqrt(5));
  return [r * Math.cos(a), r * Math.sin(a)] as const;
});
type Disc = Pick<Bit, "x" | "z" | "r">;
/** m² of a disc that none of the others hides. */
const bare = (d: Disc, others: Disc[]) => {
  const near = others.filter(
    (o) => Math.hypot(o.x - d.x, o.z - d.z) < o.r + d.r,
  );
  const seen = DISC.filter(([u, w]) =>
    near.every(
      (o) => Math.hypot(d.x + u * d.r - o.x, d.z + w * d.r - o.z) >= o.r,
    ),
  );
  return (Math.PI * d.r * d.r * seen.length) / DISC.length;
};
/** What a ship shows the wind end on, m², each spot counted once: its stacks, and beside them what sticks out, with that times the height of it. */
export function shown(pieces: Piece[], bits: Bit[]) {
  const stacks = new Map<string, Disc>();
  for (const { column, x, z, r0, r1 } of pieces)
    stacks.set(column, {
      x,
      z,
      r: Math.max(r0, r1, stacks.get(column)?.r ?? 0),
    });
  const seen: Disc[] = [];
  const add = (d: Disc) => {
    const a = bare(d, seen);
    seen.push(d);
    return a;
  };
  let hull = 0;
  for (const d of [...stacks.values()].sort((a, b) => b.r - a.r))
    hull += add(d);
  let out = 0;
  let high = 0;
  for (const b of [...bits].sort((p, q) => q.y - p.y)) {
    const a = add(b);
    out += a;
    high += a * b.y;
  }
  return { hull, out, high };
}
/** Side.bits: what sticks out as it turns the ship. */
export const turnedBy = ({
  out,
  high,
}: ReturnType<typeof shown>): Side["bits"] =>
  out > 0 ? [KIND * BITS * out, KIND * BITS * high] : undefined;
/** A face that leans back this much (the sine of its slope: 1 is flat), m² of drag for each m² of it. The usual sums for model rockets. */
function faceDrag(sn: number, mach: number) {
  const m2 = mach * mach;
  const flat =
    FLAT * (mach < 1 ? 1 + m2 / 4 + (m2 * m2) / 40 : 1.84 - 0.76 / m2);
  if (sn > 0.99) return flat;
  const cone =
    mach < 1
      ? 0.8 * sn * sn
      : mach < 1.3
        ? sn
        : 2.1 * sn * sn + (0.5 * sn) / Math.sqrt(m2 - 1);
  return Math.min(flat, ROUND * cone);
}
/** The suction on a flat tail. */
const tailDrag = (mach: number) =>
  mach < 1 ? 0.12 + 0.13 * mach * mach : 0.25 / mach;

/**
 * A hull's drag end on, from its shape: noses and steps that face the wind, narrowing and flat tails, and its skin. Worked out once,
 * when the ship is built, so that flying costs no more. area: what the cd is for, m². seen: what it shows the wind. up: tail first.
 * cd: when slow, for that area; wave: times that, at each of MACHS.
 */
export function hullDrag(
  pieces: Piece[],
  area: number,
  seen: ReturnType<typeof shown>,
  up = false,
) {
  const along = [...pieces].sort((a, b) => (up ? a.y0 - b.y0 : b.y1 - a.y1));
  const columns = new Map<string, { wide: number; last: number }>();
  const faces: [number, number][] = []; // m², sine of the slope
  let tails = 0;
  let skin = 0;
  let lo = Infinity;
  let hi = -Infinity;
  const behind = (from: number, to: number, tall: number) => {
    // Air follows a gentle narrowing, and leaves a steep one.
    const steep = Math.max(
      0,
      Math.min(1, (3 - tall / Math.max(1e-6, from - to)) / 2),
    );
    tails += Math.PI * (from * from - to * to) * steep;
  };
  for (const p of along) {
    const tall = Math.max(0, p.y1 - p.y0);
    const from = up ? p.r0 : p.r1;
    const to = up ? p.r1 : p.r0;
    lo = Math.min(lo, p.y0);
    hi = Math.max(hi, p.y1);
    const c = columns.get(p.column) ?? { wide: 0, last: 0 };
    columns.set(p.column, c);
    if (from > c.wide) {
      if (!p.open || up)
        faces.push([
          Math.PI * (from ** 2 - c.wide ** 2),
          p.domed && !up ? 0.7 : 1,
        ]);
    } else if (from < c.last) behind(c.last, from, 0);
    const a = Math.max(from, c.wide);
    if (to > a)
      faces.push([
        Math.PI * (to * to - a * a),
        (to - from) / Math.hypot(to - from, tall),
      ]);
    else if (to < from) behind(from, to, tall);
    skin += Math.PI * (from + to) * Math.hypot(to - from, tall);
    c.wide = Math.max(a, to);
    c.last = to;
  }
  let front = 0;
  for (const { wide, last } of columns.values()) {
    front += Math.PI * wide * wide;
    tails += Math.PI * last * last;
  }
  // Columns behind one another, or under a wide plate, don't each have the wind to themselves.
  const share = front > seen.hull ? seen.hull / front : 1;
  const slim =
    front > 0 ? (hi - lo) / (2 * Math.sqrt((front * share) / Math.PI)) : 1;
  const shape = 1 + Math.min(1, 60 / slim ** 3) + 0.0025 * slim;
  const at = MACHS.map(
    (m) =>
      share *
        (faces.reduce((s, [S, sn]) => s + S * faceDrag(sn, m), 0) +
          tails * tailDrag(m) +
          (skin * FRICTION * (m < 1 ? shape : 1)) / (1 + 0.1 * m * m)) +
      seen.out * BITS * (faceDrag(1, m) / FLAT),
  );
  const cd = area > 0 ? at[0] / area : 0;
  return cd > 1e-3
    ? { cd, wave: at.map((x) => x / at[0]) }
    : { cd: 0.27, wave: WAVE };
}

/** The outline of what stands between heights y0 and y1, at u ± r across: each bit counted once, however many are behind it. */
export function outlineOf(
  boxes: { y0: number; y1: number; u: number; r: number }[],
): Vec3 {
  const out: Vec3 = [0, 0, 0];
  let lo = Infinity;
  let hi = -Infinity;
  for (const b of boxes) {
    lo = Math.min(lo, b.y0);
    hi = Math.max(hi, b.y1);
  }
  if (!(hi > lo)) return out;
  const N = 60;
  const h = (hi - lo) / N;
  for (let k = 0; k < N; k++) {
    const y = lo + (k + 0.5) * h;
    const row = boxes
      .filter((b) => b.y0 <= y && b.y1 >= y)
      .sort((a, b) => a.u - a.r - (b.u - b.r));
    let wide = 0;
    let end = -Infinity;
    for (const b of row) {
      const from = Math.max(end, b.u - b.r);
      const to = b.u + b.r;
      if (to > from) {
        wide += to - from;
        end = to;
      }
    }
    const a = wide * h;
    out[0] += a;
    out[1] += a * y;
    out[2] += a * y * y;
  }
  return out;
}
