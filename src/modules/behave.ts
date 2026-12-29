import { formula, num, type Formula, type Look } from "../render/formula";
import type { BehaviourJson } from "../plugins/formats";
import type { Work } from "../vessel/resources";
import type {
  Env,
  ModuleAction,
  ModuleEvents,
  PartModule,
  Push,
} from "./types";

/**
 * A part's behaviour written as data, in its file: controls in its menu, numbers that move, and what comes of them (pieces of the
 * model that move, resources made and used, a push, its engine's throttle, lines to read). For mods, which have no code of
 * their own in the sim, and for what the KSP importer finds no module of ours for. Every number is a small formula
 * (render/formula.ts) over the controls, the values and the ship: `on && height < 10`, `strength / 100 * 20000`.
 */
type Text = string | number;
type Three = [Text, Text, Text];
/** What a part file gives as `modules.behave`, the defaults filled in. */
type Behaviour = Required<BehaviourJson>;
type Control = Behaviour["controls"][string];
type State = Record<string, number | boolean | string>;

/** What happens to a ship that `on` can name. */
const HEARD: readonly (keyof ModuleEvents)[] = [
  "stage",
  "liftoff",
  "touchdown",
  "dock",
  "undock",
  "airIn",
  "airOut",
  "sunrise",
  "sunset",
  "batteryEmpty",
  "batteryBack",
];
/** The figures of the ship, and of the part, a formula may read (`Env`), besides `stores.<resource>`, kg. */
const SHIP = [
  "flying",
  "landed",
  "water",
  "time",
  "altitude",
  "height",
  "above",
  "speed",
  "climb",
  "orbitSpeed",
  "airDensity",
  "mach",
  "pressure",
  "g",
  "mass",
  "throttle",
  "stage",
  "rcs",
  "gear",
  "crew",
  "scientists",
  "radiation",
  "battery",
] as const satisfies readonly (keyof Env)[];
const PART = [
  "temperature",
  "sunlit",
  "running",
  "open",
] as const satisfies readonly (keyof Env["part"])[];
const FIGURES = new Set<string>([...SHIP, ...PART]);
const inPart = new Set<string>(PART);
/** The engine's throttle in the state, for ownThrottle (tuning.ts); below 0: the ship's. */
export const OWN = "_throttle";
const MOST = { each: 24, text: 400 };
const NAME = /^[a-z][A-Za-z0-9]{0,23}$/;

type Table<T> = [string, T][];
interface Ready {
  shown: Map<string, Formula>;
  sets: Map<string, Table<Formula>>;
  values: Table<{ to?: Formula; rate?: Formula; turns?: Formula }>;
  poses: Table<Formula>;
  on: Map<string, Table<Formula>>;
  work: {
    when: Formula;
    power: Formula;
    heat: Formula;
    rates: Table<Formula>;
  } | null;
  push: {
    when: Formula;
    force?: Formula[];
    at?: Formula[];
    torque?: Formula[];
    drag?: Formula[];
  } | null;
  throttle: Formula | null;
  lines: { when: Formula; value?: Formula }[];
  actions: Record<string, ModuleAction<Behaviour, State>>;
}

const entries = <T>(what: string, o: Record<string, T> | undefined) => {
  if (o !== undefined && (typeof o !== "object" || !o || Array.isArray(o)))
    throw new Error(`${what} must be an object`);
  const all = Object.entries(o ?? {});
  if (all.length > MOST.each)
    throw new Error(`${what} has more than ${MOST.each}`);
  return all;
};
const only = (what: string, o: unknown, keys: string[]) => {
  if (typeof o !== "object" || !o || Array.isArray(o))
    throw new Error(`${what} must be an object`);
  const odd = Object.keys(o).find((k) => !keys.includes(k));
  if (odd)
    throw new Error(`${what} has no "${odd}" (it has: ${keys.join(", ")})`);
};
const words = (what: string, v: unknown) => {
  if (typeof v !== "string" || v.length > 200)
    throw new Error(`${what} must be a text of 200 letters at most`);
};

