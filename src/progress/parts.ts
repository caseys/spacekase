import { docks } from "../vessel/pointSize";
import { isTuning } from "../modules/tuning";
import { RCS_POD } from "../config";
import { REGISTRY } from "../plugins/modRegistry";
import { PLAIN, categoryOf, isProbe, type PartDef } from "../vessel/catalog";
import { readPart } from "../vessel/partFile";
import type { Craft } from "../vessel/craft";
import { lockerOf } from "../vessel/inventory";
import {
  billWith,
  sizedRule,
  widthStep,
  type Bill,
  type PartRule,
} from "./bill";
import { STEPS, type StepId } from "./steps";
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
  if (d.kind === "radial") s.add("w12");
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
    s.add(
      (d.fin?.sweep ?? 0) >= 1.6
        ? "jets"
        : d.mass > (d.tire ? 30 : 60) || (d.fin?.sweep ?? 0) > 1
          ? "props"
          : "glider",
    ); // swept; heavy; light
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

const round = (x: number) => {
  const n = x < 100 ? 5 : x < 1000 ? 10 : x < 10_000 ? 50 : 500;
  return Math.max(5, Math.round(x / n) * n);
};
/** Credits for one of these, full. */
function price(d: PartDef): number {
  // What everybody starts with costs nothing, and is worth nothing at recovery or sale; so is what mods keep unlisted.
  if (d.thing === "unlisted" || d.id.startsWith("own.")) return 0;
  const kN = (d.engine?.thrustVac ?? 0) / 1000;
  const solid = d.engine?.exhaust === "solid";
  return round(
    d.mass *
      (d.kind === "shield"
        ? 2
        : d.kind === "tank" || d.kind === "solid"
          ? 0.6
          : 1) +
      d.prop * 0.04 +
      (d.mono ?? 0) +
      30 *
        kN ** 0.8 *
        (solid ? 0.25 : d.engine?.exhaust === "hydrolox" ? 1.5 : 1) +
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
/** kg as it is launched: full. */
const massOf = (d: PartDef) =>
  d.mass +
  d.prop +
  (d.mono ?? 0) +
  (RCS_POD[d.id]?.prop ?? 0) +
  Object.values(d.carries ?? {}).reduce((n, x) => n + x, 0);
const ruleOf = (d: PartDef): PartRule => ({
  price: price(d),
  steps: needs(d),
  wide: widthOf(d),
  mass: massOf(d),
});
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
/** Of one part, whatever version of it (a joint: in its size). (One of a mod of one's own goes by its own file, for something to show.) */
const ruleFor = (d: PartDef) => {
  const r = ruleTable().get(d.base ?? d.id);
  return r ? sizedRule(r, d.id) : ruleOf(d);
};
/** The mods' factor on what a part costs (src/gate/page.ts says it). What a recovery pays does not go by it. */
let factor = (_id: string) => 1;
export const pricesFrom = (f: typeof factor) => void (factor = f);
const cost = (id: string, price: number) => Math.round(price * factor(id));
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
/** The bill as it is paid, at the mods' prices. */
export const billToPay = (c: Pick<Craft, "parts">) => billOf(c, cost);
