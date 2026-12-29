import { footOf, partDef } from "../vessel/catalog";
import { orient, type CPart, type Compiled } from "../vessel/craft";
import { cities, type City } from "../terrain/height";
import {
  buildingOf,
  deckOf,
  isRunway,
  roofsOf,
  wallsOf,
  type Built,
  type Solid,
} from "../terrain/base";
import "../plugins/buildings";
import { shackOf, shackReach, shackSolids } from "../terrain/shack";
import {
  PAD_KINDS,
  fromPad,
  siteAt,
  siteOn,
  stairsUp,
  toPad,
  type PadKind,
  padKey,
  padsOf,
  type Placed,
} from "../terrain/sites";
import { cityLayout, givesWay } from "../terrain/cityLayout";
import { townsBy } from "../terrain/towns";
import { STUMP, type Hurt } from "../world/padHurt";
import { BODIES } from "./bodies";
import {
  ARM_W,
  CAR,
  CLAMP_OUT,
  DOOR,
  ROOM_H,
  WAY,
  bridgeOf,
  crewRoute,
  heavyFrame,
  landing,
  poleAt,
  towerPlan,
  arcs,
  type CrewRoute,
} from "./tower";
import { Vec3, add, cross, dot, len, norm, scale, sub } from "./vec";
import { PadLift, liftBoxes, type LiftShaft } from "./padLift";

/**
 * What someone on foot can't walk through, besides the hull itself: the ship's legs and fins, the launch
 * tower, trees and rocks (as drawn: the main thread sends those nearby) and city buildings.
 * Everything but the ship's own parts is in the planet's frame. A body is three balls of radius r.
 */
export interface Out {
  n: Vec3;
  depth: number;
}
/** An upright post standing at p: a trunk, a rock, a clamp. stand: its top can be stood on. */
export interface Post {
  p: Vec3;
  r: number;
  h: number;
  stand: boolean;
}

// ---- The ship's legs and fins (craft space) ------------------------------------------------------------
export interface Rod {
  part: number;
  a: Vec3;
  b: Vec3;
  r: number;
  leg: boolean;
}
export interface Plate {
  part: number;
  o: Vec3;
  u: Vec3;
  v: Vec3;
  poly: [number, number][];
  t: number;
}
export function limbs(parts: CPart[]): { rods: Rod[]; plates: Plate[] } {
  const rods: Rod[] = [];
  const plates: Plate[] = [];
  parts.forEach((p, part) => {
    const d = partDef(p.def);
    const at = (v: Vec3) => add(p.pos, orient(p, v));
    if (d.kind === "leg") {
      const [x, y, z] = footOf(d).at;
      const foot = at([x, y + 0.12, z]);
      rods.push(
        { part, a: at([-0.02, d.srfY ?? d.h, 0]), b: foot, r: 0.09, leg: true },
        { part, a: foot, b: at([x, y + 0.02, z]), r: 0.2, leg: true },
      );
    }
    const f = d.fin;
    if (!f) return;
    const h = d.h;
    const u = orient(p, [1, 0, 0]);
    if (f.shape === "grid") {
      plates.push({
        part,
        o: at([0, h / 2, 0]),
        u,
        v: orient(p, [0, 0, 1]),
        poly: [
          [0, -f.tip / 2],
          [f.span, -f.tip / 2],
          [f.span, f.tip / 2],
          [0, f.tip / 2],
        ],
        t: h * 0.35,
      });
    } else {
      plates.push({
        part,
        o: at([0, 0, 0]),
        u,
        v: orient(p, [0, 1, 0]),
        poly: [
          [0, 0],
          [f.span, h - f.sweep - f.tip],
          [f.span, h - f.sweep],
          [0, h],
        ],
        t: 0.03,
      });
    }
  });
  return { rods, plates };
}
const along = (a: Vec3, b: Vec3, p: Vec3) => {
  const e = sub(b, a);
  return add(
    a,
    scale(
      e,
      Math.max(0, Math.min(1, dot(sub(p, a), e) / Math.max(1e-9, dot(e, e)))),
    ),
  );
};
const off = (p: Vec3, c: Vec3, r: number, or: Vec3): Out | null => {
  const e = sub(p, c);
  const l = len(e);
  return l < r ? { n: l > 1e-6 ? scale(e, 1 / l) : or, depth: r - l } : null;
};
export const rodHit = (q: Rod, p: Vec3, r: number) =>
  off(p, along(q.a, q.b, p), r + q.r, [1, 0, 0]);
export function plateHit(q: Plate, p: Vec3, r: number): Out | null {
  const e = sub(p, q.o);
  const x = dot(e, q.u);
  const y = dot(e, q.v);
  const w = cross(q.u, q.v);
  if (Math.abs(dot(e, w)) > r + q.t) return null;
  const at = ([a, b]: [number, number]) =>
    add(q.o, add(scale(q.u, a), scale(q.v, b)));
  let inside = true;
  let best: Vec3 | null = null;
  let bd = Infinity;
  for (let i = 0; i < 4; i++) {
    const a = q.poly[i];
    const b = q.poly[(i + 1) % 4];
    if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0)
      inside = false;
    const c = along(at(a), at(b), p);
    const l = len(sub(p, c));
    if (l < bd) {
      bd = l;
      best = c;
    }
  }
  return off(p, inside ? at([x, y]) : best!, r + q.t, w);
}

