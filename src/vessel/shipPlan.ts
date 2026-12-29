/**
 * shipPlan.ts: a ship written down simply: what is stacked on what, and what goes round the sides. Where each part
 * ends up is worked out from that, and so is the staging, so that a ship can be written without knowing a single
 * position. The other way too, for a ship that has nothing in it this can't say.
 */
import { rotY, type Vec3 } from "../sim/vec";
import { preflight } from "./preflight";
import { hasPart, partDef } from "./catalog";
import { feedsAt, letsThrough } from "./feed";
import {
  autoStage,
  boxFace,
  built,
  cantFly,
  compile,
  flownLimit,
  nextId,
  setLimit,
  stackOn,
  surfacePose,
  type Craft,
  type CraftPart,
  type Phase,
} from "./craft";
import { SHIP_LIMITS } from "./limits";
import { matchTanks } from "./match";
import { starved } from "./fuelCheck";
import { cleanText, fromShipFile, toShipFile } from "./shipFile";

/** A part, by its id; or that with more to say. */
type Item = string | ItemSpec;
interface ItemSpec {
  part: string;
  /** A name for `on` to go by, where the part's own id would not tell it from another. */
  id?: string;
  /** Percent of full thrust. */
  limit?: number;
  /** Which of its modes an engine starts in. */
  mode?: string;
  /** A parachute that opens by itself on the way down. */
  auto_open?: boolean;
  /** A decoupler or docking port that lets fuel through; as its part starts if left out: nearly all shut. */
  fuel_through?: boolean;
  /** A paint's id; the ship's theme if left out. */
  paint?: string;
}
interface Side extends ItemSpec {
  on: string;
  /** How many, evenly round. */
  count?: number;
  /** m above the bottom of `on` that it is fixed at: its middle if left out. */
  up?: number;
  /** Degrees round from the usual place. */
  turn?: number;
  /** What a side decoupler carries, top to bottom. */
  stack?: Item[];
}
export interface ShipPlan {
  name: string;
  /** Top to bottom. */
  stack: Item[];
  sides?: Side[];
  /** The paint all of it has. */
  theme?: string;
}

// ---- From a plan to a ship ------------------------------------------------------------------------
const isObj = (x: unknown): x is Record<string, unknown> =>
  !!x && typeof x === "object" && !Array.isArray(x);
function no(why: string): never {
  throw new Error(why);
}
function only(x: Record<string, unknown>, keys: string[], what: string) {
  const odd = Object.keys(x).find((k) => !keys.includes(k));
  if (odd) no(`${what} can't have "${odd}". It can have: ${keys.join(", ")}`);
}
function num(x: unknown, what: string, min: number, max: number) {
  if (x === undefined) return undefined;
  if (typeof x !== "number" || !(x >= min && x <= max))
    no(`${what} must be a number from ${min} to ${max}`);
  return x;
}
const ITEM = [
  "part",
  "id",
  "limit",
  "mode",
  "auto_open",
  "fuel_through",
  "paint",
];
function itemOf(x: unknown, more: string[] = []): ItemSpec {
  const s = typeof x === "string" ? { part: x } : x;
  if (!isObj(s) || typeof s.part !== "string")
    return no('Every part must be an id, or { "part": id, ... }');
  const { part } = s;
  only(s, [...ITEM, ...more], `"${part}"`);
  if (!hasPart(part)) no(`There is no part "${part}": see list_parts`);
  const engine = partDef(part).engine;
  if ((s.limit !== undefined || s.mode !== undefined) && !engine)
    no(`"${part}" is no engine: it has no limit or mode`);
  if (s.auto_open !== undefined && !partDef(part).chute)
    no(`"${part}" is no parachute: it can't have "auto_open"`);
  if (s.fuel_through !== undefined && !letsThrough(partDef(part)))
    no(`"${part}" has no fuel switch: it can't have "fuel_through"`);
  if (!["undefined", "boolean"].includes(typeof s.fuel_through))
    no(`"fuel_through" of "${part}" must be true or false`);
  num(s.limit, `The limit of "${part}"`, 0, 100);
  const modes = engine?.modes?.map((m) => m.id) ?? [];
  if (s.mode !== undefined && !modes.includes(s.mode as string))
    no(`The modes of "${part}" are: ${modes.join(", ") || "none"}`);
  return s as unknown as ItemSpec;
}
const listOf = (x: unknown, what: string): unknown[] =>
  Array.isArray(x) && x.length ? x : no(`${what} must be a list of parts`);

