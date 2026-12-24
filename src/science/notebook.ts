import type { Sample } from "../progress/jobs";
import { sameSample } from "./samples";
import { WORLDS, TELLUS, type Body } from "../sim/bodies";
import { regionAt } from "../sim/regions";
import type { Vec3 } from "../sim/vec";
import {
  jot,
  measuredLines,
  type Kind,
  type Measured,
  type Spot,
} from "./measures";
import { FIELDS, beltRate, onShell, shellAt, type Belt } from "./radiation";

/** What is known of each world, kept with the world being played (World.data, under a name no mod can have). Belts are known shell by shell, as a counter is carried through them. */
export const KEY = "core:notebook";
/** Shells, from 1 radius to FAR, evenly by ratio. */
export const SHELLS = 64;
export const FAR = 60;
export const shellNo = (L: number) =>
  Math.max(
    0,
    Math.min(
      SHELLS - 1,
      Math.floor((Math.log(Math.max(1, L)) / Math.log(FAR)) * SHELLS),
    ),
  );
export const shellL = (i: number) => FAR ** ((i + 0.5) / SHELLS);
interface Page {
  /** A 0 or 1 for each shell. */ shells?: string;
  /** Who first measured there. */ by?: {
    who: string;
    ship: string;
    t: number;
  };
  /** Belts somebody has been right through, by name. */ found?: string[];
  /** What other instruments found (measures.ts). */ measured?: Measured;
  /** Samples a lab has worked on, the newest last; of ground, what is in it. */ studied?: Studied[];
  /** Named places (regions.ts): who first walked there, and when a lab first worked on ground from there. */ regions?: Record<
    string,
    Place
  >;
  /** Where two samples of ground side by side say to look. */ finds?: {
    ore?: Ground;
    ice?: Ground;
  };
}
interface Place {
  walked?: { who: string; ship: string; t: number };
  ground?: number;
}
/** Ground somewhere: how much of it is ore (0 to 1), and how much of that makes fuel, which is ice. */
interface Ground {
  place: [number, number, number];
  rich: number;
  fuel: number;
}
/** What samples of the ground are, in the order asked, and where to look from there. */
export interface Soil {
  here: (Ground | null)[];
  ore: Ground | null;
  ice: Ground | null;
}
interface Studied extends Sample {
  rich?: number;
  fuel?: number;
}
type AskSoil = (
  b: Body,
  places: readonly (readonly [number, number, number])[],
) => Soil | null;
/** Samples a page keeps. */
const STUDIED = 24;
/** Two closer than this to each other tell nothing more than one, m. */
const SIDE_BY_SIDE = 1000;
type Book = Record<string, Page>;

export class Notebook {
  constructor(
    private readonly data: () => Record<string, Record<string, any>>,
    private readonly keep: () => void,
  ) {}
  private get book(): Book {
    const d = this.data();
    return (d[KEY] ??= {}) as Book;
  }
  page(b: Body): Page | undefined {
    const p = this.book[b.id];
    return p && typeof p === "object" ? p : undefined;
  }
  shells(b: Body): boolean[] {
    const s = this.page(b)?.shells;
    return Array.from({ length: SHELLS }, (_, i) =>
      typeof s === "string" ? s[i] === "1" : false,
    );
  }

