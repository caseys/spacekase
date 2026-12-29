import { G0 } from "../config.ts";
import { kids, num, nums, val, vals, type Node } from "./cfg.ts";
import { WATTS, WH } from "./energy.ts";

/**
 * The one rule of size for all that comes from KSP. Its widths become ours one size up, as for its own parts in a ship
 * (stockParts.ts): a part as wide as one of these is made as much bigger as takes it to ours.
 * KSP's width, m, and ours.
 */
const LADDER = [
  [0.625, 1.2],
  [1.25, 1.8],
  [1.875, 2.4],
  [2.5, 3.7],
  [3.75, 4.85],
  [5, 6],
];
/** How far off one of its widths a part may measure and still be of that size. */
const NEAR = 0.06;
/**
 * How much bigger what has no width of the ladder is here (and ships' places): its capsules for one and for three are then
 * as wide as ours.
 */
export const FIT = 1.48;
/** How many times as big a thing of this width of KSP's, m, is here. */
export function fitFor(wide: number): number {
  const rung = LADDER.find(([k]) => Math.abs(wide - k) <= k * NEAR);
  return rung ? rung[1] / rung[0] : FIT;
}
/** Our width, m, of one of KSP's. */
export const widthHere = (wide: number) => wide * fitFor(wide);
/** What it was before. Ships saved then have parts of that size, and a pack of theirs that the browser lost is made so again. */
export const SMALL_FIT = 0.97;
/**
 * After the size rule a converted part weighs empty what ours of its kind does, or its own weight if that is less: never more
 * than its author gave it, never cut below ours, so a pack with real weights (Realism Overhaul, Real Fuels) isn't lightened
 * twice. By its propellant; kinds not here keep the author's.
 * Tanks: kg empty for each kg they hold.
 */
const TANKS: Record<string, number> = {
  kerolox: 0.055,
  methalox: 0.055,
  storable: 0.06,
  kerosene: 0.17, // (LiquidFuel alone: a plane's)
  hydrolox: 0.09,
  hydrogen: 0.12,
};
const SOLID = 0.1;
const MONO = 0.09;
/** Engines: how many times their own weight they push. */
const ENGINES: Record<string, number> = {
  kerolox: 102,
  methalox: 102,
  storable: 34,
  hydrolox: 57,
  hydrogen: 3.4, // (nuclear)
  kerosene: 3.4, // (KSP's own nuclear engines burn LiquidFuel alone; jets are left as they are)
};
/** The share left of p's dry mass, when ours in its place would weigh this, kg. */
const cut = (p: Record<string, any>, ours: number) =>
  ours > 0 && ours < p.mass ? ours / p.mass : 1;
export function dryShare(p: Record<string, any>): number {
  if (p.kind === "solid") return cut(p, SOLID * p.prop);
  if (p.kind === "shield") return 0.65;
  if (p.kind === "mono") return cut(p, MONO * p.mono);
  if (p.kind === "engine") {
    const air = [p.engine, ...(p.engine.modes ?? [])].some((e) => e.air);
    return air || p.intake || p.rotors
      ? 1
      : cut(p, p.engine.thrustVac / (ENGINES[p.engine.fuel] * G0));
  }
  if (p.kind === "tank" && p.prop) return cut(p, TANKS[p.fuel] * p.prop);
  const xenon = p.holds?.xenon && !p.engine && !p.crew && p.kind !== "pod";
  return xenon ? 0.4 : 1;
}
/**
 * Solids are as good as real ones: KSP's Isp × 1.3, at most 286 s in space. isps gets the old and new, for the part's text.
 */
export function realSolid(p: Record<string, any>, isps: [number, number][]) {
  const e = p.engine;
  if (p.kind !== "solid" || !(e?.ispVac > 0)) return;
  const k = Math.max(1, Math.min(1.3, 286 / e.ispVac));
  const up = (x: number) => Math.round(x * k);
  for (const key of ["ispVac", "ispSL"]) {
    isps.push([e[key], up(e[key])]);
    e[key] = up(e[key]);
  }
  if (e.isp)
    e.isp = e.isp.map(([at, ...v]: number[]) => [
      at,
      ...v.map((x) => +(x * k).toPrecision(6)),
    ]);
}

