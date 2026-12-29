import { at, type Curve } from "./curve";
import { HOLDABLE, PROPELLANTS } from "./propellants";
import { unscaled } from "./scaleName";
import { isPlanId } from "./shapedWing";
import ours from "./parts/shield.S.json";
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
  inFlight?: true; // it can be changed on a flying ship (weld.ts refill)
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
  "price",
];
const ADDS = ["mass", "prop", "mono"];
/** What an option may set of a choice that is open in flight: nothing that changes the ship's shape or what its modules remember. */
const IN_FLIGHT = ["prop", "fuel", "mono", "mass", "holds", "carries", "desc"];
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
    if (c === BUILT && builtFor(versions, picks)) {
      out[c] = o;
      continue;
    }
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
    if (x.inFlight !== undefined && x.inFlight !== true)
      say(`"${c}": "inFlight" must be true, or left out`);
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
            else if (x.inFlight && !IN_FLIGHT.includes(k))
              say(`${at}: "set" can't change "${k}" in flight`);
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

/** The choice of how much ablator a heat shield flies with, which every shield gets that has none of its own. */
export const ABLATOR = "ablator";
/**
 * kg/m² of ablator on the underside of a part whose file doesn't say, if that is a heat shield (a mod's, an imported one): what
 * ours have, and no more than four tenths of what it weighs.
 */
export const shieldLoad = (d: {
  shieldTemp?: number;
  mass: number;
  rBot: number;
}) =>
  d.shieldTemp
    ? Math.min(
        ours.ablator,
        (0.4 * d.mass) / Math.max(Math.PI * d.rBot ** 2, 0.01),
      )
    : 0;
/**
 * A heat shield's file with that choice: a tenth to all of the most it can hold, which is twice what the file says. What the file
 * says (50%) comes first, so that the part's name leaves it out. The rest weigh as much more or less. The ids are for good.
 */
export function withAblator(raw: any): any {
  if (!isObj(raw) || raw.kind !== "shield") return raw;
  const { mass, rBot, versions: own = {} } = raw;
  if (!(mass > 0) || !(rBot > 0) || !isObj(own)) return raw;
  const usual = raw.ablator ?? shieldLoad({ ...raw, mass, rBot });
  if (
    !(usual > 0 && usual <= 100) || // (a part may have 200: partFile.ts)
    Object.hasOwn(own, ABLATOR) ||
    Object.keys(own).length >= 8 ||
    Object.values(own).some(
      (c) =>
        !isObj(c?.options) ||
        Object.values<any>(c.options).some(
          (o) => o?.set?.ablator !== undefined || o?.set?.rBot !== undefined,
        ),
    )
  )
    return raw;
  const options: Record<string, Option> = { a50: { name: "50%" } };
  for (let n = 100; n >= 10; n -= 10) {
    if (n === 50) continue;
    const load = Math.round((usual * n) / 5) / 10;
    const more = (load - usual) * Math.PI * rBot ** 2;
    options[`a${n}`] = {
      name: `${n}%`,
      set: { ablator: load },
      add: { mass: Math.round(more * 10) / 10 },
    };
  }
  return {
    ...raw,
    versions: { ...own, [ABLATOR]: { name: "Ablator", options } },
  };
}

/** The choice of how far a wing's tips are raised or lowered, which every flat wing (kind `fin`) gets that has none of its own. */
export const DIHEDRAL = "dihedral";
/** A flat wing's file with that choice: 10° down to 10° up in steps of 2. As the file has it comes first, so that the part's name leaves it out. The ids are for good. */
export function withDihedral(raw: any): any {
  if (
    !isObj(raw) ||
    raw.kind !== "fin" ||
    !isObj(raw.fin) ||
    raw.fin.shape !== "plate"
  )
    return raw;
  const own = raw.versions ?? {};
  if (
    !isObj(own) ||
    Object.hasOwn(own, DIHEDRAL) ||
    Object.keys(own).length >= 8 ||
    Object.values(own).some(
      (c) =>
        !isObj(c?.options) ||
        Object.values<any>(c.options).some(
          (o) =>
            o?.set?.fin === null ||
            o?.set?.fin?.dihedral !== undefined ||
            o?.set?.fin?.shape !== undefined, // (one that takes the wing away, or makes another thing of it)
        ),
    )
  )
    return raw;
  const at = raw.fin.dihedral ?? 0;
  const said = (n: number) =>
    n > 0 ? `${n}° up` : n < 0 ? `${-n}° down` : "Level";
  const id = (n: number) => (n < 0 ? `d${-n}` : `u${n}`);
  const options: Record<string, Option> = { [id(at)]: { name: said(at) } };
  for (let n = 10; n >= -10; n -= 2)
    if (n !== at)
      options[id(n)] = { name: said(n), set: { fin: { dihedral: n } } };
  return {
    ...raw,
    versions: { ...own, [DIHEDRAL]: { name: "Dihedral", options } },
  };
}

/** The choice of what a tank holds, which every tank with a fuel of its own gets: the same volume, filled with another kind (propellants.ts). */
export const HOLDS = "holds";
/**
 * In a version's name beside that choice: what a tank refilled in flight was built for. Its walls are still those. It is no
 * choice of the builder's, and no part file has it.
 */
