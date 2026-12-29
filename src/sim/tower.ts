import { partDef } from "../vessel/catalog";
import {
  SILL,
  mainHatch,
  orient,
  padTurn,
  type Compiled,
} from "../vessel/craft";
import { TRENCH_HALF, type PadKind } from "../terrain/sites";
import { add, rotY, type Vec3 } from "./vec";

/**
 * How the launch tower, its crew arm, the launch table and the clamps are laid out round a ship: one plan for what is
 * drawn (render/padGear.ts) and what someone on foot walks on and into (surroundings.ts). All in the gear's frame:
 * +Y up from the deck, the ship on the axis, the mast on −Z; a ship on the pad is turned so that its hatch faces −X (craft.ts padTurn).
 */
export interface TowerPlan {
  /** Height and outer radius of the vehicle as it stands on the pad (gear stowed). */
  h: number;
  r: number;
  /** The mast: half its width, its middle's z, its height. */
  S: number;
  zc: number;
  H: number;
  /** The crew arm, hinged at (px, pz) with its floor at y, pointing along its own +Z once turned by yaw. */
  walk: {
    y: number;
    px: number;
    pz: number;
    yaw: number;
    L: number;
    zr: number; // where the white room ends, and starts, along the arm
    swing: number; // which way it swings clear: the sign of the turn
    /** The part that slides out of the white room, past the hatch at hz, with a lip that bridges the last of the gap. to: which side the ship is (±1, along the arm's X). */
    ext: { hz: number; end: number; lip: number; to: number } | null;
  };
  /** The rim the clamps hold: its height and the hull's radius there. under: they reach in below it (over an engine), rather than press on its side. */
  hold: { y: number; r: number; under: boolean; at: number[] };
  /** The hull as rings: from where to where it goes up, and how far out. */
  hull: { y0: number; y1: number; r: number }[];
  /** Half the opening in the launch table: clear of every engine on the bottom, as far as the trench goes. */
  open: { x: number; z: number };
  /** The middles of its lowest and its highest tank, where the heavy tower's fuel arms go (none: nothing to fill). */
  fuel: number[];
  /** Somebody can sit in it. */
  crewed: boolean;
}
/** Half the crew arm's width, the white room's length and height, how far out the clamps stand from the hull. */
export const ARM_W = 0.8;
export const ROOM = 2;
export const ROOM_H = 2.3;
export const CLAMP_OUT = 1.15;
/** The way in to the lift at the bottom, in the back (−Z) of the mast: half its width, and its height. */
export const DOOR = { w: 0.55, h: 2.35 };
/** The gangway over the flame trench, to the tower's side from the other: its middle's x, half its width, and how far it lies on the deck at each end. It swings away with the arms. */
export const bridgeOf = (pad: PadKind) =>
  pad.trench ? { x: -pad.half / 2, w: 0.85, on: 0.5, y: 0.1 } : null;
/** Half the lift car's width and depth inside, and how high its floor is at the bottom. */
export const CAR = { w: 0.82, floor: 0.22 };
const PIN = 1.5; // where the hinge is out from the mast's middle, at its corner