// ---- The launch pad ---------------------------------------------------------------------------------------
/** Boxes in the gear's frame (render/padGear.ts: +Y up from the deck, vehicle on the axis, mast on −Z), turned by yaw about (px, pz). */
export interface Box {
  x: [number, number];
  y: [number, number];
  z: [number, number];
  px: number;
  pz: number;
  yaw: number;
  arm: boolean;
  /** A stair's handrail: only people feel it. */ rail?: true;
}
/**
 * What is solid to ships and pieces (statics.ts): a box's corners, or what is under a hangar's arch, in the planet's
 * frame. x, y: two of its own axes.
 */
export interface Block {
  name: string;
  x: Vec3;
  y: Vec3;
  pts: Vec3[];
}
/** Its corners from a box (or a profile of floor and top along x), turned by yaw about (px, pz), in the gear's frame at s. */
function block(
  name: string,
  s: Placed,
  b: Pick<Box, "z" | "px" | "pz" | "yaw">,
  profile: [x: number, y0: number, y1: number][],
): Block {
  const c = Math.cos(b.yaw);
  const sn = Math.sin(b.yaw);
  const base = scale(s.up, deckR(s));
  return {
    name,
    x: fromGear(s, [c, 0, -sn]),
    y: s.up,
    pts: profile.flatMap(([x, y0, y1]) =>
      b.z.flatMap((z) =>
        [y0, y1].map((y) =>
          add(
            base,
            fromGear(s, [x * c + z * sn + b.px, y, z * c - x * sn + b.pz]),
          ),
        ),
      ),
    ),
  };
}
const asBlock = (name: string, s: Placed, b: Box) =>
  block(
    name,
    s,
    b,
    b.x.map((x) => [x, ...b.y]),
  );
/** The kinds whose roof is an arch, given as boxes that step down (terrain/base.ts). */
const ARCHED = ["canvas", "hangar", "longhangar"];
/** The arch's height at x, through the middles of its steps and on past the last. */
function archOf(roofs: Solid[]) {
  const at = roofs.map(([x0, x1, , top]): [number, number] => [
    (x0 + x1) / 2,
    top,
  ]);
  return (x: number) => {
    let i = 1;
    while (i < at.length - 1 && at[i][0] < x) i++;
    const [[a, p], [b, q]] = [at[i - 1], at[i]];
    return p + ((q - p) * (x - a)) / (b - a);
  };
}
/** What the page says is broken (app/padRepair.ts), by site. */
let broken: Record<string, Hurt> = {};
export function setTowers(towers: Record<string, Hurt>) {
  broken = towers;
}
/** How much of the tower at pad `at` still stands: its level of damage, 0 whole. */
function hurtTower(at: Placed): number {
  const h = broken[at.id];
  // (only one pad of a base is broken at a time, and which goes by its kind)
  return h && h.kind > 2 === !!at.pad.heavy ? h.tower : 0;
}
const blocked = new WeakMap<Placed, Block[]>();
/**
 * The buildings of site s as ships and pieces meet them: walls, doors as they stand, roofs, the radio shacks. An arched
 * roof slopes, and no wall stands out through it. A mod pad's deck is left to the ground.
 */
export function buildingBlocks(s: Placed): Block[] {
  let out = blocked.get(s);
  if (out) return out;
  const R = BODIES[s.body].radius;
  out = [];
  for (const b of s.built ?? []) {
    const low = s.pad.raise + R - Math.sqrt(R * R - b.n * b.n - b.e * b.e);
    const at = { px: b.n, pz: b.e, yaw: (b.turn * Math.PI) / 2 };
    const roofs = roofsOf(b);
    const arch = ARCHED.includes(b.kind) ? archOf(roofs) : null;
    const put = (
      [x0, x1, y0, y1, z0, z1]: Solid,
      under?: "wall" | "roof",
      name = "a building",
    ) => {
      const xs =
        arch && under === "wall"
          ? [
              x0,
              ...roofs
                .map((r) => (r[0] + r[1]) / 2)
                .filter((x) => x > x0 && x < x1),
              x1,
            ]
          : [x0, x1];
      out.push(
        block(
          name,
          s,
          { ...at, z: [z0, z1] },
          xs.map((x) => {
            const top = !arch || !under ? y1 : Math.min(y1, arch(x));
            const foot =
              arch && under === "roof" ? top - 0.5 : Math.min(y0, top);
            return [x, foot - low, top - low];
          }),
        ),
      );
    };
    const deck = deckOf(b.kind);
    const { solids } = buildingOf(b.kind);
    for (const w of wallsOf(b))
      // (The doors hang in front of the arch, flat.)
      if (!deck.includes(w)) put(w, solids.includes(w) ? "wall" : undefined);
    for (const r of roofs) put(r, "roof");
    if (isRunway(b)) {
      const shack = shackSolids(shackOf(s, b), !!b.open);
      for (const w of [...shack.walls, ...shack.floors])
        put(w, undefined, "the radio shack");
    }
  }
  blocked.set(s, out);
  return out;
}
/** The deck's distance from the planet's centre. */
const deckR = (s: Placed) => BODIES[s.body].radius + s.deck;
const toGear = (s: Placed, p: Vec3): Vec3 => {
  const q = toPad(s, p);
  return [q[1], q[0] - deckR(s), -q[2]];
};
/** A direction in the gear's frame, in the planet's. */
const fromGear = (s: Placed, v: Vec3): Vec3 => fromPad(s, [v[1], v[0], -v[2]]);

