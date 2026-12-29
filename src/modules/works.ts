import {
  ensureResource,
  okName,
  fmtKg,
  PROPELLANT,
  RESOURCES,
} from "../vessel/resources";
import { HOME_AIR } from "../vessel/curve";
import { fmtW } from "../vessel/power";
import { fuelName, kindOk } from "../vessel/propellants";
import type { PartModule } from "./types";

/** One thing a converter can do. */
export interface Recipe {
  /** Letters, digits, _ and -. Kept in saves: don't rename one. */
  id: string;
  name: string;
  /** kg an hour of each resource: more than 0 is made, less is taken. `propellant` is what is in the ship's tanks. */
  rates: Record<string, number>;
  /** W it takes; less than 0: it makes that, to keep the battery half full. */
  power?: number;
  /** W of heat it has to be rid of (radiators). */
  heat?: number;
  /** What it makes of these and finds no room for is thrown out, and doesn't stop it. */
  spill?: string[];
}
interface Settings {
  recipes: Recipe[];
  /** Never off: it has no switch. */ always: boolean;
  /** Where it works: '' anywhere, 'ground', 'water' (afloat), 'air' (less in thin air), or 'space' (off the ground, above the air). */ where: string;
}

const MOST = 16;
const ID = /^[\w-]{1,40}$/;
const num = (v: unknown, most: number) =>
  v === undefined || (typeof v === "number" && Math.abs(v) <= most);
const named = (id: string) =>
  id === PROPELLANT
    ? "propellant"
    : kindOk(id)
      ? fuelName(id).toLowerCase()
      : (RESOURCES.get(id)?.name ?? id).toLowerCase();
const perHour = (kg: number) =>
  kg < 0.01
    ? `${+(kg * 1000).toPrecision(2)} g`
    : kg < 10
      ? `${+kg.toPrecision(2)} kg`
      : fmtKg(kg);

