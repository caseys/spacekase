import type { Node } from "./cfg.ts";
import { kids, num, val } from "./cfg.ts";
import { unitKg, worksOf } from "./works.ts";
import { scienceOf } from "./science.ts";
import { storageOf } from "./storage.ts";
import { WATTS } from "./energy.ts";
import { converts } from "./worth.ts";
import type { Recipe } from "../modules/works.ts";
import { restyled, type Patch } from "./patches.ts";
import { PLANE_PARTS, STOCK_PARTS, squash } from "./stockParts.ts";
import type { Converted } from "./convert.ts";
import type { PartDef } from "../vessel/catalog.ts";
import { scaledDef } from "../vessel/scale.ts";
import { scaleOf, unscaled } from "../vessel/scaleName.ts";
import { glbBox, sizedFin, sizedPanel, type Box } from "./areas.ts";

/**
 * A mod that restyles KSP's own parts brings models but not the parts' numbers (those are in KSP's files). A part made that
 * way gets the numbers of the part of ours that stands in for it, and the shape (height, joints, model, variants) from the model.
 */
const FILES = import.meta.glob("../vessel/parts/*.json", { import: "default" });
/** Our mods' parts, each called <mod>.<file name> as the catalog calls them: a KSP drill or ore tank is one of these. */
const MODS: Partial<Record<string, () => Promise<unknown>>> = import.meta.glob(
  "../../plugins/*/parts/*.json",
  { import: "default" },
);

/** Our part that stands in for a KSP one, as its file has it. */
export async function standIn(
  name: string,
): Promise<Record<string, any> | undefined> {
  const key = squash(name);
  return ours(STOCK_PARTS.get(key) ?? PLANE_PARTS.get(key));
}
/** Our part of this id, as its file has it. art says whose model it has: a mod's, or ('') the game's. */
export async function ours(
  id: string | undefined,
): Promise<Record<string, any> | undefined> {
  if (!id) return undefined;
  const [mod, ...rest] = unscaled(id).split(".");
  const theirs = MODS[`../../plugins/${mod}/parts/${rest.join(".")}.json`];
  const load = theirs ?? FILES[`../vessel/parts/${unscaled(id)}.json`];
  if (!load) return undefined;
  const part = structuredClone(await load()) as PartDef;
  return { ...scaledDef(part, scaleOf(id)), art: theirs ? mod : "" };
}

/** kg a unit of what engines burn: the same names the converter takes as propellant (convert.ts). */
const BURNS = Object.fromEntries(
  [
    "LiquidFuel",
    "Oxidizer",
    "SolidFuel",
    "XenonGas",
    "ArgonGas",
    "Lithium",
    "LqdHydrogen",
    "LqdMethane",
    "LqdOxygen",
  ].map((n) => [n, unitKg(n)]),
);
/** A module that is a job by itself. */
const isJob = (m: Node) =>
  !(val(m, "name") ?? "").includes("SwapOption") &&
  (converts(m) ||
    /Harvester|Scanner|Reactor|ScienceLab/.test(val(m, "name") ?? ""));
/** What the converter's reader makes of these modules, without a recipe that only draws power: nothing is gained by it. */
function jobsOf(...[modules, ctx]: Parameters<typeof worksOf>) {
  const did = worksOf(modules, ctx);
  const recipes = (
    did.modules.converter?.recipes as Recipe[] | undefined
  )?.filter((r) => Object.keys(r.rates).length || (r.power ?? 0) < 0);
  if (recipes?.length) did.modules.converter.recipes = recipes;
  else delete did.modules.converter;
  return did;
}
/** What the player is told a stand-in gained. */
const DOES: Record<string, string> = {
  converter: "converts resources",
  "isru.drill": "digs ore",
  "isru.processor": "makes propellant of ore",
  "isru.scanner": "maps ore from orbit",
  radiator: "sheds heat",
  warp: "has a warp drive",
  lab: "works as a lab",
  instrument: "takes measurements",
  counter: "counts radiation",
  sample: "scoops samples",
};

/**
 * Our part standing in for one whose model is KSP's own, with the job the mod gave its part: read by the converter's own
 * readers and laid on ours. What ours does already stays as ours has it, but the mod's recipes are what its converter is for.
 * lost: the modules that are a job and couldn't be carried.
 */