/** Puts a plan together. */
class Builder {
  readonly c: Craft;
  /** The parts an `on` can mean, by id and by part: one for each copy. */
  private readonly named = new Map<string, CraftPart[][]>();
  private sym = 0;
  constructor(name: string, theme?: string) {
    this.c = { name, parts: [], ...(theme ? { theme } : {}) };
  }
  private dress(p: CraftPart, s: ItemSpec) {
    if (s.limit !== undefined) setLimit(p, s.limit / 100);
    if (s.mode) p.mode = s.mode;
    if (s.fuel_through ?? partDef(p.part).feed === "open") p.feeds = true;
    if (partDef(p.part).kind === "dock") p.valve = true;
    if (s.auto_open) p.mod = { autoOpen: { on: true } };
    const paint = s.paint ?? this.c.theme;
    if (paint) p.paint = paint;
    if (this.c.parts.length > SHIP_LIMITS.parts)
      no(`A ship can have ${SHIP_LIMITS.parts} parts at most`);
  }
  private name(s: ItemSpec, copies: CraftPart[]) {
    for (const key of s.id ? [s.id] : [s.part])
      this.named.set(key, [...(this.named.get(key) ?? []), copies]);
  }
  /** The rest of a stack, up and down from the part already placed in it. */
  private grow(items: ItemSpec[], at: number, first: CraftPart[]) {
    const placed: CraftPart[][] = [];
    placed[at] = first;
    const put = (i: number, from: number, node: "top" | "bottom") => {
      const [upper, lower] = node === "top" ? [i, from] : [from, i];
      const own = partDef(items[i].part);
      if (!own.top && !own.bottom)
        no(`"${items[i].part}" doesn't stack: put it in "sides"`);
      const a = partDef(items[upper].part);
      const b = partDef(items[lower].part);
      if (!a.bottom) no(`Nothing can go under "${items[upper].part}"`);
      if (!b.top) no(`Nothing can go on top of "${items[lower].part}"`);
      const sym = first[0].sym ? ++this.sym : 0;
      placed[i] = placed[from].map((to) => {
        const p = stackOn(this.c, to, items[i].part, node);
        p.sym = sym;
        this.dress(p, items[i]);
        return p;
      });
    };
    for (let i = at - 1; i >= 0; i--) put(i, i + 1, "top");
    for (let i = at + 1; i < items.length; i++) put(i, i - 1, "bottom");
    items.forEach((s, i) => this.name(s, placed[i]));
  }
  main(list: unknown) {
    const items = listOf(list, '"stack"').map((x) => itemOf(x));
    const pod = items.findIndex((s) => partDef(s.part).kind === "pod");
    const at = Math.max(0, pod);
    const root = stackOn(this.c, null, items[at].part);
    this.dress(root, items[at]);
    this.grow(items, at, [root]);
  }
  /** Where something goes on the side of a part: the point on its skin, and the way out of it. */
  private skin(to: CraftPart, up: number, turn: number): [Vec3, Vec3] {
    const d = partDef(to.part);
    const n = rotY([1, 0, 0], to.rot + turn);
    const y = to.pos[1] + up;
    if (d.box) {
      const far = d.box[0] + d.box[1];
      const at = boxFace(to, d, [
        to.pos[0] + n[0] * far,
        y,
        to.pos[2] + n[2] * far,
      ]);
      return [[at.p[0], y, at.p[2]], at.n];
    }
    const k = Math.max(0, Math.min(1, up / d.h));
    const r = d.rBot + (d.rTop - d.rBot) * k;
    return [[to.pos[0] + n[0] * r, y, to.pos[2] + n[2] * r], n];
  }
  private fix(part: string, to: CraftPart, p: Vec3, n: Vec3, sym: number) {
    const r = Math.hypot(p[0] - to.pos[0], p[2] - to.pos[2]);
    const at = surfacePose(part, p, n, partDef(to.part), r);
    const made: CraftPart = {
      id: nextId(this.c),
      part,
      parent: to.id,
      node: "surface",
      pos: at.pos,
      rot: at.rot,
      ...(at.roll ? { roll: at.roll } : {}),
      stage: -1,
      sym,
    };
    this.c.parts.push(made);
    return made;
  }
  side(x: unknown) {
    const s = itemOf(x, ["on", "count", "up", "turn", "stack"]) as Side;
    const what = `"${s.part}" on "${s.on}"`;
    const found = this.named.get(s.on);
    if (!found) return no(`There is no "${s.on}" for "${s.part}" to go on`);
    if (found.length > 1)
      no(
        `There are ${found.length} of "${s.on}": give the one you mean an "id", and use that`,
      );
    const d = partDef(s.part);
    const on = partDef(found[0][0].part);
    if (!d.srf) no(`"${s.part}" can't go on a side: it goes in a stack`);
    if (!on.srfTarget) no(`Nothing can go on the side of "${s.on}"`);
    const n = num(s.count, `The count of ${what}`, 1, 32) ?? 1;
    if (!Number.isInteger(n)) no(`The count of ${what} must be whole`);
    const up = num(s.up, `"up" of ${what}`, -50, 50) ?? on.h / 2;
    const turn =
      ((num(s.turn, `"turn" of ${what}`, -360, 360) ?? 0) * Math.PI) / 180;
    const many = n * found[0].length > 1;
    const sym = many ? ++this.sym : 0;
    const ways = found[0].flatMap((to) =>
      Array.from({ length: n }, (_, i) => ({
        to,
        at: this.skin(to, up, turn + (2 * Math.PI * i) / n),
      })),
    );
    const made = ways.map(({ to, at }) => {
      const p = this.fix(s.part, to, ...at, sym);
      this.dress(p, s);
      return p;
    });
    this.name(s, made);
    if (s.stack === undefined) return;
    if (!d.srfTarget)
      no(`"${s.part}" can't carry anything: a side decoupler can`);
    const items = listOf(s.stack, `The stack of ${what}`).map((i) => itemOf(i));
    // Held by the longest part that can be.
    const hold = items.reduce(
      (best, it, i) =>
        partDef(it.part).srf &&
        (best < 0 || partDef(it.part).h > partDef(items[best].part).h)
          ? i
          : best,
      -1,
    );
    if (hold < 0)
      no(`Nothing in the stack of ${what} can be fixed by its side`);
    const held = many ? ++this.sym : 0;
    const first = ways.map(({ at: [p, way] }, i) => {
      const out: Vec3 = [
        p[0] + way[0] * 2 * d.srfR,
        p[1],
        p[2] + way[2] * 2 * d.srfR,
      ];
      const q = this.fix(items[hold].part, made[i], out, way, held);
      this.dress(q, items[hold]);
      return q;
    });
    this.grow(items, hold, first);
  }
}

