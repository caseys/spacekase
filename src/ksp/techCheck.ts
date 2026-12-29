import { kids, num, val, type Node } from "./cfg.ts";
import { stepOf, type Want } from "./techSteps.ts";

type Part = Record<string, any>;
/** A step id in plain words: "advIonPropulsion" is "advanced ion propulsion". */
const say = (id: string) =>
  id
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/^adv /, "advanced ")
    .replace(/^exp /, "experimental ");

const names = (part: Node) =>
  kids(part, "MODULE").map((m) => val(m, "name") ?? "");
const SOLAR_OR_POWER =
  /^(ModuleDeployable(Solar)?Panel|ModuleCurvedSolarPanel|ModuleGenerator|ModulePowerSource|ModuleResourceConverter|\w*(Reactor|RTG|Fission|Fusion|Generator)\w*)$/i;
const SCIENCE = /Science|Experiment|Lab\b/i;

/** The most the engine can do, in any of its ways to run: Isp in vacuum, and whether it needs electricity. */
function engineOf(e: Part) {
  const ways = [e, ...(e.modes ?? [])];
  return {
    isp: Math.max(...ways.map((m) => num0(m.ispVac) || num0(e.ispVac))),
    electric: ways.some((m) => num0(m.watts) > 0),
  };
}
const num0 = (v: unknown) => (typeof v === "number" ? v : 0);

/** What the part lacks of what its step says, as a clause; nothing if it has it or we can't tell. */
function lacks(want: Want, cfg: Node, p: Part): string | undefined {
  const mods = names(cfg);
  if (want === "nuclear" || want === "ion" || want === "plasma") {
    const had = mods.some((m) =>
      /^ModuleEngines|^Variable(ISP|Power)Engine/i.test(m),
    );
    if (!p.engine) return had ? "no engine came through" : undefined;
    const { isp, electric } = engineOf(p.engine);
    const fine =
      want === "nuclear" ? isp >= 500 || electric : isp >= 1000 || electric;
    return fine ? undefined : "it came out as a chemical engine";
  }
  if (want === "power")
    return mods.some((m) => SOLAR_OR_POWER.test(m)) &&
      !(p.power?.make || p.engine?.makes)
      ? "it makes no power here"
      : undefined;
  if (want === "science")
    return mods.some((m) => SCIENCE.test(m)) &&
      !Object.keys(p.modules ?? {}).some((k) =>
        /^(instrument|counter|sample|lab)$|^lab\./.test(k),
      )
      ? "no science module came through"
      : undefined;
  return num(cfg, "CrewCapacity", 0) > 0 && !p.crew
    ? "it holds no crew here"
    : undefined;
}

/**
 * Reads the part's research step: sets its era, gives it a category if it has none and its kind says none, and returns warnings
 * where what we made doesn't match what the step says (one sentence each, naming the part and the step).
 */
export function techOf(cfg: Node, p: Part, title: string): string[] {
  const id = val(cfg, "TechRequired");
  const step = stepOf(id);
  if (!id || !step) return [];
  p.era = step.era;
  if (
    step.category &&
    !p.category &&
    (p.kind === undefined || p.kind === "part")
  )
    p.category = step.category;
  const gap = step.want && lacks(step.want, cfg, p);
  return gap ? [`${title} is at the step "${say(id)}", but ${gap}`] : [];
}
