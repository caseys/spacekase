import { BODIES } from "../sim/bodies";
import { norm, scale, sub, type Vec3 } from "../sim/vec";
import { LANE, RUNWAYS, type RunwayKind } from "./ground";
import { surfaceHeight } from "./height";
import { fromPad, levelAt, toPad, type Placed } from "./sites";
import { isRunway, type Built, type Solid } from "./base";

/**
 * The radio shack by every runway (render/shack.ts draws it): where it stands, what of it is solid, and where its door
 * and radio are. All in the runway's own axes (x along it, z to its road side, y up from the site's ground), so what is
 * drawn, what is walked into and what is reached agree. Its door is the runway's: Built.open.
 */
export const SHACK = { along: 5, deep: 4, high: 2.4 };
/** The doorway, in the shack's own axes (its middle at 0, 0, its front to +z): x from, x to, and how high. */
export const DOORWAY = { x0: -1.9, x1: -0.9, h: 2 };
/** The parking lot beside it: its middle, shack's axes, and half its size; the road goes off from its back. */
export const LOT = { x: -13, z: -1, hx: 8, hz: 6 };
/** Is it at the shack, or on its lot, or just round them (shack's axes)? */
export const inYard = (x: number, z: number) =>
  (Math.abs(x) < 5 && Math.abs(z) < 4.5) ||
  (x < 5 &&
    x > LOT.x - LOT.hx - 1.5 &&
    z < Math.max(4.5, LOT.z + LOT.hz + 1) &&
    z > LOT.z - LOT.hz - 3);
/** Where the radio set sits on the desk, shack's axes, and how near a hand must be. */
export const RADIO = { x: 1, z: -SHACK.deep / 2 + 0.25, reach: 1.3 };

/** How far a ball of radius R falls away x, z m from its top. */
const sag = (x: number, z: number, R: number) => {
  const d = x * x + z * z;
  return d / (R + Math.sqrt(R * R - d));
};

/** Its middle, runway's axes: by the end where planes start, on the side away from the road. */
export function shackSpot(kind: RunwayKind, turn: number) {
  const { half, plain } = RUNWAYS[kind];
  const wide = plain ? (plain.of === "grass" ? 11 : 14) : LANE.wide;
  const end = turn === 0 || turn === 3 ? -1 : 1;
  return { x: end * (half - 70), z: -(wide + 16 + SHACK.deep / 2) };
}

/** How high its floor is: level on the highest corner. low: the lowest corner, for its footing. */
export function shackLevel(
  x: number,
  z: number,
  ground: (x: number, z: number) => number,
) {
  const hw = SHACK.along / 2 + 0.4;
  const hd = SHACK.deep / 2 + 0.4;
  const c = [-1, 1].flatMap((a) =>
    [-1, 1].map((b) => ground(x + a * hw, z + b * hd)),
  );
  return { y: Math.max(...c) + 0.25, low: Math.min(...c) };
}

/** The ground at x, z in a runway's axes, m over the site's ground: as the runway's outfit is drawn (render/base.ts). */
export function runwayGround(s: Placed, b: Built, R: number) {
  const L = levelAt(s, R);
  const a = (b.turn * Math.PI) / 2;
  const [c, n] = [Math.cos(a), Math.sin(a)];
  return (x: number, z: number) => {
    const X = b.n + x * c + z * n;
    const Z = b.e - x * n + z * c;
    return (
      surfaceHeight(
        s.body,
        norm(fromPad(s, [Math.sqrt(L * L - X * X - Z * Z), X, -Z])),
        R,
      ) - s.ground
    );
  };
}

/** Where it stands at a runway of site s: its middle and floor, runway's axes, with the ball's curve taken off. */
export function shackOf(s: Placed, b: Built & { kind: RunwayKind }) {
  const R = BODIES[s.body].radius;
  const { x, z } = shackSpot(b.kind, b.turn);
  const { y } = shackLevel(x, z, runwayGround(s, b, R));
  return { x, z, y: y - sag(x, z, R) };
}

/** Standing in it at one place and facing another (x and z of its own axes): planet's frame, up m over the floor. */
export function inShackAt(
  s: Placed,
  b: Built & { kind: RunwayKind },
  up: number,
  from: { x: number; z: number },
  to: { x: number; z: number },
): { at: Vec3; face: Vec3 } {
  const m = shackOf(s, b);
  const L = levelAt(s, BODIES[s.body].radius);
  const a = (b.turn * Math.PI) / 2;
  const [c, n] = [Math.cos(a), Math.sin(a)];
  const spot = ({ x, z }: { x: number; z: number }) => {
    const X = b.n + (m.x + x) * c + (m.z + z) * n;
    const Z = b.e - (m.x + x) * n + (m.z + z) * c;
    return fromPad(s, [L + m.y + up, X, -Z]);
  };
  const at = spot(from);
  return { at, face: norm(sub(spot(to), at)) };
}
/** At its radio, beside the chair. */
export const atRadio = (
  s: Placed,
  b: Built & { kind: RunwayKind },
  up: number,
) => inShackAt(s, b, up, { x: RADIO.x - 0.8, z: RADIO.z + 0.95 }, RADIO);

