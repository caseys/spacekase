/**
 * The heavy pad: a round hill of three concrete terraces. Pure numbers, m, in the gear's frame about the ship: x north, z east,
 * heights over the ground. What is drawn (render/heavyPad.ts), what one stands on and where nothing may be built all go by it.
 */
export const HILL = {
  /** The middle of the hill: a little west of the ship, under the tower. */
  z: -8,
  /** Each terrace, from the top: how far out it goes, and its height. */
  steps: [
    { r: 31, y: 9 },
    { r: 39, y: 6 },
    { r: 47, y: 3 },
  ],
  /** The chute the fire leaves by, to the east: half its width, its back wall, where its curved floor is level, and how far its apron goes. */
  chute: { half: 7.5, back: -7.5, low: 14.5, end: 62 },
  /** The steel plate over it that the launch table lies in: half its length and depth, and the hole for the fire. */
  plate: { x: 10, z: 9, hole: 6.6 },
  /** The bay in its south side where a transport stops, in reach of the crane: its inner wall, its middle, half its width, how high its floor is, and where its road starts. */
  bay: { x: -18, z: -18.5, half: 12, y: 0.12, end: -61 },
  /** Stairs up every terrace, by where they are from the middle (rad from east to north): half their width, and how far they come out of a terrace and go into it. */
  stairs: { at: [1.75, -0.8], half: 3.4, out: 5.2, in: 0.4 },
  /** One straight ramp over all the terraces, to drive up, where the road comes in: its bearing likewise, half its width, and how far from the middle its top and its foot are. */
  ramp: { at: 0.829, half: 4.5, top: 30.6, foot: 61 },
};
/** How high the chute's floor is at z: it turns the fire from down to forward. */
export function chuteFloor(z: number): number {
  const { back, low } = HILL.chute;
  const t = 1 - Math.max(0, Math.min(1, (z - back) / (low - back)));
  return 0.1 + 8.2 * (1 - Math.sqrt(1 - t * t));
}
/** How far along bearing a from the hill's middle x, z is, and how far off that line. */
const along = (x: number, z: number, a: number): [u: number, off: number] => [
  x * Math.sin(a) + (z - HILL.z) * Math.cos(a),
  Math.abs(x * Math.cos(a) - (z - HILL.z) * Math.sin(a)),
];
/** How high the hill stands at x, z (0: there is nothing). stand: how far from its middle a ship has something under it. */
export function hillUp(x: number, z: number, stand: number): number {
  const { chute, plate, bay, stairs, steps, ramp } = HILL;
  const r = Math.hypot(x, z);
  if (Math.abs(x) < plate.x && Math.abs(z) < plate.z) {
    if (r < stand || r > plate.hole) return steps[0].y;
  }
  if (Math.abs(x) < chute.half && z > chute.back)
    return z < chute.low ? chuteFloor(z) : 0;
  if (x < bay.x && Math.abs(z - bay.z) < bay.half)
    return x > bay.end ? bay.y : 0;
  const out = Math.hypot(x, z - HILL.z);
  let up = steps.find((s) => out < s.r)?.y ?? 0;
  const [far, off] = along(x, z, ramp.at);
  if (off < ramp.half && far > ramp.top && far < ramp.foot)
    up = Math.max(
      up,
      (steps[0].y * (ramp.foot - far)) / (ramp.foot - ramp.top),
    );
  if (out > steps[2].r + stairs.out) return up;
  for (const a of stairs.at) {
    const [u, off] = along(x, z, a);
    if (off > stairs.half) continue;
    for (const { r, y } of steps) {
      const k = (r + stairs.out - u) / (stairs.out + stairs.in);
      if (k > 0 && k < 1) up = Math.max(up, y - 3 + 3 * k);
    }
  }
  return up;
}
export type Rect = [n0: number, n1: number, e0: number, e1: number];
/** A square about the place u m from the middle along bearing a. */
function square(a: number, u: number, half: number): Rect {
  const [n, e] = [u * Math.sin(a), HILL.z + u * Math.cos(a)];
  return [n - half, n + half, e - half, e + half];
}
/** A round place r in radius, z east of the ship, as slices. */
export function discRects(r: number, z: number): Rect[] {
  const N = 6;
  return Array.from({ length: N }, (_, i): Rect[] => {
    const [a, b] = [(r * i) / N, (r * (i + 1)) / N];
    const w = Math.sqrt(r * r - a * a);
    return [
      [a, b, z - w, z + w],
      [-b, -a, z - w, z + w],
    ];
  }).flat();
}
/** The ground it takes, as rectangles north and east. */
export function hillRects(): {
  deck: Rect[];
  blast: Rect[];
  ramps: Rect[];
  steps: Rect[];
} {
  const { chute, bay, stairs, steps, ramp } = HILL;
  const R = steps[2].r;
  return {
    deck: discRects(R, HILL.z),
    blast: [[-15, 15, 0, chute.end]],
    ramps: [[bay.end + 3, bay.x, bay.z - bay.half, bay.z + bay.half]],
    steps: [
      ...stairs.at.map((a) => square(a, R + stairs.out / 2, 4)),
      square(ramp.at, 50, 5),
      square(ramp.at, 54, 5),
    ],
  };
}