export function withJob(
  stand: Record<string, any>,
  of: Node,
  {
    say,
    densities,
  }: {
    say: (s: string | undefined) => string | undefined;
    densities?: Map<string, number>;
  },
) {
  const modules = kids(of, "MODULE");
  const notes: string[] = [];
  const ctx = {
    WATTS,
    say,
    densities,
    kg: BURNS,
    note: (s: string) => void (notes.includes(s) || notes.push(s)),
  };
  const did = jobsOf(modules, ctx);
  const science = scienceOf(
    modules,
    (m) =>
      kids(m, "RESOURCE")
        .filter((r) => val(r, "name") === "ElectricCharge")
        .reduce((s, r) => s + num(r, "rate", 0), 0) * WATTS,
    false,
  );
  const had: Record<string, any> = stand.modules ?? {};
  const got: Record<string, any> = { ...science.modules, ...did.modules };
  if (stand.crew && modules.some((m) => val(m, "name") === "ModuleScienceLab"))
    got.lab = { room: Math.max(1, Math.min(6, stand.crew.seats + 1)) }; // as cabin.ts has it
  for (const k of Object.keys(got))
    if (had[k] && k !== "converter") delete got[k];
  const part: Record<string, any> = { ...stand };
  if (Object.keys(got).length) part.modules = { ...had, ...got };
  const gained = Object.keys(got).map((k) => DOES[k] ?? k);
  if (did.power && !stand.power?.make) {
    part.power = { ...stand.power, ...did.power };
    gained.push("makes electricity");
  }
  const { locker } = storageOf(
    modules,
    { r: radius(stand), h: stand.h },
    () => {},
  );
  if (locker && !stand.locker) {
    part.locker = locker;
    gained.push("holds cargo");
  }
  // What it fills and has no room for of its own: other parts hold it.
  const fills = new Set<string>(got["isru.drill"] ? ["ore"] : []);
  for (const r of got.converter?.recipes ?? [])
    for (const [k, n] of Object.entries(r.rates as Record<string, number>))
      if (n > 0) fills.add(k);
  const without = [...fills].filter(
    (k) => !stand.holds?.[k] && !(k === "propellant" && stand.prop),
  );
  if (without.length)
    ctx.note(
      `It has no store of its own for ${without.map((k) => k.replace(/^isru\./, "").replace(/-/g, " ")).join(", ")}: other parts aboard hold that`,
    );
  if (gained.length)
    notes.unshift(`It also does the mod part's job: ${gained.join(", ")}`);
  const rest = modules.filter((m) => !isJob(m));
  const quiet = { ...ctx, note: () => {} };
  const lost = modules.filter(isJob).flatMap((m) => {
    const name = val(m, "name") ?? "";
    if (name.includes("ScienceLab")) return part.modules?.lab ? [] : [name];
    const one = jobsOf([...rest, m], quiet);
    return one.power ||
      Object.keys(one.modules).some((k) => k !== "radiator" && k !== "warp")
      ? []
      : [name];
  });
  // (a mod's parts need it on, as well as what the job asks for)
  const needs = [...new Set([...did.needs, ...(stand.art ? [stand.art] : [])])];
  return { part, needs, notes, lost };
}

/** Kinds whose size ladders are close together here: the nearest in size is a better stand-in than a table's pick. */
const LADDERED = new Set(["tank", "mono", "engine", "solid"]);
let library: Promise<Record<string, any>[]> | undefined;
const sameFuel = (a: Record<string, any>, b: Record<string, any>) =>
  (a.engine?.exhaust ?? a.fuel ?? "") === (b.engine?.exhaust ?? b.fuel ?? "") &&
  (a.engine?.nozzles?.length ?? 0) === (b.engine?.nozzles?.length ?? 0) &&
  !!a.engine?.modes === !!b.engine?.modes;
/**
 * Of our parts of the same kind, fuel and nozzles as the one a table gives, the one whose width and height are nearest the
 * model's, if it is clearly nearer. Our parts are in size classes: a 1.8 m tank here is a 1.8 m tank there.
 */
async function nearest(
  made: Record<string, any>,
  mapped: Record<string, any>,
): Promise<Record<string, any>> {
  if (!LADDERED.has(mapped.kind) || !mapped.top || !mapped.bottom)
    return mapped; // (a part that stacks: a side tank is measured along its length)
  library ??= Promise.all(Object.values(FILES).map((l) => l())) as Promise<
    Record<string, any>[]
  >;
  const gap = (p: Record<string, any>) =>
    Math.abs(Math.log(radius(p) / radius(made))) +
    0.5 * Math.abs(Math.log(p.h / made.h));
  const best = (await library)
    .filter(
      (p) =>
        p.kind === mapped.kind &&
        radius(p) > 0 &&
        p.h > 0 &&
        !p.hidden &&
        !p.thing &&
        !p.alien &&
        !p.inflates &&
        sameFuel(p, mapped),
    )
    .sort((a, b) => gap(a) - gap(b))[0];
  return best && gap(best) < gap(mapped) - 0.15
    ? structuredClone(best)
    : mapped;
}