  /** A counter was carried from one place to another, without a gap. Returns the belts found by it. */
  carried(
    b: Body,
    from: Vec3 | null,
    to: Vec3,
    t: number,
    by: { who: string; ship: string },
  ): string[] {
    const f = FIELDS[b.name] ?? NONE;
    const at = shellNo(shellAt(b, f, to, t).L);
    const was = from ? shellNo(shellAt(b, f, from, t).L) : at;
    const seen = this.shells(b);
    const n = seen.filter(Boolean).length;
    if (Math.abs(at - was) <= 12)
      for (let i = Math.min(at, was); i <= Math.max(at, was); i++)
        seen[i] = true;
    else seen[at] = true;
    if (seen.filter(Boolean).length === n) return [];
    const p = (this.book[b.id] ??= {});
    const now = this.beltsKnown(b, seen)
      .filter((x) => x.share >= 0.6)
      .map((x) => x.belt.name);
    const fresh = now.filter((x) => !(p.found ?? []).includes(x));
    p.shells = seen.map((x) => (x ? "1" : "0")).join("");
    p.by ??= { ...by, t };
    if (fresh.length) p.found = [...(p.found ?? []), ...fresh];
    this.keep();
    return fresh;
  }
  /** An instrument works there. Is what it found new? */
  noted(b: Body, kind: Kind, s: Spot, by: { who: string; ship: string }) {
    const p = this.page(b) ?? {};
    const m = p.measured ?? {};
    const how = jot(m, kind, s);
    if (!how) return false;
    p.measured = m;
    p.by ??= { ...by, t: s.time };
    this.book[b.id] = p;
    this.keep();
    return how === "new";
  }
  /** A ship's clock has fallen behind there: written down each time that is twice as much. True the first time. */
  slowed(
    b: Body,
    behind: number,
    t: number,
    by: { who: string; ship: string },
  ) {
    const p = this.page(b) ?? {};
    const m = (p.measured ??= {});
    const was = m.behind ?? 0;
    if (behind < Math.max(60, 2 * was)) return false;
    m.behind = Math.round(behind);
    p.by ??= { ...by, t };
    this.book[b.id] = p;
    this.keep();
    return !was;
  }
  /** Is a lab done with this sample (none: with any from another world)? */
  worked = (m?: Sample) =>
    WORLDS.some((b) =>
      this.page(b)?.studied?.some((x) =>
        m ? x.body === b.id && sameSample(x, m) : b !== TELLUS,
      ),
    );
  /** Is one of these known of any world but home? */
  elsewhere = (kinds: readonly Kind[]) =>
    WORLDS.some(
      (b) =>
        b !== TELLUS &&
        kinds.some((k) => this.page(b)?.measured?.[k] !== undefined),
    );
  /** A lab is done with a sample from there. Is it new? */
  studied(
    b: Body,
    m: Sample,
    by: { who: string; ship: string },
    ask: AskSoil,
  ): boolean {
    const p = this.page(b) ?? {};
    const l = p.studied ?? [];
    if (
      l.some((x) => sameSample(x, m)) ||
      (l.length >= STUDIED && l.every((x) => x.t > m.t))
    )
      return false;
    const it: Studied = { ...m };
    // Ground from a place nobody has studied is new; from one that is known, it only adds to what is known of where to look.
    const place = placeOf(b, m);
    const fresh =
      !place ||
      (p.regions?.[place]?.ground === undefined &&
        !l.some((x) => placeOf(b, x) === place));
    if (place && fresh) ((p.regions ??= {})[place] ??= {}).ground = m.t;
    if (m.kind === "soil") {
      const others = l.filter(
        (x) =>
          x.kind === "soil" &&
          Math.hypot(...x.dir.map((q, i) => q - m.dir[i])) * b.radius >
            SIDE_BY_SIDE,
      );
      const s = ask(
        b,
        [...others, it].map((x) => x.dir),
      );
      const own = s?.here[others.length];
      if (own) Object.assign(it, { rich: own.rich, fuel: own.fuel });
      if (s && others.length) p.finds = better(p.finds, s);
    } else if (m.kind === "air") (p.measured ??= {}).air = true;
    p.studied = [...l, it].sort((x, y) => x.t - y.t).slice(-STUDIED);
    p.by ??= { ...by, t: m.t };
    this.book[b.id] = p;
    this.keep();
    return fresh;
  }
  /** Somebody walks in a named place: is it the first time anybody has? */
  walked(b: Body, name: string, by: { who: string; ship: string; t: number }) {
    if (name in Object.prototype) return false;
    const p = this.page(b) ?? {};
    const r = ((p.regions ??= {})[name] ??= {});
    if (r.walked) return false;
    r.walked = by;
    this.book[b.id] = p;
    this.keep();
    return true;
  }
  /** Each belt that something is known of, and how much of it. */
  beltsKnown(b: Body, seen = this.shells(b)): { belt: Belt; share: number }[] {
    return (FIELDS[b.name]?.belts ?? []).flatMap((belt) => {
      const its = Array.from({ length: SHELLS }, (_, i) => i).filter(
        (i) => onShell(belt, shellL(i)) > 0.2 && shellL(i) > 1,
      );
      const share = its.filter((i) => seen[i]).length / Math.max(1, its.length);
      return share > 0 ? [{ belt, share }] : [];
    });
  }
  /** Enough has been flown through to say there are none. */
  clear(b: Body) {
    const seen = this.shells(b);
    return (
      !FIELDS[b.name] && seen.slice(shellNo(1.1), shellNo(3)).every(Boolean)
    );
  }
}
/** The named place a sample of ground or sea is from ("": none). One from before places had names is looked up. */
function placeOf(b: Body, m: Sample): string {
  if (m.kind === "air" || m.kind === "dust") return "";
  const name =
    m.region ?? regionAt(b, m.dir, m.kind === "sea" ? -1 : m.h) ?? "";
  return name in Object.prototype ? "" : name; // (a mod's file names them, and they are keys here)
}
/** The better of what was known and what is new. */
function better(was: Page["finds"], s: Soil): Page["finds"] {
  const ice = (g?: Ground | null) => (g ? g.rich * g.fuel : 0);
  return {
    ...was,
    ...(s.ore && s.ore.rich > (was?.ore?.rich ?? 0) ? { ore: s.ore } : {}),
    ...(s.ice && ice(s.ice) > ice(was?.ice) ? { ice: s.ice } : {}),
  };
}
const NONE = { tilt: 0, lon: 0, off: 0, reach: 0, belts: [] };

