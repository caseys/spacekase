import { movedTo, movesNow } from "./pose";
import { keysOf } from "./pools";
import { keyOf } from "./propellants";
import {
  Quat,
  Vec3,
  add,
  conj,
  dot,
  len,
  qAxisAngle,
  qNorm,
  qRotate,
  qmul,
  scale,
  sub,
} from "../sim/vec";
import type { FlightSave } from "../sim/protocol";
import { BODIES, density, surfaceVelocity } from "../sim/bodies";
import { facing, nodeOf, onFoot, partDef, portSink } from "./catalog";
import { partsAboard } from "../sim/massItems";
import {
  attachedAt,
  autoStage,
  boxCopies,
  boxFace,
  byOf,
  compile,
  surfacePose,
  usualBy,
  type AttachNode,
  type Compiled,
  type Craft,
  type CraftPart,
} from "./craft";
import {
  baseOf,
  contents,
  manned,
  massOf,
  moved,
  originOf,
  hung,
  partQ,
  powerCap,
  rcsCap,
  restaged,
  shellsOf,
  uncover,
  roomFor,
  under,
  type Move,
  type Side,
} from "./dock";
import { RESOURCES } from "./resources";
import { scaleId, scaleOf } from "./scaleName";
import { HOLDS, baseId, picksOf, refilled, versionId } from "./versions";

/**
 * The welding tool: parts taken off a ship and put back on, by someone outside. Copies made with symmetry (four fins,
 * a pair of panels) come off together and go back on together. What has been taken off and set down is a craft like any
 * other, marked as a bundle: its copies stand in a row, each with its first part upright at the origin of its own axes.
 */
/** How heavy a piece can be where gravity pulls at g, kg: fittings at home, whole tanks on a small moon, most things in orbit. */
export const liftable = (g: number) =>
  g < 0.05 ? 40_000 : Math.min(40_000, 200 * (9.81 / g) ** 2);
/** m/s²: with more than this only what hangs on a ship's side comes off, never a piece of its stack. */
const HEAVY_G = 5;

const aboard = (x: Pick<Side, "c" | "s">, i: number) =>
  attachedAt(x.c, x.c.parts[i].seg, x.s.stageIdx) && !x.s.lost.includes(i);
const copiesOf = (x: Side, i: number): CraftPart[] => {
  const p = x.craft.parts[i];
  return p.sym
    ? x.craft.parts.filter(
        (q, k) => q.sym === p.sym && q.part === p.part && aboard(x, k),
      )
    : [p];
};

/** What would come off with part i: the first part of each copy, and all that hangs on them (ids). mass: of the heaviest copy, kg. */
export interface Grab {
  heads: number[];
  all: Set<number>;
  mass: number;
  total: number;
  mirror: boolean | "x";
  whole: boolean;
}
export function grab(x: Side, i: number): Grab {
  const { craft } = x;
  const p = craft.parts[i];
  const bundle = craft.bundle;
  const heads = bundle?.includes(p.id)
    ? [...bundle]
    : copiesOf(x, i).map((q) => q.id);
  const sets = heads.map((id) => under(craft.parts, id));
  // Stacked copies share their group: only the first of a pile heads it.
  const keep = heads.filter(
    (id) =>
      bundle?.includes(id) ||
      !sets.some((s, k) => heads[k] !== id && s.has(id)),
  );
  const on = new Set(
    craft.parts
      .filter((_, k) => attachedAt(x.c, x.c.parts[k].seg, x.s.stageIdx))
      .map((q) => q.id),
  ); // not what was dropped long ago
  const all = new Set<number>();
  const own = keep.map((id) => {
    const s = piecesOf(craft, id, bundle);
    for (const k of s) {
      if (on.has(k)) all.add(k);
      else s.delete(k);
    }
    return s;
  });
  const kg = partMass(x);
  // With the shells and shrouds that its parts make: those go with them.
  const skins = [true, false]
    .flatMap((fairing) => shellsOf(x.c, fairing))
    .filter((q) => attachedAt(x.c, q.seg, x.s.stageIdx));
  const masses = own.map(
    (s) =>
      craft.parts.reduce((m, q, k) => m + (s.has(q.id) ? kg(k) : 0), 0) +
      skins.reduce((m, q) => m + (s.has(craft.parts[q.part].id) ? q.kg : 0), 0),
  );
  return {
    heads: keep,
    all,
    mass: Math.max(...masses),
    total: masses.reduce((a, b) => a + b, 0),
    mirror: craft.parts.find((q) => q.id === keep[0])!.mirror ?? false,
    whole: craft.parts.every((q, k) => all.has(q.id) || !aboard(x, k)),
  };
}
/** What hangs on a part, not counting the other copies of its bundle. */
function piecesOf(c: Craft, id: number, bundle = c.bundle): Set<number> {
  const s = under(c.parts, id);
  for (const b of bundle ?? [])
    if (b !== id && s.has(b)) for (const k of under(c.parts, b)) s.delete(k);
  return s;
}
/** kg of each part as it is now, with what is in it. */
function partMass(x: Side) {
  const kg = new Map(
    partsAboard(x.c, x.s, (i) => aboard(x, i)).map((p) => [p.part, p.at.m]),
  );
  return (i: number) => kg.get(i) ?? 0;
}
const capOf = (x: Side) => {
  const cap = x.c.pools.map(() => 0);
  x.c.parts.forEach((p, i) => {
    if (aboard(x, i)) cap[p.pool] += partDef(p.def).prop;
  });
  return cap;
};

