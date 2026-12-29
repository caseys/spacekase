import { difficulty } from "../sim/difficulty";
import type { Craft } from "../vessel/craft";
import { isProbe, packs, partDef } from "../vessel/catalog";
import {
  CREAM_CUT,
  CREAM_DAYS,
  FADING,
  HEALING,
  RESTED,
  SPENT,
  fit,
  stageOf,
} from "../science/radiation";
import { DAY } from "../sim/bodies";
import { chance } from "../progress/jobs";
import { DEEDS, DEED_BIT, levelOf, skill, type Deed } from "./skill";

/**
 * The Nebulins: who can fly. The five base characters set the styles (suit, helmet, gear); everyone
 * else is one of those styles with their own colours, antennae and size. Recruits hired in the
 * builder are made the same way and kept with the world, with what each has done outside.
 */
export type Role = "pilot" | "engineer" | "scientist" | "commander" | "cadet";
export const ANTENNAE = ["curl", "bulb", "tall", "droop"] as const;
export type Antenna = (typeof ANTENNAE)[number];
export interface CrewMember {
  id: string;
  name: string;
  role: Role;
  bio: string;
  skin: string;
  eyes: string;
  antenna: Antenna;
  freckles: boolean;
  /** Suit colours, where they differ from the role's own. */
  suit?: string;
  trim?: string;
  /** From mods (outfits.ts): the suit they wear, and what else. */
  outfit?: string;
  gear?: string[];
  /** How tall they are against the usual (about 1.44 m). */
  size: number;
  /** A passenger (guestOf): not of the world's crew. They can't fly, go outside, learn or be hired. */
  guest?: true;
}

export const ROLES: Record<Role, { name: string; can: string }> = {
  pilot: {
    name: "Pilot",
    can: "From the pilot's seat, turns a ship quicker, steadies it in rough air and lets it take a harder touchdown. Gets more out of a jetpack.",
  },
  engineer: {
    name: "Engineer",
    can: "Patches hulls and mends torn parachutes, and lifts more with the welding tool.",
  },
  scientist: {
    name: "Scientist",
    can: "Reads more from a sample, gets more ore from a drill, and everybody aboard learns from their samples and reports.",
  },
  commander: {
    name: "Commander",
    can: "Half as good as a pilot, engineer and scientist in one. The rest of the crew learns faster.",
  },
  cadet: {
    name: "Cadet",
    can: "Learns fastest. At level 2 they pick a job. Brings snacks.",
  },
};

const m = (
  id: string,
  name: string,
  role: Role,
  skin: string,
  eyes: string,
  antenna: Antenna,
  bio: string,
  o: Partial<CrewMember> = {},
): CrewMember => ({
  id,
  name,
  role,
  skin,
  eyes,
  antenna,
  bio,
  freckles: true,
  size: role === "cadet" ? 0.84 : 1,
  ...o,
});

