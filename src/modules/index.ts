import type { Bind, MenuRow } from "../ui/partMenu";
import { askMod } from "../gate/modules";
import { fromRows, onChange, runMotions, runPoses } from "./steady";
import type { PartAct } from "../vessel/craft";
import { moduleKey, splitKey } from "./buttons";
import type { PartDef } from "../vessel/catalog";
import { autoOpen } from "./autoOpen";
import { behave } from "./behave";
import { deploy } from "./deploy";
import { MOVE_MODULES } from "./moves";
import { hinge, piston, swivel, turntable } from "./joints";
import { trim } from "./trim";
import { converter, radiator } from "./works";
import { contain } from "./contain";
import { lights } from "./lights";
import { warp } from "./warp";
import { beam } from "./beam";
import { level } from "./level";
import { camera } from "./camera";
import { load } from "./load";
import { counter } from "./counter";
import { sample } from "./sample";
import { instrument } from "./instrument";
import { lab, samples } from "./lab";
import { TUNING } from "./tuning";
import type { Work } from "../vessel/resources";
import type {
  Env,
  ModuleAction,
  ModuleEvents,
  ModuleStates,
  PartModule,
  Push,
} from "./types";

/** Every part module by name: the game's, and plugins' as <plugin>.<name>. */
const MODULES = new Map<string, { def: PartModule; plugin: string | null }>([
  ["deploy", { def: deploy, plugin: null }],
  ["hinge", { def: hinge, plugin: null }],
  ["turntable", { def: turntable, plugin: null }],
  ["piston", { def: piston, plugin: null }],
  ["swivel", { def: swivel, plugin: null }],
  ["trim", { def: trim, plugin: null }],
  ["autoOpen", { def: autoOpen, plugin: null }],
  ["converter", { def: converter, plugin: null }],
  ["radiator", { def: radiator, plugin: null }],
  ["contain", { def: contain, plugin: null }],
  ["lights", { def: lights, plugin: null }],
  ["warp", { def: warp, plugin: null }],
  ["beam", { def: beam, plugin: null }],
  ["level", { def: level, plugin: null }],
  ["camera", { def: camera, plugin: null }],
  ["load", { def: load, plugin: null }],
  ["counter", { def: counter, plugin: null }],
  ["sample", { def: sample, plugin: null }],
  ["instrument", { def: instrument, plugin: null }],
  ["samples", { def: samples, plugin: null }],
  ["lab", { def: lab, plugin: null }],
  ["behave", { def: behave, plugin: null }],
  ...Object.entries(MOVE_MODULES).map(
    ([name, def]) => [name, { def, plugin: null }] as const,
  ),
  ...Object.entries(TUNING).map(
    ([name, def]) => [name, { def, plugin: null }] as const,
  ),
]);
export const addModule = (plugin: string, name: string, def: PartModule) => {
  MODULES.set(`${plugin}.${name}`, { def, plugin });
};

/** Where a plugin module's failures go: the hooks of this thread, which switch the plugin off. */
interface Guard {
  isOff(plugin: string): boolean;
  fail(plugin: string, where: string, err: unknown): void;
}
let guard: Guard | null = null;
export const setModuleGuard = (g: Guard) => {
  guard = g;
};

/** What the player can do with a module, on a part with these settings. */
export const actionsOf = (
  m: PartModule,
  d: any,
): Record<string, ModuleAction<any, any>> =>
  m.actionsOf?.(d) ?? m.actions ?? {};

/** Run part of a module. A plugin's that throws (or is off) gives `otherwise`; the game's own errors are the game's. */
function run<T>(name: string, fn: (m: PartModule) => T, otherwise: T): T {
  const m = MODULES.get(name);
  if (!m) return otherwise;
  if (m.plugin === null) return fn(m.def);
  if (guard?.isOff(m.plugin)) return otherwise;
  try {
    return fn(m.def);
  } catch (e) {
    if (guard) guard.fail(m.plugin, `module ${name}`, e);
    else console.error(`Module ${name} failed`, e);
    return otherwise;
  }
}

/** The same, for acts.ts. */
export const looked: <T>(
  name: string,
  fn: (m: PartModule) => T,
  otherwise: T,
) => T = run;

