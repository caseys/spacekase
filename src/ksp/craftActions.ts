import type { PartAct } from "../vessel/craft";
import { switches, type PartDef } from "../vessel/catalog";
import { NEXT_MODE, moduleKey } from "../modules/buttons";
import { kids, val, type Node } from "./cfg";

/**
 * The action groups of a KSP .craft part (Custom01 to Custom10) as our action buttons 1 to 10. A part's MODULE blocks hold an
 * ACTIONS node with one node per action (`ToggleAction { actionGroup = Custom01, Custom02 }`). An action comes over where the part
 * that took the place of KSP's has the same thing to press (src/modules/buttons.ts: a button flips a switch), else it is left out.
 * The built-in groups (Stage, Gear, Light, RCS, SAS, Brakes, Abort) are the game's own keys, and are not counted.
 */
const MOST_MODULES = 60;
const MOST_ACTIONS = 200;
const MOST_ACTS = 40; // as many as a ship file lets a part have (shipFile.ts)

/** What only switches off, or folds away: ours is the same button as switches it on. */
const OFF = /^(ActionRetract|Retract\w*|Off|Shutdown|Deactivate)(Action)?$/;
/** A joint's toggle: its key and what A and B are come with the part (robotics.ts). */
const JOINT = "joint";
const BACK = "joint back";
/** KSP modules that open, fold or deploy something. */
const OPENS =
  /^(ModuleDeployable\w*|ModuleAnimateGeneric|ModuleAnimationGroup|ModuleCargoBay|ModuleWheelDeployment|ModuleAnimateHeat)$/;
/** What an action of a KSP module is on our part: the act's key, or null when the part has nothing that does the same. */
function ours(
  module: string,
  action: string,
  d: PartDef,
  key?: string,
): string | null {
  if (module.startsWith("ModuleRobotic"))
    return /^(Toggle(Hinge|Servo|Piston)|Maximum\w+)Action$/.test(action)
      ? JOINT
      : /^Minimum\w+Action$/.test(action)
        ? BACK
        : null;
  const has = (m: string) => !!d.modules?.[m];
  // Ours flips: so what only switches on or only off in KSP is the same to it.
  const toggle =
    OFF.test(action) ||
    /^(Toggle\w*|ActionToggle|On|Activate|Extend\w*|ActionExtend)(Action)?$/.test(
      action,
    );
  if (action === "ModeAction")
    return (d.engine?.modes?.length ?? 0) > 1 ? "mode" : null;
  if (/^(ModuleEngines|MultiModeEngine)/.test(module))
    return toggle && d.engine && d.engine.throttleable !== false
      ? "engine"
      : null;
  // What opens or folds is a module of ours made from one of the part's (deploy, move1..): a craft names it by its place among the part's modules.
  const owners = Object.entries(d.modules ?? {}).filter(
    ([k, v]) => /^(deploy|move\d+|loop\d+)$/.test(k) && v.from,
  );
  if (owners.length && OPENS.test(module)) {
    const mine = owners.find(([, v]) => v.from === key)?.[0];
    return toggle && mine ? moduleKey(mine, "toggle") : null;
  }
  switch (module) {
    case "ModuleLight":
    case "ModuleColorChanger":
    case "ModuleStockLight":
      return toggle
        ? has("lights")
          ? moduleKey("lights", "toggle")
          : d.kind === "light" || d.kind === "pod"
            ? "lamp"
            : null
        : null;
    case "ModuleDeployableSolarPanel":
    case "ModuleDeployableAntenna":
    case "ModuleDeployableRadiator":
    case "ModuleDeployablePart":
      return toggle && has("deploy") ? moduleKey("deploy", "toggle") : null;
    case "ModuleAnimateGeneric":
    case "ModuleAnimationGroup":
    case "ModuleCargoBay":
    case "ModuleWheelDeployment":
    case "ModuleAnimateHeat":
      return toggle && has("deploy") ? moduleKey("deploy", "toggle") : null;
    case "ModuleActiveRadiator":
      return toggle && has("radiator") ? moduleKey("radiator", "toggle") : null;
    case "ModuleResourceConverter":
    case "ModuleResourceHarvester":
    case "ModuleAsteroidDrill":
      return toggle &&
        has("converter") &&
        d.modules!.converter.recipes?.length === 1 &&
        !d.modules!.converter.always
        ? moduleKey("converter", "run")
        : null;
    case "ModuleControlSurface":
      return toggle && has("flap")
        ? moduleKey("flap", "out")
        : toggle && has("airbrake")
          ? moduleKey("airbrake", "out")
          : null;
    case "ModuleAeroSurface":
      return toggle && has("airbrake") ? moduleKey("airbrake", "out") : null;
    case "ModuleReactionWheel":
      return toggle && has("gyro") ? moduleKey("gyro", "on") : null;
    case "ModuleRCS":
    case "ModuleRCSFX":
      return toggle && has("thrusters") ? moduleKey("thrusters", "on") : null;
    case "ModuleWheelMotor":
    case "ModuleWheelMotorSteering":
      return toggle && has("tires") ? moduleKey("tires", "motor") : null;
    case "ModuleWheelSteering":
      return toggle && has("tires") ? moduleKey("tires", "steer") : null;
    case "ModuleParachute":
      return action === "DeployAction" && d.kind === "chute" ? "chute" : null;
    case "ModuleDecouple":
    case "ModuleAnchoredDecoupler":
      return action === "DecoupleAction" &&
        (d.kind === "decoupler" || d.kind === "radial")
        ? "stage"
        : null;
    case "ModuleScienceExperiment":
      return action === "DeployAction" && has("sample")
        ? moduleKey("sample", "open")
        : null;
    default:
      return null;
  }
}