function wrong(d: Settings): string | undefined {
  if (
    !Array.isArray(d.recipes) ||
    !d.recipes.length ||
    d.recipes.length > MOST
  ) {
    return `recipes must be a list of 1 to ${MOST}`;
  }
  if (!["", "ground", "water", "air", "space"].includes(d.where))
    return 'where must be "", "ground", "water", "air" or "space"';
  const ids = new Set<string>();
  for (const r of d.recipes) {
    if (
      !r ||
      typeof r !== "object" ||
      typeof r.id !== "string" ||
      !ID.test(r.id) ||
      ids.has(r.id)
    ) {
      return "each recipe needs an id of its own, of letters, digits, _ and -";
    }
    ids.add(r.id);
    const extra = Object.keys(r).find(
      (k) => !["id", "name", "rates", "power", "heat", "spill"].includes(k),
    );
    if (extra) return `${r.id}: unknown field "${extra}"`;
    if (
      typeof r.name !== "string" ||
      !r.name ||
      r.name.length > 60 ||
      /[<>"]/.test(r.name)
    ) {
      return `${r.id}: "name" must be text, 60 letters at most`;
    }
    if (
      !r.rates ||
      typeof r.rates !== "object" ||
      Array.isArray(r.rates) ||
      Object.keys(r.rates).length > 12 ||
      !Object.entries(r.rates).every(
        ([k, v]) => okName(k) && typeof v === "number" && num(v, 1e6),
      )
    ) {
      return `${r.id}: "rates" must give kg an hour by resource, 12 at most`;
    }
    if (!num(r.power, 1e9)) return `${r.id}: "power" must be W`;
    if (!num(r.heat, 1e9) || (r.heat ?? 0) < 0)
      return `${r.id}: "heat" must be W, 0 or more`;
    if (
      r.spill !== undefined &&
      !(
        Array.isArray(r.spill) &&
        r.spill.every((k) => typeof k === "string" && r.rates[k] > 0)
      )
    ) {
      return `${r.id}: "spill" must name things it makes`;
    }
    if (!r.power && !Object.values(r.rates).some((x) => x))
      return `${r.id}: it does nothing`;
  }
}

/** "20 kg of water and 3 g of food" */
const listed = (r: Recipe, way: 1 | -1) => {
  const l = Object.entries(r.rates)
    .filter(([, x]) => x * way > 0)
    .map(([id, x]) => `${perHour(Math.abs(x))} of ${named(id)}`);
  const w = (r.power ?? 0) * -way;
  if (w > 0) l.push(fmtW(w));
  return l.length > 1
    ? `${l.slice(0, -1).join(", ")} and ${l[l.length - 1]}`
    : (l[0] ?? "");
};
const sums = (r: Recipe) => {
  const gets = listed(r, 1);
  const takes = listed(r, -1);
  return `${gets ? `makes ${gets}` : "uses things up"}${takes ? ` from ${takes}` : ""}${Object.values(r.rates).some((x) => x) ? ", by the hour" : ""}${r.heat ? `. Heat: ${fmtW(r.heat)}` : ""}`;
};

/** Turns some things into others: reactors, recyclers, fuel makers, greenhouses. Does one of its recipes at a time. */
export const converter: PartModule<Settings, { on: string; working: number }> =
  {
    settings: { recipes: [], always: false, where: "" },
    check(d) {
      const bad = wrong(d);
      if (!bad) {
        for (const r of d.recipes) {
          for (const id of Object.keys(r.rates)) {
            if (
              id !== PROPELLANT &&
              !kindOk(id, () => true) &&
              !ensureResource(id)
            )
              return `${r.id}: nothing is called "${id}"`;
          }
        }
      }
      return bad;
    },
    state: (d) => ({ on: d.always ? d.recipes[0].id : "", working: 0 }),
    launch(d, s) {
      s.working = 0;
      if (d.always) s.on = d.recipes[0].id;
    },
    about: (d) =>
      d.recipes.map((r) => `${r.name}: ${sums(r)}`).join(". ") +
      (d.where === "space" ? ". Only in space" : ""),
    actions: {
      run: {
        hide: (d) => d.always || d.recipes.length > 1,
        label: (d) => d.recipes[0].name,
        on: (_, s) => !!s.on,
        run: (d, s, _, on) => {
          s.on = on ? d.recipes[0].id : "";
        },
      },
      make: {
        hide: (d) => d.always || d.recipes.length < 2,
        label: () => "Makes",
        choice: {
          options: (d) => ({
            off: "Nothing",
            ...Object.fromEntries(d.recipes.map((r) => [`r:${r.id}`, r.name])),
          }),
          value: (_, s) => (s.on ? `r:${s.on}` : "off"),
        },
        run: (_, s, __, v) => {
          s.on = v === "off" ? "" : String(v).slice(2);
        },
      },
    },
    work(d, s, env) {
      const r = d.always ? d.recipes[0] : d.recipes.find((x) => x.id === s.on);
      if (!r) return null;
      if (d.where === "ground" && (!env.landed || env.water))
        return "It only works on the ground";
      if (d.where === "water" && !env.water) return "It only works afloat";
      // (a scoop takes what air there is: against home's, not this world's own)
      const k = d.where === "air" ? Math.min(1, env.airDensity / HOME_AIR) : 1;
      if (k < 1e-4) return "There is no air here";
      return {
        power: (r.power ?? 0) * k,
        rates:
          k === 1
            ? r.rates
            : Object.fromEntries(
                Object.entries(r.rates).map(([id, x]) => [id, x * k]),
              ),
        ...(r.heat ? { heat: r.heat * k } : {}),
        ...(r.spill ? { spill: r.spill } : {}),
        // the game stops it anywhere else (sim/electric.ts)
        ...(d.where === "space" ? { where: "space" as const } : {}),
        note: r.name,
      };
    },
  };

/** Gets rid of heat that other parts make, wherever on the ship they are. With "deploy" too: only when it is open. */
export const radiator: PartModule<
  { cools: number; power: number },
  { working: number; off: boolean }
> = {
  settings: { cools: 50_000, power: 0 }, // W of heat at most, and the W its pumps take for that
  check: (d) =>
    d.cools > 0 && d.cools <= 1e9 && d.power >= 0 && d.power <= 1e9
      ? undefined
      : "cools must be more than 0, and power 0 or more",
  state: () => ({ working: 0, off: false }),
  launch(_, s) {
    s.working = 0;
  },
  actions: {
    toggle: {
      label: () => "Cooling",
      on: (_, s) => !s.off,
      run(_, s, __, on) {
        s.off = !on;
      },
    },
  },
  about: (d) =>
    `Gets rid of ${fmtW(d.cools)} of heat${d.power ? `, using up to ${fmtW(d.power)}` : ""}`,
  work: (d, s) =>
    s.off
      ? null
      : {
          power: d.power,
          rates: {},
          heat: -d.cools,
          note: `Up to ${fmtW(d.cools)} of heat`,
        },
};
