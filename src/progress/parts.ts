import { docks } from "../vessel/pointSize";
import { isTuning } from "../modules/tuning";
import { REGISTRY } from "../plugins/modRegistry";
import {
  PLAIN,
  categoryOf,
  isProbe,
  partDef,
  type PartDef,
} from "../vessel/catalog";
import { readPart } from "../vessel/partFile";
import {
  carriedOf,
  compile,
  missingParts,
  type Compiled,
  type Craft,
} from "../vessel/craft";
import { fuelIn, type Aboard } from "../sim/massItems";
import { monoIn } from "../config";
import { fullKg, lockerOf } from "../vessel/inventory";
import {
  billWith,
  fuelPrice,
  partPrice,
  ruled,
  widthStep,
  wingStep,
  type Bill,
  type PartRule,
} from "./bill";
import { STEPS, type StepId } from "./steps";
import { SIZED } from "../vessel/jointWidths";
import { isPlanId } from "../vessel/shapedWing";
import { FILL } from "../vessel/versions";
import { PROPELLANTS, engineFuel } from "../vessel/propellants";

/**
 * What a part costs and which steps open it, by rule, from what it is and what it can do: parts from mods and
 * converted ones get theirs the same way, and no list has to be kept.
 */
/** How wide a part is that stands in the stack, m (0: it goes on the side of something). */
export const widthOf = (d: PartDef) =>
  d.top || d.bottom ? 2 * Math.max(d.rTop, d.rBot) : 0;

/** A cabin, a hold or a tank for a plane: nothing that would do in space. */
const inPlane = (d: PartDef) =>
  d.shape === "flightdeck" ||
  (categoryOf(d) === "Aircraft" &&
    (!!d.crew || !!d.holds || d.kind === "tank"));
/** An engine for the smallest planes, N at most: given with them. */
const LIGHT = 2000;
/** Every step that has to be learned before this part can fly. */
function needs(d: PartDef): StepId[] {
  const s = new Set<StepId>();
  const cat = categoryOf(d);
  const wide = widthOf(d);
  const e = d.engine;
  const plane = !!e?.air || !!d.intake || !!d.crew?.sit;
  const body = inPlane(d);
  if (body) s.add("props");
  const cap = d.kind === "nose" && wide > 0.6 && wide <= 1.2; // the glider's, so given with it
  if (cap) s.add("glider");
  if (!plane && !body && !cap && !d.survival) {
    s.add(
      widthStep(d.kind === "adapter" ? 2 * Math.min(d.rTop, d.rBot) : wide),
    ); // (an adapter comes with its narrow end)
  }
  if (d.intake && !e) s.add("jets");
  if (e?.air) {
    s.add(
      d.shape !== "propeller"
        ? "jets"
        : e.thrustVac <= LIGHT && e.air.fuel !== false
          ? "glider"
          : "props",
    );
  } else if (e && PROPELLANTS[engineFuel(e) ?? ""]?.flow === "ship") {
    s.add("thrusters"); // (burning what thrusters do, or xenon)
  } else if (e) {
    s.add(
      e.exhaust === "solid"
        ? "solid"
        : e.exhaust === "hydrolox"
          ? "hydrogen"
          : e.exhaust === "hypergolic"
            ? "storable"
            : "kerosene",
    );
  }
  if (d.kind === "solid" && wide === 0 && d.prop > 500) s.add("w24"); // the big ones that stand beside a rocket
  if (d.kind === "tank" && !body && !d.holds?.xenon) {
    if (/hydrolox|hydrogen/i.test(d.name)) s.add("hydrogen");
    else if (/storable/i.test(d.name)) s.add("storable");
    else s.add("kerosene");
  }
  if (d.kind === "shield") s.add("heat");
  if (d.kind === "rcs" || d.kind === "mono" || d.holds?.xenon)
    s.add("thrusters");
  if (docks(d)) s.add("docking");
  if (d.kind === "radial" && d.mass > 100) s.add("w12"); // (the small one holds a small motor)
  if (d.alien && Object.hasOwn(STEPS, d.alien)) s.add(d.alien as StepId);
  // The life raft is ordinary safety gear, though it works as the pod does: it comes with no step of its own.
  const raft = d.shape === "raftpack" || d.shape === "raft";
  if (!raft && (d.inflates || d.survival)) {
    const own = "chrysalis" as string as StepId; // its own step where there is one, not a cabin's
    s.add(Object.hasOwn(STEPS, own) ? own : "cabins");
  } else if (!raft && d.crew && !body) {
    s.add(
      d.crew.seats > 1 || d.unfolds
        ? "cabins"
        : d.shape === "cockpit"
          ? "glider"
          : d.shape === "canopy"
            ? "jets"
            : d.kind === "pod"
              ? "capsule"
              : "rovers",
    );
  }
  if (d.power?.source === "sun") s.add("solar");
  if (d.power?.source === "nuclear" || e?.nuclear) s.add("cabins");
  if (d.power?.source === "fuel") s.add("capsule");
  if (cat === "Wings" || (d.tire && !d.tire.motor)) {
    s.add(wingStep(d.mass, d.fin?.sweep, d.tire ? 30 : undefined));
  } else if (cat === "Wheels" || cat === "Rover") s.add("rovers");
  if (cat === "Station") s.add("cabins");
  if (cat === "Mining" || d.holds?.ore) s.add("mining");
  if (cat === "Communications") s.add("antenna");
  const reads = d.modules?.instrument?.reads as string | undefined;
  if (reads)
    s.add(
      /gravity|field/.test(reads)
        ? "survey"
        : reads.includes("quakes")
          ? "rovers"
          : "antenna",
    );
  else if (d.modules?.samples)
    s.add("cabins"); // with the labs it feeds
  else if (cat === "Science" && !d.modules?.sample) s.add("counter"); // (the bottle and the scoop are given to everybody)
  if (d.wheel && !d.crew && !isProbe(d))
    s.add(d.shape === "gyro" ? "docking" : "thrusters");
  return [...s];
}