export interface Gear {
  walls: Box[];
  floors: Box[];
  feet: { x: number; z: number; r: number; h: number }[];
  /** The tower's lift, which moves (padLift.ts). */
  lift?: LiftShaft;
}
const bx = (
  x: [number, number],
  y: [number, number],
  z: [number, number],
): Box => ({ x, y, z, px: 0, pz: 0, yaw: 0, arm: false });
/** The crew's way in the heavy tower: its lift as it stands at the top, the gallery, the bridge and the cabin at the hatch. */
function wayBoxes(way: CrewRoute): Pick<Gear, "walls" | "floors" | "lift"> {
  const { flip, y, zc, px, pz, yaw, L, cabin, hull, z0, z1 } = way;
  const { lift, w, high, cabin: R, door } = WAY;
  const h = lift.half;
  type Span = [number, number];
  const at = (px = 0, pz = 0, yaw = 0, arm = false) => {
    return (x: Span, y: Span, z: Span): Box => ({
      x: flip > 0 ? x : [-x[1], -x[0]],
      y,
      z,
      px: flip * px,
      pz,
      yaw: flip * yaw,
      arm,
    });
  };
  const still = at();
  const bridge = at(px, pz, yaw, true);
  const end = at(cabin.x, cabin.z, 0, true);
  const [l0, l1] = [lift.x - h, lift.x + h];
  const [f, wall, rail]: Span[] = [
    [y - 0.12, y],
    [y, y + high],
    [y, y + 1.1],
  ];
  const lane = (s: number): Span => [s * w - 0.04, s * w + 0.04];
  const walls = [
    // the shaft: closed at the sides, open toward the ramp at its foot and to the gallery at the top
    ...[-1, 1].map((s) =>
      still(
        [l0 - 0.2, l1 + 0.2],
        [0, y + high + 1],
        [zc + s * h - 0.05, zc + s * h + 0.05],
      ),
    ),
    still([l0 - 0.2, l0 - 0.1], [0, y - 0.2], [zc - h, zc + h]),
    still([l1 + 0.1, l1 + 0.2], [high + 0.4, y + high + 1], [zc - h, zc + h]),
    // the gallery: glass outside and at its ends, a rail to the tower
    still([WAY.x0, WAY.x0 + 0.12], wall, [z0, z1 - 2.5]),
    still([WAY.x0, -6], wall, [z0 - 0.05, z0 + 0.05]),
    still([Math.min(way.xEnd, -6), -6], wall, [z1 - 0.05, z1 + 0.05]),
    still([-6.25, -6.15], rail, [zc + h, z1]),
    // the bridge
    bridge(lane(-1), wall, [0, L - R * 0.7]),
    bridge(lane(1), wall, [2.1, L - R * 0.7]),
    bridge([-w, w], wall, [-0.1, 0]),
    // the cabin: straight pieces round it, but for the bridge and the door
    ...arcs(way).flatMap(([a, b]) => {
      const n = Math.max(1, Math.ceil((b - a) / 0.5));
      const half = R * Math.tan((b - a) / n / 2);
      return Array.from({ length: n }, (_, i) =>
        at(
          cabin.x,
          cabin.z,
          a + ((i + 0.5) * (b - a)) / n,
          true,
        )([-half, half], wall, [R - 0.04, R + 0.04]),
      );
    }),
  ];
  const car = still([l0, l1], f, [zc - h, zc + h]);
  const shaft: LiftShaft = {
    y0: CAR.floor,
    y1: y,
    x: car.x,
    z: car.z,
    car: [],
    doors: [
      still([l1 - 0.05, l1], [0, high], car.z),
      still([l0, l0 + 0.05], [0, high], car.z),
    ],
    shut: [
      still([l1 + 0.1, l1 + 0.2], [0, high + 0.4], car.z),
      still([l0 - 0.2, l0 - 0.1], [y - 0.2, y + high + 1], car.z),
    ],
    calls: [
      { x: flip * (l1 + 1), z: zc },
      { x: flip * (l0 - 1), z: zc },
    ],
  };
  const floors = [
    still([WAY.x0 - 0.35, WAY.x1], f, [z0, z1]),
    bridge([-w, w], f, [0, L - 0.5]),
    end([-R * 0.8, R * 0.8], f, [-R * 0.8, R * 0.8]),
    end([0, -hull - cabin.x], f, [-door, door]),
  ];
  // (with nobody to let in, the bridge isn't there)
  const there = (b: Box) => way.crewed || !b.arm;
  return {
    walls: walls.filter(there),
    floors: floors.filter(there),
    lift: shaft,
  };
}
/** The gear round ship c on such a pad. A camp has no tower: a stand on four legs, and a pole. */
export function gearOf(c: Compiled, pad: PadKind): Gear {
  const walls: Box[] = [];
  const floors: Box[] = [];
  const feet: Gear["feet"] = [];
  const { raise, half, stairs } = pad;
  if (pad.slab)
    return {
      walls,
      floors,
      feet: [{ x: 0, z: poleAt(towerPlan(c)).z, r: 0.15, h: 4 }],
    };
  const { S, zc, H, walk, hold } = towerPlan(c);
  const { y: yW, px, pz, yaw, L, zr, ext } = walk;
  const W = ARM_W;
  const put = (
    to: Box[],
    x: [number, number],
    y: [number, number],
    z: [number, number],
    arm = false,
  ) =>
    to.push({
      x: x[0] < x[1] ? x : [x[1], x[0]],
      y,
      z: z[0] < z[1] ? z : [z[1], z[0]],
      px: arm ? px : 0,
      pz: arm ? pz : 0,
      yaw: arm ? yaw : 0,
      arm,
    });
  const post = (x: number, z: number, r: number, h: number) =>
    feet.push({ x, z, r, h });
  let lift: LiftShaft | undefined;
  const way = crewRoute(towerPlan(c), pad);
  if (way) {
    const boxes = wayBoxes(way);
    walls.push(...boxes.walls);
    floors.push(...boxes.floors);
    lift = boxes.lift;
  } else mastBoxes();
  function mastBoxes() {
    const across: [number, number] = [-S - 0.1, S + 0.1];
    const sill = yW - 0.1;
    const head = yW + DOOR.h;
    put(walls, across, [head, H + 1.2], [zc - S - 0.1, zc + S + 0.1]);
    // Between the ways in and out the shaft is closed round; the car goes up and down inside it.
    if (sill > DOOR.h)
      for (const s of [-1, 1]) {
        put(
          walls,
          [s * S, s * (S + 0.1)],
          [DOOR.h, sill],
          [zc - S - 0.1, zc + S + 0.1],
        );
        put(walls, across, [DOOR.h, sill], [zc + s * S, zc + s * (S + 0.1)]);
      }
    // Its bottom bay can be walked into from the back.
    const low = Math.min(DOOR.h, sill);
    put(walls, across, [0, low], [zc + S - 0.1, zc + S + 0.1]);
    // At the top the lift stands open to the front, on to the landing.
    const from = Math.max(DOOR.h, sill);
    put(walls, across, [from, head], [zc - S - 0.1, zc - CAR.w]);
    put(floors, [-CAR.w, CAR.w], [sill, yW], [zc + CAR.w, zc + S]); // (its sill)
    const C = CAR.w;
    const T = 0.05;
    const back: [number, number] = [zc - C - T, zc - C];
    lift = {
      y0: CAR.floor,
      y1: yW,
      x: [-C, C],
      z: [zc - C, zc + C],
      car: [-1, 1].flatMap((s) => [
        bx(s < 0 ? [-C - T, -C] : [C, C + T], [0, ROOM_H], [zc - C, zc + C]),
        bx(s < 0 ? [-C, -DOOR.w] : [DOOR.w, C], [0, ROOM_H], back),
      ]),
      doors: [bx([-DOOR.w, DOOR.w], [0, ROOM_H], back), null],
      shut: [
        bx([-DOOR.w, DOOR.w], [0, DOOR.h], [zc - S - 0.1, zc - S + 0.1]),
        bx([-DOOR.w, DOOR.w], [yW, yW + DOOR.h], [zc + S - 0.1, zc + S + 0.1]),
      ],
      calls: [
        { x: 0, z: zc - S - 0.5 },
        { x: 0, z: zc + S + 0.5 },
      ],
    };
    for (const s of [-1, 1]) {
      put(
        walls,
        [s * CAR.w, s * (S + 0.1)],
        [from, head],
        [zc - S - 0.1, zc + S + 0.1],
      );
      put(
        walls,
        [s * DOOR.w, s * (S + 0.1)],
        [sill, head],
        [zc + S - 0.1, zc + S + 0.1],
      );
      put(
        walls,
        [s * S - 0.1, s * S + 0.1],
        [0, DOOR.h],
        [zc - S - 1, zc + S + 0.1],
      );
      put(
        walls,
        [s * DOOR.w, s * (S + 0.1)],
        [0, DOOR.h],
        [zc - S - 0.1, zc - S + 0.1],
      );
    }
    put(floors, [-S, S], [0, 0.1], [zc - S, zc + S]);
    // The landing outside the lift, and its rails: open where the walkway leaves.
    const land = landing(walk, S);
    put(floors, land, [yW - 0.1, yW], [zc + S, pz + 0.55]);
    for (const [a, b] of [
      [land[0], px - 0.9],
      [px + 0.9, land[1]],
    ]) {
      if (b - a > 0.1)
        put(walls, [a, b], [yW, yW + 1.1], [pz + 0.52, pz + 0.58]);
    }
    for (const x of land)
      put(walls, [x - 0.03, x + 0.03], [yW, yW + 1.1], [zc + S, pz + 0.55]);
    // The crew walkway: deck, rails, the white room at its end, and what slides out of that.
    put(floors, [-W, W], [yW - 0.04, yW + 0.04], [0, L], true);
    for (const s of [-1, 1]) {
      put(
        walls,
        [s * W - 0.03, s * W + 0.03],
        [yW, yW + 1.1],
        [0.55, zr],
        true,
      );
      put(
        walls,
        [s * (W + 0.05) - 0.03, s * (W + 0.05) + 0.03],
        [yW, yW + ROOM_H],
        [zr, L],
        true,
      );
      put(
        walls,
        s < 0 ? [-W - 0.1, -0.45] : [0.45, W + 0.1],
        [yW, yW + ROOM_H],
        [zr - 0.03, zr + 0.03],
        true,
      );
    }
    if (ext) {
      put(floors, [-W, W], [yW - 0.04, yW + 0.04], [L, ext.end], true);
      put(
        floors,
        [ext.to * (W - 0.1), ext.to * (W + ext.lip)],
        [yW - 0.04, yW + 0.04],
        [ext.hz - 0.5, ext.hz + 0.5],
        true,
      );
      put(
        walls,
        [-ext.to * W - 0.03, -ext.to * W + 0.03],
        [yW, yW + 1.1],
        [L, ext.end],
        true,
      );
      put(
        walls,
        [-W, W],
        [yW, yW + 1.1],
        [ext.end - 0.03, ext.end + 0.03],
        true,
      );
    }
  }
  // The heavy tower's four columns, and the house on its back.
  if (pad.heavy) {
    const t = heavyFrame(towerPlan(c));
    for (const x of [-t.half, t.half])
      for (const z of [t.zc - t.half, t.zc + t.half])
        put(walls, [x - 0.5, x + 0.5], [0, t.H], [z - 0.5, z + 0.5]);
    const back = t.zc - t.half;
    put(walls, [-5, 5], [0, 5], [back - 7, back - 0.5]);
  }
  // The gangway over the flame trench, gone when the arms are.
  const bridge = bridgeOf(pad);
  if (bridge) {
    const z: [number, number] = [
      -pad.trench - bridge.on,
      pad.trench + bridge.on,
    ];
    const box = (x: [number, number], y: [number, number]): Box => ({
      x,
      y,
      z,
      px: 0,
      pz: 0,
      yaw: 0,
      arm: true,
    });
    floors.push(box([bridge.x - bridge.w, bridge.x + bridge.w], [0, bridge.y]));
    for (const s of [-1, 1]) {
      const x = bridge.x + s * bridge.w;
      walls.push(box([x - 0.04, x + 0.04], [0, 1.1]));
    }
  }
  // The stairs' handrails, in short lengths that climb with them.
  const rails = walls.length;
  if (stairs) {
    for (let i = 0, long = 2 * stairs.run + stairs.rest, n = 7; i < n; i++) {
      for (const s of [-1, 1]) {
        for (const e of [-1, 1]) {
          put(
            walls,
            [s * (stairs.half + 0.1), s * (stairs.half + 0.25)],
            [-raise, stairsUp(((i + 0.5) * long) / n, pad) - raise + 1.1],
            [
              e * (half + long - (i * long) / n),
              e * (half + long - ((i + 1) * long) / n),
            ],
          );
        }
      }
    }
  }
  for (const b of walls.slice(rails)) b.rail = true;
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i * Math.PI) / 2;
    const R = hold.r + CLAMP_OUT;
    post(Math.cos(a) * R, Math.sin(a) * R, 0.5, hold.y + 0.35);
  }
  for (const x of [-1, 1]) {
    for (const z of [-1, 1]) {
      if (pad.heavy !== "ring") post((half - 3) * x, (half - 3) * z, 0.35, 1.7);
      if (!pad.heavy) post((half - 1.5) * x, (half - 1.5) * z, 0.2, 1.2);
    }
  }
  return { walls, floors, feet, lift };
}

