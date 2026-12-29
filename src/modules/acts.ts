import type { ActValue } from "../sim/buttonRuns";
import type { PartDef } from "../vessel/catalog";
import type { PartAct } from "../vessel/craft";
import { actionsOf, looked, rangeOf } from "./index";
import { isModStep, moduleKey } from "./buttons";
import type { ModuleStates } from "./types";

/** Something a part can do on an action button. */
export interface Can {
  k: string;
  label: string;
  /** once: it can't be undone, or there is nothing to undo. */
  kind: "switch" | "slider" | "choice" | "once";
  /** A switch: what off and on are called. */ names?: [string, string];
  slider?: { min: number; max: number; step?: number; unit?: string };
  /** A choice: id and name of each. */ options?: Record<string, string>;
  /** As it stands; undefined where that isn't kept here (engines and lamps in flight: the caller knows). */
  now?: ActValue;
  /** s it takes; a slider that takes time: how much of it goes by in one (takes is 0). */ takes: number;
  rate?: number;
  /** A mod's step: its own label, which the ship keeps. */ step?: string;
  /** A step whose mod isn't here. */ missing?: boolean;
}

/** A step a mod gives the buttons (gate/auto.ts). key: "<mod>.<id>". */
export interface ModStep {
  key: string;
  /** The mod's name. */ from: string;
  label: string;
  value?: { min: number; max: number; start: number; unit?: string };
}
let modSteps = (): ModStep[] => [];
export const stepsFrom = (f: () => ModStep[]) => {
  modSteps = f;
};
export const hasStep = (k: string) => modSteps().some((s) => s.key === k);
/** The mods' steps, which any part can carry. */
const theirs = (): Can[] =>
  modSteps().map(({ key, from, label, value }) => ({
    k: key,
    label: `${from}: ${label}`,
    step: label,
    takes: 0,
    ...(value
      ? {
          kind: "slider",
          slider: { min: value.min, max: value.max, unit: value.unit },
          now: value.start,
        }
      : { kind: "once" }),
  }));
/** What a part's acts name that no mod gives now: shown, and passed over. */
export const missingSteps = (acts: PartAct[], can: Can[]): Can[] =>
  [...new Map(acts.map((a) => [a.k, a])).values()]
    .filter((a) => isModStep(a.k) && !can.some((c) => c.k === a.k))
    .map((a) => ({
      k: a.k,
      label: a.label ?? a.k,
      step: a.label,
      kind: "once",
      takes: 0,
      missing: true,
    }));

const DOORS: [string, string] = ["Closed", "Open"];
const SWITCH: [string, string] = ["Off", "On"];

/** The built-in ones. mode: the id of the mode its engine runs in. */
function own(d: PartDef, mode?: string): Can[] {
  const out: Can[] = [];
  if (d.engine?.throttleable)
    out.push({
      k: "engine",
      label: "Engine",
      kind: "switch",
      names: SWITCH,
      now: true,
      takes: 0,
    });
  const modes = d.engine?.modes;
  if (modes && modes.length > 1)
    out.push({
      k: "mode",
      label: "Engine mode",
      kind: "choice",
      options: Object.fromEntries(modes.map((m) => [m.id, m.name])),
      now: modes.find((m) => m.id === mode)?.id ?? modes[0].id,
      takes: 0,
    });
  if (d.kind === "pod" || d.kind === "light")
    out.push({
      k: "lamp",
      label: "Ship's lights",
      kind: "switch",
      names: SWITCH,
      now: true,
      takes: 0,
    });
  if (d.kind === "chute")
    out.push({ k: "chute", label: "Open parachute", kind: "once", takes: 0 });
  if (d.kind === "decoupler" || d.kind === "radial")
    out.push({ k: "stage", label: "Decouple", kind: "once", takes: 0 });
  return out;
}

/** All a part can do on a button, the built-in things first. */
export function canDo(
  d: PartDef,
  states: ModuleStates | null | undefined,
  mode?: string,
): Can[] {
  const out = own(d, mode);
  for (const [module, set] of Object.entries(d.modules ?? {})) {
    const s = states?.[module];
    if (!s) continue;
    const takes = typeof set.seconds === "number" ? set.seconds : 0;
    const found = looked<Can[]>(
      module,
      (m) =>
        Object.entries(actionsOf(m, set)).flatMap(
          ([name, a], _, all): Can[] => {
            // (one nozzle, or the lower end of a limiter, is not a thing for a button)
            if (a.alone || all.some(([, x]) => x.slider?.limit?.low === name))
              return [];
            if (a.hide?.(set, s)) return [];
            const base = { k: moduleKey(module, name), label: a.label(set, s) };
            if (a.slider) {
              const { min, max, step, unit } = rangeOf(a.slider, set);
              return [
                {
                  ...base,
                  kind: "slider",
                  slider: { min, max, step, unit },
                  now: a.slider.value(set, s),
                  rate: a.slider.rate?.(set, s),
                  takes: 0,
                },
              ];
            }
            if (a.choice) {
              const o = a.choice.options;
              return [
                {
                  ...base,
                  kind: "choice",
                  options: typeof o === "function" ? o(set, s) : o,
                  now: a.choice.value(set, s),
                  takes: 0,
                },
              ];
            }
            if (a.on)
              return [
                {
                  ...base,
                  kind: "switch",
                  names: module === "deploy" ? DOORS : SWITCH,
                  now: a.on(set, s),
                  takes,
                },
              ];
            return [{ ...base, kind: "once", takes: 0 }];
          },
        ),
      [],
    );
    out.push(...found);
  }
  out.push(...theirs());
  return out;
}

/** What a fresh row does: A is how it stands, B the other way (a slider's far end, the next of a list). */
export function firstTo(c: Can): [ActValue, ActValue] | undefined {
  if (c.now === undefined || c.kind === "once") return undefined;
  if (c.kind === "switch") return [c.now, !c.now];
  if (c.kind === "slider") {
    const { min, max } = c.slider!;
    return [c.now, c.now === max ? min : max];
  }
  const ids = Object.keys(c.options!);
  return [c.now, ids[(ids.indexOf(c.now as string) + 1) % ids.length] ?? c.now];
}
export const sameValue = (a: ActValue | undefined, b: ActValue | undefined) =>
  typeof a === "number" && typeof b === "number"
    ? Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b))
    : a === b;