const radius = (p: Record<string, any>) => Math.max(p.rTop ?? 0, p.rBot ?? 0);
/** KSP's own scale factors that stock parts have: 1.25 where a part doesn't say, but not always. */
const SCALES = [0.8, 1, 1.25, 1.5];

/** What to say a part's rescaleFactor is so that it is as wide as its stand-in, or undefined if it is as it is or nothing fits. */
export function rescaleFor(
  made: Record<string, any>,
  stand: Record<string, any>,
  /** What it was made at. */ now = 1.25,
): number | undefined {
  const want = (now * radius(stand)) / (radius(made) || 1);
  const best = SCALES.reduce((a, b) =>
    Math.abs(Math.log(b / want)) < Math.abs(Math.log(a / want)) ? b : a,
  );
  return best !== now && Math.abs(Math.log(best / want)) < 0.08
    ? best
    : undefined;
}

/** Where a point of the stand-in is on the made shape: heights by height, distances from the axis by width. */
function carry(v: number[] | undefined, up: number, out: number) {
  return v?.map((x, i) => +(x * (i === 1 ? up : out)).toPrecision(4));
}

/** The shape from the model, the numbers from the stand-in. */
export function withNumbers(
  made: Record<string, any>,
  stand: Record<string, any>,
  /** How big the model is along each axis, and the stand-in's. */ size?: {
    made: Box;
    stand?: Box;
  },
): Record<string, any> {
  const up = made.h / stand.h;
  const out = radius(made) / radius(stand);
  const p: Record<string, any> = structuredClone(stand);
  // (art: the model is the mod's own now)
  // (base, scale: a stand-in at another size is a part of its own here, its numbers already at that size)
  for (const k of [
    "id",
    "short",
    "look",
    "hidden",
    "srfR",
    "art",
    "base",
    "scale",
  ])
    delete p[k];
  for (const k of [
    "h",
    "rTop",
    "rBot",
    "top",
    "bottom",
    "nodes",
    "srf",
    "srfTarget",
    "srfY",
    "model",
    "origin",
    "versions",
    "glow",
    "sources",
    "inside",
  ])
    if (made[k] !== undefined) p[k] = made[k];
  p.srfR = made.srfR ?? +radius(made).toPrecision(4);
  p.sources = [...(made.sources ?? []), ...(stand.sources ?? [])];
  // What a part holds goes with its volume: tanks, batteries, storage. Ribs and rims make a model a little wider than its tank is, so only a real difference in width counts.
  const holds =
    stand.prop > 0 ||
    stand.mono > 0 ||
    stand.holds ||
    (stand.power?.store > 0 && !stand.power.make);
  if (holds && stand.kind !== "pod") {
    const wide = Math.abs(out - 1) < 0.1 ? 1 : out;
    const v = up * wide * wide || 1;
    const by = (o: Record<string, any> | undefined, k: string) => {
      if (typeof o?.[k] === "number") o[k] = +(o[k] * v).toPrecision(5);
    };
    for (const k of ["mass", "prop", "mono"]) by(p, k);
    by(p.power, "store");
    for (const k of Object.keys(p.holds ?? {})) by(p.holds, k);
    for (const k of Object.keys(p.carries ?? {})) by(p.carries, k);
  }
  // A surface of the model that lights up with a switch brings the switch along.
  if (made.modules?.lights && !p.modules?.lights)
    p.modules = { ...p.modules, lights: made.modules.lights };
  if (size?.stand) sizedPanel(p, size.made, size.stand);
  if (size) sizedFin(p, stand, Math.max(size.made[0], size.made[2]));
  if (stand.engine && made.engine?.nozzles)
    p.engine = { ...stand.engine, nozzles: made.engine.nozzles };
  if (made.crew) p.crew = made.crew;
  else if (stand.crew)
    p.crew = { ...stand.crew, hatch: carry(stand.crew.hatch, up, out) };
  if (made.ladder) p.ladder = made.ladder;
  else if (stand.ladder)
    p.ladder = {
      ...stand.ladder,
      base: carry(stand.ladder.base, up, out),
    };
  return p;
}

/**
 * A restyled part converted: its model, then its numbers from its stand-in. If the model comes out a different width than
 * the stand-in (its scale in KSP's own files isn't in the zip), it is made again at the scale that fits.
 */