/** How much there is on each known shell, over the equator (the map draws it). */
export function known(b: Body, seen: boolean[]): { L: number; rate: number }[] {
  const f = FIELDS[b.name];
  return f
    ? seen.flatMap((on, i) =>
        on ? [{ L: shellL(i), rate: beltRate(f, shellL(i), 0) }] : [],
      )
    : [];
}
const km = (m: number) =>
  m >= 1e6
    ? `${(Math.round(m / 1e4) * 10).toLocaleString("en-US")}`
    : `${Math.round(m / 1e4) * 10}`;
/** What the notebook says of a world's radiation. */
export function radiationLines(book: Notebook, b: Body): string[] {
  if (b.hole) return ["Radiation: deadly in its jets, and close to the gas"];
  const page = book.page(b);
  if (!page?.shells) return ["Radiation: nobody has carried a counter there"];
  const all = book.beltsKnown(b);
  if (!all.length)
    return [
      book.clear(b)
        ? "Radiation: no belts"
        : "Radiation: no belts found so far",
    ];
  return all.map(({ belt, share }) =>
    share < 0.6
      ? `A belt of radiation, ${Math.round(share * 100)}% mapped`
      : `${belt.name[0].toUpperCase()}${belt.name.slice(1)}: ${km((belt.at * Math.exp(-belt.spread) - 1) * b.radius)} to ${km((belt.at * Math.exp(belt.spread) - 1) * b.radius)} km up, as much as ${Math.round(belt.peak)}% a day in the open`,
  );
}
const coord = (x: number, plus: string, minus: string) =>
  `${Math.abs((x * 180) / Math.PI).toFixed(1)}° ${x < 0 ? minus : plus}`;
const spot = ([x, y, z]: readonly number[]) =>
  `${coord(Math.asin(Math.max(-1, Math.min(1, y))), "N", "S")}, ${coord(Math.atan2(-z, x), "E", "W")}`;
const pct = (x: number) => `${Math.round(x * 100)}%`;
const inIt = (g: { rich?: number; fuel?: number }) =>
  g.rich === undefined
    ? "rock and dust"
    : g.rich < 0.01
      ? "nothing to mine"
      : `${pct(g.rich)} ore, ${pct(g.fuel ?? 0)} of it ice that makes fuel`;
/** What labs have found out about a world, of its ground the newest few. */
function labLines(p: Page | undefined): string[] {
  const l = p?.studied ?? [];
  const has = (k: Sample["kind"]) => l.some((x) => x.kind === k);
  const soils = l.filter((x) => x.kind === "soil");
  const at = (g: Ground | undefined, what: string) =>
    g ? [`${what} near there: ${spot(g.place)}, ${inIt(g)}`] : [];
  return [
    ...soils.slice(-4).map((x) => `Ground from ${spot(x.dir)}: ${inIt(x)}`),
    ...(soils.length && !p?.finds
      ? ["A second sample from another place would tell where to look for more"]
      : []),
    ...at(p?.finds?.ore, "The most ore"),
    ...at(p?.finds?.ice, "The most ice"),
    ...(has("sea") ? ["Sea water: salt, and good for making fuel"] : []),
    ...(has("dust")
      ? ["Dust from orbit: specks of rock as old as the planets"]
      : []),
  ];
}
/** The named places that something is known of. */
const placeLines = (p: Page | undefined) =>
  Object.entries(p?.regions ?? {}).map(
    ([name, r]) =>
      `${name}: ${[r.ground !== undefined && "ground studied", r.walked && `first walked by ${r.walked.who || "somebody"}`].filter(Boolean).join(", ")}`,
  );
/** All it says of a world. */
export const pageLines = (book: Notebook, b: Body) => [
  ...measuredLines(b, book.page(b)?.measured),
  ...labLines(book.page(b)),
  ...placeLines(book.page(b)),
  ...radiationLines(book, b),
];
export const worldsKnown = (book: Notebook) =>
  WORLDS.filter((b) => book.page(b));