const plans = new WeakMap<Compiled, TowerPlan>();
export function towerPlan(c: Compiled): TowerPlan {
  let p = plans.get(c);
  if (!p) plans.set(c, (p = plan(c)));
  return p;
}
function plan(c: Compiled): TowerPlan {
  const y0 = c.bottomStowed[0];
  const h = c.top[0] - y0;
  // From craft space, as it is turned on the pad.
  const turn = padTurn(c.parts);
  const here = (v: Vec3): Vec3 => {
    const w = rotY(v, turn);
    return [w[2], w[1] - y0, -w[0]];
  };
  const parts = c.parts.map((p) => {
    const d = partDef(p.def);
    const [x, y, z] = here(p.pos);
    return {
      p,
      d,
      x,
      y,
      z,
      r: Math.max(d.rTop, d.rBot),
    };
  });
  const r = Math.max(
    0.5,
    ...parts.map((q) => {
      const far = add(q.p.pos, orient(q.p, [0, q.d.h, 0]));
      return Math.max(Math.hypot(q.x, q.z), Math.hypot(far[0], far[2])) + q.r;
    }),
  );
  const S = 1.2;
  const zc = -(r + 6 + S);
  const H = h + 5;
  const pz = zc + PIN;

  // ---- The crew arm: along the side that the hatch is on ----
  const way = mainHatch(c.parts);
  let walk: TowerPlan["walk"] | null = null;
  let y = h < 16 ? h * 0.78 : h * 0.86;
  if (way) {
    const [hx, hy, hz] = here(way.at);
    y = Math.max(1.2, hy - SILL);
    // Everything the arm passes at its own height has to be on the ship's side of it.
    const lo = y - 0.8;
    const hi = y + ROOM_H + 0.1;
    const shells = c.fairings.filter((f) => f.y0 - y0 < hi && f.y1 - y0 > lo);
    const clear = Math.max(
      -hx,
      ...parts
        .filter((q) => q.y < hi && q.y + q.d.h > lo)
        .map((q) => q.r - q.x),
      ...shells.map((f) => f.r),
    );
    // (a fairing with a door to the hatch is walked through)
    const surface = Math.max(
      -hx,
      ...shells.filter((f) => !f.door).map((f) => f.r),
    );
    const lane = clear + 0.12 + ARM_W;
    const to = hz - pz;
    const L = to - Math.max(1, ARM_W + 0.2);
    walk = {
      y,
      px: -lane,
      pz,
      yaw: 0,
      L,
      zr: L - ROOM,
      swing: -1,
      ext: {
        hz: to,
        end: to + 0.75,
        lip: lane - ARM_W - surface + 0.02,
        to: 1,
      },
    };
  }
  if (!walk) {
    const tz = -(r + 0.15);
    const L = Math.hypot(PIN, tz - pz) - 0.05;
    walk = {
      y,
      px: PIN,
      pz,
      yaw: Math.atan2(-PIN, tz - pz),
      L,
      zr: L - Math.min(ROOM, L * 0.35),
      swing: 1,
      ext: null,
    };
  }

  // ---- What the clamps hold: the rim over the bottom engine, or the side of whatever is lowest ----
  const core = parts
    .filter((q) => Math.hypot(q.x, q.z) < 0.01)
    .sort((a, b) => a.y - b.y);
  const low = core[0];
  const over = core.find((q) => q.d.kind !== "engine");
  const hold: TowerPlan["hold"] =
    low?.d.kind === "engine" && over && over.y > 0.85
      ? { y: over.y, r: Math.max(over.d.rBot, 0.3), under: true, at: [] }
      : {
          at: [],
          y: 0.85,
          r: Math.max(low ? Math.max(low.d.rBot, low.d.rTop) : r, 0.3),
          under: false,
        };
  hold.at = clampAngles(parts, hold);
  const jets = parts.filter(
    (q) => (q.d.kind === "engine" || q.d.kind === "solid") && q.y < 2,
  );
  const open = {
    x: Math.max(hold.r, ...jets.map((q) => Math.abs(q.x) + q.r)) + 0.35,
    z: Math.min(
      TRENCH_HALF - 0.02,
      Math.max(hold.r, ...jets.map((q) => Math.abs(q.z) + q.r)) + 0.35,
    ),
  };
  const hull = parts.map((q) => ({
    y0: q.y,
    y1: q.y + q.d.h,
    r: Math.hypot(q.x, q.z) + q.r,
  }));
  // Fuel arms to the lowest and the highest tank, each above the fins it would go through.
  const w = armSize(r);
  const fins = parts.filter((q) => q.d.fin).sort((a, b) => a.y - b.y);
  const tanks = parts
    .filter((q) => q.d.kind === "tank")
    .map((q) =>
      fins.reduce(
        (y, f) =>
          y + 1.2 * w > f.y && y - w < f.y + f.d.h ? f.y + f.d.h + w + 0.1 : y,
        Math.max(2.4, q.y + q.d.h / 2),
      ),
    )
    .filter((y) => y + w / 2 < h)
    .sort((a, b) => a - b);
  const fuel = tanks.slice(0, 1);
  if (tanks.length && tanks[tanks.length - 1] > fuel[0] + 6)
    fuel.push(tanks[tanks.length - 1]);
  const crewed = parts.some((q) => q.d.crew);
  return { h, r, S, zc, H, walk, hold, open, hull, fuel, crewed };
}
/**
 * Where the two clamps stand, as angles round the ship (a pair, opposite each other): the pair across the ship (side to side for the launch camera) by default, or the
 * turn of it that clears the radial boosters, and never in front of the mast.
 */
function clampAngles(
  parts: { d: { h: number }; x: number; y: number; z: number; r: number }[],
  hold: { y: number },
): number[] {
  const near = parts.filter(
    (q) =>
      Math.hypot(q.x, q.z) > 0.3 &&
      q.y < hold.y + 0.8 &&
      q.y + q.d.h > hold.y - 1.3,
  );
  const gap = (a: number, b: number) => {
    const d = Math.abs(a - b) % (2 * Math.PI);
    return Math.min(d, 2 * Math.PI - d);
  };
  // Room left between a pair at t and the nearest booster (negative: they touch).
  const room = (t: number) =>
    Math.min(
      9,
      ...near.map((q) => {
        const at = Math.atan2(q.z, q.x);
        const half = Math.atan2(q.r + 0.9, Math.hypot(q.x, q.z));
        return Math.min(gap(at, t), gap(at, t + Math.PI)) - half;
      }),
    );
  const step = Math.PI / 12;
  let best = 0; // side to side: the launch camera (south, the mast beyond) sees both in profile
  let score = room(best);
  for (let k = 0; k < 12 && score < 0.1; k++) {
    const t = (k + 1) * step * (k % 2 ? -1 : 1);
    if (gap(t, Math.PI / 2) < 0.5 || gap(t, (3 * Math.PI) / 2) < 0.5) continue; // the mast
    if (room(t) > score) [best, score] = [t, room(t)];
  }
  return [best, best + Math.PI];
}
/** How far out the ship reaches at height y, m. */
export const hullAt = ({ hull, r }: Pick<TowerPlan, "hull" | "r">, y: number) =>
  Math.min(
    r,
    Math.max(
      0.3,
      ...hull.filter((q) => q.y0 <= y && q.y1 >= y).map((q) => q.r),
    ),
  );