/** A part file's "modules", checked and with the defaults filled in. Problems are added to `bad`. */
export function readModules(raw: unknown, bad: string[]): PartDef["modules"] {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    bad.push('"modules" must be an object');
    return undefined;
  }
  const out: NonNullable<PartDef["modules"]> = {};
  for (const [name, given] of Object.entries(raw)) {
    const m = MODULES.get(name);
    if (!m) {
      bad.push(
        `there is no module "${name}" (there are: ${[...MODULES.keys()].join(", ")})`,
      );
      continue;
    }
    const d: Record<string, unknown> = { ...m.def.settings };
    const n = bad.length;
    for (const [k, v] of Object.entries(given ?? {})) {
      if (!Object.hasOwn(d, k))
        bad.push(
          `${name} has no setting "${k}" (it has: ${Object.keys(d).join(", ")})`,
        );
      else if (typeof v !== typeof d[k])
        bad.push(`${name}.${k} must be a ${typeof d[k]}`);
      else d[k] = v;
    }
    if (bad.length > n) continue;
    const wrong = run(name, (x) => x.check?.(d), undefined);
    if (wrong) bad.push(`${name}: ${wrong}`);
    else out[name] = d;
  }
  return out;
}

/** States for a part: as saved, or new. Saved values of a kind the module doesn't keep are dropped. State of a module that isn't running here (mod off or failed, or not in this part's def) passes through untouched. */
export function moduleStates(
  d: PartDef,
  saved?: ModuleStates,
): ModuleStates | null {
  if (!d.modules) return null; // (callers take a state to mean the part has modules)
  const out: ModuleStates = {};
  for (const [name, set] of Object.entries(d.modules)) {
    const s: Record<string, any> | null = run(
      name,
      (m) => ({ ...m.state(set) }),
      null,
    );
    if (!s) {
      if (saved?.[name]) out[name] = structuredClone(saved[name]);
      continue;
    }
    for (const [k, v] of Object.entries(saved?.[name] ?? {}))
      if (typeof v === typeof s[k]) s[k] = structuredClone(v);
    out[name] = s;
  }
  for (const name in saved)
    if (!Object.hasOwn(out, name)) out[name] = structuredClone(saved[name]);
  return out;
}
/** env: asked for only if a module has a tick. */
export function tickModules(
  d: PartDef,
  states: ModuleStates,
  dt: number,
  env: () => Env,
) {
  for (const name in d.modules)
    run(
      name,
      (m) => {
        if (m.steady?.motions) runMotions(m.steady.motions, states[name], dt);
        m.tick?.(d.modules![name], states[name], dt, env());
      },
      undefined,
    );
}
/** Something happened to the ship: the part's modules that listen are told. env: asked for only if one does. */
export function moduleEvent(
  d: PartDef,
  states: ModuleStates,
  e: ModuleEvents[keyof ModuleEvents],
  env: () => Env,
) {
  for (const name in d.modules) {
    run(
      name,
      (m) => {
        const on = m.on as
          Record<string, ((...a: any[]) => void) | undefined> | undefined;
        if (on && Object.hasOwn(on, e.type)) {
          on[e.type]!(
            d.modules![name],
            states[name],
            env(),
            Object.freeze({ ...e }),
          );
        }
        m.heard?.(d.modules![name], states[name], env(), e);
      },
      undefined,
    );
  }
}
/** Does this event reach modules? (Checkpoints, sounds and plugins' own messages don't.) */
export const isModuleEvent = (type: string) =>
  type !== "plugin" &&
  type !== "pluginError" &&
  type !== "checkpoint" &&
  type !== "partSound" &&
  type !== "acted" &&
  type !== "autoStep";
export const hasWork = (d: PartDef) =>
  Object.entries(d.modules ?? {}).some(([n, set]) => {
    const m = MODULES.get(n)?.def;
    return !!(m?.work ?? m?.steady?.work) && m?.works?.(set) !== false;
  });
/** One module's `work`: its code, or its table, or the mod's answer; asked again only when what it reads has changed. */
function workOf(
  name: string,
  m: PartModule,
  d: any,
  s: any,
  env: Env,
): Work | string | null {
  const w = m.steady?.work;
  if (!w) return m.work?.(d, s, env) ?? null;
  // The mod's answer comes later, so the gate keeps it and notices the change itself (src/gate/modules.ts).
  if (!m.work && !w.rows) return askMod(name, d, s, env, w.reads);
  return onChange(w.reads, s, env, () =>
    m.work ? (m.work(d, s, env) ?? null) : fromRows(w.rows!, s, env),
  );
}
/** What a part's modules want to do with resources, by module. */
export function moduleWork(
  d: PartDef,
  states: ModuleStates,
  env: Env,
): [string, Work | string][] {
  return Object.entries(d.modules ?? {}).flatMap(
    ([name, set]): [string, Work | string][] => {
      const w = run(
        name,
        (m) => {
          const x = workOf(name, m, set, states[name], env);
          if (
            x &&
            typeof x === "object" &&
            ![x.power, x.heat ?? 0, ...Object.values(x.rates)].every(
              Number.isFinite,
            )
          ) {
            throw new Error("work gave something that isn't a number");
          }
          return x;
        },
        null,
      );
      return w === null ? [] : [[name, w]];
    },
  );
}
/** Does a module of this part push (`push`)? */
export const hasPush = (d: PartDef) =>
  Object.entries(d.modules ?? {}).some(([n, set]) => {
    const m = MODULES.get(n)?.def;
    return !!m?.push && m.pushes?.(set) !== false;
  });