/** The custom buttons (1..10) an actionGroup value lists. */
const buttonsOf = (v: string | undefined) =>
  (v ?? "")
    .split(",")
    .slice(0, 12)
    .flatMap((g) => {
      const m = /^Custom(\d{1,2})$/i.exec(g.trim());
      return m && +m[1] >= 1 && +m[1] <= 10 ? [+m[1]] : [];
    })
    .sort((a, b) => a - b);

export interface PartActs {
  acts: PartAct[];
  /** How many different things the part has in the custom groups. */
  total: number;
}

/** The actions on the custom groups of one PART block; d: the part of ours that stands in for it (none: nothing comes over). */
export function craftActs(
  block: Node,
  d: PartDef | undefined,
  joint?: Pick<PartAct, "k" | "to">,
): PartActs {
  const out: PartActs = { acts: [], total: 0 };
  const taken = new Map<string, number>();
  const all = kids(block, "MODULE").slice(0, MOST_MODULES);
  for (const m of all) {
    const module = (val(m, "name") ?? "").trim().slice(0, 80);
    const key = `${module}#${all.slice(0, all.indexOf(m)).filter((x) => (val(x, "name") ?? "").trim() === module).length}`;
    for (const a of kids(m, "ACTIONS")
      .slice(0, 1)
      .flatMap((x) => x.nodes.slice(0, MOST_ACTIONS))) {
      const buttons = buttonsOf(val(a, "actionGroup"));
      if (!buttons.length) continue;
      const said = d && module ? ours(module, a.name.trim(), d, key) : null;
      const moves = said === JOINT || said === BACK;
      const k = moves ? (joint?.k ?? null) : said;
      // It sits on one button: the first it is given. On another one it is lost, and counted.
      if (k !== null && taken.get(k) === buttons[0]) continue;
      out.total++;
      if (k === null || taken.has(k) || out.acts.length >= MOST_ACTS) continue;
      taken.set(k, buttons[0]);
      out.acts.push({
        b: buttons[0],
        k,
        ...(moves
          ? { to: said === BACK ? [joint!.to![1], joint!.to![0]] : joint!.to }
          : {}),
        ...(k === "mode" ? { v: NEXT_MODE } : {}),
      });
    }
  }
  return out;
}

/** What to tell the player about the buttons (nothing when the file had none). parts: the ship's own parts, which hold what came over. */
export function actsLine(
  all: PartActs[],
  parts: { act?: unknown[] }[],
): string[] {
  const kept = parts.reduce((n, p) => n + (p.act?.length ?? 0), 0);
  const total = all.reduce((n, a) => n + a.total, 0);
  if (!total) return [];
  return kept < total ? [`Action buttons: ${kept} of ${total} came over`] : [];
}

/** How far its engine is set back. */
export const limitOf = (b: Node) => {
  const m = kids(b, "MODULE").find((x) =>
    (val(x, "name") ?? "").startsWith("ModuleEngines"),
  );
  const t = +(val(m, "thrustPercentage") ?? 100);
  return t >= 0 && t < 99.5 ? { limit: Math.round(t) / 100 } : {};
};
/** The mode an engine with two is set to, by number, if it doesn't change by itself: KSP's first is ours. */
export const modeSet = (b: Node, d: PartDef): { mode?: string } => {
  const m = kids(b, "MODULE").find((x) => val(x, "name") === "MultiModeEngine");
  const no = (k: string) => /^false$/i.test(val(m, k) ?? "");
  const at = no("runningPrimary") ? 1 : 0;
  const own = switches(d.engine);
  if (!m || (own ? !no("autoSwitch") : !at)) return {};
  const id = d.engine?.modes?.[at]?.id;
  return id ? { mode: id } : {};
};