/** Reads a behaviour; throws what is wrong with it, in words for the Mods list. */
function read(d: Behaviour): Ready {
  const controls = entries("controls", d.controls);
  const values = entries("values", d.values);
  const known = new Map<string, "switch" | "slider" | "choice" | "value">();
  const picks = new Set<string>();
  const take = (name: string, as: "switch" | "slider" | "choice" | "value") => {
    if (!NAME.test(name))
      throw new Error(
        `"${name}" can't be a name: a small letter first, then letters and digits, 24 at most`,
      );
    if (known.has(name) || FIGURES.has(name) || name === "working")
      throw new Error(`the name "${name}" is taken`);
    known.set(name, as);
  };
  for (const [name, c] of controls) {
    only(`controls.${name}`, c, [
      "label",
      "start",
      "min",
      "max",
      "step",
      "unit",
      "options",
      "set",
      "when",
    ]);
    words(`controls.${name}.label`, c.label);
    if (c.unit !== undefined) words(`controls.${name}.unit`, c.unit);
    if (typeof c.start === "boolean") take(name, "switch");
    else if (typeof c.start === "number") {
      const { min = 0, max = 100, step } = c;
      if (
        ![min, max, c.start].every(Number.isFinite) ||
        !(min <= c.start && c.start <= max && min < max) ||
        (step !== undefined && !(step > 0))
      )
        throw new Error(
          `controls.${name}: start must lie between min and max, and step be over 0`,
        );
      take(name, "slider");
    } else if (typeof c.start === "string") {
      const ids = entries(`controls.${name}.options`, c.options);
      if (!ids.some(([id]) => id === c.start))
        throw new Error(`controls.${name}: start isn't one of its options`);
      for (const [id, label] of ids) {
        if (!NAME.test(id)) throw new Error(`"${id}" can't be an option's id`);
        words(`controls.${name}.options.${id}`, label);
        picks.add(`${name}.${id}`);
      }
      take(name, "choice");
    } else if (!c.set || !NAME.test(name))
      throw new Error(`controls.${name} needs a "start", or a "set"`);
  }
  for (const [name, v] of values) {
    only(`values.${name}`, v, ["start", "to", "rate", "turns"]);
    if (v.start !== undefined && !Number.isFinite(v.start))
      throw new Error(`values.${name}.start must be a number`);
    if ((v.to === undefined) === (v.turns === undefined))
      throw new Error(`values.${name} needs a "to" or "turns", not both`);
    take(name, "value");
  }
  const f = (what: string, text: Text | undefined, none = "0"): Formula => {
    const t = String(text ?? none);
    if (
      (text !== undefined && !["string", "number"].includes(typeof text)) ||
      t.length > MOST.text
    )
      throw new Error(
        `${what} must be a number or a formula of ${MOST.text} letters at most`,
      );
    try {
      return formula(t, (name) => {
        if (known.get(name) === "choice")
          throw new Error(
            `"${name}" is a choice: ask for ${name}.<option>, 1 while it is chosen`,
          );
        if (
          !known.has(name) &&
          !picks.has(name) &&
          !FIGURES.has(name) &&
          !/^stores\.[\w.]+$/.test(name)
        )
          throw new Error(
            `there is no "${name}" (there are: ${[...known.keys(), ...FIGURES, "stores.<resource>"].join(", ")})`,
          );
      });
    } catch (e) {
      throw new Error(`${what}: ${(e as Error).message}`, { cause: e });
    }
  };
  const some = (what: string, text: Text | undefined) =>
    text === undefined ? undefined : f(what, text);
  const three = (what: string, v: Three | undefined) => {
    if (v === undefined) return undefined;
    if (!Array.isArray(v) || v.length !== 3)
      throw new Error(`${what} must be a list of 3`);
    return v.map((x, i) => f(`${what}[${i}]`, x));
  };
  const table = (what: string, o: Record<string, Text> | undefined) =>
    entries(what, o).map(([k, v]): [string, Formula] => [
      k,
      f(`${what}.${k}`, v),
    ]);
  const setsOf = (what: string, o: Record<string, Text> | undefined) => {
    for (const [k] of entries(what, o))
      if (!known.has(k) || known.get(k) === "choice")
        throw new Error(
          `${what}: "${k}" isn't one of its switches, sliders or values`,
        );
    return table(what, o);
  };
  for (const [e] of entries("on", d.on))
    if (!(HEARD as readonly string[]).includes(e))
      throw new Error(`on has no "${e}" (there are: ${HEARD.join(", ")})`);
  only("work", d.work, ["when", "power", "heat", "rates", "note", "spill"]);
  only("push", d.push, ["when", "force", "at", "torque", "drag"]);
  if (d.work.note !== undefined) words("work.note", d.work.note);
  if (
    d.work.spill !== undefined &&
    !(
      Array.isArray(d.work.spill) &&
      d.work.spill.every((x) => typeof x === "string")
    )
  )
    throw new Error("work.spill must be a list of resources");
  if (d.push.drag !== undefined) only("push.drag", d.push.drag, ["area", "cd"]);
  if (!Array.isArray(d.lines) || d.lines.length > MOST.each)
    throw new Error(`lines must be a list of ${MOST.each} at most`);
  if (!Array.isArray(d.joints) || d.joints.length > MOST.each)
    throw new Error(`joints must be a list of ${MOST.each} at most`);
  const v3 = (x: unknown) =>
    Array.isArray(x) && x.length === 3 && x.every(Number.isFinite);
  d.joints.forEach((j, i) => {
    const what = `joints[${i}]`;
    only(what, j, [
      "by",
      "axis",
      "at",
      "slides",
      "under",
      "clip",
      "carries",
      "box",
    ]);
    if (known.get(j.by) !== "value")
      throw new Error(`${what}.by must be one of its values`);
    if (!v3(j.axis) || !v3(j.at) || Math.abs(Math.hypot(...j.axis) - 1) > 0.01)
      throw new Error(`${what} needs a point "at", and an "axis" 1 long`);
    if (
      j.under !== undefined &&
      !(Number.isInteger(j.under) && j.under >= 0 && j.under < i)
    )
      throw new Error(`${what}.under must be the number of one before it`);
    if (j.clip !== undefined && !Object.hasOwn(d.poses, j.clip))
      throw new Error(`${what}.clip must be one of its poses`);
    if (
      j.carries !== undefined &&
      !(
        Array.isArray(j.carries) &&
        j.carries.every((x) => typeof x === "string")
      )
    )
      throw new Error(`${what}.carries must be a list of names`);
    if (
      j.box !== undefined &&
      !(Array.isArray(j.box) && j.box.length === 2 && j.box.every(v3))
    )
      throw new Error(`${what}.box must be two corners`);
  });
  const w = d.work;
  const p = d.push;
  const lines = d.lines.map((l, i) => {
    only(`lines[${i}]`, l, ["text", "value", "unit", "digits", "when"]);
    words(`lines[${i}].text`, l.text);
    if (l.unit !== undefined) words(`lines[${i}].unit`, l.unit);
    if (
      l.digits !== undefined &&
      !(Number.isInteger(l.digits) && l.digits >= 0 && l.digits <= 6)
    )
      throw new Error(`lines[${i}].digits must be 0 to 6`);
    return {
      when: f(`lines[${i}].when`, l.when, "1"),
      value: some(`lines[${i}].value`, l.value),
    };
  });
  const sets = new Map(
    controls
      .filter(([, c]) => c.start === undefined)
      .map(([name, c]) => [name, setsOf(`controls.${name}.set`, c.set)]),
  );
  return {
    shown: new Map(
      controls.flatMap(([name, c]) =>
        c.when === undefined
          ? []
          : [[name, f(`controls.${name}.when`, c.when)] as const],
      ),
    ),
    sets,
    values: values.map(([name, v]) => [
      name,
      {
        to: some(`values.${name}.to`, v.to),
        rate: some(`values.${name}.rate`, v.rate),
        turns: some(`values.${name}.turns`, v.turns),
      },
    ]),
    poses: table("poses", d.poses),
    on: new Map(
      entries("on", d.on).map(([e, o]) => [e, setsOf(`on.${e}`, o)] as const),
    ),
    work: Object.keys(w).length
      ? {
          when: f("work.when", w.when, "1"),
          power: f("work.power", w.power),
          heat: f("work.heat", w.heat),
          rates: table("work.rates", w.rates),
        }
      : null,
    push: Object.keys(p).length
      ? {
          when: f("push.when", p.when, "1"),
          force: three("push.force", p.force),
          at: three("push.at", p.at),
          torque: three("push.torque", p.torque),
          drag: p.drag && [
            f("push.drag.area", p.drag.area),
            f("push.drag.cd", p.drag.cd),
          ],
        }
      : null,
    throttle: d.throttle === "" ? null : f("throttle", d.throttle),
    lines,
    actions: Object.fromEntries(
      controls.map(([name, c]) => [name, actionOf(name, c)]),
    ),
  };
}
const kept = new WeakMap<Behaviour, Ready>();
const ready = (d: Behaviour) => {
  let r = kept.get(d);
  if (!r) kept.set(d, (r = read(d)));
  return r;
};