const BASE: CrewMember[] = [
  m(
    "zap",
    "Zap",
    "pilot",
    "#4f8fdc",
    "#4a3a9c",
    "curl",
    "Ace pilot. Has never met a gap too small to fly through.",
  ),
  m(
    "krunk",
    "Krunk",
    "engineer",
    "#f0913a",
    "#6a3414",
    "curl",
    "Chief engineer. Fixes first, reads the manual never.",
    { size: 1.03 },
  ),
  m(
    "mina",
    "Mina",
    "scientist",
    "#a877dc",
    "#4b2a96",
    "tall",
    "Science officer. Licks rocks, for science.",
    {
      size: 0.97,
    },
  ),
  m(
    "vahn",
    "Vahn",
    "commander",
    "#8fa83a",
    "#2c3018",
    "bulb",
    "Commander. Calm in every emergency, including the ones he causes.",
    { size: 1.05 },
  ),
  m(
    "squeak",
    "Squeak",
    "cadet",
    "#5fd39a",
    "#155a52",
    "curl",
    "Cadet. First flight. Second lunch.",
  ),
  m(
    "juno",
    "Juno",
    "pilot",
    "#e0609a",
    "#5a1c58",
    "tall",
    "Test pilot. Prefers the landings with paperwork.",
    {
      suit: "#f0ece4",
      trim: "#d8427c",
    },
  ),
  m(
    "bolt",
    "Bolt",
    "engineer",
    "#e6c53c",
    "#5c4310",
    "bulb",
    "Engineer. Owns eleven wrenches, can find two.",
    {
      suit: "#5b6b7c",
      trim: "#f2b234",
    },
  ),
  m(
    "pim",
    "Pim",
    "scientist",
    "#46c2cf",
    "#124a68",
    "droop",
    "Geologist. Names every crater.",
    {
      suit: "#3f5fa8",
      trim: "#e9eef6",
      size: 0.92,
    },
  ),
  m(
    "orla",
    "Orla",
    "commander",
    "#ee7a62",
    "#4e1d20",
    "curl",
    "Commander. Flew the first Pathfinder, twice in one day.",
    { suit: "#2f4470", trim: "#d9b45a" },
  ),
  m(
    "dot",
    "Dot",
    "cadet",
    "#f3a0c4",
    "#6a2a5c",
    "bulb",
    "Cadet. Draws the mission patches.",
    {
      trim: "#e76aa0",
      size: 0.8,
    },
  ),
  m(
    "rook",
    "Rook",
    "pilot",
    "#7f8fa8",
    "#26324a",
    "droop",
    "Night-side specialist. Speaks mostly in altitudes.",
    {
      suit: "#39424f",
      trim: "#59d2ff",
      freckles: false,
    },
  ),
  m(
    "tansy",
    "Tansy",
    "scientist",
    "#d9a64a",
    "#5a3208",
    "tall",
    "Biologist, still looking for something to study.",
    {
      suit: "#5d8a4a",
      trim: "#f3ecd8",
    },
  ),
  m(
    "grit",
    "Grit",
    "engineer",
    "#b5573c",
    "#3a140c",
    "droop",
    "Pad rat turned astronaut. Can hear a loose bolt.",
    {
      suit: "#c8552e",
      trim: "#3a3d42",
      size: 1.04,
    },
  ),
  m(
    "wisp",
    "Wisp",
    "cadet",
    "#a9d8ee",
    "#2b5c86",
    "tall",
    "Cadet. Weightless even on the ground.",
    {
      trim: "#7fc6e8",
      freckles: false,
    },
  ),
  m(
    "brakk",
    "Brakk",
    "commander",
    "#8a5aa8",
    "#2a1238",
    "bulb",
    "Retired three times. Keeps coming back.",
    {
      suit: "#4a5a3a",
      trim: "#c9a23a",
      size: 1.06,
    },
  ),
];

// ---- Passengers ---------------------------------------------------------------------------------
/** Somebody carried for a job: "guest:<kind>:<n>:<i>", for job "<kind>:<n>". */
export const isGuest = (id: string) => id.startsWith("guest:");
/** The ids of the guests of a job, in order. */
export const guestsFor = (job: string, n: number) =>
  Array.from({ length: n }, (_, i) => `guest:${job}:${i}`);
/** Other players' crew, in a ship shared with them (src/online/rideAlong.ts), by their ids here: "guest:with:<agency>:<id>". Guests, so nothing they do counts as our crew's. */
export const visitors = new Map<string, CrewMember>();
/** Which job somebody is a guest of ("ferry:3"), or null. */
export const guestOfJob = (id: string) =>
  isGuest(id) ? id.split(":").slice(1, 3).join(":") : null;
/** Settlers are guests of a standing job of their own, "settler:0", so their ids, names and looks come out as any guest's. */
export const SETTLERS = "settler:0";
export const isSettler = (id: string) => guestOfJob(id) === SETTLERS;
const GUEST_NAMES = [
  "Abri",
  "Bonk",
  "Cob",
  "Dizzy",
  "Eppo",
  "Fitz",
  "Gubb",
  "Hix",
  "Ivo",
  "Jum",
  "Kip",
  "Lolo",
  "Mox",
  "Nib",
  "Oss",
  "Pogo",
  "Quip",
  "Rue",
  "Tobi",
  "Uzzo",
  "Vim",
  "Wob",
  "Yarrow",
  "Zeb",
];
const GUEST_BIO: Record<string, string[]> = {
  hop: [
    "Wants to see where the sky stops.",
    "Has been told it is just like a lift. It is not.",
    "Brought a very small flag for the very top.",
  ],
  ferry: [
    "Late for a wedding. Not their own.",
    "Has never flown, and has opinions about it already.",
    "Carries a plant that is also travelling.",
  ],
  tour: [
    "Packed sandwiches for the whole orbit.",
    "Booked the window seat a year ago.",
    "Says the view is for the grandchildren.",
  ],
  settler: [
    "Has a box of seeds and no garden yet.",
    "Wants a window that looks at something new.",
    "Packed for good, and packed too much.",
  ],
};
GUEST_BIO.flyby = GUEST_BIO.tour;
/**
 * A passenger, made up from the job's id and their number alone, so that nothing of them is kept and every device (and a save with
 * their id in it) finds the same person. Looks as the crew's: their own colours, antennae and size.
 */
