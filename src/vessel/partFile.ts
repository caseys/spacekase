import { guessed, hatchesBad, oddField, portsBad } from "./pointSize";
import { badFlames } from "./flames";
import { badSound } from "./sound";
import { badRotors } from "./rotors.ts";
import { readModules } from "../modules";
import { badDress } from "./dress";
import { tuningOf } from "../modules/tuning";
import { aimNames, hasAim } from "../sim/aims";
import { HOLDS } from "../sim/sas";
import { badAir } from "./engineAir";
import { badCurve } from "./curve";
import { RESOURCES, ensureResource, okName } from "./resources";
import { badFuel, burnable } from "./propellants";
import { badGlow } from "./glow";
import { badPacks } from "./packFile";
import { sizeNames } from "./jointSize";
import { plateNames } from "./enginePlate";
import type { Look, PartDef, PartKind } from "./catalog";
import {
  NODE_NAME,
  picksNow,
  checkVersions,
  hiddenIn,
  versionOf,
  holdNames,
  type Picks,
} from "./versions";

/** Part files: data only. Every part, the game's and plugins', is read and checked here. */
const KINDS: PartKind[] = [
  "part",
  "pod",
  "tank",
  "engine",
  "solid",
  "decoupler",
  "radial",
  "nose",
  "adapter",
  "leg",
  "chute",
  "fairing",
  "light",
  "rcs",
  "mono",
  "fin",
  "dock",
  "shield",
];
const LOOKS: Look[] = ["white", "steel", "dark", "capsule", "gold", "foam"];
/** What a kind can't do without. */
const NEEDS: Partial<Record<PartKind, keyof PartDef>> = {
  engine: "engine",
  solid: "engine",
  leg: "srfY",
  chute: "chute",
  fairing: "fairing",
  light: "light",
  rcs: "rcs",
  mono: "mono",
  fin: "fin",
  shield: "shieldTemp",
};
export const FIELDS = [
  "id",
  "like",
  "art",
  "name",
  "short",
  "kind",
  "category",
  "era",
  "desc",
  "mass",
  "prop",
  "fuel",
  "h",
  "rTop",
  "rBot",
  "top",
  "bottom",
  "nodes",
  "srf",
  "srfTarget",
  "srfR",
  "srfY",
  "front",
  "look",
  "engine",
  "chute",
  "fairing",
  "tough",
  "maxTemp",
  "shieldTemp",
  "ablator",
  "maxG",
  "crash",
  "push",
  "feed",
  "release",
  "hotStage",
  "explosive",
  "bursts",
  "floats",
  "price",
  "brace",
  "light",
  "rcs",
  "mono",
  "fin",
  "lift",
  "airbrake",
  "valve",
  "crew",
  "airlock",
  "hatches",
  "ports",
  "portSize",
  "beam",
  "flanks",
  "through",
  "ladder",
  "power",
  "wheel",
  "tire",
  "intake",
  "bay",
  "seeThrough",
  "foot",
  "feet",
  "shape",
  "box",
  "flatSide",
  "holds",
  "carries",
  "packs",
  "locker",
  "model",
  "modelAt",
  "sas",
  "massAt",
  "liftAt",
  "inside",
  "looks",
  "lie",
  "origin",
  "rotors",
  "point",
  "versions",
  "modules",
  "glow",
  "inflates",
  "unfolds",
  "survival",
  "alien",
  "hidden",
  "thing",
  "hose",
  "sources",
];
const HEX = /^#[0-9a-f]{6}$/i;

/** The shape of the nested blocks: a number (and whether it must be more than 0), or a test. */
type Rule = "num" | "pos" | ((v: unknown) => string | undefined);
const bool: Rule = (v) =>
  typeof v === "boolean" ? undefined : "must be true or false";
const oneOf =
  (...l: string[]): Rule =>
  (v) =>
    l.includes(v as string) ? undefined : `must be one of ${l.join(", ")}`;
const list =
  (each: (v: any) => boolean, what: string, most = 100): Rule =>
  (v) =>
    Array.isArray(v) && v.length && v.length <= most && v.every(each)
      ? undefined
      : `must be a list of ${what}`;
const num = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const isVec = (v: unknown): v is number[] =>
  Array.isArray(v) && v.length === 3 && v.every(num);
const vec: Rule = (v) => (isVec(v) ? undefined : "must be [x, y, z]");
const way = (v: unknown) =>
  isVec(v) && Math.hypot(...v) > 1e-6
    ? undefined
    : "must be a direction, [x, y, z]";
const MOST_NODES = 32;
const unit = (v: number[]) =>
  v.map((x) => x / Math.hypot(...v)) as [number, number, number];
const curve =
  (most: number): Rule =>
  (v) =>
    badCurve(v, most);
const nozzles = (v: any) =>
  Array.isArray(v) &&
  v.length <= 100 &&
  v.every(
    (n) =>
      num(n?.x) && num(n.z) && num(n.r) && n.r > 0 && num(n.len) && n.len > 0,
  )
    ? undefined
    : "must be a list of { x, z, r, len }";
const isp: Rule = (v) =>
  num(v) && v >= 0.1 ? undefined : "must be a number, 0.1 or more";