/** What a formula's names stand for now. Without an env (the menu's lines, the model's pose) the ship's figures are 0. */
const look =
  (s: State, env?: Env): Look =>
  (name) => {
    const own = s[name];
    if (own !== undefined) return typeof own === "string" ? own : Number(own);
    if (name.startsWith("stores.")) return env?.stores[name.slice(7)] ?? 0;
    const dot = name.indexOf(".");
    if (dot > 0) return s[name.slice(0, dot)] === name.slice(dot + 1) ? 1 : 0;
    const v = inPart.has(name)
      ? env?.part[name as (typeof PART)[number]]
      : env?.[name as (typeof SHIP)[number]];
    return Number(v ?? 0);
  };
/** Sets controls and values, all from how things were before. A slider stays in its range. */
function put(d: Behaviour, s: State, env: Env, all: Table<Formula>) {
  const l = look(s, env);
  const now = all.map(([k, f]) => [k, num(f(l))] as const);
  for (const [k, v] of now) {
    if (!Number.isFinite(v)) continue;
    const c = d.controls[k];
    s[k] =
      typeof s[k] === "boolean"
        ? !!v
        : c
          ? Math.max(c.min ?? 0, Math.min(c.max ?? 100, v))
          : v;
  }
}

function actionOf(name: string, c: Control): ModuleAction<Behaviour, State> {
  const base: ModuleAction<Behaviour, State> = {
    label: () => c.label,
    hide: (d, s) => {
      const f = ready(d).shown.get(name);
      return !!f && !num(f(look(s)));
    },
    run: (_, s, _env, v) => {
      s[name] = v;
    },
  };
  if (typeof c.start === "boolean")
    return { ...base, on: (_, s) => s[name] === true };
  if (typeof c.start === "number")
    return {
      ...base,
      slider: {
        min: c.min ?? 0,
        max: c.max ?? 100,
        step: c.step,
        unit: c.unit,
        value: (_, s) => Number(s[name]),
      },
    };
  if (typeof c.start === "string")
    return {
      ...base,
      choice: { options: c.options!, value: (_, s) => String(s[name]) },
    };
  return {
    ...base,
    run: (d, s, env) => put(d, s, env, ready(d).sets.get(name)!),
  };
}