/** The most a module may push with, by each kg of its part: N (about what the strongest engines give), m of lever for its torque and of how far from the centre it acts, m² of drag. */
const MOST = { N: 1000, arm: 10, drag: 10, carry: 1e9 };
const fine = (v: unknown): v is [number, number, number] =>
  Array.isArray(v) && v.length === 3 && v.every(Number.isFinite);
const cut = (v: [number, number, number], most: number) => {
  const l = Math.hypot(...v);
  return l > most ? (v.map((x) => (x * most) / l) as typeof v) : v;
};
/** A push as it may be: cut down to what a part of `kg` allows; null if a value isn't a finite number or a field isn't its kind. */
function checkedPush(p: Push, kg: number): Push | null {
  if (typeof p !== "object") return null;
  const m = Math.max(1, kg);
  const out: Push = {};
  for (const k of ["force", "at", "torque"] as const) {
    if (p[k] === undefined) continue;
    if (!fine(p[k])) return null;
    out[k] = cut(
      p[k],
      k === "force"
        ? MOST.N * m
        : k === "at"
          ? MOST.arm
          : MOST.N * m * MOST.arm,
    );
  }
  if (p.carry !== undefined) {
    if (!fine(p.carry)) return null;
    out.carry = cut(p.carry, MOST.carry);
  }
  if (p.drag !== undefined) {
    const { area, cd } = p.drag ?? {};
    if (![area, cd].every(Number.isFinite)) return null;
    out.drag = {
      area: Math.min(Math.max(0, area), MOST.drag * m),
      cd: Math.min(Math.max(0, cd), 2),
    };
  }
  return out;
}
/** What a part's modules push with now, checked. wrong: a module gave something that isn't a number, with its plugin ("" the game's); that push is dropped. */
export function modulePushes(
  d: PartDef,
  states: ModuleStates,
  env: () => Env,
  wrong: (plugin: string) => void,
): Push[] {
  const out: Push[] = [];
  for (const name in d.modules) {
    const m = MODULES.get(name);
    if (!m?.def.push || !states[name]) continue;
    const p = run(
      name,
      (x) => x.push!(d.modules![name], states[name], env()),
      null,
    );
    if (!p) continue;
    const c = checkedPush(p, d.mass);
    if (c) out.push(c);
    else wrong(m.plugin ?? "");
  }
  return out;
}
/** A flight starts with these states. */
export function launchModules(d: PartDef, states: ModuleStates) {
  for (const name in d.modules)
    run(name, (m) => m.launch?.(d.modules![name], states[name]), undefined);
}
/** Do these parts act together, wherever they are? (The same `group` setting of the same module.) */
export const sameGroup = (a: PartDef, b: PartDef, module: string) =>
  !!a.modules?.[module]?.group &&
  a.modules[module].group === b.modules?.[module]?.group;
/** From where to where a slider goes, on a part with these settings. */
export const rangeOf = <D, S>(
  s: NonNullable<ModuleAction<D, S>["slider"]>,
  d: D,
) => ({
  min: s.min,
  max: s.most ? s.most(d) : s.max,
  step: s.step,
  unit: s.unit,
});
/** The value a menu sent for a slider or a choice, if it is one the action allows (a slider's: in range and on its step). */
function allowed<D, S>(
  a: ModuleAction<D, S>,
  d: D,
  s: S,
  value: unknown,
): boolean | number | string | undefined {
  if (a.slider) {
    const { min, max, step } = rangeOf(a.slider, d);
    if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
    const v = Math.max(
      min,
      Math.min(
        max,
        step ? min + Math.round((value - min) / step) * step : value,
      ),
    );
    return Math.max(min, Math.min(max, +v.toPrecision(12)));
  }
  if (a.choice) {
    const o =
      typeof a.choice.options === "function"
        ? a.choice.options(d, s)
        : a.choice.options;
    return typeof value === "string" && Object.hasOwn(o, value)
      ? value
      : undefined;
  }
  return typeof value === "boolean" ? value : undefined;
}
/** Do an action on parts that act together; the sound plays once. value: on or off, a slider's number or a choice's id. Each part gets its own env. */
export function runAction(
  parts: { d: PartDef; states: ModuleStates; env: Env }[],
  module: string,
  action: string,
  value: boolean | number | string,
) {
  parts.forEach(({ d, states, env }, i) => {
    const set = d.modules?.[module];
    if (!set) return;
    run(
      module,
      (m) => {
        const all = actionsOf(m, set);
        const a = Object.hasOwn(all, action) ? all[action] : undefined;
        const v = a && allowed(a, set, states[module], value);
        if (a && v !== undefined)
          a.run(set, states[module], i ? forMute(env) : env, v);
      },
      undefined,
    );
  });
}
const forMute = (env: Env): Env =>
  Object.create(env, { play: { value: () => {}, enumerable: true } });