const MOST_MODES = 8;
/** Ways an engine runs: each has an id and a name, and then only what it changes (the first is the engine itself, so it changes nothing). */
function badModes(v: unknown): string | undefined {
  if (!Array.isArray(v) || !v.length || v.length > MOST_MODES) {
    return `must be a list of 1 to ${MOST_MODES} modes, each { id, name, ... }`;
  }
  const ids = new Set<string>();
  const rules = BLOCKS.engine;
  for (const [i, m] of v.entries()) {
    if (!m || typeof m !== "object" || Array.isArray(m))
      return "each mode must be { id, name, ... }";
    if (
      typeof m.id !== "string" ||
      !/^[\w-]{1,32}$/.test(m.id) ||
      ids.has(m.id)
    ) {
      return 'each mode needs its own "id": letters, digits, _ and -, 32 at most';
    }
    ids.add(m.id);
    if (typeof m.name !== "string" || !m.name || m.name.length > 40) {
      return `mode "${m.id}": "name" must be text, 40 letters at most`;
    }
    for (const [k, x] of Object.entries(m)) {
      if (k === "id" || k === "name") continue;
      const rule = rules[k] ?? rules[`${k}?`];
      if (((k === "watts" && x === 0) || (k === "air" && x === false)) && i)
        continue; // none in this mode
      if (!rule || k === "modes" || !i) {
        return `mode "${m.id}": ${i ? `unknown field "${k}"` : 'the first mode is the engine itself: it gives only "id" and "name"'}`;
      }
      const most = MOST_IN[`engine.${k}`] ?? Infinity;
      const wrong =
        (typeof rule === "function"
          ? rule(x)
          : !num(x)
            ? "must be a number"
            : rule === "pos" && x <= 0
              ? "must be more than 0"
              : undefined) ??
        (over(x, most) ? `must be at most ${most}` : undefined);
      if (wrong) return `mode "${m.id}": ${k} ${wrong}`;
    }
  }
}
/** One [x, y, z] for each nozzle of a thruster. */
const jets = list((d) => !vec(d), "[x, y, z], 64 at most", 64);
const BLOCKS: Record<string, Record<string, Rule>> = {
  // a ? after a name: may be left out
  engine: {
    thrustVac: "pos",
    ispVac: isp,
    ispSL: isp,
    "isp?": curve(1e6),
    "burn?": curve(10),
    throttleable: bool,
    "throttleMin?": (v) =>
      num(v) && v >= 0 && v <= 1 ? undefined : "must be a number, 0 to 1",
    "starts?": (v) =>
      Number.isInteger(v) && (v as number) > 0
        ? undefined
        : "must be a whole number, 1 or more",
    "nuclear?": (v) => {
      const n = v as { cool?: unknown; shine?: unknown } | null;
      return n &&
        typeof n === "object" &&
        Object.keys(n).length === 2 &&
        [n.cool, n.shine].every((x) => num(x) && x >= 0 && x <= 1e6)
        ? undefined
        : "must be { cool, shine }, two numbers, 0 or more";
    },
    "gimbal?": "num",
    "gimbalSpeed?": (v) =>
      num(v) && v >= 1 ? undefined : "must be a number, 1 or more",
    "onDrop?": (v) => (v === true ? undefined : "must be true"),
    "flame?": (v) =>
      num(v) && v >= 0 ? undefined : "must be a number, 0 or more",
    "heat?": (v) =>
      num(v) && v >= 0 ? undefined : "must be a number, 0 or more",
    "maxMach?": (v) =>
      num(v) && v >= 0.5 ? undefined : "must be a number, 0.5 or more",
    "spool?": "pos",
    "exhaust?": oneOf(
      "kerolox",
      "methalox",
      "hydrolox",
      "hypergolic",
      "solid",
      "jet",
    ),
    "fuel?": burnable,
    "flames?": badFlames,
    "sound?": badSound,
    nozzles: (v) => (Array.isArray(v) && !v.length ? undefined : nozzles(v)), // a propeller has none
    "watts?": (v) =>
      num(v) && v >= 0 ? undefined : "must be a number, 0 or more",
    "makes?": "pos",
    "air?": (v) => badAir(v),
    "modes?": (v) => badModes(v),
  },
  chute: {
    cdA: "pos",
    maxQ: "pos",
    radius: "pos",
    "half?": (v) =>
      num(v) && v >= 0.02 && v <= 1 ? undefined : "must be 0.02 to 1",
    "fullAt?": (v) =>
      num(v) && v >= 0 && v <= 1e5 ? undefined : "must be 0 to 100000 m",
  },
  fairing: { areal: "pos" },
  light: {
    type: oneOf("strobe", "landing", "nav", "flood", "dock", "strip"),
    color: (v) =>
      HEX.test(String(v)) ? undefined : "must be a color like #ff8800",
  },
  rcs: {
    F: "pos",
    dirs: jets,
    "at?": jets,
    "flames?": badFlames,
    "fuel?": burnable,
    "isp?": "pos",
  },
  crew: {
    seats: (v) =>
      Number.isInteger(v) && (v as number) > 0
        ? undefined
        : "must be a whole number above 0",
    "needs?": (v) =>
      Number.isInteger(v) && (v as number) >= 0
        ? undefined
        : "must be a whole number, 0 or more",
    hatch: vec,
    "sit?": (v: any) =>
      v &&
      isVec(v.at) &&
      !way(v.up) &&
      !way(v.face) &&
      Math.abs(unit(v.up).reduce((s, x, i) => s + x * unit(v.face)[i], 0)) <
        0.01 &&
      (v.more === undefined ||
        (Array.isArray(v.more) &&
          v.more.every((m: any) => m && isVec(m.at) && !way(m.face))))
        ? undefined
        : "must be { at, up, face }, with up and face at right angles",
  },
  airlock: { hatch: vec },
  ladder: { base: vec, up: vec, out: vec, len: "pos" },
  power: {
    "store?": "pos",
    "use?": "pos",
    "sleep?": (v) =>
      num(v) && v >= 0 ? undefined : "must be a number, 0 or more",
    "make?": "pos",
    "source?": oneOf("sun", "nuclear", "fuel"),
    "face?": way,
  },
  wheel: {
    torque: "pos",
    "power?": "pos",
    "axes?": (v) =>
      Array.isArray(v) &&
      v.length === 3 &&
      v.every((x) => num(x) && x >= 0 && x <= 1)
        ? undefined
        : "must be [pitch, roll, yaw], each 0 to 1",
  },
  tire: {
    radius: "pos",
    width: "pos",
    travel: "pos",
    grip: "pos",
    motor: (v) =>
      num(v) && v >= 0 ? undefined : "must be a number, 0 or more",
    top: "pos",
    "strength?": (v) =>
      num(v) && v >= 0.5 && v <= 500 ? undefined : "must be 0.5 to 500",
    brake: "pos",
    steer: (v) =>
      num(v) && v >= 0 && v <= 60 ? undefined : "must be 0 to 60 degrees",
    hub: vec,
    "align?": bool,
    "rubber?": bool,
    "fold?": vec,
    "up?": (v) =>
      Array.isArray(v) &&
      v.length === 3 &&
      v.every(num) &&
      Math.abs(v[2]) < 1e-6 &&
      Math.abs(Math.hypot(v[0], v[1]) - 1) < 1e-3
        ? undefined
        : "must be a direction [x, y, 0] of length 1",
    "knee?": "pos",
    "pull?": curve(1),
    "turns?": curve(1),
  },
  foot: { at: vec, travel: "pos" },
  survival: { speed: "pos", days: "pos", pass: "pos" },
  lift: { area: "pos", "turn?": "num" },
  valve: { rate: "pos" },
  airbrake: {
    area: "pos",
    "turn?": (v) =>
      num(v) && v > 0 && v <= 90 ? undefined : "must be 1 to 90 degrees",
  },
  fin: {
    shape: oneOf("plate", "grid"),
    span: "pos",
    tip: "num",
    sweep: "num",
    area: "pos",
    "steer?": bool,
    "flap?": (v) => (num(v) && v >= 0 && v <= 1 ? undefined : "must be 0 to 1"),
    "turn?": (v) =>
      num(v) && v >= 0 && v <= 45 ? undefined : "must be 0 to 45 degrees",
    "axes?": (v) =>
      Array.isArray(v) &&
      v.length === 3 &&
      v.every((x) => num(x) && x >= 0 && x <= 1)
        ? undefined
        : "must be [pitch, roll, yaw], each 0 to 1",
    "dihedral?": (v) =>
      num(v) && v >= -30 && v <= 30 ? undefined : "must be -30 to 30 degrees",
    "speed?": (v) =>
      num(v) && v >= 1 && v <= 1000 ? undefined : "must be 1 to 1000",
    "fast?": (v) =>
      num(v) && v >= 1 && v <= 5000 ? undefined : "must be 1 to 5000",
    "takes?": (v) =>
      num(v) && v >= 1 && v <= 1e6 ? undefined : "must be 1 to 1000000",
    "winglet?": (v) =>
      num(v) && v >= 0 && v <= 0.3 ? undefined : "must be 0 to 0.3",
    "ends?": (v) => {
      const e = v as Record<string, unknown> | null;
      return e && [e.reach, e.tip].every((x) => num(x) && x > 0) && num(e.sweep)
        ? undefined
        : "must have a reach and tip above 0, and a sweep";
    },
  },
};