/** Why it can't be taken off (null: it can). g: the pull where the one with the tool is (0 in orbit); live: it is the ship being flown. */
export function cantTake(
  x: Side,
  b: Grab,
  g: number,
  live: boolean,
  lift = 1,
): string | null {
  const { craft, c, s } = x;
  const has = (i: number) => b.all.has(craft.parts[i].id);
  const root = craft.parts.find((p) => p.parent === -1)!;
  if (s.mode === "flight")
    return "Wait until the ship is coasting or standing still";
  if (!craft.bundle && b.all.has(root.id)) {
    if (!b.whole) return "The rest is built on this part";
    if (live || manned(x)) return "The ship is built on this part";
  }
  if (craft.parts.some((p) => b.all.has(p.id) && p.docked))
    return "Another ship is docked to it: undock it first";
  if (s.crew?.aboard.some((p) => has(p.part))) return "There is somebody in it";
  if (s.crew?.out.some((o) => o.mode === "ladder" && has(o.ladder)))
    return "Somebody is holding on to it";
  if (b.whole && s.crew?.out.length)
    return `${s.crew.out[0].name} has to come inside first`; // they would be left behind
  if (
    c.fairings.some((f) => attachedAt(c, f.seg, s.stageIdx)) &&
    craft.parts.some((p) => b.all.has(p.id) && partDef(p.part).fairing)
  ) {
    return "It carries a fairing: let that go first";
  }
  if (
    g > HEAVY_G &&
    !b.heads.every((id) => {
      const p = craft.parts.find((q) => q.id === id)!;
      return craft.bundle?.includes(id) || p.node === "surface";
    })
  ) {
    return "In this gravity only what is fixed to the side comes off";
  }
  if (b.mass > liftable(g) * lift)
    return `Too heavy here: ${kgs(b.mass)}, the beam lifts ${kgs(liftable(g) * lift)}`;
  if (s.mode === "landed" && !b.whole) {
    const { rest } = take(x, b);
    if (rest && Math.abs(baseOf(rest.c, rest.s) - baseOf(c, s)) > 0.02)
      return "The ship is standing on it";
  }
  return null;
}
export const kgs = (m: number) =>
  m >= 1000
    ? `${(m / 1000).toFixed(m < 9950 ? 1 : 0)} t`
    : `${Math.round(m)} kg`;

// ---- What goes where ----------------------------------------------------------------------------------
/** What stays as the ship it goes on with has it: its turn, how it is set, where it stands and who is aboard. */
const STAYS = [
  "w",
  "throttle",
  "sas",
  "rcsOn",
  "pad",
  "strength",
  "plugins",
  "parcels",
  "crew",
] as const;
/** The state of a craft made of parts of others. to: part indices there by those in the new one; lead: whose flight it goes on with. */
export function carry(
  c: Compiled,
  k: number,
  from: { x: Side; to: Map<number, number> }[],
  lead: Side,
): FlightSave {
  return contents(
    c,
    k,
    from.map(({ x, to }) => {
      const cap = capOf(x);
      const on = (i: number) => aboard(x, i);
      const mine = (i: number) => on(i) && to.has(i);
      const share = (
        of: (c: Compiled, on: (i: number) => boolean) => number,
      ) => {
        const all = of(x.c, on);
        return all > 0 ? of(x.c, mine) / all : 0;
      };
      return {
        from: x,
        to,
        share: {
          // Each tank its part of the pool: some of its tanks may stay behind.
          prop: (i) => {
            const { pool, def } = x.c.parts[i];
            return on(i) && cap[pool]
              ? ((x.s.prop[pool] ?? 0) * partDef(def).prop) / cap[pool]
              : 0;
          },
          tank: on,
          charge: share(powerCap),
          mono: share(rcsCap),
          stores: (id, kg) =>
            kg *
              share((cc, o) =>
                roomFor(cc, o, RESOURCES.get(id)?.store ?? ""),
              ) || undefined,
        },
      };
    }),
    lead.s,
    STAYS,
    (charge, s) =>
      lead.s.power && {
        ...structuredClone(lead.s.power),
        load: { use: 0, steady: 0, sun: 0, cells: [] },
        charge,
        cap: powerCap(
          c,
          (i) => attachedAt(c, c.parts[i].seg, k) && !s.lost.includes(i),
        ),
        dead: charge <= 0,
      },
  );
}
/** The crew of x, whose seats and ladders are numbered as in its new design. */
export function keepCrew(x: Side, s: FlightSave, to: Map<number, number>) {
  if (!x.s.crew) return;
  const at = (i: number) => to.get(i) ?? 0;
  // Those whose seat is not in this one are not in it: never put in somebody else's.
  s.crew = {
    aboard: x.s.crew.aboard.flatMap((p) =>
      to.has(p.part) ? [{ ...p, part: to.get(p.part)! }] : [],
    ),
    out: x.s.crew.out.map((o) => ({
      ...structuredClone(o),
      ...(o.mode === "ladder" && !to.has(o.ladder)
        ? { mode: "free" as const }
        : {}),
      from: { ...o.from, part: at(o.from.part) },
      ladder: at(o.ladder),
    })),
  };
}
/** Where the part a changed ship stands on was, it still is. */
export function stay(x: Side, c: Compiled, s: FlightSave) {
  if (x.s.mode !== "landed")
    s.r = add(originOf(x), qRotate(x.s.q, [0, baseOf(c, s), 0]));
}
export const newCraft = (x: Side, parts: CraftPart[]): Craft => {
  const { bundle: _, crew: _c, loose: _l, ...c } = x.craft;
  return { ...c, parts };
};
const indexOf = (c: Craft) => new Map(c.parts.map((p, i) => [p.id, i]));