export async function convertRestyled(
  node: Node,
  name: string,
  convert: (n: Node) => Promise<Converted>,
): Promise<Converted> {
  const mapped = await standIn(name);
  if (!mapped)
    throw new Error(
      "None of our parts stands in for it, so its numbers are missing",
    );
  let it = await convert(node);
  const scale = rescaleFor(it.part, mapped, num(node, "rescaleFactor", 1.25));
  if (scale) {
    const again: Node = {
      ...node,
      values: [
        ...node.values.filter(([k]) => k !== "rescaleFactor"),
        ["rescaleFactor", String(scale)],
      ],
    };
    it = await convert(again);
  }
  const pick = await nearest(it.part, mapped);
  const [lo, hi] = it.span;
  it.part = withNumbers(it.part, pick, {
    made: [hi.x - lo.x, hi.y - lo.y, hi.z - lo.z],
    stand:
      pick.power?.source === "sun" && pick.model
        ? await glbBox(pick.model)
        : undefined,
  });
  if (pick.srf && !pick.top && !pick.bottom && !pick.nodes)
    sideHeld(it.part, lo, hi);
  if (pick.art) it.needs.push(pick.art);
  // Its own name, where the zip said it: several of KSP's parts have the same stand-in.
  const title = val(node, "title");
  if (title && !title.endsWith(`(${name})`)) it.part.name = title;
  // (what its modules are for is the stand-in's to do)
  it.notes = it.notes.filter((n) => !n.endsWith(" does nothing here"));
  return it;
}

interface Xz {
  x: number;
  z: number;
}
/**
 * A restyled part whose stand-in only goes on a side does so too, and nothing stacks on it. KSP's files, which say where it
 * is held, aren't in the zip: it is held by its model's own origin, which is on the mount of a fin, a panel or a thruster.
 * A model that has its origin in its middle (a round tank) keeps its face half its width behind.
 */
function sideHeld(p: Record<string, any>, lo: Xz, hi: Xz) {
  p.top = false;
  p.bottom = false;
  const off = Math.hypot((lo.x + hi.x) / 2, (lo.z + hi.z) / 2);
  const half = Math.max(hi.x - lo.x, hi.z - lo.z) / 2;
  if (off < 0.15 * half) return;
  p.srfR = 0;
  p.srfY = Math.max(0, p.origin?.at?.[1] ?? 0);
}

/** KSP's category for each kind of ours. */
const KIND_CATEGORY: Record<string, string> = {
  pod: "Pods",
  tank: "FuelTank",
  mono: "FuelTank",
  engine: "Engine",
  solid: "Engine",
  rcs: "Control",
};

/** What the list says of a part made from patches. */
export interface Styled {
  title: string;
  category: string;
  mass: number;
}

const dots = (s: string) => s.replace(/_/g, ".");
const gives = (p: Patch) =>
  p.node.nodes.some((c) => /^[@%+]?(MODEL|INTERNAL)(\[|,|$)/.test(c.name));
/** What KSP's own part has that a patch may change: an inside, if it seats anybody. */
const bareStock = (
  name: string,
  stand: Record<string, any>,
  title = `${stand.name} (${name})`,
): Node => ({
  name: "PART",
  values: [
    ["name", name],
    ["title", title],
  ],
  nodes: stand.crew
    ? [{ name: "INTERNAL", values: [["name", "?"]], nodes: [] }]
    : [],
});

/**
 * Parts the zip only restyles (KSP's own, not in it) are made from the patches that give them models, if a part of ours stands in for it. raw gets those; the result says what to list.
 */
export async function restyleAll(
  patches: readonly Patch[],
  raw: { n: Node; path: string; styled?: string }[],
  /** The insides the zip has, by their names in lower case. */
  rooms: ReadonlyMap<string, Node> = new Map(),
  /** What the zip calls KSP's parts, by their names with dots (patches.ts `titlesIn`). */
  titles: ReadonlyMap<string, string> = new Map(),
): Promise<Map<string, Styled>> {
  const out = new Map<string, Styled>();
  const names = new Set(
    patches
      .filter(gives)
      .flatMap((p) => p.names.filter((n) => n && !n.includes("*"))),
  );
  const here = new Set(raw.map((r) => dots(val(r.n, "name") ?? "")));
  const newer = new Set([...names].map(dots));
  for (const name of names) {
    if (here.has(dots(name))) continue;
    if (newer.has(`${dots(name)}.v2`)) continue; // KSP keeps its older make of a part out of sight
    const stand = await standIn(name);
    if (!stand) continue; // no numbers to give it
    const n = restyled(
      patches,
      name,
      bareStock(name, stand, titles.get(dots(name))),
    );
    const room = val(
      n?.nodes.find((c) => c.name === "INTERNAL"),
      "name",
    )?.toLowerCase();
    if (
      !n ||
      (!n.nodes.some((c) => c.name === "MODEL") && !rooms.has(room ?? ""))
    )
      continue;
    const path = patches.find((p) => p.names.includes(name))?.path ?? "";
    raw.push({ n, path, styled: name });
    out.set(name, {
      title: val(n, "title")!,
      category: KIND_CATEGORY[stand.kind] ?? "Other",
      mass: stand.mass ?? 0,
    });
  }
  return out;
}