/** How stout the heavy tower's fuel arms are for a ship of radius r: it reaches as much above its middle, and as much below. */
export const armSize = (r: number) => Math.min(1.7, 0.7 + 0.35 * r);
/** The heavy tower: half its width, its middle's z, its height, in whole bays of 10 m, as many as the ship needs, and that of its crane's mast and of all of it. */
export const heavyFrame = ({ h, r }: Pick<TowerPlan, "h" | "r">) => {
  const H = Math.max(20, 10 * Math.ceil((h + 4) / 10));
  const mast = Math.min(14, H * 0.3);
  return { half: 6, zc: -(r + 14.6), H, mast, top: H + mast + 13 };
};
/**
 * The crew's way to the hatch where the tower's front is kept free for catching (render/crewWay.ts): a glass lift inside the
 * tower that is walked straight through, a gallery along its side, and a bridge to a round cabin at the hatch, which folds
 * back along the tower. Told for a hatch toward −X; on the other side all of it is mirrored.
 */
export const WAY = {
  /** The lift: its middle, half its width inside. */
  lift: { x: -3.9, half: 1.25 },
  /** Half the width of the bridge, the height inside, the radius of the cabin at its end, and half its door. */
  w: 1,
  high: 2.3,
  cabin: 1.45,
  door: 0.75,
  /** The gallery: its outer and inner edge. */
  x0: -8.68,
  x1: -5.15,
};
export interface CrewRoute {
  /** There is somebody to let in: else the bridge stays folded. */
  crewed: boolean;
  /** 1: x as told; −1: mirrored. */
  flip: 1 | -1;
  /** The height of the floor at the top, and the tower's middle. */
  y: number;
  zc: number;
  /** Where the bridge turns, its yaw at the ship, and how far it is from there to the middle of the cabin. */
  px: number;
  pz: number;
  yaw: number;
  L: number;
  cabin: { x: number; z: number };
  /** The hull at the hatch. */
  hull: number;
  /** The gallery, from and to. */
  z0: number;
  z1: number;
  /** Where the bridge's side is at z1: the gallery's end wall begins there. */
  xEnd: number;
}
/** Its crew go up inside the heavy tower and over a bridge (null: by the slim mast's lift and arm). */
export function crewRoute(
  p: Pick<TowerPlan, "h" | "r" | "walk" | "hull" | "crewed">,
  pad: PadKind,
): CrewRoute | null {
  if (!pad.heavy) return null;
  const { y, px: arm, pz: pin, ext } = p.walk;
  const { zc, half } = heavyFrame(p);
  const lane = Math.abs(arm) - ARM_W;
  const round = Math.max(...[-0.5, 1, 2.4].map((d) => hullAt(p, y + d)));
  const clear = ext ? lane : round + 0.12;
  const px = -9.8;
  const pz = zc + half - 3.6;
  const cabin = {
    x: -(clear + WAY.cabin),
    z: ext ? pin + ext.hz : -0.7 * round,
  };
  const [dx, dz] = [cabin.x - px, cabin.z - pz];
  const yaw = Math.atan2(dx, dz);
  return {
    crewed: p.crewed,
    flip: ext && ext.to < 0 ? -1 : 1,
    y,
    zc,
    px,
    pz,
    yaw,
    L: Math.hypot(dx, dz),
    cabin,
    hull: ext ? lane - ext.lip + 0.02 : round * 0.7,
    z0: zc - 1.5,
    z1: pz + 2.1,
    xEnd: px + WAY.w / Math.cos(yaw) + 2.1 * Math.tan(yaw),
  };
}
/** The cabin's glass, from which bearing to which (rad, about its middle, 0 toward +Z and on toward +X): all round but for the bridge and the door. */
export function arcs({ yaw }: CrewRoute): [number, number][] {
  const door = Math.asin((WAY.door + 0.1) / WAY.cabin);
  const back = Math.asin(WAY.w / WAY.cabin);
  const all: [number, number][] = [
    [yaw - Math.PI + back, Math.PI / 2 - door],
    [Math.PI / 2 + door, yaw + Math.PI - back],
  ];
  return all.filter(([a, b]) => b - a > 0.05);
}
/** The pole that holds the lines of a ship at a camp, where there is no tower: where it stands, behind the ship, and its height. */
export const poleAt = ({ r, h }: TowerPlan) => ({
  z: -(r + 2.6),
  h: Math.max(3.5, h * 0.7),
});
/** From where to where (x) the landing runs: in front of the lift, and out to the walkway's hinge. */
export const landing = (w: TowerPlan["walk"], S: number): [number, number] => [
  Math.min(-S, w.px - 1),
  Math.max(S, w.px + 1),
];