export function guestOf(id: string): CrewMember {
  const kind = id.split(":")[1] ?? "";
  const nth = +(id.split(":")[3] ?? 0) || 0;
  const r = (w: string) => chance(`${id}/${w}`);
  const h = r("hue");
  const pickAt = <T>(a: readonly T[], w: string): T =>
    a[Math.floor(r(w) * a.length)];
  const bios = GUEST_BIO[kind] ?? ["Along for the ride."];
  return {
    ...m(
      id,
      GUEST_NAMES[
        (Math.floor(r("name") * GUEST_NAMES.length) + 5 * nth) %
          GUEST_NAMES.length
      ],
      "cadet",
      hex(h, 0.55, 0.62),
      hex((h + 0.12) % 1, 0.5, 0.22),
      pickAt(ANTENNAE, "ant"),
      pickAt(bios, "bio"),
      {
        suit: hex(r("suit"), 0.3, 0.5),
        trim: hex(r("trim"), 0.65, 0.62),
        freckles: r("fr") < 0.5,
        size: 0.9 + r("size") * 0.14,
      },
    ),
    guest: true,
  };
}

// ---- Kept with the world: recruits, and everyone's record -------------------------------
/** xp: experience; done: what they have already learned from, by world (DEED_BIT). */
export interface CrewRecord {
  evas: number;
  flags: number;
  samples: number;
  reports: number;
  xp?: number;
  done?: Record<string, number>;
}
/** What the player has put on somebody. outfit '': their own suit. */
export interface CrewLook {
  outfit?: string;
  gear?: string[];
}
/** roles: the jobs cadets have picked. */
export interface CrewStore {
  hired: CrewMember[];
  log: Record<string, CrewRecord>;
  roles?: Record<string, Role>;
  looks?: Record<string, CrewLook>;
  /** The ship id of each while on their own out of any ship (src/world/persons.ts). Only ever added to. */
  vessels?: Record<string, string>;
  /** Who the player chose to be: first to be given a seat. */
  first?: string;
  /** What the player calls somebody. */
  names?: Record<string, string>;
  /** Radiation taken: % of the limit, when that was, and whether they have to rest first. */ dose?: Record<
    string,
    Dose
  >;
  /** Radiation cream, SPF 500, on them: until when (sim s), set at the first dose after it was put on (0 till then). */
  cream?: Record<string, number>;
}
/** The lists of a CrewStore that are kept by person. */
type ByPerson = {
  [K in keyof CrewStore]-?: string extends keyof NonNullable<CrewStore[K]>
    ? K
    : never;
}[keyof CrewStore];
/** All of them, named here only: a new one that isn't is a type error. They come and go with the person. */
const BY_PERSON = Object.keys({
  log: true,
  roles: true,
  looks: true,
  names: true,
  dose: true,
  cream: true,
  vessels: true,
} satisfies Record<ByPerson, true>) as ByPerson[];
/** `into` with these people of `from` too, where it hasn't got them, and all that is kept of them. Neither is changed. */
export function withPeople(
  into: CrewStore,
  from: CrewStore,
  who: ReadonlySet<string>,
): CrewStore {
  const known = new Set(into.hired.map((c) => c.id));
  const come = (id: string) => who.has(id) && !known.has(id);
  const lists = BY_PERSON.flatMap((k) => {
    const more = Object.entries(from[k] ?? {}).filter(
      ([id]) => come(id) && !Object.hasOwn(into[k] ?? {}, id),
    );
    return more.length
      ? [[k, { ...Object.fromEntries(more), ...into[k] }]]
      : [];
  });
  return {
    ...into,
    hired: [...into.hired, ...from.hired.filter((c) => come(c.id))],
    ...Object.fromEntries(lists),
  };
}
export interface Dose {
  d: number;
  t: number;
  rest?: true;
}
const LS = "spacerace.crew.v1";
let store: CrewStore = { hired: [], log: {} };
let keep = () => {};
/** The world's crew, from now on; changed: one of them, or their record, did. */
export function useCrew(s: CrewStore, changed: () => void) {
  store = s;
  keep = changed;
  dose = structuredClone(s.dose ?? {});
}
/** The crew from before there were worlds: the first world takes them on. */
export function oldCrew(): CrewStore | null {
  try {
    const s = JSON.parse(
      localStorage.getItem(LS) ?? "null",
    ) as CrewStore | null;
    return s && Array.isArray(s.hired) && s.log ? s : null;
  } catch {
    return null;
  }
}
/** Who is out on a ship, and which: they can't be given a seat on another. */
let away = new Map<string, { ship: string; name: string; role: string }>();
export const setAway = (m: typeof away) => {
  away = m;
};
export const awayOn = (id: string) => away.get(id)?.ship;