/** The ship a plan says; throws what is wrong with it, for whoever wrote it. */
export function fromPlan(x: unknown): Craft {
  if (!isObj(x)) return no("A ship must be an object with a name and a stack");
  only(x, ["name", "stack", "sides", "theme"], "A ship");
  const name =
    typeof x.name === "string" ? cleanText(x.name, SHIP_LIMITS.name) : "";
  if (!name) no('The ship needs a "name"');
  const b = new Builder(
    name,
    typeof x.theme === "string" ? x.theme : undefined,
  );
  b.main(x.stack);
  if (x.sides !== undefined && !Array.isArray(x.sides))
    no('"sides" must be a list');
  for (const s of (x.sides as unknown[] | undefined) ?? []) b.side(s);
  autoStage(b.c);
  b.c.told = true;
  matchTanks(b.c);
  return fromShipFile(toShipFile(b.c)); // (the checks any ship from outside gets)
}

// ---- From a ship to a plan ------------------------------------------------------------------------
/** What a plan has no words for. */
const beyond = (p: CraftPart) =>
  !!p.pitch ||
  !!p.roll ||
  !!p.by ||
  !!p.docked ||
  !!p.mirror ||
  p.shroud === false ||
  !!p.plate ||
  !!p.least ||
  !!p.act?.length ||
  !!p.inv?.length ||
  !!p.color ||
  !!p.cover ||
  Object.keys(p.mod ?? {}).some((m) => m !== "autoOpen") ||
  !["top", "bottom", "surface"].includes(p.node);