/** kg an hour: as fast as a part file may say (works.ts). */
const MOST_RATE = 9e5;

/** kg of ore an hour a drill digs at most for each kg of its own: twice what ours does with a refinery built in. A watt digs the same in all of them. */
const DIGS = 0.64;
/** kg of building material in each m³ of a part's outline: as in our 3.7 m crate. */
const CRATE = 700;

/** N·s a stack decoupler shoves with for each m² of its radius squared, and a side one of 0.8 m at the least: ours. */
const FACE_PUSH = 7000;
const SIDE_PUSH = 7700;
/** The most for a side one, however long: what it drops may be light. */
const SIDE_MOST = 200_000;
const by = (o: any, k: string, n: number) => {
  if (typeof o?.[k] === "number") o[k] = +(o[k] * n).toPrecision(5);
};
/** Building material packs no closer than in our crates, whatever the size of the part. */
export function crated(p: Record<string, any>) {
  const room = Math.round(CRATE * Math.PI * p.rTop * p.rBot * p.h);
  for (const o of [p.holds, p.carries])
    if (o?.material > room) o.material = room;
}
/** Makes a converted part's figures those of its size here, and says so; its shape has been made so already. fit: what by; the smaller ones had KSP's own figures. */
export function grown(p: Record<string, any>, fit: number, dry: number) {
  // A tank whose file gives it no weight (its mod works that out as it runs) weighs what ours of its kind does.
  if (!p.mass && p.prop && TANKS[p.fuel])
    p.mass = +(TANKS[p.fuel] * p.prop).toPrecision(5);
  // A decoupler shoves its stage clear as ours of its size does (vessel/parts/dec.*.json): by the face of a stack one, by the
  // length of a side one. One whose file says it lets go without a shove keeps that (figures.ts).
  if (p.push === undefined && (p.kind === "decoupler" || p.kind === "radial"))
    p.push = Math.round(
      p.kind === "radial"
        ? Math.min(
            SIDE_MOST,
            Math.max(
              SIDE_PUSH,
              SIDE_PUSH * (Math.max(p.h, 2 * p.rTop) / 0.8) ** 1.7,
            ),
          )
        : Math.max(450, FACE_PUSH * Math.max(p.rTop, p.rBot) ** 2),
    );
  if (fit === SMALL_FIT) return;
  p.origin.fit = fit;
  // So it holds, weighs and pushes this many times as much: as heavy for its size as before, and as quick off the pad.
  const bulk = fit ** 3;
  const face = fit ** 2;
  for (const k of ["mass", "prop", "mono"]) by(p, k, bulk);
  by(p, "mass", dry);
  for (const o of [p.holds, p.carries])
    for (const k of Object.keys(o ?? {})) by(o, k, bulk);
  for (const e of [p.engine, ...(p.engine?.modes ?? [])])
    for (const k of ["thrustVac", "watts", "makes"]) by(e, k, bulk);
  for (const e of [p.engine, ...(p.engine?.modes ?? [])])
    by(e?.air, "flow", bulk);
  by(p.engine, "flame", fit);
  if (p.engine?.flame > 200) p.engine.flame = 200; // (partFile.ts takes no more)
  by(p.intake, "area", bulk); // (with the push of the jets it feeds)
  by(p.wheel, "torque", fit ** 5); // (what it turns weighs more, further out: so it turns as fast as in KSP)
  by(p.wheel, "power", bulk);
  by(p.rcs, "F", bulk);
  by(p.chute, "cdA", bulk);
  by(p.chute, "radius", bulk ** 0.5);
  by(p.power, "store", bulk);
  by(p.power, "make", p.power?.source === "sun" ? face : bulk);
  by(p.locker, "mass", bulk);
  by(p.fin, "area", face);
  by(p.lift, "area", face);
  by(p.airbrake, "area", face);
  // (their torque, over a wheel that is itself as much bigger already)
  for (const k of ["motor", "brake"]) by(p.tire, k, bulk * fit);
  const { modules: m = {} } = p;
  const makers = ["isru.drill", "isru.processor", "radiator"].map((k) => m[k]);
  for (const o of [...makers, ...(m.converter?.recipes ?? [])]) {
    for (const k of ["rate", "power", "heat", "cools"]) by(o, k, bulk);
    for (const k of Object.keys(o?.rates ?? {})) {
      by(o.rates, k, bulk);
      o.rates[k] = Math.max(-MOST_RATE, Math.min(MOST_RATE, o.rates[k]));
    }
  }
  const drill = m["isru.drill"];
  const most = p.mass * DIGS;
  if (drill?.rate > most)
    for (const k of ["power", "heat", "rate"]) by(drill, k, most / drill.rate); // (its rate last: the others go by it)
}