/** A point of the gear's frame in a box's own axes. */
export function localTo(b: Box, g: Vec3): Vec3 {
  const c = Math.cos(b.yaw);
  const s = Math.sin(b.yaw);
  const x = g[0] - b.px;
  const z = g[2] - b.pz;
  return [x * c - z * s, g[1], x * s + z * c];
}

/** m from a site's pad that what stands round it may be: the far end of the longest runway, and more. */
const NEAR_SITE = 2500;
/** Lifts by padKey: 0 down .. 1 up, how far the doors are open, and how fast it goes while it does, a share of its way each second. */
export type LiftsView = Record<
  string,
  { at: number; door: number; v?: number }
>;
/** The same dt s on. */
export const liftsIn = (lifts: LiftsView | undefined, dt: number) =>
  lifts &&
  Object.fromEntries(
    Object.entries(lifts).map(([k, { at, door, v = 0 }]) => [
      k,
      { at: Math.max(0, Math.min(1, at + v * dt)), door },
    ]),
  );
/** The pad and tower, as they stand at every site (the tower is built to the ship that is flown). */
export class Pad {
  private readonly made: Gear[];
  constructor(private readonly craft: Compiled) {
    this.made = PAD_KINDS.map((k) => gearOf(craft, k));
  }
  /** The lifts that somebody has come up to, by padKey; every other one stands at the top, open. */
  private readonly lifts = new Map<string, PadLift>();
  private readonly parked = new Map<Gear, { walls: Box[]; floors: Box[] }>();
  /**
   * Those on foot (their feet, in the planet's frame), whichever towers they are by: how far the lifts take each of them
   * (m, planet's frame). but: a pad whose lift is worked elsewhere.
   */
  stepLifts(dt: number, body: number, people: Vec3[], but?: Placed): Vec3[] {
    const by = people.map((): Vec3 => [0, 0, 0]);
    const sites = new Set(people.flatMap((p) => Pad.near(body, p) ?? []));
    for (const at of [...sites].flatMap(padsOf)) {
      const L = this.made[at.pad.level].lift;
      if (at === but || !L) continue;
      const key = padKey(at);
      const feet = people.map((p) => ({ feet: toGear(at, p) }));
      const near = feet.some(
        ({ feet: [x, , z] }) =>
          Math.hypot(x - L.calls[0].x, z - L.calls[0].z) < 40,
      );
      let lift = this.lifts.get(key);
      if (!near && !lift?.moving) continue;
      if (!lift) this.lifts.set(key, (lift = new PadLift()));
      const found = lift.find(L, feet);
      if (found >= 0) {
        const [x, y, z] = feet[found].feet;
        const mid: Vec3 = [(L.x[0] + L.x[1]) / 2, y, (L.z[0] + L.z[1]) / 2];
        by[found] = add(by[found], fromGear(at, sub(mid, [x, y, z])));
        feet[found].feet = mid;
      }
      // Those in the car go up and down with it, standing still or not.
      const { dy, aboard } = lift.step(dt, L, feet);
      if (dy)
        aboard.forEach((is, i) => {
          if (is) by[i] = add(by[i], scale(at.up, dy));
        });
    }
    return by;
  }
  /** Where those lifts are, how far open, by padKey. */
  get liftsView(): LiftsView {
    return Object.fromEntries(
      [...this.lifts].map(([k, { at, door, rate }]) => [
        k,
        { at, door, ...(rate && { v: rate }) },
      ]),
    );
  }
  private liftOf(at: Placed) {
    const g = this.made[at.pad.level];
    const lift = this.lifts.get(padKey(at));
    if (lift) return lift;
    let p = this.parked.get(g);
    if (!p && g.lift) this.parked.set(g, (p = liftBoxes(g.lift, 1, true)));
    return p ?? { walls: [], floors: [] };
  }
  /** The site whose pad, or a runway of whose, is close to p, in the planet's frame. */
  static near(body: number, p: Vec3): Placed | undefined {
    const r = len(p);
    const d = scale(p, 1 / r);
    const R = BODIES[body].radius;
    // On its level ground, or out by what stands round it: a runway's radio shack is off the strip.
    const s = siteOn(body, d, R) ?? siteAt(body, d, R, NEAR_SITE);
    return s && r - deckR(s) > -60 && r - deckR(s) < 400 ? s : undefined;
  }
  /** Clamps, lamps and bollards at site s. */
  posts(s: Placed): Post[] {
    if (this.postsAt?.s !== s) {
      this.postsAt = {
        s,
        list: padsOf(s).flatMap((s) =>
          this.made[s.pad.level].feet.map((f) => ({
            p: add(scale(s.up, deckR(s)), fromGear(s, [f.x, 0, f.z])),
            r: f.r,
            h: f.h,
            stand: false,
          })),
        ),
      };
    }
    return this.postsAt.list;
  }
  /** The buildings' walls (render/base.ts), in the gear's frame. */
  private buildings(s: Placed): Box[] {
    return this.built(s).walls;
  }
  private built(s: Placed) {
    if (this.builtAt?.s !== s) {
      // The ground curves away under the pad's level.
      const R = BODIES[s.body].radius;
      const drop = (b: Built) => R - Math.sqrt(R * R - b.n * b.n - b.e * b.e);
      const box = (
        b: Built,
        [x0, x1, y0, y1, z0, z1]: Solid,
        less = 0,
      ): Box => ({
        x: [x0, x1],
        y: [y0 - s.pad.raise - drop(b), y1 - s.pad.raise - drop(b) - less],
        z: [z0, z1],
        px: b.n,
        pz: b.e,
        yaw: (b.turn * Math.PI) / 2,
        arm: false,
      });
      const all = s.built ?? [];
      // A roof stops what comes from under it or the side; who stands on it stands clear of that.
      // Every runway's radio shack (terrain/shack.ts): its walls, and its floor to stand on.
      const shacks = all.flatMap((b) =>
        isRunway(b) ? [{ b, at: shackOf(s, b) }] : [],
      );
      const inShack = shacks.map(({ b, at }) => ({
        b,
        ...shackSolids(at, !!b.open),
      }));
      this.builtAt = {
        s,
        walls: [
          ...all.flatMap((b) => [
            ...wallsOf(b).map((w) => box(b, w)),
            ...roofsOf(b).map((w) => box(b, w, 0.2)),
          ]),
          ...inShack.flatMap(({ b, walls, floors }) => [
            ...walls.map((w) => box(b, w)),
            ...floors.map((w) => box(b, w, 0.2)),
          ]),
        ],
        roofs: [
          ...all.flatMap((b) => roofsOf(b).map((w) => box(b, w))),
          ...inShack.flatMap(({ b, floors }) => floors.map((w) => box(b, w))),
        ],
        shacks: shacks.map(({ b, at }) => ({
          b,
          at,
          frame: box(b, [0, 0, 0, 0, 0, 0]),
        })),
      };
    }
    return this.builtAt;
  }
  private builtAt: {
    s: Placed;
    walls: Box[];
    roofs: Box[];
    shacks: { b: Built; at: { x: number; z: number; y: number }; frame: Box }[];
  } | null = null;
  /** The radio shack whose door or radio someone on foot can reach. */
  shackBy(o: { body: number; pf?: Vec3; mode: string }) {
    if (!o.pf || o.mode === "free" || o.mode === "tumble") return null;
    const site = Pad.near(o.body, o.pf);
    const at = site && this.shack(site, o.pf);
    return at ? { site: site.id, ...at } : null;
  }
  /** The radio shack whose door or radio someone at p can reach, if any (p: planet's frame). */
  shack(s: Placed, p: Vec3) {
    const g = toGear(s, p);
    for (const { b, at, frame } of this.built(s).shacks) {
      const q = localTo(frame, g);
      // q's height in the runway's axes: from the deck down to where the frame's ground is.
      const r = shackReach(at, [q[0], q[1] - frame.y[0], q[2]]);
      if (r.door || r.inside) return { id: b.id, open: !!b.open, ...r };
    }
    return null;
  }
  private postsAt: { s: Placed; list: Post[] } | null = null;
  private readonly towers = new WeakMap<
    Placed,
    { hurt: string; blocks: Block[] }
  >();
  /**
   * The towers of site s as ships and pieces meet them: not what swings away, the lift or a stair's handrail. Of a
   * broken one, what still stands.
   */
  towerBlocks(s: Placed): Block[] {
    const hurt = padsOf(s).map(hurtTower);
    let out = this.towers.get(s);
    if (out?.hurt !== hurt.join()) {
      const plan = towerPlan(this.craft);
      out = {
        hurt: hurt.join(),
        blocks: padsOf(s).flatMap((at, i) => {
          const top = at.pad.heavy ? heavyFrame(plan).top : plan.H + 6;
          const cut = hurt[i] ? top * STUMP[hurt[i]] : Infinity;
          return this.made[at.pad.level].walls
            .filter((b) => !b.arm && !b.rail && b.y[0] < cut)
            .map((b) =>
              asBlock("the launch tower", at, {
                ...b,
                y: [b.y[0], Math.min(b.y[1], cut)],
              }),
            );
        }),
      };
      this.towers.set(s, out);
    }
    return out.blocks;
  }
  /** The way out of a tower or a building for a ball at p. arms: the pad whose walkway is in place. but: a pad left out. */
  hit(
    s: Placed,
    p: Vec3,
    r: number,
    arms: Placed | null,
    but?: Placed,
  ): Out | null {
    let best = this.into(s, this.buildings(s), p, r, false);
    for (const at of padsOf(s)) {
      if (at === but) continue;
      for (const walls of [
        this.made[at.pad.level].walls,
        this.liftOf(at).walls,
      ]) {
        const h = this.into(at, walls, p, r, arms === at);
        if (h && (!best || h.depth > best.depth)) best = h;
      }
    }
    return best;
  }
  private into(
    s: Placed,
    walls: Box[],
    p: Vec3,
    r: number,
    arms: boolean,
  ): Out | null {
    const g = toGear(s, p);
    let best: Out | null = null;
    for (const b of walls) {
      if (b.arm && !arms) continue;
      const q = localTo(b, g);
      const c: Vec3 = [
        Math.max(b.x[0], Math.min(b.x[1], q[0])),
        Math.max(b.y[0], Math.min(b.y[1], q[1])),
        Math.max(b.z[0], Math.min(b.z[1], q[2])),
      ];
      let n = sub(q, c);
      let depth = r - len(n);
      if (depth <= 0) continue;
      if (depth < r) n = norm(n);
      else {
        // the middle is inside: out through the nearest side
        const d = [q[0] - b.x[0], b.x[1] - q[0], q[2] - b.z[0], b.z[1] - q[2]];
        const k = d.indexOf(Math.min(...d));
        n = (
          [
            [-1, 0, 0],
            [1, 0, 0],
            [0, 0, -1],
            [0, 0, 1],
          ] as Vec3[]
        )[k];
        depth = r + d[k];
      }
      if (best && best.depth >= depth) continue;
      const cs = Math.cos(b.yaw);
      const sn = Math.sin(b.yaw);
      best = {
        n: fromGear(s, [n[0] * cs + n[2] * sn, n[1], -n[0] * sn + n[2] * cs]),
        depth,
      };
    }
    return best;
  }
  /** Height (from the planet's centre) of a deck or roof under p that feet at `feet` can stand on (the ramps and stairs are part of the ground: terrain/height.ts). */
  floor(
    s: Placed,
    p: Vec3,
    feet: number,
    step: number,
    arms: Placed | null,
    but?: Placed,
  ): number {
    return Math.max(
      this.on(s, this.built(s).roofs, p, feet + step, false),
      ...padsOf(s)
        .filter((at) => at !== but)
        .flatMap((at) =>
          [this.made[at.pad.level].floors, this.liftOf(at).floors].map((f) =>
            this.on(at, f, p, feet + step, arms === at),
          ),
        ),
    );
  }
  /** The highest of these floors under p, up to `most`. */
  private on(
    s: Placed,
    floors: Box[],
    p: Vec3,
    most: number,
    arms: boolean,
  ): number {
    const g = toGear(s, p);
    const R0 = deckR(s);
    let top = -Infinity;
    for (const b of floors) {
      if (b.arm && !arms) continue;
      const q = localTo(b, g);
      const y = R0 + b.y[1];
      if (
        q[0] > b.x[0] &&
        q[0] < b.x[1] &&
        q[2] > b.z[0] &&
        q[2] < b.z[1] &&
        y <= most
      )
        top = Math.max(top, y);
    }
    return top;
  }
}

