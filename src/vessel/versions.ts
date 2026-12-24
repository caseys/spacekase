import { HOLDABLE, PROPELLANTS } from "./propellants";
import { unscaled } from "./scaleName";
import { isPlanId } from "./shapedWing";
/**
 * Versions of a part: choices the player makes in the builder, each with a few options (a bell, a tank's domes, a fender).
 * A chosen version is a part of its own, called "base@choice=option,choice=option": choices in the file's order, first options
 * left out. That way of writing it is for good: designs sent to the online world never change.
 */
export interface Option {
  name: string;
  show?: string[]; // pieces of the model that only this option (or another that names them) has
  set?: Record<string, any>; // fields in place of the part's own; blocks are merged, null takes one away
  add?: Record<string, number>; // added to the part's own, so that two choices can both change the mass
  as?: string[]; // names it had before: a design that has one of them gets this option
}
export interface Choice {
  name: string;
  as?: string[]; // names it had before
  options: Record<string, Option>;
}
export type Versions = Record<string, Choice>;
export type Picks = Record<string, string>;

const ID = /^(?!\d+$|__proto__$)[\w.-]{1,60}$/; // not a number alone: JSON would put those first
const NOT_SET = [
  "id",
  "name",
  "kind",
  "top",
  "bottom",
  "srf",
  "versions",
  "model",
  "point",
];
const ADDS = ["mass", "prop", "mono"];
/** What a point of a part (or of a ship's link to one) may be called. */
export const NODE_NAME = /^(?!__proto__$)[\w-]{1,40}$/;
/** An object with fields: not a list, nor null. */
export const isObj = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === "object" && !Array.isArray(v);

const aliasOk = (a: unknown) =>
  a === undefined ||
  (Array.isArray(a) &&
    a.length <= 60 &&
    a.every((s) => typeof s === "string" && ID.test(s)));
/** A design's picks by the names the part has now: one that used a name it had before (an "as") is found, else null. */
export function canonPicks(versions: Versions, picks: Picks): Picks | null {
  const out: Picks = {};
  for (const [c, o] of Object.entries(picks)) {
    const k = Object.keys(versions).find(
      (x) => x === c || versions[x].as?.includes(c),
    );
    if (k === undefined) return null;
    const opts = versions[k].options;
    const j = Object.keys(opts).find((x) => x === o || opts[x].as?.includes(o));
    if (j === undefined) return null;
    out[k] = j;
  }
  return out;
}

/** The picks a version's name makes by the names the part has now, the name that is right for them, and if the name is that version's (old: by a name the part had before, an "as"). */
export function picksNow(
  base: string,
  versions: Versions | undefined,
  id: string,
) {
  const asked = picksOf(id);
  const canon = canonPicks(versions ?? {}, asked);
  const picks = canon ?? asked;
  const is = versionId(base, versions, picks);
  const old = !!canon && JSON.stringify(canon) !== JSON.stringify(asked);
  const same = is === id || old;
  return { picks, is: same ? id : is, same };
}