/**
 * Compiles `made`, parts of x's ship. Where they would make a shell or shroud of x otherwise than it is (none, or
 * another size), its maker keeps it as it was (CraftPart.cover, set in `made`). goes: the shell is made's to keep.
 */
export function compileKept(
  x: Side,
  made: Craft,
  goes: (seg: number, maker: CraftPart) => boolean = () => true,
): Compiled {
  let c = compile(made);
  // Fairings first: whether a shroud is inside one decides its width.
  for (const fairing of [true, false]) {
    const now = new Map(
      shellsOf(c, fairing).map((s) => [made.parts[s.part].id, s]),
    );
    let kept = false;
    for (const { part, seg, r, h } of shellsOf(x.c, fairing)) {
      const maker = x.craft.parts[part];
      const own = made.parts.find((p) => p.id === maker.id);
      // (one thrown or dropped before now is nobody's)
      if (!own || !attachedAt(x.c, seg, x.s.stageIdx) || !goes(seg, maker))
        continue;
      const n = now.get(own.id);
      if (n && Math.abs(n.r - r) < 1e-9 && Math.abs(n.h - h) < 1e-9) continue;
      own.cover = { r, h };
      kept = true;
    }
    if (kept) c = compile(made);
  }
  return c;
}

/** Take it off. piece: what came off, a bundle (its place in the world is still to be given); rest: what it came off, part ids as they were (null: nothing is left). keeps: false, and the rest's shells are what its parts make, none newly kept. */
export function take(
  x: Side,
  b: Grab,
  keeps = true,
): { rest: Side | null; piece: Side } {
  const { craft, c, s } = x;
  const living = craft.parts.filter((_, i) =>
    attachedAt(c, c.parts[i].seg, s.stageIdx),
  );
  const was = indexOf(craft);
  const mapTo = (n: Craft) => {
    const at = indexOf(n);
    return new Map([...at].map(([id, i]) => [was.get(id)!, i]));
  };
  let rest: Side | null = null;
  const left = living
    .filter((p) => !b.all.has(p.id))
    .map((p) => structuredClone(p));
  if (left.length && !b.whole) {
    const k = restaged([{ parts: left, k: s.stageIdx }]);
    const made = newCraft(x, left);
    const bundle = craft.bundle?.filter((id) => !b.all.has(id));
    if (bundle?.length) made.bundle = bundle;
    const cc = keeps ? compileKept(x, made) : compile(made);
    const to = mapTo(made);
    const ss = carry(cc, k, [{ x, to }], x);
    keepCrew(x, ss, to);
    stay(x, cc, ss);
    rest = { name: x.name, craft: made, c: cc, s: ss };
  }
  // The copies in a row, each turned so that its first part stands upright.
  const parts: CraftPart[] = [];
  /** Those of the copies that stand as they did: a shell is made upright, so a head pitched or rolled keeps none (it is dropped, its mass with it). */
  const upright = new Set<number>();
  let edge = 0;
  for (const [n, id] of b.heads.entries()) {
    const head = craft.parts.find((p) => p.id === id)!;
    const own = piecesOf(craft, id);
    const q = conj(partQ(head));
    const level = qRotate(q, [0, 1, 0])[1] > 1 - 1e-9;
    const m: Move = { q, p: scale(qRotate(q, head.pos), -1) };
    const copy = living
      .filter((p) => own.has(p.id))
      .map((p) => {
        const out = moved(structuredClone(p), m);
        delete out.ship;
        delete out.docked;
        return out;
      });
    const reach = (f: (a: number, b: number) => number, sign: number) =>
      copy.reduce((e, p) => {
        const d = partDef(p.part);
        return f(e, p.pos[0] + sign * Math.max(d.rTop, d.rBot, 0.1));
      }, 0);
    const lo = reach(Math.min, -1);
    const hi = reach(Math.max, 1);
    const at = n ? edge - lo + 0.1 : 0;
    edge = at + hi;
    for (const p of copy) p.pos = [p.pos[0] + at, p.pos[1], p.pos[2]];
    if (level) for (const p of copy) upright.add(p.id);
    const h = copy.find((p) => p.id === id)!;
    h.parent = n ? b.heads[0] : -1;
    h.node = n ? "surface" : "top";
    delete h.by;
    parts.push(...copy);
  }
  const k = restaged([{ parts, k: s.stageIdx }]);
  const own = parts
    .filter((p) => piecesOf({ ...craft, parts }, b.heads[0], b.heads).has(p.id))
    .map((p) => partDef(p.part));
  // Known by what is most of it.
  const d = own.reduce((m, q) => (q.mass + q.prop > m.mass + m.prop ? q : m));
  const name =
    craft.bundle && b.whole
      ? x.name
      : b.heads.length > 1
        ? `${d.name} ×${b.heads.length}`
        : d.name;
  const made: Craft = {
    name,
    parts,
    bundle: [...b.heads],
    ...(craft.told ? { told: true as const } : {}),
  };
  const pc = compileKept(x, made, (_, maker) => upright.has(maker.id));
  const ps = carry(pc, k, [{ x, to: mapTo(made) }], x);
  Object.assign(ps, {
    throttle: 0,
    sas: "stability",
    w: [0, 0, 0],
    pad: null,
    crew: undefined,
    plugins: {},
    strength: 1,
    rcsOn: false,
    orbited: true,
  });
  // (What was handed over stands with the ship it was taken from: in both, it would be sent twice.)
  delete ps.crew;
  delete ps.parcels;
  delete ps.dock;
  return { rest, piece: { name, craft: made, c: pc, s: ps } };
}