/** People from mods. */
const ADDED: CrewMember[] = [];
export const addPerson = (c: CrewMember) => {
  ADDED.push(c);
};
export const bornName = (id: string) =>
  [...BASE, ...ADDED].find((c) => c.id === id)?.name;
const asNow = (c: CrewMember): CrewMember => {
  const role = store.roles?.[c.id];
  const look = store.looks?.[c.id];
  const name = store.names?.[c.id];
  return role || look || name
    ? { ...c, ...(role && { role }), ...(name && { name }), ...look }
    : c;
};
export const roster = (): CrewMember[] =>
  [...BASE, ...ADDED, ...store.hired]
    .sort((a, b) => +(b.id === store.first) - +(a.id === store.first))
    .map(asNow);
/** The player is this one, by this name. */
export function beFirst(id: string, name: string) {
  const names = { ...store.names };
  if (store.first) delete names[store.first]; // (who they were is called as before)
  store.first = id;
  store.names = { ...names, [id]: name };
  keep();
}
export const chosen = () => !!store.first;
export const crewMember = (id: string): CrewMember | undefined => {
  if (isGuest(id)) return visitors.get(id) ?? guestOf(id);
  const c =
    BASE.find((x) => x.id === id) ??
    ADDED.find((x) => x.id === id) ??
    store.hired.find((x) => x.id === id);
  if (c) return asNow(c);
  // On a ship, from a mod that is off now: still somebody, if a plain one.
  const a = away.get(id);
  return (
    a &&
    m(
      id,
      a.name,
      (Object.hasOwn(ROLES, a.role) ? a.role : "cadet") as Role,
      "#9aa8a0",
      "#3a4a44",
      "curl",
      "From a mod that is off.",
      { freckles: false, size: 1 },
    )
  );
};
export function setLook(id: string, look: CrewLook) {
  (store.looks ??= {})[id] = { ...store.looks?.[id], ...look };
  keep();
}
export const isHired = (id: string) => store.hired.some((c) => c.id === id);
export const crewRecord = (id: string): CrewRecord =>
  store.log[id] ?? { evas: 0, flags: 0, samples: 0, reports: 0 };
export function credit(
  id: string,
  what: "evas" | "flags" | "samples" | "reports",
) {
  if (isGuest(id)) return;
  const r = { ...crewRecord(id) };
  r[what]++;
  store.log[id] = r;
  keep();
}

export const crewLevel = (id: string) => levelOf(crewRecord(id).xp ?? 0);
/** What they can do as they feel now. */
export const ableLevel = (id: string) => fit(crewLevel(id), doseOf(id));

// ---- Radiation (src/science) ----
/** As of now. The world's own copy follows every two minutes and when somebody's condition changes: it changes all the time, and online every change is sent. */
let dose: Record<string, Dose> = {};
let told = 0;
function noted(now = false) {
  const t = performance.now();
  if (now || t - told > 120_000) {
    told = t;
    store.dose = structuredClone(dose);
    keep();
  }
}
export const doseOf = (id: string) => dose[id]?.d ?? 0;
/** They took too much, and have to get better at home before they fly again. */
export const resting = (id: string) => difficulty().costs && !!dose[id]?.rest;
/** Days until they may fly. */
export const restFor = (id: string) =>
  Math.max(1, Math.ceil((doseOf(id) - RESTED) / HEALING));