/** The middle of its doorway, a metre off the floor. Planet's frame. */
export function doorOf(s: Placed, b: Built & { kind: RunwayKind }): Vec3 {
  const m = shackOf(s, b);
  const L = levelAt(s, BODIES[s.body].radius);
  const a = (b.turn * Math.PI) / 2;
  const [c, n] = [Math.cos(a), Math.sin(a)];
  const x = m.x + (DOORWAY.x0 + DOORWAY.x1) / 2;
  const z = m.z + SHACK.deep / 2;
  return fromPad(s, [L + m.y + 1, b.n + x * c + z * n, x * n - z * c - b.e]);
}

/**
 * How far of the way from `eye` to `cam` stays inside its four walls (1: all of it, or `eye` isn't inside), so that who is
 * looked at in there is seen from in there. Planet's frame.
 */
export function roomFor(
  s: Placed,
  b: Built & { kind: RunwayKind },
  eye: Vec3,
  cam: Vec3,
): number {
  const m = shackOf(s, b);
  const L = levelAt(s, BODIES[s.body].radius);
  const a = (b.turn * Math.PI) / 2;
  const [c, n] = [Math.cos(a), Math.sin(a)];
  const inRoom = (p: Vec3): Vec3 => {
    const [up, X, z] = toPad(s, p);
    const [dx, dz] = [X - b.n, -z - b.e];
    return [
      dx * c - dz * n - m.x,
      up - L - m.y - SHACK.high / 2,
      dx * n + dz * c - m.z,
    ];
  };
  const from = inRoom(eye);
  const to = inRoom(cam);
  const half = [SHACK.along / 2, SHACK.high / 2, SHACK.deep / 2];
  if (from.some((x, i) => Math.abs(x) > half[i])) return 1;
  return Math.min(
    1,
    ...from.map((x, i) => {
      const go = to[i] - x;
      return go ? Math.max(0.1, (Math.sign(go) * (half[i] - 0.3) - x) / go) : 1;
    }),
  );
}

/** Whether a place is under the roof of one of the site's shacks. p: planet's frame. */
export const inShack = (s: Placed, p: Vec3) =>
  !!s.built?.some((b) => isRunway(b) && roomFor(s, b, p, scale(p, 1.001)) < 1);

/** What can't be walked through, runway's axes; and the footing and floor, which can be stood on. */
export function shackSolids(
  at: { x: number; z: number; y: number },
  open: boolean,
): { walls: Solid[]; floors: Solid[] } {
  const { x, z, y } = at;
  const hw = SHACK.along / 2;
  const hd = SHACK.deep / 2;
  const H = SHACK.high;
  const T = 0.1;
  const { x0, x1, h } = DOORWAY;
  const box = (
    a: number,
    b: number,
    y0: number,
    y1: number,
    c: number,
    d: number,
  ): Solid => [x + a, x + b, y + y0, y + y1, z + c, z + d];
  const walls: Solid[] = [
    box(-hw, hw, 0, H + 0.25, -hd, -hd + T),
    box(-hw, -hw + T, 0, H + 0.25, -hd, hd),
    box(hw - T, hw, 0, H + 0.25, -hd, hd),
    box(-hw, x0, 0, H + 0.25, hd - T, hd),
    box(x1, hw, 0, H + 0.25, hd - T, hd),
    box(x0, x1, h, H + 0.25, hd - T, hd),
    box(-hw, hw, H, H + 0.25, -hd, hd),
    // The radio desk.
    box(0.16, 1.81, 0, 0.47, -hd, -hd + 0.55),
    // The workbench.
    box(
      BENCH.x - BENCH.long / 2,
      BENCH.x + BENCH.long / 2,
      0,
      0.53,
      BENCH.z - BENCH.deep / 2,
      hd,
    ),
    open
      ? box(x0 - 0.06, x0 + 0.04, 0, h, hd, hd + x1 - x0)
      : box(x0, x1, 0, h, hd - T, hd + 0.02),
  ];
  const floors: Solid[] = [
    box(-hw - 0.2, hw + 0.2, -4, 0, -hd - 0.2, hd + 0.2),
    box(
      (x0 + x1) / 2 - 0.7,
      (x0 + x1) / 2 + 0.7,
      -4,
      -0.2,
      hd + 0.05,
      hd + 0.65,
    ),
  ];
  return { walls, floors };
}

/** The workbench under the window: its middle, shack's axes, and how long and deep it is. */
export const BENCH = {
  x: 0.55,
  z: SHACK.deep / 2 - 0.26,
  long: 1.1,
  deep: 0.32,
};

/** How near point q (runway's axes) is to its door, its radio and its workbench: whether each is within reach. */
export function shackReach(
  at: { x: number; z: number; y: number },
  q: [number, number, number],
) {
  const dx = q[0] - at.x;
  const dz = q[2] - at.z;
  const up = q[1] - at.y;
  if (up < -1.5 || up > 3.5)
    return { door: false, radio: false, bench: false, inside: false };
  const mid = (DOORWAY.x0 + DOORWAY.x1) / 2;
  const inside =
    Math.abs(dx) < SHACK.along / 2 && Math.abs(dz) < SHACK.deep / 2;
  return {
    inside,
    door: Math.hypot(dx - mid, dz - SHACK.deep / 2) < 1.8,
    // From inside only: the back wall is between the set and who stands behind the shack.
    radio: inside && Math.hypot(dx - RADIO.x, dz - RADIO.z) < RADIO.reach,
    bench: inside && Math.abs(dx - BENCH.x) < 1 && dz > 0.5,
  };
}