/** m/s at which fast air flings the two halves of a ship apart, at most, across the way they go. */
const FLUNG = 10;
/**
 * That push, by how hard the air blows (none where there is none). Without it, what comes off ahead of a ship is blown back on
 * to it, and rides there.
 */
function flung(s: FlightSave): Vec3 {
  const B = BODIES[s.body];
  const wind = sub(s.v, surfaceVelocity(B, s.r));
  const fast = len(wind);
  const q = 0.5 * density(B, len(s.r) - B.radius) * fast * fast;
  if (!(q > 0)) return [0, 0, 0];
  const way = scale(wind, 1 / fast);
  // (to the ship's own side, or another of its sides where the wind comes from that one)
  let side = qRotate(s.q, [1, 0, 0]);
  if (Math.abs(dot(side, way)) > 0.9) side = qRotate(s.q, [0, 0, 1]);
  const across = sub(side, scale(way, dot(side, way)));
  return scale(across, Math.min(FLUNG, q / 500) / len(across));
}
/** Broken in two at a joint: part i and all that hangs on it comes away, both halves where they were and flying, pushed a little apart. */
export function snapApart(
  x: Side,
  i: number,
): { rest: Side; piece: Side } | null {
  const flying: Side = {
    ...x,
    s: {
      ...x.s,
      mode: x.s.mode === "rails" ? "rails" : "flight",
      pf: undefined,
      qpf: undefined,
      gh: undefined,
      pad: null,
    },
  };
  if (!aboard(x, i)) return null;
  const head = x.craft.parts[i];
  const { rest, piece } = take(flying, grab(flying, i));
  if (!rest) return null;
  const s = piece.s;
  const bent = movesNow(x.c, x.s.mods)[i];
  const turn = qmul(bent.q, partQ(head));
  // Whoever sits in what comes away goes with it. (Those already outside stay with the half that has the root.)
  const seat = new Map(piece.craft.parts.map((p, n) => [p.id, n]));
  const gone = (x.s.crew?.aboard ?? []).flatMap((p) => {
    const n = seat.get(x.craft.parts[p.part].id);
    return n === undefined ? [] : [{ ...p, part: n }];
  });
  if (gone.length) s.crew = { aboard: gone, out: [] };
  s.q = qNorm(qmul(x.s.q, turn));
  s.r = add(
    add(originOf(x), qRotate(x.s.q, movedTo(bent, head.pos))),
    qRotate(s.q, [0, baseOf(piece.c, s), 0]),
  );
  s.w = qRotate(conj(turn), x.s.w);
  // Along the ship, away from each other, the lighter one the faster; and across the wind, where that blows hard.
  const along = qRotate(qmul(x.s.q, bent.q), [
    0,
    head.node === "bottom" ? -1 : 1,
    0,
  ]);
  const off = add(scale(along, 0.6), flung(x.s));
  const ma = massOf(rest);
  const mb = massOf(piece);
  s.v = add(x.s.v, scale(off, ma / (ma + mb)));
  rest.s.v = sub(x.s.v, scale(off, mb / (ma + mb)));
  delete rest.s.dock; // whatever it was docked to, it lets go of
  const name = `${x.name.slice(0, 26)} (half)`;
  return {
    rest: { ...rest, name: x.name },
    piece: { ...piece, name, craft: { ...piece.craft, name } },
  };
}