/** Whether they have cream on that is still good at t: true before the first dose, as it has not begun to wear. */
export const creamOn = (id: string, t = Infinity) => {
  const until = store.cream?.[id];
  return until !== undefined && (until === 0 || t < until);
};
/** Put cream on them, or wash it off. */
export function setCream(id: string, on: boolean) {
  if (on === (store.cream?.[id] !== undefined) || isGuest(id)) return;
  store.cream = { ...store.cream };
  if (on) store.cream[id] = 0;
  else delete store.cream[id];
  keep();
}
export function addDose(id: string, more: number, t: number) {
  if (!(more > 0) || isGuest(id)) return;
  if (store.cream?.[id] !== undefined) {
    if (store.cream[id] === 0) store.cream[id] = t + CREAM_DAYS * DAY;
    if (t < store.cream[id]) more *= 1 - CREAM_CUT;
    else setCream(id, false);
  }
  const was = dose[id];
  const d = Math.min(999, (was?.d ?? 0) + more);
  dose[id] = {
    d,
    t,
    ...(was?.rest || (d >= SPENT && difficulty().costs)
      ? { rest: true as const }
      : {}),
  };
  noted(stageOf(d) !== stageOf(was?.d ?? 0));
}
/** Time has gone by: dose wears off fast at home, and slowly anywhere else unless they hit the limit and must go home. */
export function healed(t: number, home: (id: string) => boolean) {
  for (const [id, x] of Object.entries(dose)) {
    const dt = t - x.t;
    const was = !!x.rest;
    if (dt > 0 && dt < 60) continue;
    if (dt > 0) {
      const rate = home(id) ? HEALING : was && difficulty().costs ? 0 : FADING;
      x.d -= (rate * dt) / DAY;
    }
    x.t = t;
    if (x.d < RESTED) delete x.rest;
    if (x.d <= 0) delete dose[id];
    noted(was !== !!x.rest);
  }
}
export const dosed = () => structuredClone(dose);
/** Back to how it was at a moment gone back to. */
export function doseBack(d: Record<string, Dose> | undefined) {
  if (d) {
    dose = structuredClone(d);
    noted(true);
  }
}

export const logged = () => structuredClone(store.log);
/** What was done and learnt since never was. */
export function logBack(l: CrewStore["log"] | undefined) {
  if (l) {
    store.log = structuredClone(l);
    keep();
  }
}

/**
 * Something done on or round a world, by everyone in `ids` at once; far: how much more it teaches there than at home.
 * Each learns from it only the first time. crew: everybody on the ship. Returns who did, and whether they went up a level.
 */
export function learn(
  ids: string[],
  what: Deed,
  body: number,
  far: number,
  crew: string[],
): { id: string; name: string; level: number; up: boolean }[] {
  const lead = Math.max(
    0,
    ...crew.map((id) => {
      const c = crewMember(id);
      return c?.role === "commander"
        ? 1.25 +
            0.05 * skill({ role: c.role, level: crewLevel(id) }, "commander")
        : 0;
    }),
  );
  const out = ids.flatMap((id) => {
    const c = crewMember(id);
    const r = crewRecord(id);
    const bits = r.done?.[body] ?? 0;
    if (!c || c.guest || bits & DEED_BIT[what]) return [];
    const was = crewLevel(id);
    const gain =
      DEEDS[what] *
      far *
      (c.role === "cadet" ? 1.5 : 1) *
      (c.role === "commander" ? 1 : Math.max(1, lead));
    store.log[id] = {
      ...r,
      xp: Math.round(((r.xp ?? 0) + gain) * 10) / 10,
      done: { ...r.done, [body]: bits | DEED_BIT[what] },
    };
    const level = crewLevel(id);
    return [{ id, name: c.name, level, up: level > was }];
  });
  if (out.length) keep();
  return out;
}
/** A cadet who knows enough can pick a job, for good. */
export const canPick = (c: CrewMember) =>
  c.role === "cadet" && crewLevel(c.id) >= 2;