/** Is this act of an action button one the part can do (its module and action are there)? Nothing of the module runs. */
export function hasModuleAct(d: PartDef, a: PartAct): boolean {
  const k = splitKey(a.k);
  return (
    !!k &&
    !!d.modules?.[k.module] &&
    !!MODULES.get(k.module) &&
    Object.hasOwn(
      actionsOf(MODULES.get(k.module)!.def, d.modules[k.module]),
      k.action,
    )
  );
}
/** Menu rows for all of a part's modules. act: the player used one (value: for a slider or a choice). bind: where an action is on the action buttons (v: what a slider or choice is set to). */
export function moduleRows(
  d: PartDef,
  states: ModuleStates,
  act: (
    module: string,
    action: string,
    on: boolean,
    value?: number | string,
  ) => void,
  bind?: (key: string, v?: number | string) => Bind,
): MenuRow[] {
  const rows: MenuRow[] = [];
  for (const [name, set] of Object.entries(d.modules ?? {})) {
    const s = states[name];
    if (!s) continue;
    rows.push(
      ...run(
        name,
        (m) => {
          const mine: MenuRow[] = [];
          for (const [id, a] of Object.entries(actionsOf(m, set))) {
            if (a.hide?.(set, s)) continue;
            const label = String(a.label(set, s));
            if (a.slider) {
              const { min, max, step, unit } = rangeOf(a.slider, set);
              const value = Number(a.slider.value(set, s));
              if (Number.isFinite(value)) {
                mine.push({
                  kind: "slider",
                  label,
                  value,
                  min,
                  max,
                  step,
                  unit,
                  set: (v) => act(name, id, true, v),
                  bind: bind?.(moduleKey(name, id), value),
                });
              }
            } else if (a.choice) {
              const o =
                typeof a.choice.options === "function"
                  ? a.choice.options(set, s)
                  : a.choice.options;
              mine.push({
                kind: "choice",
                label,
                value: String(a.choice.value(set, s)),
                options: Object.entries(o).map(([k, v]) => ({
                  id: k,
                  name: String(v),
                })),
                set: (v) => act(name, id, true, v),
                bind: bind?.(
                  moduleKey(name, id),
                  String(a.choice.value(set, s)),
                ),
              });
            } else if (a.on) {
              const on = !!a.on(set, s);
              mine.push({
                kind: "toggle",
                label,
                on,
                act: () => act(name, id, !on),
                bind: bind?.(moduleKey(name, id)),
              });
            } else {
              mine.push({
                kind: "button",
                label,
                act: () => act(name, id, true),
                bind: bind?.(moduleKey(name, id)),
              });
            }
          }
          for (const text of m.readouts?.(set, s) ?? [])
            mine.push({ kind: "info", text: String(text) });
          return mine;
        },
        [],
      ),
    );
  }
  return rows;
}
/** Where each of the model's clips is, 0..1. */
export function modulePose(
  d: PartDef,
  states: ModuleStates,
): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [name, set] of Object.entries(d.modules ?? {})) {
    if (states[name]) {
      Object.assign(
        out,
        run(
          name,
          (m) => {
            return {
              ...(m.steady?.poses
                ? runPoses(m.steady.poses, states[name])
                : {}),
              ...m.pose?.(set, states[name]),
            };
          },
          {},
        ),
      );
    }
  }
  return out;
}
export const moduleAbout = (d: PartDef): string[] =>
  Object.entries(d.modules ?? {})
    .map(([name, set]) => run(name, (m) => m.about?.(set) ?? "", ""))
    .filter(Boolean);
/** A plain copy of the states, safe to send or save. */
export function plainModules(states: ModuleStates): ModuleStates {
  const out: ModuleStates = {};
  for (const name in states)
    out[name] = JSON.parse(JSON.stringify(states[name]));
  return out;
}