/** Credits a kN, their weight included, for the finest engines there are: hydrogen that burns well at the ground too. One of them takes a ship to orbit in a single stage, and by its weight alone that would be the cheap way up. */
const FINEST = 18;
/** What an engine costs beside its weight. */
function enginePrice({ engine: e, mass }: PartDef): number {
  const kN = (e?.thrustVac ?? 0) / 1000;
  const usual = 30 * kN ** 0.8;
  if (e?.exhaust === "solid") return usual / 4;
  if (e?.exhaust !== "hydrolox") return usual;
  const fine = !e.nuclear && e.ispSL > 300;
  return Math.max(1.5 * usual, fine ? FINEST * kN - mass : 0);
}
/** Credits a kg of heat shield costs. A recovery takes that off for each kg of ablator used: the face is made new (world/earning.ts). */
export const SHIELD_KG = 2;
/** Credits for one of these, full. */
function price(d: PartDef): number {
  // What everybody starts with costs nothing, and is worth nothing at recovery or sale; so is what mods keep unlisted.
  if (d.thing === "unlisted" || d.id.startsWith("own.")) return 0;
  // A part converted from a KSP pack says KSP's price in our credits (ksp/convert.ts FUNDS). KSP pays for how advanced a part
  // is, we for what it weighs and does: so its price holds only between half and three times ours, and none undercuts our own.
  if (d.price !== undefined && d.plugin?.startsWith("ksp-")) {
    const ours = price({ ...d, price: undefined });
    return partPrice(Math.min(3 * ours, Math.max(ours / 2, d.price)));
  }
  if (d.price !== undefined) return Math.round(d.price);
  return partPrice(
    d.mass *
      (d.kind === "shield"
        ? SHIELD_KG
        : d.kind === "tank" || d.kind === "solid"
          ? 0.6
          : 1),
    fuelPrice(d.prop, monoIn(d)) +
      enginePrice(d) +
      (d.engine?.nuclear?.shine ?? 0) * 4 + // the reactor
      (d.shape === "raftpack" || d.shape === "raft"
        ? 0
        : d.survival || d.inflates
          ? 8000
          : d.crew && !d.crew.sit
            ? (inPlane(d) ? 200 : 1500) * d.crew.seats
            : 0) +
      (isProbe(d) ? 250 : 0) +
      Math.sqrt(d.power?.make ?? 0) * 12 +
      (d.inflates || d.survival
        ? 0
        : Object.keys(d.modules ?? {}).filter((m) => !isTuning(m)).length * 40),
  );
}
/** What the versions of a part weigh (PartRule.as): a joint's widths go by a rule of their own (bill.ts). */
function weights(d: PartDef, prop: number) {
  const as: NonNullable<PartRule["as"]> = {};
  if (SIZED.test(d.id)) return as;
  const key = d.prop > 0 ? "prop" : "mono";
  for (const [c, { options }] of Object.entries(d.versions ?? {})) {
    if (c === FILL) continue;
    for (const [o, { set, add }] of Object.entries(options)) {
      const by = (k: string, own: number) =>
        (set?.[k] ?? own) + (add?.[k] ?? 0) - own;
      let metal = by("mass", d.mass);
      let share = 1;
      if (prop > 0) share += by(key, prop) / prop;
      else metal += by("prop", 0) + by("mono", 0);
      if (metal || share !== 1)
        as[`${c}=${o}`] = [+metal.toFixed(1), +share.toFixed(5)];
    }
  }
  return as;
}
function ruleOf(d: PartDef): PartRule {
  const all = price(d);
  const fuel = Math.min(all, fuelPrice(d.prop, monoIn(d)));
  const prop = d.prop || d.mono || 0;
  const as = weights(d, prop);
  return {
    price: all,
    steps: needs(d),
    wide: widthOf(d),
    mass: fullKg(d),
    ...(fuel > 0 && { fuel }),
    ...(prop > 0 && { prop }),
    ...(Object.keys(as).length && { as }),
    ...(d.fin?.area && { area: d.fin.area }),
  };
}
/**
 * Every part that everybody has: the game's own and those of the mods in the registry, read from their files. Whether a mod
 * is on or off here, or changes other parts, makes no difference, so that it is the same for every player and for the server.
 */