export function pickRole(id: string, role: Role) {
  const c = crewMember(id);
  if (c && canPick(c)) {
    (store.roles ??= {})[id] = role;
    keep();
  }
  return `${c?.name} is now ${role === "engineer" ? "an" : "a"} ${ROLES[role].name.toLowerCase()}`;
}
/** Said of a new recruit. */
export const joins = (c: CrewMember) =>
  `${c.name} joins as ${ROLES[c.role].name.toLowerCase()}`;

const pick = <T>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)];
const hex = (h: number, s: number, l: number) => {
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    const a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
      .toString(16)
      .padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
};
/** A new recruit: a role, and looks made up on the spot. */
export function hire(): CrewMember {
  const used = new Set(roster().map((c) => c.name));
  let name = "";
  for (let i = 0; i < 60 && (!name || used.has(name)); i++) {
    name =
      pick([
        "Bi",
        "Bo",
        "Dra",
        "Fi",
        "Glo",
        "Ha",
        "Jo",
        "Ki",
        "Lu",
        "Mo",
        "Ne",
        "Pa",
        "Qui",
        "Ro",
        "Su",
        "Ti",
        "Vo",
        "Wi",
        "Yo",
        "Ze",
      ]) +
      pick([
        "bb",
        "x",
        "nk",
        "zzo",
        "lly",
        "rp",
        "mble",
        "ck",
        "nn",
        "dge",
        "ska",
        "pple",
        "rra",
        "sh",
        "tt",
      ]);
  }
  if (used.has(name)) name += ` ${used.size}`;
  const h = Math.random();
  const role = pick([
    "pilot",
    "engineer",
    "scientist",
    "commander",
    "cadet",
  ] as const);
  const c = m(
    `h${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`,
    name,
    role,
    hex(h, 0.6, 0.6),
    hex((h + 0.1) % 1, 0.55, 0.22),
    pick(["curl", "bulb", "tall", "droop"] as const),
    pick([
      "New recruit. Read the whole brochure.",
      "New recruit. Excellent at holding on.",
      "New recruit. Passed the spin test, eventually.",
      "New recruit. Asked for the window seat.",
    ]),
    {
      suit: hex(Math.random(), 0.35, 0.45),
      trim: hex(Math.random(), 0.7, 0.6),
      freckles: Math.random() < 0.6,
      size: (role === "cadet" ? 0.8 : 0.94) + Math.random() * 0.1,
    },
  );
  store.hired.push(c);
  keep();
  return c;
}
export function dismiss(id: string) {
  store.hired = store.hired.filter((c) => c.id !== id);
  for (const k of BY_PERSON) delete store[k]?.[id];
  delete dose[id];
  keep();
}

// ---- Seats -----------------------------------------------------------------------------------
/**
 * What nobody has chosen for and stays empty at launch. An open seat, if the craft has a cabin or a probe core to fly it: it is no
 * place to ride out an ascent. And a plane's passenger cabin, if somebody else flies: its seats are for passengers.
 */
const leftEmpty = (c: Craft, part: number) => {
  const me = partDef(c.parts.find((p) => p.id === part)!.part);
  const salon = me.shape === "cabin";
  return (
    (salon || !!me.crew?.sit) &&
    c.parts.some((p) => {
      const d = partDef(p.part);
      return (
        isProbe(d) ||
        (!!d.crew && !packs(d) && d.shape !== "cabin" && (salon || !d.crew.sit))
      );
    })
  );
};
export interface Pod {
  part: number;
  name: string;
  seats: (string | null)[];
} // part: CraftPart id
/**
 * Who sits where in a design. A capsule nobody has been chosen for (older designs, a fresh part) is
 * filled from the top of the roster, so any craft can fly as it is; an emptied one stays empty.
 */