// ---- The figures its name and description give, which are KSP's: said as the part has them here.

/** Our widths, m: a size within 3% of one is called it (KSP's 1.25 m comes to 1.85, our 1.8). */
const WIDTHS = [0.6, 1.2, 1.8, 2.4, 3.7, 4.85, 6];
/** KSP's widths, m, and what it calls them ("Size 2"). */
const THEIRS = LADDER.map(([k]) => k);
const SIZE_NO = ["0", "1", "1.5", "2", "3", "4"];

const NUM = String.raw`(?<![\w.,])(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d*\.?\d+)`;
const METRES = String.raw`(?:m|[Mm]eters?|[Mm]etres?)(?![\w/^²³])`;
const UNITS = [
  String.raw`(?:EC|[Ee]c|[Ee]lectric ?[Cc]harge)\s?(?:\/|per )\s?s(?:ec(?:ond)?)?\b`,
  String.raw`(?:EC\b|(?:units of )?[Ee]lectric(?:al)? ?[Cc]harge\b)`,
  String.raw`units?\b`,
  String.raw`[kM]N\b`,
  String.raw`(?:kg|t|[Tt]onnes?|[Tt]ons?)(?![\w/])`,
  METRES,
];
const FIGURE = new RegExp(`${NUM}([ -]?)(${UNITS.join("|")})`, "g");
const RANGE = new RegExp(
  `${NUM}(?=m?\\s?(?:-|–|\\/|to )\\s?\\d*\\.?\\d+[ -]?${METRES})`,
  "g",
);
const ISP =
  /(\b(?:Isp|ISP|ISp)(?: of|:)? ?)(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)(?=\s?s?\s(?:Isp|ISP)\b)/g;

const short = (x: number) =>
  String(x >= 1000 ? Math.round(x) : +x.toPrecision(3));
const inUnit = (x: number, one: string) =>
  x >= 1000 ? `${short(x / 1000)} k${one}` : `${short(x)} ${one}`;
/** Whether a figure as written is this value: to 1%, or as far as it is written. */
const is = (said: string, v: number) => {
  const half = 0.5 * 10 ** -(said.split(".")[1]?.length ?? 0);
  const off = Math.abs(+said.replace(/,/g, "") - v);
  return v > 0 && off <= Math.max(v * 0.01, Math.min(half, v * 0.05)) + 1e-9;
};

/**
 * Rewrites the figures of a part's text to what it has here. A figure is changed only if it is the KSP part's own value of
 * that stat (for a size: its width, or any width of KSP's), and all that it could be come out alike; the rest stay as they
 * are. Crew and thrust-to-weight don't change in converting. Figures come with their unit, so plain numbers are left.
 * width: the part's, here, m. kg: of a unit of a resource. isps: KSP's Isp and ours, where they differ.
 */