/** Where the tower of each pad of site s can be, whatever ship it is built to: for looking ahead. */
export function towerRooms(s: Placed): Block[] {
  let out = rooms.get(s);
  if (!out)
    rooms.set(
      s,
      (out = padsOf(s)
        .filter((at) => !at.pad.slab)
        .map((at) => asBlock("", at, bx([-20, 20], [-1, 110], [-50, 10])))),
    );
  return out;
}
const rooms = new WeakMap<Placed, Block[]>();

// ---- Trees, rocks, clamps -----------------------------------------------------------------------------------
const STEP = 0.35; // m: lower than this is stepped over
export function postHit(
  q: Post,
  p: Vec3,
  up: Vec3,
  r: number,
  feet: number,
): Out | null {
  const e = sub(p, q.p);
  const y = dot(e, up);
  if (y < -1 || y > q.h + r || len(q.p) + q.h < feet + STEP) return null;
  const side = sub(e, scale(up, y));
  const l = len(side);
  if (l > r + q.r) return null;
  return {
    n: l > 1e-6 ? scale(side, 1 / l) : norm(cross(up, [0.3, 0.1, 1])),
    depth: r + q.r - l,
  };
}
export function postFloor(q: Post, p: Vec3, up: Vec3, feet: number): number {
  const e = sub(p, q.p);
  const y = dot(e, up);
  const top = len(q.p) + q.h;
  return q.stand && top <= feet + STEP && len(sub(e, scale(up, y))) < q.r
    ? top
    : -Infinity;
}