const near = (a: number, b: number) => Math.abs(a - b) < 0.02;
/** The same parts in the same places, firing in the same order. */
function same(a: Craft, b: Craft): boolean {
  const left = [...b.parts];
  const root = (c: Craft) => c.parts.find((p) => p.parent < 0)!.pos;
  const ra = root(a);
  const rb = root(b);
  return (
    a.parts.length === b.parts.length &&
    a.parts.every((p) => {
      const i = left.findIndex(
        (q) =>
          q.part === p.part &&
          q.stage === p.stage &&
          near(flownLimit(q) ?? 1, flownLimit(p) ?? 1) &&
          q.mode === p.mode &&
          feedsAt(q, b.parts) === feedsAt(p, a.parts) &&
          p.pos.every((v, k) => near(v - ra[k], q.pos[k] - rb[k])),
      );
      if (i >= 0) left.splice(i, 1);
      return i >= 0;
    })
  );
}
const tidy = (v: number) => Math.round(v * 1000) / 1000;

/** A ship as a plan; null if it has something a plan can't say, or that would come out otherwise. */
export function toPlan(c: Craft): ShipPlan | null {
  const root = c.parts.find((p) => p.parent < 0);
  if (!root || c.ships || c.loose?.length || c.parts.some(beyond)) return null;
  // (one that lets fuel through and has no switch: a plan would shut it)
  const fed = (p: CraftPart) =>
    (letsThrough(partDef(p.part)) || partDef(p.part).kind === "dock") &&
    feedsAt(p, c.parts);
  if (c.parts.some((p) => fed(p) && !letsThrough(partDef(p.part)))) return null;
  const kids = (p: CraftPart, node: string) =>
    c.parts.filter((q) => q.parent === p.id && q.node === node);
  const times = new Map<string, number>();
  const ids = new Map<number, string>();
  const spec = (p: CraftPart): ItemSpec => {
    const n = (times.get(p.part) ?? 0) + 1;
    times.set(p.part, n);
    ids.set(p.id, n > 1 ? `${p.part}#${n}` : p.part);
    return {
      part: p.part,
      ...(n > 1 ? { id: ids.get(p.id)! } : {}),
      ...((flownLimit(p) ?? 1) < 1
        ? { limit: tidy(flownLimit(p)! * 100) }
        : {}),
      ...(p.mode ? { mode: p.mode } : {}),
      ...(p.mod?.autoOpen?.on ? { auto_open: true } : {}),
      ...(fed(p) !== (partDef(p.part).feed === "open")
        ? { fuel_through: fed(p) }
        : {}),
      ...(p.paint && p.paint !== c.theme ? { paint: p.paint } : {}),
    };
  };
  const plain = (s: ItemSpec): Item => (Object.keys(s).length > 1 ? s : s.part);
  const sides: Side[] = [];
  const column = (p: CraftPart): Item[] => {
    const up: CraftPart[] = [];
    const down: CraftPart[] = [];
    for (let q = kids(p, "top")[0]; q; q = kids(q, "top")[0]) up.unshift(q);
    for (let q = kids(p, "bottom")[0]; q; q = kids(q, "bottom")[0])
      down.push(q);
    const all = [...up, p, ...down];
    const items = all.map((q) => plain(spec(q)));
    for (const q of all) round(q);
    return items;
  };
  const round = (on: CraftPart) => {
    const here = kids(on, "surface");
    const d = partDef(on.part);
    while (here.length) {
      const first = here[0];
      const set = first.sym ? here.filter((q) => q.sym === first.sym) : [first];
      for (const q of set) here.splice(here.indexOf(q), 1);
      const f = partDef(first.part);
      const up = tidy(first.pos[1] + (f.srfY ?? f.h / 2) - on.pos[1]);
      const each = 360 / set.length;
      const way = ((first.rot - on.rot) * 180) / Math.PI;
      const turn = tidy(((way % each) + each) % each) % each;
      const side: Side = {
        on: ids.get(on.id)!,
        ...spec(first),
        ...(set.length > 1 ? { count: set.length } : {}),
        ...(near(up, d.h / 2) ? {} : { up }),
        ...(turn && !near(turn, each) ? { turn } : {}),
      };
      sides.push(side);
      const held = kids(first, "surface")[0];
      if (held) side.stack = column(held);
    }
  };
  const plan: ShipPlan = { name: c.name, stack: column(root) };
  if (sides.length) plan.sides = sides;
  if (c.theme) plan.theme = c.theme;
  try {
    return same(c, fromPlan(plan)) ? plan : null;
  } catch {
    return null;
  }
}