/** What is wrong with a part file's "versions". */
export function checkVersions(raw: any, bad: string[]) {
  let shows = 0;
  const v = raw.versions;
  const say = (s: string) => bad.push(`versions: ${s}`);
  if (!isObj(v) || !Object.keys(v).length || Object.keys(v).length > 8) {
    return say("must be 1 to 8 choices, each { name, options }");
  }
  for (const [c, x] of Object.entries(v)) {
    if (!ID.test(c))
      say(
        `"${c}" may only have letters, digits, _ . and -, and not be a number alone`,
      );
    if (!isObj(x) || typeof x.name !== "string" || !isObj(x.options)) {
      say(`"${c}" must be { name, options }`);
      continue;
    }
    if (!aliasOk(x.as)) say(`"${c}": "as" must be a list of names`);
    const all = Object.entries(x.options);
    if (all.length < 2 || all.length > 60)
      say(`"${c}" must have 2 to 60 options`);
    for (const [o, y] of all) {
      const at = `"${c}" "${o}"`;
      if (!ID.test(o))
        say(
          `${at} may only have letters, digits, _ . and -, and not be a number alone`,
        );
      if (!isObj(y) || typeof y.name !== "string") {
        say(`${at} needs a "name"`);
        continue;
      }
      for (const k of Object.keys(y)) {
        if (!["name", "show", "set", "add", "as"].includes(k))
          say(`${at}: unknown field "${k}"`);
      }
      if (!aliasOk(y.as)) say(`${at}: "as" must be a list of names`);
      if (
        y.show !== undefined &&
        !(
          Array.isArray(y.show) &&
          y.show.length <= 100 &&
          y.show.every((s: unknown) => typeof s === "string" && s)
        )
      ) {
        say(`${at}: "show" must be a list of pieces of the model`);
      }
      shows += Array.isArray(y.show) ? y.show.length : 0;
      if (
        y.set !== undefined &&
        JSON.stringify(y.set).includes('"__proto__"')
      ) {
        say(`${at}: "set" has a field that can't be there`);
      }
      if (y.set !== undefined) {
        if (!isObj(y.set)) say(`${at}: "set" must be fields of the part`);
        else {
          for (const k of Object.keys(y.set))
            if (NOT_SET.includes(k)) say(`${at}: "set" can't change "${k}"`);
          // What a module remembers goes on from one version to the other, so both have the same ones.
          for (const k of Object.keys(
            isObj(y.set.modules) ? y.set.modules : {},
          )) {
            if (!isObj(raw.modules?.[k]))
              say(`${at}: "set" can only change modules the part has ("${k}")`);
          }
          if (y.set.modules === null)
            say(`${at}: "set" can't take its modules away`);
        }
      }
      if (
        y.add !== undefined &&
        !(
          isObj(y.add) &&
          Object.entries(y.add).every(
            ([k, n]) => ADDS.includes(k) && Number.isFinite(n),
          )
        )
      ) {
        say(`${at}: "add" must be numbers for ${ADDS.join(", ")}`);
      }
    }
  }
  if (shows > 1500) say("its options name more than 1500 pieces in all");
}

/** The choice of how much a tank is filled, which every tank gets that has no choices of its own. */
export const FILL = "fill";
/** A tank's, solid motor's or monopropellant tank's file, with that choice, after any of its own that leave what it holds alone: full, then down to a tenth. The ids are for good: designs name them. */
export function withFill(raw: any): any {
  if (!isObj(raw)) return raw;
  const own: Record<string, any> = raw.versions ?? {};
  if (
    !isObj(own) ||
    Object.hasOwn(own, FILL) ||
    Object.keys(own).length >= 8 ||
    Object.values(own).some(
      (c) =>
        !isObj(c?.options) ||
        Object.values<any>(c.options).some((o) =>
          ["prop", "mono"].some(
            (k) => o?.add?.[k] !== undefined || o?.set?.[k] !== undefined,
          ),
        ),
    )
  )
    return raw;
  const k =
    raw.kind === "mono"
      ? "mono"
      : raw.kind === "tank" || raw.kind === "solid"
        ? "prop"
        : null;
  if (!k || !(raw[k] > 0)) return raw;
  const options: Record<string, Option> = { f100: { name: "100%" } };
  for (let n = 90; n >= 10; n -= 10) {
    options[`f${n}`] = {
      name: `${n}%`,
      add: { [k]: -Math.round(raw[k] * (100 - n)) / 100 },
    };
  }
  return {
    ...raw,
    versions: { ...own, [FILL]: { name: "Propellant", options } },
  };
}

/** The choice of what a tank holds, which every tank with a fuel of its own gets: the same volume, filled with another kind (propellants.ts). */
export const HOLDS = "holds";
/** A tank's file with that choice, after the fill one. Its own kind comes first, so that the part's name leaves it out. */
export function withHolds(raw: any): any {
  if (!isObj(raw) || raw.kind !== "tank" || !(raw.prop > 0)) return raw;
  const own: Record<string, any> = raw.versions ?? {};
  const was = typeof raw.fuel === "string" ? PROPELLANTS[raw.fuel] : undefined;
  if (
    !was?.density ||
    !isObj(own) ||
    Object.hasOwn(own, HOLDS) ||
    Object.keys(own).length >= 8 ||
    Object.values(own).some(
      (c) =>
        !isObj(c?.options) ||
        Object.values<any>(c.options).some(
          (o) => o?.set?.prop !== undefined || o?.set?.fuel !== undefined,
        ),
    )
  )
    return raw;
  const volume = raw.prop / was.density;
  /** What holds more than the tank was made for needs stronger walls: 5% of the extra kg. Lighter contents change nothing. */
  const walls = (kg: number) =>
    Math.round(Math.max(0, kg - raw.prop) * 5) / 100;
  const options: Record<string, Option> = {
    [raw.fuel]: { name: was.name },
  };
  for (const id of HOLDABLE) {
    if (id !== raw.fuel) {
      const kg = Math.round(volume * PROPELLANTS[id].density!);
      options[id] = {
        name: PROPELLANTS[id].name,
        set: { fuel: id, prop: kg },
        ...(walls(kg) ? { add: { mass: walls(kg) } } : {}),
      };
    }
  }
  return { ...raw, versions: { ...own, [HOLDS]: { name: "Holds", options } } };
}