/**
 * Of a ship broken in two, whoever flies it stays with the crew: `kept` is the half with more of them (spacewalkers are
 * with the root's), or with nobody at all, the one with a pod or core. It goes on under the ship's name.
 */
export function followed({ rest, piece }: { rest: Side; piece: Side }) {
  const score = ({ s, craft }: Side) =>
    2 * ((s.crew?.aboard.length ?? 0) + (s.crew?.out.length ?? 0)) +
    (craft.parts.some((p) => partDef(p.part).kind === "pod") ? 1 : 0);
  if (score(piece) <= score(rest)) return { kept: rest, other: piece };
  const { parcels, ...left } = rest.s;
  return {
    kept: {
      ...piece,
      name: rest.name,
      craft: { ...piece.craft, name: rest.craft.name },
      // (what is the ship's as a whole goes with it)
      s: {
        ...piece.s,
        orbited: rest.s.orbited,
        plugins: rest.s.plugins,
        ...(parcels ? { parcels } : {}),
      },
    },
    other: {
      ...rest,
      name: piece.name,
      craft: { ...rest.craft, name: piece.name },
      s: left,
    },
  };
}

/** A place for one copy's first part: on which part, which of its ends, and how it lies there (craft space). */
export interface Spot {
  on: number;
  node: AttachNode;
  pos: Vec3;
  q: Quat;
  mirror?: boolean | "x";
  /** Which end of its own it is on by, when not the usual one. */
  by?: AttachNode;
}
/** z turned round (or x), as for the other of a mirrored pair. */
const flip = (v: Vec3, m: boolean | "x"): Vec3 =>
  m === "x" ? [-v[0], v[1], v[2]] : [v[0], v[1], -v[2]];
const flipQ = (q: Quat, m: boolean | "x"): Quat => {
  const z: Quat = [-q[0], -q[1], q[2], q[3]];
  return m === "x" ? qmul(qAxisAngle([0, 1, 0], Math.PI), z) : z;
};

/**
 * Where the copies of a piece would go if it were put on part `on` of x, pointed at `at` with the surface facing n (craft
 * space): on the end of a stack, or on the side, the others spread round that part or over its own copies. turn: by
 * hand, radians. ignore: parts on their way off it. Says why if they can't.
 */