// ---- City buildings (laid out from the city's seed, as the renderer does) -------------------------------------
const CELL = 64;
export class Town {
  private city: City | null = null;
  private at: Vec3 = [0, 0, 0];
  private e: Vec3 = [1, 0, 0];
  private n: Vec3 = [0, 0, 1];
  private ca = 1;
  private sa = 0;
  private b: Float32Array = new Float32Array(0);
  private cells = new Map<string, number[]>();
  private find(p: Vec3) {
    const R = BODIES[0].radius;
    const here = (c: City) => len(sub(p, scale(c.dir, R + c.h))) < c.r + 300;
    // (The one found last first: asked for every ship and piece, every step.)
    if (this.city && here(this.city)) return this.city;
    const c =
      cities().find(here) ??
      townsBy(norm(p)).find((c) => here(c) && !givesWay(c));
    if (!c || c === this.city) return c;
    this.city = c;
    this.at = scale(c.dir, R + c.h);
    this.cells.clear();
    this.e = norm([-c.dir[2], 0, c.dir[0]]);
    this.n = cross(c.dir, this.e);
    const a = (c.seed % 6283) / 1000;
    this.ca = Math.cos(a);
    this.sa = Math.sin(a);
    this.b = cityLayout(c).buildings;
    this.made.clear();
    for (let o = 0; o < this.b.length; o += 6) {
      const reach = Math.hypot(this.b[o + 2], this.b[o + 3]) / 2 + 1;
      for (
        let i = Math.floor((this.b[o] - reach) / CELL);
        i <= Math.floor((this.b[o] + reach) / CELL);
        i++
      ) {
        for (
          let j = Math.floor((this.b[o + 1] - reach) / CELL);
          j <= Math.floor((this.b[o + 1] + reach) / CELL);
          j++
        ) {
          const k = `${i},${j}`;
          const l = this.cells.get(k);
          if (l) l.push(o);
          else this.cells.set(k, [o]);
        }
      }
    }
    return c;
  }
  private made = new Map<number, Block>();
  /** The houses whose cells are within reach of p, as ships and pieces meet them: up to the eaves. */
  blocks(p: Vec3, reach: number): Block[] {
    const city = this.find(p);
    if (!city) return [];
    const d = sub(p, this.at);
    const [x, z] = [dot(d, this.e), dot(d, this.n)];
    const cells = (v: number) => {
      const a = Math.floor((v - reach) / CELL);
      return Array.from(
        { length: Math.floor((v + reach) / CELL) - a + 1 },
        (_, i) => a + i,
      );
    };
    const found = new Set<number>();
    for (const i of cells(x))
      for (const j of cells(z))
        for (const o of this.cells.get(`${i},${j}`) ?? []) found.add(o);
    return [...found].map((o) => this.house(o));
  }
  private house(o: number): Block {
    let out = this.made.get(o);
    if (out) return out;
    const [b, up] = [this.b, this.city!.dir];
    const { ca, sa, e, n } = this;
    out = {
      name: "a city block",
      x: add(scale(e, ca), scale(n, sa)),
      y: up,
      pts: [],
    };
    for (const [su, sw] of [
      [-1, -1],
      [-1, 1],
      [1, -1],
      [1, 1],
    ]) {
      const [u, w] = [(su * b[o + 2]) / 2, (sw * b[o + 3]) / 2];
      const x = b[o] + u * ca - w * sa;
      const z = b[o + 1] + u * sa + w * ca;
      const drop = (x * x + z * z) / (2 * BODIES[0].radius);
      const foot = add(this.at, add(scale(e, x), scale(n, z)));
      for (const y of [-1, b[o + 4]])
        out.pts.push(add(foot, scale(up, y - drop)));
    }
    this.made.set(o, out);
    return out;
  }
  hit(p: Vec3, r: number): Out | null {
    if (!this.find(p)) return null;
    const d = sub(p, this.at);
    const x = dot(d, this.e);
    const z = dot(d, this.n);
    const y = dot(d, this.city!.dir) + (x * x + z * z) / (2 * BODIES[0].radius); // (they stand on a round world)
    const b = this.b;
    for (const o of this.cells.get(
      `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`,
    ) ?? []) {
      if (y > b[o + 4]) continue;
      const u = (x - b[o]) * this.ca + (z - b[o + 1]) * this.sa;
      const w = -(x - b[o]) * this.sa + (z - b[o + 1]) * this.ca;
      const du = b[o + 2] / 2 + r - Math.abs(u);
      const dw = b[o + 3] / 2 + r - Math.abs(w);
      if (du <= 0 || dw <= 0) continue;
      const su = Math.sign(u) || 1;
      const sw = Math.sign(w) || 1;
      const n =
        du < dw
          ? add(scale(this.e, su * this.ca), scale(this.n, su * this.sa))
          : add(scale(this.e, -sw * this.sa), scale(this.n, sw * this.ca));
      return { n, depth: Math.min(du, dw) };
    }
    return null;
  }
}