const files = import.meta.glob<any>("/plugins/*/parts/*.json", {
  eager: true,
  import: "default",
});
const modParts = () =>
  Object.entries(files).flatMap(([path, raw]): PartDef[] => {
    const [, , plugin, , file] = path.split("/");
    if (!REGISTRY.has(plugin)) return [];
    // What only a mod's own code can read is left out.
    const modules =
      raw?.modules &&
      Object.fromEntries(
        Object.entries(raw.modules).filter(([k]) => !k.includes(".")),
      );
    try {
      return [
        readPart(
          { ...raw, modules, glow: undefined },
          `${plugin}.${file.replace(/\.[^.]+$/, "")}`,
          plugin,
        ),
      ];
    } catch (e) {
      console.error(`${path}: ${(e as Error).message}. It has no price.`);
      return [];
    }
  });
let rules: Map<string, PartRule> | null = null;
export const ruleTable = () =>
  (rules ??= new Map(
    [...PLAIN, ...modParts()]
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((d) => [d.id, ruleOf(d)]),
  ));
/** Of one part, in its version and size, as the bill has it. (What the bill has no rule for, as one of a mod of one's own, goes by its own file, for something to show.) */
const ruleFor = (d: PartDef) => {
  const of = (id: string) => ruleTable().get(id);
  return ruled(of, d.id) ?? of(d.base ?? d.id) ?? ruleOf(d);
};
/** The mods' factor on what a part costs (src/gate/page.ts says it). What a recovery pays does not go by it. */
let factor = (_id: string) => 1;
export const pricesFrom = (f: typeof factor) => void (factor = f);
// (a shaped wing's: that of ours it is like, which the mods know)
const cost = (id: string, price: number) =>
  Math.round(price * factor(isPlanId(id) ? (partDef(id).base ?? id) : id));
export const priceOf = (d: PartDef) => cost(d.base ?? d.id, ruleFor(d).price);
export const stepsOf = (d: PartDef) => ruleFor(d).steps;
/** What a design costs and needs. */
export const billOf = (
  c: Pick<Craft, "parts">,
  paying?: Parameters<typeof billWith>[2],
): Bill =>
  billWith(
    (id) => ruleTable().get(id),
    c.parts.map((p) => (p.inv && !lockerOf(p.part) ? { part: p.part } : p)), // what is in a part with no locker isn't kept
    paying,
  );
/** The bill as it is paid, at the mods' prices, and the ship's weight as the builder says it: with what holds it together, which the table knows nothing of. */
export function billToPay(c: Craft): Bill {
  const bill = billOf(c, cost);
  if (!c.parts.length || missingParts(c).length) return bill;
  const made = compile(c);
  const sum = (kg: number[]) => kg.reduce((a, b) => a + b, 0);
  return {
    ...bill,
    mass:
      sum(made.segments.map((s) => s.dry)) +
      sum(made.pools.map((p) => p.cap)) +
      sum(Object.values(carriedOf(made))),
  };
}
/**
 * Credits for the propellant and monopropellant that the parts still there were paid for full of and no longer hold: used, or
 * handed to another ship. Whatever pays for a ship that comes home takes this off (world/earning.ts).
 */
export function fuelGone(
  c: Compiled,
  s: Aboard,
  on: (part: number) => boolean,
): number {
  let gone = 0;
  for (const { part, prop, mono } of fuelIn(c, s, on)) {
    const d = partDef(c.parts[part].def);
    const full = fuelPrice(d.prop, monoIn(d));
    const paid = ruled((id) => ruleTable().get(id), d.id)?.fuel ?? 0;
    // (by its share: a version that holds something else cost what the part does)
    if (full > 0)
      gone += paid * (1 - Math.min(1, fuelPrice(prop, mono) / full));
  }
  return gone;
}