// ---- What it can do -------------------------------------------------------------------------------
/** Whoever is aboard, or a probe core, has to be able to turn it. */
const steers = (c: Craft) =>
  c.parts.some((p) => {
    const d = partDef(p.part);
    return (
      d.kind === "pod" ||
      !!d.fin?.steer ||
      !!d.fin?.flap ||
      (d.engine?.gimbal ?? (d.engine?.throttleable ? 5 : 0)) > 0
    );
  });
/** Thrust against weight that a launch wants at least. */
const LEAST_TWR = 1.15;

/** A ship as it is drawn up, with what it can do. Figures are for space unless they say otherwise. */
export interface Design {
  craft: Craft;
  /** kg, full. */
  mass: number;
  /** m/s, all stages. */
  delta_v: number;
  /** The first to fire first. delta_v and the rest are 0 for one that burns nothing. */
  stages: {
    name: string;
    delta_v: number;
    /** Against its weight at home, full. */
    thrust_to_weight: number;
    thrust_to_weight_sea: number;
    /** s at full thrust. */
    burn: number;
  }[];
  /** What looks wrong with it, in words. */
  problems: string[];
}
export function designOf(c: Craft): Design {
  const made = compile(c);
  const ph = built(made);
  return {
    craft: c,
    mass: ph[0].m0,
    delta_v: ph.reduce((a, p) => a + p.dv, 0),
    stages: made.labels.map((name, i) => {
      const p = ph.find((x) => x.k === i + 1);
      return {
        name,
        delta_v: p?.F ? p.dv : 0,
        thrust_to_weight: p?.F ? p.twr : 0,
        thrust_to_weight_sea: p?.F ? p.twrSL : 0,
        burn: p?.F ? p.burn : 0,
      };
    }),
    problems: [wrongWith(c, ph), starved(made)].flat().filter(Boolean),
  };
}
/** The ship's figures, stage by stage, and what looks wrong with it. */
export function aboutShip(c: Craft): { lines: string[]; wrong: string[] } {
  const d = designOf(c);
  const lines = [
    `${c.parts.length} parts, ${(d.mass / 1000).toFixed(1)} t, delta_v ${d.delta_v.toFixed(0)} m/s in space`,
    ...d.stages.map(
      (p, i) =>
        `stage ${i + 1}, ${p.name}` +
        (p.burn
          ? `: delta_v ${p.delta_v.toFixed(0)}, thrust_to_weight ${p.thrust_to_weight.toFixed(2)} (${p.thrust_to_weight_sea.toFixed(2)} at sea level), burns ${p.burn.toFixed(0)} s`
          : ""),
    ),
  ];
  return { lines, wrong: d.problems };
}
function wrongWith(c: Craft, ph: Phase[]): string[] {
  const burning = ph.filter((p) => p.F > 0);
  const pod = c.parts.some((p) => partDef(p.part).kind === "pod");
  const cant = cantFly(c);
  return [
    cant,
    !pod && "Nothing to fly it: it needs a capsule or a probe core",
    !steers(c) && "It can't steer",
    burning[0] &&
      burning[0].twrSL < LEAST_TWR &&
      `It hardly lifts off: thrust_to_weight ${burning[0].twrSL.toFixed(2)} at sea level`,
    ph.some((p) => p.F > 0 && p.propFrac === 0) &&
      "An engine has no propellant in its stage",
    ...preflight(c),
  ].filter((x) => typeof x === "string");
}