const first = (c: Choice) => Object.keys(c.options)[0];
/** The name of a version. Unknown choices and options are left out. */
export function versionId(
  base: string,
  versions: Versions | undefined,
  picks: Picks,
): string {
  const said = Object.entries(versions ?? {})
    .filter(
      ([c, x]) =>
        Object.hasOwn(picks, c) &&
        Object.hasOwn(x.options, picks[c]) &&
        picks[c] !== first(x),
    )
    .map(([c]) => `${c}=${picks[c]}`);
  return said.length ? `${base}@${said.join(",")}` : base;
}
/** The part a name is of: without its version and size, or a shaped wing's outline (shapedWing.ts). */
export const baseId = (id: string) =>
  isPlanId(id) ? id.slice(0, id.indexOf("_")) : unscaled(id).split("@", 1)[0];
/** What a name says was chosen, right or not. */
export const picksOf = (id: string): Picks =>
  Object.fromEntries(
    unscaled(id)
      .slice(baseId(id).length + 1)
      .split(",")
      .filter(Boolean)
      .map((s) => {
        const i = s.indexOf("=");
        return [s.slice(0, i), s.slice(i + 1)];
      }),
  );
/** Every choice, with the option this version has. */
export const chosenOf = (versions: Versions, picks: Picks): Picks =>
  Object.fromEntries(
    Object.entries(versions).map(([c, x]) => [
      c,
      Object.hasOwn(picks, c) && Object.hasOwn(x.options, picks[c])
        ? picks[c]
        : first(x),
    ]),
  );

/** Pieces of the model that this version doesn't have. */
export function hiddenIn(versions: Versions, picks: Picks): string[] {
  const now = chosenOf(versions, picks);
  const shown = new Set(
    Object.entries(versions).flatMap(([c, x]) => x.options[now[c]].show ?? []),
  );
  return [
    ...new Set(
      Object.values(versions).flatMap((x) =>
        Object.values(x.options).flatMap((o) => o.show ?? []),
      ),
    ),
  ].filter((n) => !shown.has(n));
}
const merged = (a: any, b: any): any => {
  if (!isObj(a) || !isObj(b)) return b;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (k === "__proto__") continue;
    else if (v === null) delete out[k];
    else out[k] = merged(a[k], v);
  }
  return out;
};
/** A part file as this version has it. */
export function versionOf(raw: any, picks: Picks): any {
  const versions: Versions = raw.versions;
  const now = chosenOf(versions, picks);
  const on = Object.entries(versions).map(([c, x]) => x.options[now[c]]);
  const { versions: _, ...own } = raw;
  let out: any = structuredClone(own);
  for (const o of on) if (o.set) out = merged(out, o.set);
  // A choice may size points another one took away: those stay away.
  if (isObj(out.nodes))
    for (const [k, n] of Object.entries<any>(out.nodes))
      if (!isObj(n) || !n.at) delete out.nodes[k];
  // What a fill takes off is a share of what the part holds now, whatever it holds.
  const of = raw.prop > 0 && out.prop !== raw.prop ? out.prop / raw.prop : 1;
  for (const o of on)
    for (const [k, n] of Object.entries(o.add ?? {}))
      out[k] = Math.max(0, (out[k] ?? 0) + (k === "prop" ? n * of : n));
  out.versions = versions; // shared: it can be long
  return out;
}

/** A tank that holds another kind than its own is named for what it holds: "Kerolox tank 2.4 × 4 m" holding Hydrolox is a Hydrolox tank. */
export function holdNames(
  raw: any,
  picks: Picks,
): { name?: string; short?: string } {
  const held = picks[HOLDS];
  if (!held || held === raw.fuel) return {};
  const was = PROPELLANTS[raw.fuel].name;
  const named = (name: string) =>
    name.toLowerCase().startsWith(was.toLowerCase())
      ? PROPELLANTS[held].name + name.slice(was.length)
      : `${name} (${PROPELLANTS[held].name})`;
  return { name: named(raw.name), short: named(raw.short ?? raw.name) };
}