export function fit(
  x: Side,
  on: number,
  at: Vec3,
  n: Vec3,
  piece: Craft,
  mirror: boolean | "x",
  turn: number,
  ignore: Set<number>,
): Spot[] | string {
  const T = x.craft.parts[on];
  const d = partDef(T.part);
  const head = piece.parts.find((p) => p.id === piece.bundle![0])!;
  const hd = partDef(head.part);
  const count = piece.bundle!.length;
  const Q = partQ(T);
  const into = (v: Vec3) => qRotate(conj(Q), v);
  const p = into(sub(at, T.pos));
  const out = into(n);
  const sibs = copiesOf(x, on).filter((q) => !ignore.has(q.id));
  const others =
    count > 1 && sibs.length === count
      ? [T, ...sibs.filter((q) => q !== T)]
      : null;
  if (count > 1 && sibs.length > 1 && !others) {
    return `It comes in ${count}: put it where there is one part, or ${count} alike`;
  }
  // On each of as many parts alike, as it lies on this one.
  const spread = (pos: Vec3, q: Quat, node: AttachNode): Spot[] =>
    (others ?? [T]).map((o) => {
      if (o === T)
        return {
          on: T.id,
          node,
          pos: add(T.pos, qRotate(Q, pos)),
          q: qNorm(qmul(Q, q)),
        };
      if (T.mirror) {
        return {
          on: o.id,
          node,
          pos: flip(add(T.pos, qRotate(Q, pos)), T.mirror),
          q: flipQ(qNorm(qmul(Q, q)), T.mirror),
          mirror: T.mirror,
        };
      }
      return {
        on: o.id,
        node,
        pos: add(o.pos, qRotate(partQ(o), pos)),
        q: qNorm(qmul(partQ(o), q)),
      };
    });
  const free = (o: CraftPart, node: AttachNode) =>
    !(o.parent >= 0 && byOf(o) === node && !ignore.has(o.parent)) &&
    !x.craft.parts.some(
      (k, i) =>
        k.parent === o.id &&
        k.node === node &&
        !ignore.has(k.id) &&
        aboard(x, i),
    ) &&
    !o.docked;
  const round = qAxisAngle([0, 1, 0], turn);
  // Pointed at one of its named points (an engine plate, a hub): on there, by its end that looks back.
  // Only a free one, on whose face it is pointed, nearer than the end on that side.
  const endAt: Vec3 = out[1] > 0 ? [0, d.h, 0] : [0, 0, 0];
  const near = Object.entries(d.nodes ?? {})
    .map(([k, x]) => ({ k, x, far: len(sub(p, x.at)) }))
    .filter(
      (c) =>
        c.far < Math.max(0.3, c.x.size) &&
        c.far < len(sub(p, endAt)) &&
        dot(out, c.x.dir) > 0.7 &&
        free(T, c.k),
    )
    .sort((a, b) => a.far - b.far)[0];
  const by = near && (facing(near.x) < 0 ? "top" : "bottom");
  const y = near && nodeOf(hd, by);
  if (near && y && free2(piece, head, by)) {
    const h = hung(T, near.x, y);
    // A mirrored copy is turned, not reflected: its point is whichever of its own is where the piece meets it.
    const at = spread(
      into(sub(h.pos, T.pos)),
      qmul(conj(Q), partQ(h)),
      near.k,
    ).map((s) => {
      const o = x.craft.parts.find((q) => q.id === s.on)!;
      const node =
        o === T ? near.k : pointAt(o, add(s.pos, qRotate(s.q, y.at)));
      return { s, o, node };
    });
    if (at.some((a) => !a.node || !free(a.o, a.node)))
      return "Something is already there";
    return at.map(({ s, node }) => ({
      ...s,
      node,
      ...(by !== usualBy(node) && { by }),
    }));
  }
  const ends = (["top", "bottom"] as const).filter(
    (e) =>
      d[e] &&
      hd[e === "top" ? "bottom" : "top"] &&
      free2(piece, head, e === "top" ? "bottom" : "top"),
  );
  // Pointed at an end, or near it on the side with something that doesn't go on sides.
  const end = ends.find(
    (e) =>
      free(T, e) &&
      (e === "top"
        ? out[1] > 0.7 || (!hd.srf && p[1] > d.h / 2)
        : out[1] < -0.7 || (!hd.srf && p[1] <= d.h / 2)),
  );
  if (end && (count === 1 || others)) {
    if ((others ?? []).some((o) => !free(o, end)))
      return "Something is already there";
    return spread(end === "top" ? [0, d.h, 0] : [0, -hd.h, 0], round, end);
  }
  if (!hd.srf) {
    return ends.length
      ? count > 1
        ? `It comes in ${count}: put it on ${count} parts alike`
        : "That end is taken"
      : "It only goes on the end of a stack";
  }
  if (!d.srfTarget) return `Nothing can be fixed to the side of ${d.name}`;
  const l = Math.hypot(out[0], out[2]);
  if (l < 0.35) return "Point at the side";
  if (d.box) {
    // flat on the face pointed at, and its copies are reflections, as in the builder
    const flat = { pos: [0, 0, 0] as Vec3, rot: 0 };
    const f = boxFace(flat, d, p);
    const on = surfacePose(hd.id, f.p, f.n);
    const lying = (rot: number) =>
      qmul(
        qmul(qAxisAngle([0, 1, 0], rot), qAxisAngle([1, 0, 0], turn)),
        qAxisAngle([0, 0, 1], on.roll ?? 0),
      );
    if (others) return spread(on.pos, lying(on.rot), "surface");
    const each = boxCopies(
      flat,
      on.pos,
      on.rot,
      mirror && count === 2 ? 2 : count,
    );
    if (each.length < count)
      return "Further along: they would be in each other's place";
    return each.slice(0, count).map((c): Spot => ({
      on: T.id,
      node: "surface",
      pos: add(T.pos, qRotate(Q, c.pos)),
      q: qNorm(qmul(Q, lying(c.rot))),
    }));
  }
  const u: Vec3 = [out[0] / l, 0, out[2] / l];
  const upright = qmul(
    qAxisAngle([0, 1, 0], Math.atan2(-u[2], u[0])),
    qAxisAngle([1, 0, 0], turn),
  );
  // (a docking port stands on its foot, looking out, its base sunk into the hull)
  const foot = onFoot(hd);
  const lie = foot
    ? qmul(upright, qAxisAngle([0, 0, 1], -Math.PI / 2))
    : upright;
  const pos = foot
    ? sub(p, scale(u, portSink(hd, d.rBot)))
    : sub(p, qRotate(lie, [-hd.srfR, hd.srfY ?? hd.h / 2, 0]));
  if (others || count === 1) return spread(pos, lie, "surface");
  const one = (q: Vec3, r: Quat): Spot => ({
    on: T.id,
    node: "surface",
    pos: add(T.pos, qRotate(Q, q)),
    q: qNorm(qmul(Q, r)),
  });
  // Reflected in this part's own axes: only where they are the ship's is it a pair the builder knows.
  const known =
    !T.pitch &&
    !T.roll &&
    Math.abs(Math.sin(T.rot)) < 1e-3 &&
    Math.abs(T.pos[mirror === "x" ? 0 : 2]) < 0.01;
  if (mirror && count === 2) {
    return Math.abs(p[mirror === "x" ? 0 : 2]) < 0.15 * Math.hypot(p[0], p[2])
      ? "Further to the side: they would be in each other's place"
      : [
          one(pos, lie),
          {
            ...one(flip(pos, mirror), flipQ(lie, mirror)),
            ...(known ? { mirror } : {}),
          },
        ];
  }
  return Array.from({ length: count }, (_, i) => {
    const a = qAxisAngle([0, 1, 0], (2 * Math.PI * i) / count);
    return one(qRotate(a, pos), qmul(a, lie));
  });
}
/** The named point of o nearest to w (craft space), if one is within 10 cm; else "". */
const pointAt = (o: CraftPart, w: Vec3): AttachNode =>
  Object.entries(partDef(o.part).nodes ?? {})
    .map(([k, n]) => ({
      k,
      far: len(sub(qRotate(conj(partQ(o)), sub(w, o.pos)), n.at)),
    }))
    .filter((c) => c.far < 0.1)
    .sort((a, b) => a.far - b.far)[0]?.k ?? "";