export function seating(c: Craft): Pod[] {
  const pods = c.parts.flatMap((p) => {
    const d = partDef(p.part);
    return d.crew && !packs(d) ? [{ p, d }] : [];
  }); // nobody starts in a packed pod
  const used = new Set<string>();
  const known = new Set(roster().map((x) => x.id));
  const claim = (id: string | null | undefined) => {
    if (!id || !known.has(id) || used.has(id) || away.has(id) || resting(id))
      return null;
    used.add(id);
    return id;
  };
  // A capsule picked up and put back has a new id: it takes over the seats of one that is gone.
  const gone = Object.keys(c.crew ?? {})
    .filter((id) => !pods.some(({ p }) => p.id === +id))
    .map((id) => c.crew![+id]);
  const out = pods.map(({ p, d }): Pod & { set: boolean } => {
    let s = c.crew?.[p.id] ?? gone.shift();
    if (s && s.length > d.crew!.seats) s = s.filter(Boolean); // saved when it had more seats: the first of them stay
    return {
      part: p.id,
      name: d.name,
      set: !!s,
      seats: Array.from({ length: d.crew!.seats }, (_, i) => claim(s?.[i])),
    };
  });
  const free = roster().map((x) => x.id);
  for (const pod of out) {
    if (!pod.set && !leftEmpty(c, pod.part)) {
      pod.seats = pod.seats.map(() => {
        for (let id = free.shift(); id; id = free.shift())
          if (claim(id)) return id;
        return null;
      });
    }
  }
  return out.map(({ part, name, seats }) => ({ part, name, seats }));
}
/**
 * Seats for a launch: where the design leaves the choice open, or whoever it names is away, somebody else sits
 * down, and if there is nobody left a recruit does. Only a seat emptied on purpose stays empty.
 */
export function seatAll(c: Craft): Pod[] {
  const pods = seating(c);
  const used = new Set(pods.flatMap((p) => p.seats));
  for (const p of pods) {
    p.seats = p.seats.map((id, i) => {
      if (id || (c.crew?.[p.part] ? !c.crew[p.part][i] : leftEmpty(c, p.part)))
        return id;
      const who =
        roster().find(
          (x) => !used.has(x.id) && !away.has(x.id) && !resting(x.id),
        ) ?? hire();
      used.add(who.id);
      return who.id;
    });
  }
  return pods;
}
export function setSeats(c: Craft, pods: Pod[]) {
  c.crew = Object.fromEntries(pods.map((p) => [p.part, [...p.seats]]));
}

/** Put on or taken off, and what to say of it. */
export function swapCream(id: string): string {
  setCream(id, !creamOn(id));
  const name = crewMember(id)?.name;
  return creamOn(id)
    ? `${name} smells of coconut: radiation cream, SPF 500, on`
    : `${name} washes the cream off`;
}
/** Why they can't be given a seat now, or null. */
export function whyNot(id: string): string | null {
  const name = crewMember(id)?.name;
  if (awayOn(id)) return `${name} is away on ${awayOn(id)}`;
  if (!resting(id)) return null;
  const d = restFor(id);
  return `${name} took too much radiation, and rests for ${d} more day${d === 1 ? "" : "s"}`;
}
/** The same, short, for under their name. */
export const absence = (id: string) =>
  awayOn(id)
    ? `On ${awayOn(id)}`
    : resting(id)
      ? `Resting · ${restFor(id)} d`
      : null;
/** Why nobody can be seated. */
export const noSeat = (pods: Pod[]) =>
  pods.length
    ? "Every seat is taken: empty one first"
    : "No seats: add a crew capsule";
/** The seat they are in, or null. */
export function seatOf(pods: Pod[], id: string) {
  for (const pod of pods) {
    const i = pod.seats.indexOf(id);
    if (i >= 0) return { pod, i };
  }
  return null;
}
/** Into that seat. Whoever is in it takes theirs, if they had one. */
export function sitAt(pods: Pod[], id: string, part: number, i: number) {
  const from = seatOf(pods, id);
  const to = pods.find((p) => p.part === part)!;
  if (from) from.pod.seats[from.i] = to.seats[i];
  to.seats[i] = id;
}
export function unseat(pods: Pod[], id: string) {
  const at = seatOf(pods, id);
  if (at) at.pod.seats[at.i] = null;
}
export function emptySeats(pods: Pod[]) {
  for (const p of pods) p.seats.fill(null);
}
/** Everybody without a seat, those who can't come last. */
export function unseated(pods: Pod[]): CrewMember[] {
  const used = new Set(pods.flatMap((p) => p.seats));
  const busy = (c: CrewMember) => +(!!awayOn(c.id) || resting(c.id));
  return roster()
    .filter((c) => !used.has(c.id))
    .sort((a, b) => busy(a) - busy(b));
}
/** Nobody is chosen any more: the seats fill from the roster again (seating). */
export const fillSeats = (c: Craft) => {
  delete c.crew;
};