export function retold(
  part: Node,
  modules: Node[],
  fit: number,
  width: number,
  held: [string, number, number?][],
  kg: (what: string) => number,
  isps: [number, number][],
  light: number,
): (text: string) => string {
  const bulk = fit === SMALL_FIT ? 1 : fit ** 3;
  const size = (said: string) => {
    const x = +said;
    if (!THEIRS.includes(x) && Math.abs(x - width / fit) > x * 0.03)
      return undefined;
    const here = THEIRS.includes(x) ? widthHere(x) : x * fit;
    const ours = WIDTHS.find((w) => Math.abs(here - w) <= w * 0.03);
    return String(ours ?? Math.round(here * 10 + 1e-6) / 10);
  };
  const dry = num(part, "mass", 0) * 1000;
  const full = held.reduce((s, [what, n]) => s + n * (kg(what) || 0), 0);
  const share = fit === SMALL_FIT ? 1 : light; // (dry mass: dryShare)
  const masses = [
    [dry, dry * share],
    [full, full],
    [dry + full, dry * share + full],
  ];
  const thrusts: number[] = [];
  const watts: [number, number][] = []; // KSP's EC/s, and ours in W
  for (const m of modules) {
    for (const k of ["maxThrust", "thrusterPower"]) {
      const t = num(m, k, 0);
      const keys = vals(kids(m, "atmosphereCurve")[0], "key").map(nums);
      const vac = keys.find((q) => q[0] === 0)?.[1];
      const sl = keys.find((q) => q[0] === 1)?.[1];
      if (t) thrusts.push(t, ...(vac && sl ? [(t * sl) / vac] : []));
    }
    if (val(m, "name") === "ModuleDeployableSolarPanel") {
      const n = num(m, "chargeRate", 0);
      watts.push([n, n * WATTS * (fit === SMALL_FIT ? 1 : fit ** 2)]);
    }
    for (const block of ["OUTPUT_RESOURCE", "RESOURCE"]) {
      if (block === "RESOURCE" && val(m, "name") !== "ModuleAlternator")
        continue;
      for (const r of kids(m, block)) {
        if ((val(r, "name") ?? val(r, "ResourceName")) !== "ElectricCharge")
          continue;
        const n = num(r, "rate", num(r, "Ratio", 0));
        watts.push([n, n * WATTS * bulk]);
      }
    }
  }
  const one = (all: (string | false)[]) => {
    const out = new Set(all.filter((x): x is string => !!x));
    return out.size === 1 ? [...out][0] : undefined;
  };
  const figure = (said: string, gap: string, unit: string) => {
    const x = +said.replace(/,/g, "");
    if (/^(m|[Mm]et)/.test(unit)) {
      const s = size(said);
      return s && `${s}${gap}${unit}`;
    }
    if (unit.endsWith("N")) {
      const k = unit === "MN" ? 1000 : 1;
      return one(
        thrusts.map(
          (t) => is(said, t / k) && `${short((t * bulk) / k)}${gap}${unit}`,
        ),
      );
    }
    if (/^(kg|[Tt])/.test(unit)) {
      const k = unit === "kg" ? 1 : 1000;
      return one(
        masses.map(
          ([v, now]) =>
            is(said, v / k) && `${short((now * bulk) / k)}${gap}${unit}`,
        ),
      );
    }
    if (/(\/|per )/.test(unit))
      return one(watts.map(([n, w]) => is(said, n) && inUnit(w, "W")));
    const charge = /[Cc]harge|EC/.test(unit);
    return one(
      held.map(([what, n]) => {
        if (/charge/i.test(what))
          return is(said, n) && inUnit(n * WH * bulk, "Wh");
        const each = kg(what);
        return (
          !charge &&
          !!each &&
          is(String(x), n) &&
          (n * each * bulk >= 1000
            ? `${short((n * each * bulk) / 1000)} t`
            : `${short(n * each * bulk)} kg`)
        );
      }),
    );
  };
  return (text) =>
    text
      .replace(RANGE, (all, said) => size(said) ?? all)
      .replace(FIGURE, (all, n, gap, unit) => figure(n, gap, unit) ?? all)
      .replace(/\b[Ss]ize[ -]?(1\.5|[0-4])(?![\w.]*\d)/g, (all, n) => {
        const k = SIZE_NO.indexOf(n);
        return k < 0 ? all : `${size(String(THEIRS[k]))} m`;
      })
      .replace(ISP, (all, lead, after, before) => {
        const said = after ?? before;
        const to = one(isps.map(([a, b]) => is(said, a) && short(b)));
        return to ? `${lead ?? ""}${to}` : all;
      });
}