export const behave: PartModule<Behaviour, State> = {
  settings: {
    about: "",
    group: "",
    controls: {},
    values: {},
    poses: {},
    on: {},
    work: {},
    push: {},
    throttle: "",
    lines: [],
    joints: [],
  },
  check: (d) => {
    try {
      ready(d);
      return undefined;
    } catch (e) {
      return (e as Error).message;
    }
  },
  state: (d) => ({
    ...Object.fromEntries(
      Object.entries(d.controls).flatMap(([k, c]) =>
        c.start === undefined ? [] : [[k, c.start]],
      ),
    ),
    ...Object.fromEntries(
      Object.entries(d.values).map(([k, v]) => [k, v.start ?? 0]),
    ),
    // Its lines, as they were last worked out: the menu has no ship to ask.
    ...Object.fromEntries(ready(d).lines.map((_, i) => [`_line${i}`, ""])),
    ...(d.throttle === "" ? {} : { [OWN]: -1 }),
    working: 0,
  }),
  about: (d) => d.about,
  actionsOf: (d) => ready(d).actions,
  readouts: (d, s) =>
    ready(d)
      .lines.map((_, i) => String(s[`_line${i}`] ?? ""))
      .filter(Boolean),
  tick(d, s, dt, env) {
    const r = ready(d);
    const l = look(s, env);
    for (const [k, v] of r.values) {
      const was = Number(s[k]);
      let now: number;
      if (v.turns) {
        const t = (was + num(v.turns(l)) * dt) % 1;
        now = t < 0 ? t + 1 : t;
      } else {
        const to = num(v.to!(l));
        const most = v.rate ? Math.abs(num(v.rate(l))) * dt : Infinity;
        now = was + Math.max(-most, Math.min(most, to - was));
      }
      if (Number.isFinite(now)) s[k] = now;
    }
    if (r.throttle) {
      const t = num(r.throttle(l));
      s[OWN] = Number.isFinite(t) && t >= 0 ? Math.min(1, t) : -1;
    }
    r.lines.forEach((x, i) => {
      const { text, unit, digits } = d.lines[i];
      s[`_line${i}`] = !num(x.when(l))
        ? ""
        : x.value
          ? `${text} ${num(x.value(l)).toFixed(digits ?? 0)}${unit ? ` ${unit}` : ""}`
          : text;
    });
  },
  heard(d, s, env, e) {
    const all = ready(d).on.get(e.type);
    if (all) put(d, s, env, all);
  },
  works: (d) => !!ready(d).work,
  work(d, s, env): Work | string | null {
    const w = ready(d).work;
    const l = look(s, env);
    if (!w || !num(w.when(l))) return null;
    const out: Work = {
      power: num(w.power(l)),
      heat: num(w.heat(l)),
      rates: Object.fromEntries(w.rates.map(([k, f]) => [k, num(f(l))])),
      ...(d.work.note ? { note: d.work.note } : {}),
      ...(d.work.spill ? { spill: d.work.spill } : {}),
    };
    return [out.power, out.heat!, ...Object.values(out.rates)].every(
      Number.isFinite,
    )
      ? out
      : "Its numbers don't work out";
  },
  pushes: (d) => !!ready(d).push,
  push(d, s, env): Push | null {
    const p = ready(d).push;
    const l = look(s, env);
    if (!p || !num(p.when(l))) return null;
    const of = (v: Formula[] | undefined) =>
      v && (v.map((f) => num(f(l))) as [number, number, number]);
    const out: Push = {};
    for (const k of ["force", "at", "torque"] as const) {
      const v = of(p[k]);
      if (v) out[k] = v;
    }
    if (p.drag) out.drag = { area: num(p.drag[0](l)), cd: num(p.drag[1](l)) };
    return out;
  },
  pose: (d, s) => {
    const l = look(s);
    return Object.fromEntries(
      ready(d).poses.map(([clip, f]) => {
        const v = num(f(l));
        return [clip, Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0];
      }),
    );
  },
};