/** Text reaches the page as HTML in places: nothing in a part file may be read as a tag or end an attribute. */
export const safeText = (s: string) =>
  s.replace(/</g, "‹").replace(/>/g, "›").replace(/"/g, "”");

/** The files of the game's parts that come in versions, to make those from: by id. Only the catalog adds to them: a mod's file that is just being checked must not. */
const FILES = new Map<string, { raw: any; plugin?: string }>();
export const keepFile = (id: string, raw: any, plugin?: string) => {
  if (raw.versions) FILES.set(id, { raw, plugin });
  else FILES.delete(id);
};
/** One version of a part, by its full name. null: there is no such part, or no such version under exactly this name (about: make the nearest there is). */
export function readVersion(id: string, about = false): PartDef | null {
  const base = id.split("@", 1)[0];
  const f = FILES.get(base);
  if (!f || id === base) return null;
  const { picks, is, same } = picksNow(base, f.raw.versions, id);
  if (!same && !about) return null;
  const d = readPart(versionOf(f.raw, picks), base, f.plugin, picks);
  return {
    ...d,
    id: is,
    ...(is === base ? {} : { base }),
    ...holdNames(f.raw, picks),
    ...sizeNames(f.raw, picks),
    ...plateNames(f.raw, picks),
  };
}

/** The most a part may have of these: far above any real one, so that a slip (or a stranger) can't break a world. */
export const MOST: Record<string, number> = {
  mass: 1e7,
  prop: 1e8,
  mono: 1e6,
  h: 200,
  rTop: 60,
  rBot: 60,
  srfR: 60,
  srfY: 200,
  front: 60,
  maxTemp: 1e4,
  shieldTemp: 1e4,
  ablator: 200,
  maxG: 1e3,
  crash: 500,
  push: 1e7,
  explosive: 1e6,
  bursts: 3,
  floats: 3,
  price: 1e7,
  brace: 0.5,
};
const MOST_IN: Record<string, number> = {
  "engine.thrustVac": 1e9,
  "engine.ispVac": 1e6,
  "engine.ispSL": 1e6,
  "engine.gimbal": 90,
  "engine.gimbalSpeed": 1000,
  "engine.flame": 200,
  "engine.heat": 5000,
  "engine.maxMach": 25,
  "engine.spool": 60,
  "engine.starts": 1e4,
  "engine.nozzles": 60,
  "engine.watts": 1e9,
  "engine.makes": 1e9,
  "chute.cdA": 1e6,
  "chute.maxQ": 1e7,
  "fairing.areal": 1e5,
  "ladder.len": 200,
  "crew.seats": 50,
  "chute.radius": 200,
  "rcs.F": 1e7,
  "power.store": 1e9,
  "power.use": 1e9,
  "power.sleep": 1e9,
  "power.make": 1e9,
  "wheel.torque": 1e9,
  "tire.motor": 1e7,
  "tire.top": 1000,
  "tire.radius": 20,
  "tire.width": 20,
  "tire.travel": 5,
  "tire.knee": 20,
  "tire.brake": 1e7,
  "tire.grip": 10,
  "foot.travel": 5,
  "fin.span": 60,
  "fin.area": 1e4,
  "lift.area": 1e4,
  "lift.turn": 360,
  "airbrake.area": 1e3,
  "valve.rate": 100,
};

/** A number past this, in it or in what it holds. */
const over = (v: unknown, most: number): boolean =>
  num(v)
    ? Math.abs(v) > most
    : !!v &&
      typeof v === "object" &&
      Object.values(v).some((x) => over(x, most));

/** Read one part file. Throws one error naming everything wrong with it. picks: the version its file already is. */
export function readPart(
  raw: any,
  id: string,
  plugin?: string,
  picks?: Picks,
): PartDef {
  const bad: string[] = [];
  if (!raw || typeof raw !== "object") throw new Error("not a part file");
  if (!/^[\w.-]+$/.test(id))
    bad.push("the file name may only have letters, digits, _ and -");
  if (raw.id !== undefined && raw.id !== id)
    bad.push(`"id" must be "${id}" (or left out)`);
  for (const k of Object.keys(raw))
    if (!FIELDS.includes(k)) bad.push(`unknown field "${k}"`);
  const number = (
    k: string,
    otherwise: number | undefined,
    min = 0,
    above = false,
  ) => {
    const v = raw[k] ?? otherwise;
    if (!num(v)) bad.push(`"${k}" must be a number`);
    else if (v < min || (above && v === min))
      bad.push(`"${k}" must be ${above ? "more than" : "at least"} ${min}`);
    else if (v > (MOST[k] ?? Infinity))
      bad.push(`"${k}" must be at most ${MOST[k]}`);
    return v as number;
  };
  const text = (k: string, otherwise?: string) => {
    const v = raw[k] ?? otherwise;
    if (typeof v !== "string") {
      bad.push(`"${k}" must be text`);
      return "";
    }
    return safeText(v);
  };
  const flag = (k: string) => {
    const v = raw[k] ?? false;
    if (typeof v !== "boolean") bad.push(`"${k}" must be true or false`);
    return v as boolean;
  };
  const name = text("name");
  const kind: PartKind = raw.kind ?? "part";
  if (!KINDS.includes(kind))
    bad.push(`"kind" must be one of ${KINDS.join(", ")}`);
  if (raw.look !== undefined && !LOOKS.includes(raw.look))
    bad.push(`"look" must be one of ${LOOKS.join(", ")}`);
  const need = NEEDS[kind];
  if (need && raw[need] === undefined)
    bad.push(`a part of kind "${kind}" needs "${need}"`);
  if (raw.feed !== undefined) {
    const joint = kind === "decoupler" || kind === "radial" || kind === "dock";
    if (joint && ![false, true, "switch", "open"].includes(raw.feed))
      bad.push(
        '"feed" of a decoupler or a docking port must be "switch", "open", true or false',
      );
    else if (!joint && raw.feed !== false && raw.feed !== "switch")
      bad.push('"feed" must be false or "switch"');
  }
  if (raw.hotStage !== undefined) {
    if (raw.hotStage !== true) bad.push('"hotStage" must be true');
    else if (kind !== "decoupler" && kind !== "radial")
      bad.push('"hotStage" is only for a decoupler');
  }
  if (raw.release !== undefined) {
    const ends = ["top", "bottom", "surface", "others", "both"];
    if (kind !== "decoupler" && kind !== "radial")
      bad.push('"release" is only for a decoupler');
    else if (
      typeof raw.release !== "string" ||
      !(
        ends.includes(raw.release) ||
        Object.hasOwn(raw.nodes ?? {}, raw.release)
      )
    )
      bad.push(
        '"release" must be "top", "bottom", "surface", "others", "both" or the name of one of its "nodes"',
      );
  }
  if (
    raw.engine?.maxMach !== undefined &&
    !raw.engine.air &&
    !raw.engine.modes?.some((m: any) => m?.air)
  )
    bad.push('"engine.maxMach" is only for an engine that breathes air');
  if (raw.engine?.onDrop !== undefined && kind !== "solid")
    bad.push('"engine.onDrop" is only for a part of kind "solid"');
  if (raw.power?.sleep !== undefined && kind !== "pod")
    bad.push('"power.sleep" is only for a part of kind "pod"');
  if (kind === "leg" && !raw.modules?.deploy)
    bad.push('a part of kind "leg" needs the "deploy" module');
  for (const [block, rules] of Object.entries(BLOCKS)) {
    const b = raw[block];
    if (b === undefined) continue;
    for (const [key, rule] of Object.entries(rules)) {
      const k = key.replace("?", "");
      const v = b?.[k];
      if (v === undefined && key !== k) continue;
      const most = MOST_IN[`${block}.${k}`] ?? Infinity;
      const wrong =
        (typeof rule === "function"
          ? rule(v)
          : !num(v)
            ? "must be a number"
            : rule === "pos" && v <= 0
              ? "must be more than 0"
              : undefined) ??
        (over(v, most) ? `must be at most ${most}` : undefined);
      if (wrong) bad.push(`${block}.${k} ${wrong}`);
    }
  }
  if (
    raw.holds !== undefined &&
    !(
      raw.holds &&
      typeof raw.holds === "object" &&
      Object.entries(raw.holds).every(
        ([k, v]) => okName(k) && num(v) && v > 0 && v <= 1e8,
      )
    )
  ) {
    bad.push('"holds" must give kg by kind of store, like { "ore": 500 }');
  }
  if (raw.carries !== undefined) {
    const c = raw.carries;
    const sums: Record<string, number> = {};
    if (
      !c ||
      typeof c !== "object" ||
      Array.isArray(c) ||
      Object.keys(c).length > 20 ||
      !Object.entries(c).every(([k, v]) => okName(k) && num(v) && v > 0)
    ) {
      bad.push(
        '"carries" must give the kg it is launched with by resource, like { "water": 100 }',
      );
    } else {
      for (const [id, kg] of Object.entries<number>(c)) {
        const s = ensureResource(id) ? RESOURCES.get(id)!.store : undefined;
        if (!s) bad.push(`carries: nothing is called "${id}"`);
        else sums[s] = (sums[s] ?? 0) + kg;
      }
      for (const [s, kg] of Object.entries(sums)) {
        if (kg > (raw.holds?.[s] ?? 0) * 1.001) {
          // Two choices that each fit may not together: then it starts with what there is room for.
          if (picks && raw.holds?.[s]) {
            raw = {
              ...raw,
              carries: Object.fromEntries(
                Object.entries<number>(raw.carries).map(([id, x]) => [
                  id,
                  RESOURCES.get(id)?.store === s ? (x * raw.holds[s]) / kg : x,
                ]),
              ),
            };
          } else bad.push(`carries: more ${s} than it "holds"`);
        }
      }
    }
  }
  bad.push(...badPacks(raw));
  if (raw.power?.make !== undefined && !raw.power.source)
    bad.push("power.make needs power.source");
  if (raw.point !== undefined) {
    if (
      !Array.isArray(raw.point) ||
      !raw.point.length ||
      raw.point.length > 4
    ) {
      bad.push('"point" must be a list of 1 to 4 pieces that turn');
    } else if (!raw.model)
      bad.push('"point" needs a "model" with the pieces that turn');
    else {
      raw.point.forEach((x: any, i: number) => {
        const say = (s: string) => bad.push(`point ${i + 1}: ${s}`);
        if (!x || typeof x !== "object")
          return say("must be { piece, axis, face, at }");
        for (const k of Object.keys(x)) {
          if (!["piece", "axis", "face", "at", "range"].includes(k))
            say(`unknown field "${k}"`);
        }
        if (typeof x.piece !== "string" || !x.piece)
          say('"piece" must be the name of a piece of the model');
        for (const k of ["axis", "face"]) {
          const wrong = way(x[k]);
          if (wrong) say(`"${k}" ${wrong}`);
        }
        if (!way(x.axis) && !way(x.face)) {
          const a = unit(x.axis);
          const f = unit(x.face);
          if (Math.abs(a[0] * f[0] + a[1] * f[1] + a[2] * f[2]) > 0.999) {
            say('"face" can\'t lie along "axis": turning would not move it');
          }
        }
        if (typeof x.at === "string" && /^[\w-]+\.[\w-]+$/.test(x.at)) {
          if (!hasAim(x.at)) {
            console.warn(
              `${id}: nothing called "${x.at}" to point at now (its plugin is off or missing). The piece stays at rest.`,
            );
          }
        } else if (!hasAim(x.at))
          say(`"at" must be one of ${aimNames().join(", ")}`);
        if (
          x.range !== undefined &&
          !(
            Array.isArray(x.range) &&
            x.range.length === 2 &&
            x.range.every(num) &&
            x.range[0] <= x.range[1] &&
            x.range[1] - x.range[0] <= 360
          )
        ) {
          say('"range" must be [least, most], in degrees');
        }
      });
    }
  }
  if (raw.rotors !== undefined) {
    const wrong = badRotors(raw.rotors, way);
    if (wrong) bad.push(`"rotors" ${wrong}`);
    else if (!raw.model || !raw.engine)
      bad.push(
        '"rotors" needs an "engine" and a "model" with the pieces that turn',
      );
  }
  const wide = (v: unknown) => num(v) && v > 0 && v <= MOST.rTop;
  portsBad(raw, bad);
  if (
    raw.feet !== undefined &&
    !(
      Array.isArray(raw.feet) &&
      raw.feet.length <= 8 &&
      raw.feet.every(
        (x: any) =>
          isVec(x?.at) &&
          num(x.reach) &&
          x.reach > 0 &&
          x.reach <= 10 &&
          (x.down === undefined ||
            (isVec(x.down) && Math.abs(Math.hypot(...x.down) - 1) < 0.01)),
      )
    )
  ) {
    bad.push(
      '"feet" must be a list of { at, reach, down? }, 8 at most, reach 10 m at most',
    );
  }
  hatchesBad(raw.hatches, wide, bad);
  if (
    raw.flanks !== undefined &&
    !(
      Array.isArray(raw.flanks) &&
      raw.flanks.length <= MOST_NODES &&
      raw.flanks.every((x: any) => isVec(x?.at) && wide(x.size))
    )
  ) {
    bad.push('"flanks" must be a list of { at, size }');
  }
  if (raw.through !== undefined) flag("through");
  if (raw.nodes !== undefined) {
    const n = raw.nodes;
    const say = (s: string) => bad.push(`nodes: ${s}`);
    if (
      !n ||
      typeof n !== "object" ||
      Array.isArray(n) ||
      !Object.keys(n).length ||
      Object.keys(n).length > MOST_NODES
    ) {
      say(`must be 1 to ${MOST_NODES} points, each { at, dir, size }`);
    } else {
      for (const [k, x] of Object.entries<any>(n)) {
        const at = `"${k}"`;
        if (!NODE_NAME.test(k) || ["top", "bottom", "surface"].includes(k)) {
          say(
            `${at} may only have letters, digits, _ and -, 40 at most, and can't be top, bottom or surface`,
          );
        }
        if (!x || typeof x !== "object") {
          say(`${at} must be { at, dir, size }`);
          continue;
        }
        for (const f of Object.keys(x))
          if (oddField(f, x[f])) say(`${at}: unknown field "${f}"`);
        if (!isVec(x.at)) say(`${at}: "at" must be [x, y, z]`);
        else if (
          x.at.some(
            (v: number, i: number) =>
              Math.abs(v) > (i === 1 ? MOST.h : MOST.rTop),
          )
        ) {
          say(`${at}: "at" is too far from the part`);
        }
        const w = way(x.dir);
        if (w) say(`${at}: "dir" ${w}`);
        if (
          x.size !== undefined &&
          !(num(x.size) && x.size > 0 && x.size <= MOST.rTop)
        ) {
          say(`${at}: "size" must be more than 0, at most ${MOST.rTop}`);
        }
      }
    }
  }
  const rBot = number("rBot", undefined);
  const d: PartDef = {
    ...raw,
    id,
    name,
    short: text("short", name),
    kind,
    desc: text("desc", ""),
    look: raw.look ?? "white",
    sources: raw.sources ?? [],
    mass: number("mass", undefined),
    prop: number("prop", 0),
    h: number("h", undefined, 0, true),
    rTop: number("rTop", undefined),
    rBot,
    top: flag("top"),
    bottom: flag("bottom"),
    srf: flag("srf"),
    srfTarget: flag("srfTarget"),
    srfR: number("srfR", rBot),
  };
  for (const k of [
    "srfY",
    "front",
    "mono",
    "maxTemp",
    "shieldTemp",
    "ablator",
    "maxG",
    "push",
    "explosive",
    "bursts",
    "floats",
    "price",
    "brace",
  ])
    if (raw[k] !== undefined) number(k, undefined);
  bad.push(...badFuel(raw.fuel, d.prop));
  if (raw.crash !== undefined) number("crash", undefined, 0.5);
  if (raw.tough !== undefined) flag("tough");
  for (const k of ["bay", "seeThrough", "hidden"])
    if (raw[k] !== undefined) flag(k);
  const mouth = raw.intake;
  if (
    mouth !== undefined &&
    typeof mouth !== "boolean" &&
    !(
      mouth &&
      Object.keys(mouth).join() === "area" &&
      mouth.area > 0 &&
      mouth.area <= 1e4
    )
  )
    bad.push('"intake" must be true, false or { area }, m² above 0');
  if (
    raw.alien !== undefined &&
    !(typeof raw.alien === "string" && /^\w{1,20}$/.test(raw.alien))
  ) {
    bad.push('"alien" must be the name of a step');
  }
  if (
    raw.inflates !== undefined &&
    !(
      typeof raw.inflates === "string" &&
      /^[\w.-]+$/.test(raw.inflates) &&
      raw.crew &&
      raw.modules?.deploy
    )
  ) {
    bad.push(
      '"inflates" must be the id of a part, on a part with "crew" and the "deploy" module',
    );
  }
  if (raw.unfolds !== undefined) {
    flag("unfolds");
    if (!raw.crew || !raw.modules?.deploy)
      bad.push('"unfolds" is for a part with "crew" and the "deploy" module');
  }
  if (raw.category !== undefined) d.category = text("category");
  if (
    raw.shape !== undefined &&
    ![
      "node",
      "habitat",
      "lab",
      "airlock",
      "cupola",
      "truss",
      "cube",
      "girder",
      "beam",
      "panel",
      "hub",
      "dockhub",
      "dockinline",
      "dockshield",
      "claw",
      "coupler",
      "openbay",
      "reactor",
      "reactorfin",
      "lighttank",
      "radiator",
      "dish",
      "rack",
      "depot",
      "gyro",
      "flywheel",
      "seat",
      "frame",
      "bed",
      "crate",
      "stowage",
      "lockerbox",
      "pack",
      "rollbar",
      "cockpit",
      "canopy",
      "flightdeck",
      "cabin",
      "hold",
      "propeller",
      "jet",
      "scoop",
      "inlet",
      "lifepod",
      "lifebag",
      "raftpack",
      "raft",
      "duolander",
      "duorover",
      "duolong",
      "shuttlenose",
      "shuttlebay",
      "shuttleadapter",
      "doubledelta",
      "deltawing",
      "splitfin",
      "bogie",
      "twin",
      "twinnose",
      "wedgenose",
      "wedgecabin",
      "wedgebody",
      "wedgebay",
      "wedgeadapter",
      "wedgetwin",
      "shuttlemount",
      "shuttleramp",
      "shuttletail",
      "shuttlestep",
      "wedgetail",
      "uptail",
      "sidepack",
    ].includes(raw.shape)
  ) {
    bad.push(
      '"shape" must be node, habitat, lab, airlock, cupola, truss, cube, girder, beam, panel, hub, dockshield, claw, coupler, openbay, reactor, reactorfin, lighttank, radiator, dish, rack, depot, gyro, flywheel, seat, frame, bed, crate, stowage, lockerbox, pack, rollbar, cockpit, canopy, flightdeck, cabin, hold, propeller, jet, scoop, inlet, lifepod, lifebag, raftpack, raft, duolander, duorover, duolong, shuttlenose, shuttlebay, shuttleadapter, doubledelta, deltawing, splitfin, bogie, twin, twinnose, wedgenose, wedgecabin, wedgebody, wedgebay, wedgeadapter, wedgetwin, shuttlemount, shuttleramp, shuttletail, shuttlestep, wedgetail, uptail or sidepack',
    );
  }
  if (
    raw.box !== undefined &&
    !(
      Array.isArray(raw.box) &&
      raw.box.length === 2 &&
      raw.box.every((x: unknown) => num(x) && x > 0 && x <= MOST.rTop)
    )
  ) {
    bad.push('"box" must be [half width, half depth], both more than 0');
  }
  if (
    raw.flatSide !== undefined &&
    !(
      Array.isArray(raw.box) &&
      Array.isArray(raw.flatSide) &&
      raw.flatSide.length === 2 &&
      raw.flatSide.every(
        (x: unknown) => num(x) && Math.abs(x) <= raw.box[1] + 1e-9,
      ) &&
      raw.flatSide[0] < raw.flatSide[1]
    )
  ) {
    bad.push(
      '"flatSide" must be [from, to] along the depth of its "box", from the less',
    );
  }
  if (raw.model !== undefined && !/^[\w.-]+\.glb$/.test(raw.model))
    bad.push('"model" must be the name of a .glb file');
  for (const k of ["like", "art"])
    if (raw[k] !== undefined && !/^[\w.-]*$/.test(raw[k]))
      bad.push(`"${k}" must be a name`);
  if (raw.modelAt !== undefined && !isVec(raw.modelAt))
    bad.push('"modelAt" must be [x, y, z]');
  if (raw.fin?.dihedral !== undefined && kind !== "fin")
    bad.push('"fin.dihedral" is only for a part of kind "fin"');
  if (raw.crew?.needs > raw.crew?.seats)
    bad.push('"crew.needs" must be at most its "seats"');
  if (
    raw.sas !== undefined &&
    !(
      Array.isArray(raw.sas) &&
      raw.sas.every((m: unknown) =>
        (HOLDS as readonly unknown[]).includes(m),
      ) &&
      new Set(raw.sas).size === raw.sas.length
    )
  )
    bad.push(`"sas" must be a list of ${HOLDS.join(", ")}, none twice`);
  for (const k of ["massAt", "liftAt"]) {
    const v = raw[k];
    const big = Math.max(
      ...[raw.h, raw.rTop, raw.rBot, ...(raw.box ?? [])].filter(num),
      0,
    );
    if (v === undefined) continue;
    if (!isVec(v)) bad.push(`"${k}" must be [x, y, z]`);
    else if (v.some((x: number) => !(Math.abs(x) <= big)))
      bad.push(`"${k}" must be within ${big} m of the part's middle`);
  }
  bad.push(...badDress(raw));
  if (
    raw.origin !== undefined &&
    !(
      isVec(raw.origin?.at) &&
      Array.isArray(raw.origin.turn) &&
      raw.origin.turn.length === 4 &&
      raw.origin.turn.every(num) &&
      Math.abs(Math.hypot(...raw.origin.turn) - 1) < 0.01 &&
      !over(raw.origin.at, 1000) &&
      (raw.origin.fit === undefined || num(raw.origin.fit))
    )
  ) {
    bad.push('"origin" must be { at: [x, y, z], turn: [x, y, z, w] }');
  }
  if (raw.versions !== undefined && !picks) checkVersions(raw, bad);
  // Every parachute can open by itself, whether or not its file says how low.
  const own =
    kind === "chute" && !raw.modules?.autoOpen
      ? { ...raw.modules, autoOpen: {} }
      : raw.modules;
  // So can engines, flaps, thrusters and wheels be told how to work.
  const tuning = bad.length ? {} : tuningOf(raw);
  const modules = Object.keys(tuning).length ? { ...tuning, ...own } : own;
  if (!bad.length && raw.engine?.modes) {
    d.engine = {
      ...raw.engine,
      modes: raw.engine.modes.map((m: any) => ({
        ...m,
        name: safeText(m.name),
      })),
    };
  }
  if (!bad.length && raw.rotors)
    d.rotors = raw.rotors.map((x: any) => ({ ...x, axis: unit(x.axis) }));
  if (!bad.length && raw.point)
    d.point = raw.point.map((x: any) => ({
      ...x,
      axis: unit(x.axis),
      face: unit(x.face),
    }));
  if (!bad.length && raw.crew?.sit) {
    const more = raw.crew.sit.more?.map((m: any) => ({
      at: m.at,
      face: unit(m.face),
    }));
    d.crew = {
      ...raw.crew,
      sit: {
        ...raw.crew.sit,
        up: unit(raw.crew.sit.up),
        face: unit(raw.crew.sit.face),
        ...(more && { more }),
      },
    };
  }
  if (!bad.length && raw.nodes) {
    d.nodes = Object.fromEntries(
      Object.entries<any>(raw.nodes).map(([k, x]) => {
        const dir = unit(x.dir);
        return [
          k,
          {
            at: [...x.at] as [number, number, number],
            dir,
            size: x.size ?? (dir[1] < 0 ? d.rBot : d.rTop),
            ...guessed(x),
          },
        ];
      }),
    );
  }
  if (!bad.length && raw.power?.face)
    d.power = { ...raw.power, face: unit(raw.power.face) };
  if (modules !== undefined) d.modules = readModules(modules, bad);
  if (raw.glow !== undefined) {
    const wrong = badGlow(raw.glow, modules);
    if (wrong) bad.push(`glow ${wrong}`);
    else if (!raw.model) bad.push('"glow" needs a "model" to glow');
    else
      d.glow = raw.glow.map((g: any) => ({
        ...g,
        keys: g.keys.map((k: unknown[]) => [...k]),
      }));
  }
  for (const e of d.engine ? [d.engine, ...(d.engine.modes ?? [])] : []) {
    if (
      Array.isArray(e.nozzles) &&
      !e.nozzles.length &&
      d.shape !== "propeller" &&
      !d.model
    ) {
      bad.push(
        '"nozzles" may be empty only with the shape "propeller" or a model',
      );
    }
    if (
      e.air &&
      e.air.fuel === false &&
      (e.watts ?? d.engine!.watts) === undefined
    ) {
      bad.push(
        'an engine with "fuel": false needs "watts" (0: a reactor of its own heats the air)',
      );
    }
  }
  if (kind === "solid" && d.engine && !d.engine.nozzles?.length)
    bad.push("a solid motor needs a nozzle");
  if (
    kind === "leg" &&
    d.modules?.deploy &&
    d.modules.deploy.group !== "gear"
  ) {
    bad.push('a leg\'s deploy module needs "group": "gear" (the G key)');
  }
  if (!d.top && !d.bottom && !d.srf && !raw.nodes) {
    bad.push(
      'it can\'t attach to anything: set "top", "bottom" or "srf" to true, or give it "nodes"',
    );
  }
  if (plugin) d.plugin = plugin;
  if (bad.length) throw new Error(bad.join("; "));
  if (raw.versions) {
    const hides = hiddenIn(raw.versions, picks ?? {});
    if (hides.length) d.hides = hides;
    if (!picks) {
      for (const c of Object.values(d.versions!)) {
        c.name = safeText(c.name);
        for (const o of Object.values(c.options)) o.name = safeText(o.name);
      }
      // Each option has to make a part that works.
      for (const [c, x] of Object.entries(d.versions!)) {
        for (const o of Object.keys(x.options).slice(1)) {
          try {
            readPart(versionOf(raw, { [c]: o }), id, plugin, { [c]: o });
          } catch (e) {
            throw new Error(
              `versions: "${c}" "${o}": ${(e as Error).message}`,
              { cause: e },
            );
          }
        }
      }
    }
  }
  return d;
}