/** Nothing of the piece itself is on that end of its first part. */
const free2 = (piece: Craft, head: CraftPart, node: AttachNode) =>
  !piece.parts.some(
    (p) =>
      p.parent === head.id && p.node === node && !piece.bundle!.includes(p.id),
  );

/** Put it on: one ship, which goes on as x was. A string: why not. */
export function weld(x: Side, piece: Side, spots: Spot[]): Side | string {
  const living = x.craft.parts
    .filter((_, i) => attachedAt(x.c, x.c.parts[i].seg, x.s.stageIdx))
    .map((p) => structuredClone(p));
  if (!spots.every((p) => living.some((q) => q.id === p.on)))
    return "That part has gone";
  const A = indexOf(x.craft);
  const B = indexOf(piece.craft);
  const heads = piece.craft.bundle!;
  let next = Math.max(...living.map((p) => p.id)) + 1;
  let sym = Math.max(0, ...living.map((p) => p.sym)) + 1;
  const ids = new Map(piece.craft.parts.map((p) => [p.id, next++]));
  const syms = new Map<number, number>();
  const group = heads.length > 1 ? sym++ : 0;
  const mirror = spots.find((p) => p.mirror)?.mirror;
  const added = heads.flatMap((id, n) => {
    const own = piecesOf(piece.craft, id);
    const head = piece.craft.parts.find((p) => p.id === id)!;
    const to = spots[n];
    const host = living.find((p) => p.id === to.on)!;
    const q = qNorm(qmul(to.q, conj(partQ(head))));
    const m: Move = { q, p: sub(to.pos, qRotate(q, head.pos)) };
    return piece.craft.parts
      .filter((p) => own.has(p.id))
      .map((p0): CraftPart => {
        const p = moved(structuredClone(p0), m);
        if (p0.sym && !syms.has(p0.sym)) syms.set(p0.sym, sym++);
        p.id = ids.get(p0.id)!;
        p.parent = p0.id === id ? to.on : ids.get(p0.parent)!;
        p.sym = p0.sym ? syms.get(p0.sym)! : 0;
        if (p0.id === id) {
          p.node = to.node;
          delete p.by;
          if (to.by) p.by = to.by;
          p.sym = group;
          if (mirror) p.mirror = mirror;
          else delete p.mirror;
        }
        if (host.ship !== undefined) p.ship = host.ship;
        return p;
      });
  });
  // What has not fired yet is put in the usual order, with its engines and decouplers among the rest. (Docked ships keep theirs: what is new fires last.)
  if (!x.craft.ships && added.some((p) => p.stage >= 0)) {
    const all = newCraft(x, structuredClone([...living, ...added]));
    const staged = new Set(added.filter((p) => p.stage >= 0).map((p) => p.id));
    autoStage(all);
    const order = new Map(all.parts.map((p) => [p.id, p.stage]));
    for (const p of living) {
      if (p.stage >= x.s.stageIdx && order.get(p.id)! >= 0)
        p.stage = x.s.stageIdx + order.get(p.id)!;
    }
    const left = [
      ...new Set(
        [
          ...living.filter((p) => p.stage >= x.s.stageIdx),
          ...added.filter((p) => staged.has(p.id)),
        ].map((p) => order.get(p.id)!),
      ),
    ].sort((a, b) => a - b);
    const fired = living.some((p) => p.stage >= 0 && p.stage < x.s.stageIdx)
      ? 1
      : 0;
    for (const p of living) {
      if (p.stage >= 0)
        p.stage =
          p.stage < x.s.stageIdx ? 0 : fired + left.indexOf(order.get(p.id)!);
    }
    for (const p of added)
      p.stage = staged.has(p.id) ? fired + left.indexOf(order.get(p.id)!) : -1;
    return done(fired);
  }
  return done(
    restaged([
      { parts: living, k: x.s.stageIdx },
      { parts: added, k: 0 },
    ]),
  );

  function done(k: number): Side | string {
    const made = newCraft(x, [...living, ...added]);
    if (x.craft.bundle) made.bundle = x.craft.bundle;
    const had = {
      ...x.craft,
      parts: x.craft.parts.filter((p) => living.some((q) => q.id === p.id)),
    };
    const theirs = new Map([...ids].map(([was, id]) => [id, was]));
    uncover(made, (id) =>
      theirs.has(id) ? [piece.craft, theirs.get(id)!] : [had, id],
    );
    const c = compile(made);
    const at = indexOf(made);
    const toA = new Map(living.map((p) => [A.get(p.id)!, at.get(p.id)!]));
    const toB = new Map(
      [...ids].map(([was, id]) => [B.get(was)!, at.get(id)!]),
    );
    const s = carry(
      c,
      k,
      [
        { x, to: toA },
        { x: piece, to: toB },
      ],
      x,
    );
    keepCrew(x, s, toA);
    if (x.s.mode === "landed" && baseOf(x.c, x.s) - baseOf(c, s) > 0.02) {
      return "There is no room for it under the ship";
    }
    const ma = massOf(x);
    const mb = massOf(piece);
    if (
      x.s.mode === "rails" &&
      piece.s.mode === "rails" &&
      piece.s.body === x.s.body &&
      len(sub(piece.s.v, x.s.v)) < 20
    ) {
      s.v = scale(add(scale(x.s.v, ma), scale(piece.s.v, mb)), 1 / (ma + mb));
    }
    stay(x, c, s);
    return { name: x.name, craft: made, c, s };
  }
}

