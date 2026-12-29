import type { PartDef, PartKind } from "./catalog";
import type { Compiled } from "./craft";
import { keyOf } from "./propellants";
import type { FlightSave } from "../sim/protocol";
import { RESOURCES } from "./resources";

/**
 * The stand-in for a part that only its owner has: a plain grey body of the same size, kind and weight. It comes with a
 * design that a stranger sent, so every bit of it is checked: kinds from a fixed list, sizes and mass within what a part
 * file may have (partFile.ts), plain numbers and flags only. Its name says all of it (see standId), so there is no table
 * to fill and nothing to outlive the design it came in with.
 */
export interface Stand {
  kind: PartKind;
  h: number;
  rTop: number;
  rBot: number;
  srfR: number;
  srfY?: number;
  mass: number;
  top: boolean;
  bottom: boolean;
  srf: boolean;
  srfTarget: boolean;
  /** Flat-sided: its half width and half depth (PartDef.box). */
  box?: [number, number];
  /** The name of what it stands in for, when that is a part we have nothing for (a KSP ship's): letters, digits, . _ - */
  of?: string;
}
/** What a stand-in's "of" may be. */
const OF = /^[\w.-]{1,40}$/;
export const STAND_KINDS: PartKind[] = [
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
const KEYS = [
  "kind",
  "h",
  "rTop",
  "rBot",
  "srfR",
  "srfY",
  "mass",
  "top",
  "bottom",
  "srf",
  "srfTarget",
  "box",
  "of",
];
/** The most a part file may have of these (partFile.ts MOST): far above any real one. */
const MOST = { h: 200, r: 60, srfY: 200, mass: 1e7 };
const round = (x: number) => Math.round(x * 1000) / 1000 + 0; // + 0: no minus zero
const at = (x: unknown, most: number, least = 0) =>
  typeof x === "number" &&
  Number.isFinite(x) &&
  round(x) >= least &&
  round(x) <= most;

/** What a stranger's stand-in has to be: exactly these fields, nothing else, all in range. null: it isn't. */
export function checkStand(x: unknown): Stand | null {
  if (!x || typeof x !== "object" || Array.isArray(x)) return null;
  const s = x as Record<string, unknown>;
  const keys = Object.keys(s);
  if (keys.length > KEYS.length || keys.some((k) => !KEYS.includes(k)))
    return null;
  if (
    !STAND_KINDS.includes(s.kind as PartKind) ||
    !at(s.h, MOST.h, 0.001) ||
    !at(s.rTop, MOST.r) ||
    !at(s.rBot, MOST.r) ||
    !at(s.srfR, MOST.r) ||
    !at(s.mass, MOST.mass)
  ) {
    return null;
  }
  if (s.srfY !== undefined && !at(s.srfY, MOST.srfY)) return null;
  for (const k of ["top", "bottom", "srf", "srfTarget"])
    if (typeof s[k] !== "boolean") return null;
  if (s.of !== undefined && !(typeof s.of === "string" && OF.test(s.of)))
    return null;
  const box = s.box as unknown[] | undefined;
  if (
    box !== undefined &&
    !(
      Array.isArray(box) &&
      box.length === 2 &&
      box.every((x) => at(x, MOST.r, 0.001))
    )
  )
    return null;
  if (!s.top && !s.bottom && !s.srf) return null; // it couldn't be fixed to anything
  return {
    kind: s.kind as PartKind,
    h: round(s.h as number),
    rTop: round(s.rTop as number),
    rBot: round(s.rBot as number),
    srfR: round(s.srfR as number),
    ...(s.srfY === undefined ? {} : { srfY: round(s.srfY as number) }),
    mass: round(s.mass as number),
    top: s.top as boolean,
    bottom: s.bottom as boolean,
    srf: s.srf as boolean,
    srfTarget: s.srfTarget as boolean,
    ...(box === undefined
      ? {}
      : { box: [round(box[0] as number), round(box[1] as number)] }),
    ...(s.of === undefined ? {} : { of: s.of }),
  };
}
/** What to tell of one's own part: just enough to place it and draw a plain body. */
export function standOf(d: PartDef): Stand {
  const s = {
    kind: d.kind,
    h: d.h,
    rTop: d.rTop,
    rBot: d.rBot,
    srfR: d.srfR,
    ...(d.srfY === undefined ? {} : { srfY: d.srfY }),
    mass: d.mass,
    top: d.top,
    bottom: d.bottom,
    srf: d.srf,
    srfTarget: d.srfTarget,
  };
  // A real part is within the limits; a mod that isn't gets the nearest there is.
  const lim = (x: number, most: number, least = 0) =>
    Math.min(most, Math.max(least, round(x)));
  return {
    ...s,
    h: lim(s.h, MOST.h, 0.001),
    rTop: lim(s.rTop, MOST.r),
    rBot: lim(s.rBot, MOST.r),
    srfR: lim(s.srfR, MOST.r),
    ...(s.srfY === undefined ? {} : { srfY: lim(s.srfY, MOST.srfY) }),
    mass: lim(s.mass, MOST.mass),
    top: s.top || (!s.bottom && !s.srf),
  };
}
const SEP = "~";
/** A stand-in's name: ~kind~h~rTop~rBot~srfR~srfY~mass~flags, then ~box half width~half depth~of if it has either (each may be empty). Starts with ~, which no part file's name can. */
export const standId = (s: Stand) =>
  [
    SEP + s.kind,
    s.h,
    s.rTop,
    s.rBot,
    s.srfR,
    s.srfY ?? "",
    s.mass,
    +s.top + "" + +s.bottom + +s.srf + +s.srfTarget,
    ...(s.box || s.of !== undefined
      ? [s.box?.[0] ?? "", s.box?.[1] ?? "", s.of ?? ""]
      : []),
  ].join(SEP);
export const isStandId = (id: string) => id.charCodeAt(0) === 126;
const NUM = /^\d{1,9}(?:\.\d{1,3})?$/;
/** The part a stand-in's name stands for (null: it isn't one). Read like anything from a stranger: only plain numbers go through. */
export function standDef(id: string): PartDef | null {
  if (id.length > 120) return null;
  const [kind, h, rTop, rBot, srfR, srfY, mass, flags, bx, bz, of, ...more] = id
    .slice(1)
    .split(SEP);
  if (
    more.length ||
    flags === undefined ||
    !/^[01]{4}$/.test(flags) ||
    ![h, rTop, rBot, srfR, mass].every((x) => NUM.test(x)) ||
    (srfY !== "" && !NUM.test(srfY)) ||
    (bx !== undefined &&
      !(bx === "" ? bz === "" : NUM.test(bx) && NUM.test(bz)))
  ) {
    return null;
  }
  const s = checkStand({
    kind,
    h: +h,
    rTop: +rTop,
    rBot: +rBot,
    srfR: +srfR,
    ...(srfY === "" ? {} : { srfY: +srfY }),
    mass: +mass,
    top: flags.startsWith("1"),
    bottom: flags[1] === "1",
    srf: flags[2] === "1",
    srfTarget: flags[3] === "1",
    ...(bx ? { box: [+bx, +bz] } : {}),
    ...(of ? { of } : {}),
  });
  if (!s || standId(s) !== id) return null;
  const name = s.of ? `Stand-in for ${s.of}` : "Part";
  return {
    id,
    name,
    short: s.of ? "Stand-in" : "Part",
    kind: s.kind,
    desc: "",
    mass: s.mass,
    prop: 0,
    h: s.h,
    rTop: s.rTop,
    rBot: s.rBot,
    top: s.top,
    bottom: s.bottom,
    srf: s.srf,
    srfTarget: s.srfTarget,
    srfR: s.srfR,
    ...(s.srfY === undefined ? {} : { srfY: s.srfY }),
    ...(s.box ? { box: s.box } : {}),
    look: "steel",
    sources: [],
    stand: true,
  };
}

// ---- Your own ship, without the parts it was made with ------------------------------------------------------------
/** A part this device no longer has (its mod is removed or off), by its real name, and the stand-in the online world knows it by. */
export const standing = new Map<string, string>();
/** Where nothing was learned of a missing part: a small block that attaches every way. */
export const blankStand = (name: string) =>
  standId({
    kind: "part",
    h: 0.4,
    rTop: 0.2,
    rBot: 0.2,
    srfR: 0.2,
    mass: 10,
    top: true,
    bottom: true,
    srf: true,
    srfTarget: true,
    box: [0.2, 0.2],
    ...(OF.test(name) ? { of: name } : {}),
  });

// ---- What a flight keeps for the parts that are missing ------------------------------------------------------------
/** What a save has that stand-ins can't hold or fly with: kept as it is and written back with every save (sim/flight.ts), so that the real parts have it again. */
export type Aside = Pick<FlightSave, "mods" | "inv" | "broken" | "stores"> & {
  prop: Record<string, number>; // kg over what the tanks here hold, by pool ("piece:kind", or its place)
  chuteT: number[];
  rcsProp: number;
  charge: number;
};
const over = (x: number | undefined, room: number) =>
  Math.max(0, (x ?? 0) - room);
const stoodAt = (def: Compiled) =>
  def.parts.flatMap((p, i) => (isStandId(p.def) ? [i] : []));
const only = <T>(from: Record<number, T> | undefined, at: number[]) =>
  Object.fromEntries(
    at.flatMap((i) => (from?.[i] ? [[i, structuredClone(from[i])]] : [])),
  );
/** At the start of a flight: what the design sets on a part that is missing. */
export function launchAside(def: Compiled): Aside | null {
  const at = stoodAt(def);
  if (!at.length) return null;
  const mods = Object.fromEntries(
    at.flatMap((i) => (def.parts[i].mod ? [[i, def.parts[i].mod]] : [])),
  );
  return { mods, prop: {}, chuteT: [], rcsProp: 0, charge: 0 };
}
/** Of a saved moment. room: what the ship as it is here has room for. */
export function takeAside(
  def: Compiled,
  s: FlightSave,
  room: { rcs: number; power: number; bins: Record<string, number> },
): Aside | null {
  const at = stoodAt(def);
  if (!at.length) return null;
  const keys = s.fuels?.length === s.prop.length ? s.fuels : null;
  const here = new Map(
    def.pools.map((p, j) => [keys ? keyOf(p) : `${j}`, p.cap]),
  );
  return {
    mods: only(s.mods, at),
    inv: only(s.inv, at),
    broken: at.filter((i) => s.broken?.includes(i)),
    prop: Object.fromEntries(
      s.prop.flatMap((kg, j) => {
        const key = keys?.[j] ?? `${j}`;
        const x = over(kg, here.get(key) ?? 0);
        return x > 0 ? [[key, x]] : [];
      }),
    ),
    chuteT: s.chuteT.slice(def.chutes.length),
    rcsProp: over(s.rcsProp, room.rcs),
    charge: over(s.power?.charge, room.power),
    stores: Object.fromEntries(
      Object.entries(s.stores ?? {}).flatMap(([id, kg]) => {
        const x = over(kg, room.bins[RESOURCES.get(id)?.store ?? ""] ?? 0);
        return x > 0 ? [[id, x]] : [];
      }),
    ),
  };
}
/** Into a save of the ship as it is flown here. */
export function putAside(def: Compiled, out: FlightSave, a: Aside | null) {
  if (!a) return out;
  if (Object.keys(a.mods ?? {}).length)
    out.mods = { ...out.mods, ...structuredClone(a.mods) };
  if (Object.keys(a.inv ?? {}).length)
    out.inv = { ...out.inv, ...structuredClone(a.inv) };
  if (a.broken?.length)
    out.broken = [...new Set([...(out.broken ?? []), ...a.broken])];
  const keys = out.fuels ?? out.prop.map((_, j) => `${j}`);
  for (const [key, kg] of Object.entries(a.prop)) {
    const j = keys.indexOf(key);
    if (j >= 0) out.prop[j] += kg;
    else if (out.fuels) {
      out.fuels = [...out.fuels, key]; // a pool that only a missing tank had
      out.prop.push(kg);
    } else out.prop[+key] = kg;
  }
  out.chuteT.push(...a.chuteT);
  out.rcsProp += a.rcsProp;
  if (out.power) out.power.charge += a.charge;
  for (const [id, kg] of Object.entries(a.stores ?? {}))
    out.stores = { ...out.stores, [id]: (out.stores?.[id] ?? 0) + kg };
  return out;
}