export const BUILT = "built";
/** What a tank by these picks was built for, if that is another kind than it holds now. */
export function builtFor(versions: Versions, picks: Picks): string | undefined {
  const holds = Object.hasOwn(versions, HOLDS) ? versions[HOLDS] : undefined;
  if (!holds?.inFlight || Object.hasOwn(versions, BUILT)) return undefined;
  const built = Object.hasOwn(picks, BUILT) ? picks[BUILT] : undefined;
  return built !== undefined &&
    Object.hasOwn(holds.options, built) &&
    built !== chosenOf(versions, picks)[HOLDS]
    ? built
    : undefined;
}
/** The picks of a tank that is filled with another kind in flight: its walls stay those it was built with. */
export const refilled = (
  versions: Versions,
  picks: Picks,
  held: string,
): Picks => ({
  ...picks,
  [HOLDS]: held,
  [BUILT]: builtFor(versions, picks) ?? chosenOf(versions, picks)[HOLDS],
});
/**
 * What an empty tank weighs as a share of what it holds, by its size in m³, straight lines between. Each point is read off our own
 * tanks near that size, mass / prop in their files, rounded. By size, as walls can't get thinner in a small tank: ours go from 10.7%
 * to 4.1%, and one share for all would put a big one below and a small one above what hydrolox tanks weigh.
 */
const DENSE: Curve = [
  [0.28, 0.107], // kXS1 30/280 = 0.107, sXS1 35/320 = 0.109
  [0.56, 0.089], // kXS2 50/560 = 0.089
  [2.3, 0.068], // kXM2 160/2300 = 0.070, sXM2 170/2600 = 0.065
  [5, 0.062], // kXM4 290/4500 = 0.064, k2 320/5100 = 0.063, s2 330/5800 = 0.057: 0.061 in the middle
  [15, 0.059], // k6 900/15300 = 0.059, sM4 1200/20000 = 0.060
  [36, 0.0555], // kM8 2000/36000 = 0.0556
  [86, 0.05], // kL8 4300/86000 = 0.050
  [180, 0.048], // kL16 8200/172000 = 0.0477, kH10 9000/185000 = 0.0486
  [700, 0.0415], // kXL24 28000/680000 = 0.0412
];
const SHARE: Record<string, Curve> = {
  hydrolox: [
    // h6 530/5300 = 0.100, hM8 1300/12500 = 0.104, hXM4 170/1600 = 0.106. The lowest: a kM4 is 1.045 times the usual, and 1.045 × 0.1
    // is the 10.5% that such tanks weigh at most.
    [36, 0.1],
    [180, 0.0975], // hL16 6000/60000 = 0.100, hXL8 (226 m³) 7500/79000 = 0.095: the middle
    // hXL20 (566 m³) 17000/198000 = 0.086, hH14 (257 m³) 8000/90000 = 0.089. A little over them: kXL12 (340 m³) is 0.927 times the usual,
    // and 0.927 × 0.0947 = 8.8% stays over the 8.5% that such tanks weigh at least.
    [700, 0.0885],
  ],
  hydrogen: [[0, 0.12]], // lM8 240/1980 = 0.121, lL16 1200/9960 = 0.120, lXL20 3700/31000 = 0.119
};
/**
 * What a tank weighs beyond this many times the usual for its kind and size is no tank but a plane's hull or a depot's fittings, and
 * stays whatever it holds. It lies between our heaviest plain tank, hXM4 (0.10625 / 0.1 = 1.06 times), and the lightest of the others,
 * depot.L (0.14 / 0.0999 = 1.40; the planes' are 1.6 to 2.1). Without it fuse.tank, a hull 1.2 m wide and 1.2 m long, would weigh
 * 17.5 kg × 0.12 × 0.175 / 0.107 = 3.4 kg with hydrogen in it: over its 6.8 m² 0.5 kg/m², aluminium 0.2 mm thick.
 */
const TANK_MOST = 1.15;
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
  // The walls go with what they hold: its weight × the usual share for that kind × how light this tank is for its own kind.
  const usual = (id: string, kg: number) => kg * at(SHARE[id] ?? DENSE, volume);
  const mass = raw.mass > 0 ? raw.mass : 0;
  const light = Math.min(TANK_MOST, mass / usual(raw.fuel, raw.prop));
  const more = (id: string, kg: number) =>
    Math.round(light * (usual(id, kg) - usual(raw.fuel, raw.prop)) * 10) / 10;
  const options: Record<string, Option> = {
    [raw.fuel]: { name: was.name },
  };
  for (const id of HOLDABLE) {
    if (id !== raw.fuel) {
      const kg = Math.round(volume * PROPELLANTS[id].density!);
      options[id] = {
        name: PROPELLANTS[id].name,
        set: { fuel: id, prop: kg },
        ...(more(id, kg) ? { add: { mass: more(id, kg) } } : {}),
      };
    }
  }
  return {
    ...raw,
    versions: { ...own, [HOLDS]: { name: "Holds", inFlight: true, options } },
  };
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
  const built = builtFor(versions ?? {}, picks);
  if (built) said.push(`${BUILT}=${built}`);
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
  // Metal can't appear or go in flight: a refilled tank keeps its weight, and takes only as much as its walls carry.
  const built = builtFor(versions, picks);
  if (built) {
    const { [BUILT]: _was, ...rest } = picks;
    const { mass } = versionOf(raw, { ...rest, [HOLDS]: built });
    if (out.mass > mass) out.prop = Math.round((out.prop * mass) / out.mass);
    out.mass = mass;
  }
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