/** How far a piece reaches out from its middle, m, and how tall it stands. */
export function sizeOf(c: Compiled): { r: number; h: number; mid: Vec3 } {
  let lo: Vec3 = [Infinity, Infinity, Infinity];
  let hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of c.parts) {
    const d = partDef(p.def);
    const r = Math.max(d.rTop, d.rBot, 0.1);
    lo = lo.map((v, i) => Math.min(v, p.pos[i] - (i === 1 ? 0 : r))) as Vec3;
    hi = hi.map((v, i) => Math.max(v, p.pos[i] + (i === 1 ? d.h : r))) as Vec3;
  }
  return {
    r: len(sub(hi, lo)) / 2,
    h: hi[1] - lo[1],
    mid: scale(add(lo, hi), 0.5),
  };
}

// ---- A part's choice changed in flight -----------------------------------------------------------------
/**
 * The ship with part i in another version (a choice with `inFlight`: what a tank holds). What is in its stage stays as far as there
 * is still room for it, and the rest is gone: `lost`, kg by kind. The room for another kind starts empty. The tank weighs what it did:
 * it takes only as much of the new kind as its walls carry (versions.ts BUILT).
 */
export function refill(
  x: Side,
  i: number,
  choice: string,
  option: string,
): { side: Side; lost: Record<string, number> } {
  const craft = structuredClone(x.craft);
  const p = craft.parts[i];
  const d = partDef(p.part);
  const picks = picksOf(p.part);
  p.part = scaleId(
    versionId(
      baseId(p.part),
      d.versions,
      choice === HOLDS && d.versions
        ? refilled(d.versions, picks, option)
        : { ...picks, [choice]: option },
    ),
    scaleOf(p.part),
  );
  p.held = true;
  const c = compile(craft);
  const s = structuredClone(x.s);
  const side = { ...x, craft, c, s };
  const lost: Record<string, number> = {};
  const lose = (id: string, kg: number) => {
    if (kg > 0.5) lost[id] = (lost[id] ?? 0) + kg;
  };
  // Pools by piece and kind, as a save has them.
  const has = new Map(keysOf(x.c).map((k, j) => [k, x.s.prop[j] ?? 0]));
  const cap = capOf(side);
  const gone = (seg: number) => !attachedAt(c, seg, s.stageIdx); // (a stage let go is as it was)
  s.prop = keysOf(c).map((k, j) =>
    gone(c.pools[j].seg)
      ? (has.get(k) ?? 0)
      : Math.min(has.get(k) ?? 0, cap[j]),
  );
  if (c.told) s.fuels = keysOf(c);
  delete s.tank; // (settled again, by size)
  const now = new Map(keysOf(c).map((k, j) => [k, s.prop[j]]));
  x.c.pools.forEach((q, j) =>
    lose(q.fuel, (x.s.prop[j] ?? 0) - (now.get(keyOf(q)) ?? 0)),
  );
  const on = (n: number) => aboard(side, n);
  s.rcsProp = Math.min(s.rcsProp, rcsCap(c, on));
  for (const store of new Set(
    Object.keys(s.stores ?? {}).map((id) => RESOURCES.get(id)?.store ?? ""),
  )) {
    const here = Object.entries(s.stores!).filter(
      ([id]) => (RESOURCES.get(id)?.store ?? "") === store,
    );
    const all = here.reduce((m, [, kg]) => m + kg, 0);
    const room = roomFor(c, on, store);
    if (all <= room) continue;
    for (const [id, kg] of here) {
      s.stores![id] = (kg * room) / all;
      lose(id, kg - s.stores![id]);
    }
  }
  return { side, lost };
}
