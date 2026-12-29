import { fuelBill, type Bill } from "./bill";
import { WORST, mendMoney, type Hurt } from "../world/padHurt";
import { ALWAYS, jobFor, jobKinds, meets, readJob, type Job } from "./jobs";
import {
  BASES,
  FIRSTS,
  GIVEN,
  NO_WORKS,
  SHOPS,
  SPONSOR,
  START,
  STEPS,
  secret,
  type DeedId,
  type StepId,
  WHOLE,
  type Work,
  type Works,
} from "./steps";

/**
 * What an agency has earned and spent: a list of what happened, in order, and everything else is worked out from it.
 * The game and the server both use this: the game to offer, the server to check.
 * t: the owner's clock, s. m, s: credits and science it brought (below 0: took).
 */
export type Entry = { t: number; m: number; s: number } & (
  | { did: DeedId }
  | { job: string } // done
  | { skip: string } // turned down
  | { learn: StepId }
  | {
      build: string;
      /** Its full price, whoever paid. */ worth: number;
      site: string;
    } // a ship's id
  | {
      home: string;
      /** What the parts still there cost. */ worth: number;
      /** m from the nearest site. */ far: number;
      /** It never left the pad. */ unused?: true;
      /** What the parts still there cost beyond that: their fuel and heat shield that are used up. */ used?: number;
    } // the ship that was recovered
  | {
      /** A site's id. */ raise: string;
      /** The building that was upgraded (absent: all of them at once, as it was until 2026-12-20). */ work?: Work;
      /** The level it is now. */ to: number;
    }
  | {
      /** A site's id: a blast damaged its pad. */ hurt: string;
      pad: number;
      tower: number;
      kind: number;
    }
  | { /** Its engineers repaired it. */ mend: string }
  | { /** The story is to be found again from where it begins. */ retell: true }
  | {
      /** A ship's id: it was filled at a depot, or (kg below 0) pumped out into one. */ fuel: string;
      prop: number;
      mono: number;
    }
  | { pay: Pay } // handed to another agency: this entry is the parcel
  | { got: string; /** What was paid came back. */ back?: true } // the parcel it came in: "agency/number"
);
/** For the ship id of agency a. deal: only for that, of the same number. */
export interface Pay {
  a: string;
  id: string;
  deal?: Deal;
}
/** What is to be got for what is handed over, and the name both halves of it go by. Without the other half it goes back. */
export interface Deal {
  id: string;
  what: string;
  amount: number;
  /** The ship of one's own that is to get it. (Pages from before this was sent don't say.) */ ship?: string;
}
export interface Standing {
  money: number;
  science: number;
  t: number;
  steps: Set<StepId>;
  done: Set<DeedId>;
  /** Those of the story that were done before it was told again: they are paid. */
  told: Set<DeedId>;
  /** What was paid for each ship, and those that came home. */
  paid: Map<string, number>;
  /** What was paid for each when it was built: `paid` is less by the fuel that was sold out of it since. */
  built: Map<string, number>;
  home: Set<string>;
  /** How far the buildings are upgraded at the sites where any is. */
  bases: Map<string, Works>;
  /** The pads that are damaged, by site. */
  hurt: Map<string, Hurt>;
  /** How many jobs of each kind there have been: the number of the next. */
  jobs: Record<string, number>;
  /** The kinds on offer besides the ones that are always there (see offers). */
  slate: string[];
  spent: number;
  back: number;
  /** Parcels of credits that came. */
  got: Set<string>;
  /** Of all that was built and hasn't come home. The ships there are can't be worth more. */
  value: number;
}
const fresh = (): Standing => {
  const x: Standing = {
    ...START,
    t: 0,
    steps: new Set(GIVEN),
    done: new Set(),
    told: new Set(),
    paid: new Map(),
    built: new Map(),
    home: new Set(),
    bases: new Map(),
    hurt: new Map(),
    got: new Set(),
    jobs: {},
    slate: [],
    spent: 0,
    back: 0,
    value: 0,
  };
  fill(x);
  return x;
};
export function add(x: Standing, e: Entry) {
  x.money += e.m;
  x.science += e.s;
  x.t = e.t;
  if ("did" in e) x.done.add(e.did);
  else if ("retell" in e) {
    for (const d of retoldIn(x)) {
      x.told.add(d);
      x.done.delete(d);
    }
  } else if ("job" in e || "skip" in e) {
    const kind = ("job" in e ? e.job : e.skip).split(":")[0];
    x.jobs[kind] = (x.jobs[kind] ?? 0) + 1;
  } else if ("learn" in e) x.steps.add(e.learn);
  else if ("build" in e) {
    x.paid.set(e.build, -e.m);
    x.built.set(e.build, -e.m);
    x.spent -= e.m;
    x.value += e.worth;
  } else if ("home" in e) {
    x.home.add(e.home);
    x.back += e.m;
    x.value -= e.worth + (e.used ?? 0);
  } else if ("fuel" in e) fuelled(x, e);
  else if ("got" in e) {
    x.got.add(e.got); // (and 'pay': the money, and nothing else)
  } else if ("hurt" in e) {
    const { pad, tower, kind, t } = e;
    x.hurt.set(e.hurt, { pad, tower, kind, t });
  } else if ("mend" in e) x.hurt.delete(e.mend);
  else if ("raise" in e) x.bases.set(e.raise, raised(worksOf(x, e.raise), e));
  if ("job" in e || "skip" in e)
    turn(x, ("job" in e ? e.job : e.skip).split(":")[0]);
  else fill(x);
}
/** Paid for at a depot, or got from one. What a fill puts back into a ship that fuel was sold out of counts as paid for it again. */
function fuelled(x: Standing, e: Extract<Entry, { fuel: string }>) {
  if (e.m < 0) x.spent -= e.m;
  else x.back += e.m;
  const paid = x.paid.get(e.fuel);
  if (paid !== undefined)
    x.paid.set(e.fuel, Math.min(x.built.get(e.fuel) ?? 0, paid - e.m));
}
/** The most that fuel pumped out of a ship brings: what is still counted as paid for it (nothing, if a sponsor paid). */
export const mostForFuel = (x: Standing, ship: string) =>
  x.home.has(ship)
    ? 0
    : Math.max(0, Math.min(x.paid.get(ship) ?? 0, x.spent - x.back));
/** What has been found of the story, and would be forgotten if it were told again. */
export const retoldIn = (x: Standing) =>
  [...x.done].filter((d) => FIRSTS[d].retold);
/** What doing it brings: nothing the second time round. */
export const pays = (x: Standing, did: DeedId) =>
  x.told.has(did)
    ? { m: 0, s: 0 }
    : { m: FIRSTS[did].money, s: FIRSTS[did].science };
/** The buildings of a base after this upgrade. */
const raised = (w: Works, e: { work?: Work; to: number }): Works =>
  e.work
    ? { ...w, [e.work]: e.to }
    : {
        assembly: Math.max(w.assembly, e.to),
        hangar: Math.max(w.hangar, WHOLE[e.to]?.hangar ?? 0),
        garage: Math.max(w.garage, WHOLE[e.to]?.garage ?? 0),
      };
/** At most this many kinds besides the ones that are always there. */
const SOME = 4;
const eligible = (x: Standing) =>
  jobKinds().filter((k) => !ALWAYS.includes(k) && meets(k, x.steps, x.done));
/** What there is room for is filled with what has become possible: but nothing on offer is taken away by that, as a job may be half done. */
function fill(x: Standing) {
  for (const k of eligible(x))
    if (x.slate.length < SOME && !x.slate.includes(k)) x.slate.push(k);
}
/** A job was done or turned down: the next kind that isn't on offer takes its place. The others stay, as they may be half done. */
function turn(x: Standing, kind: string) {
  const i = x.slate.indexOf(kind);
  const all = jobKinds();
  const from = all.indexOf(kind);
  const can = eligible(x);
  if (i >= 0) {
    const next = all
      .map((_, n) => all[(from + 1 + n) % all.length])
      .find((k) => can.includes(k) && !x.slate.includes(k));
    if (next) x.slate[i] = next;
  }
  fill(x);
}
export function standing(list: readonly Entry[]): Standing {
  const x = fresh();
  for (const e of list) add(x, e);
  return x;
}

/**
 * What is on offer: height and orbit, and up to four of the other kinds whose steps and deeds are there. One that is done or
 * turned down makes way for the next. Pure, from the standing alone: the server comes to the same.
 */
export const offers = (agency: string, x: Standing): Job[] =>
  [...ALWAYS, ...x.slate].map((k) => jobFor(agency, k, x.jobs[k] ?? 0));
export const costOf = (x: Standing, id: StepId) => {
  const s = STEPS[id];
  return s.half && x.done.has(s.half as DeedId)
    ? Math.ceil(s.cost / 2)
    : s.cost;
};
/** Why a step can't be learned now (null: it can). */
export function cantLearn(x: Standing, id: StepId): string | null {
  const s = STEPS[id];
  const need = s.needs.filter((n) => !x.steps.has(n as StepId));
  if (x.steps.has(id)) return "Already learned";
  if (s.later) return "Coming later";
  if (secret(id, x.done)) return "Not understood yet";
  const all = [
    ...need.map((n) => STEPS[n as StepId].name),
    ...(s.work && !hasWork(x, ...s.work)
      ? [`a ${upgrade(...s.work)!.name.toLowerCase()}`]
      : []),
  ];
  if (all.length) return `Needs ${all.join(" and ")}`;
  const short = costOf(x, id) - x.science;
  return short > 0 ? `Needs ${short} more science` : null;
}
/** What an upgrade of a building to this level is (undefined: it goes no further). */
const upgrade = (
  work: Work,
  to: number,
): { name: string; money: number; later?: true } | undefined =>
  work === "assembly" ? BASES[to] : SHOPS[work][to - 1];
/** How far each building of a site is upgraded. */
export const worksOf = (x: Standing, site: string): Works =>
  x.bases.get(site) ?? NO_WORKS;
/** Is there a base with this building, as far as that? */
const hasWork = (x: Standing, work: Work, to: number) =>
  [...x.bases.values()].some((w) => w[work] >= to);
/** The level of the base: how far its assembly building goes. */
export const levelOf = (x: Standing, site: string) => worksOf(x, site).assembly;
/** What stands in the way of rolling a ship out, each in a few words. steps: those still to be learned. short: credits still needed. */
export function cantBuild(
  x: Standing,
  bill: Bill,
  site: string,
): { steps: StepId[]; short: number; say: string[] } {
  const steps = bill.steps.filter((s) => !x.steps.has(s));
  const base = BASES[levelOf(x, site)];
  const m = priceFor(x, bill.price, site);
  const short = Math.max(0, m - x.money);
  const say: string[] = [];
  if (bill.odd) say.push("Has parts from a mod of your own");
  if (steps.length)
    say.push(`Needs ${steps.map((s) => STEPS[s].name).join(", ")}`);
  if (bill.wide > base.wide)
    say.push(`Too wide for a ${base.name.toLowerCase()}`);
  if (bill.mass > base.mass) {
    say.push(
      `Too heavy for a ${base.name.toLowerCase()}: ${(bill.mass / 1000).toFixed(1)} of ${base.mass / 1000} t`,
    );
  }
  if (short) say.push(`Needs ${short.toLocaleString("en")} more credits`);
  return { steps, short, say };
}
/** The buildings to be upgraded before these steps can be learned, and a ship of this bill rolled out at the site. */
export function worksWanted(
  x: Standing,
  site: string,
  steps: readonly string[],
  bill?: Bill,
): Set<Work> {
  const want = new Set<Work>();
  const todo = [...steps];
  for (const id of todo) {
    const s = STEPS[id as StepId];
    if (!s || x.steps.has(id as StepId)) continue;
    if (s.work && !hasWork(x, ...s.work)) want.add(s.work[0]);
    todo.push(...s.needs);
  }
  const base = BASES[levelOf(x, site)];
  if (bill && (bill.wide > base.wide || bill.mass > base.mass))
    want.add("assembly");
  return want;
}
/** What is paid for a ship: nothing for a small one that there isn't enough for. A sponsor pays, and gets what comes home. */
export const priceFor = (x: Standing, price: number, site: string) =>
  price > x.money && price <= SPONSOR[levelOf(x, site)] ? 0 : price;
/** What comes back for a ship that is home: worth is what its parts cost, far how far from the nearest site, m. Never more than was paid for it, or for a piece that was once part of another, than was paid for anything and hasn't come back; all of it if it never left the pad. */
export const backFor = (
  x: Standing,
  ship: string,
  worth: number,
  far: number,
  flown = true,
) =>
  Math.floor(
    Math.min(
      x.paid.get(ship) ?? Infinity,
      worth,
      Math.max(0, x.spent - x.back),
    ) * (!flown ? 1 : far < 5e3 ? 0.95 : far < 1e5 ? 0.85 : 0.7),
  );
/** The next upgrade of a building (null: it goes no further). No work: all at once, as pages from before 2026-12-20 have it. */
export function raiseFor(
  x: Standing,
  site: string,
  work?: Work,
): { to: number; name: string; money: number; why: string | null } | null {
  const to = worksOf(x, site)[work ?? "assembly"] + 1;
  const b = upgrade(work ?? "assembly", to);
  if (!b) return null;
  const money = work ? b.money : b.money + sum(WHOLE[to]) - sum(WHOLE[to - 1]);
  return {
    to,
    name: b.name,
    money,
    why: b.later
      ? "Coming later"
      : money > x.money
        ? `Needs ${(money - x.money).toLocaleString("en")} more credits`
        : null,
  };
}
/** What the hangar and the garage cost as far as these are. */
const sum = (w: Works | undefined) =>
  (["hangar", "garage"] as const)
    .flatMap((k) => SHOPS[k].slice(0, w?.[k] ?? 0))
    .reduce((n, s) => n + s.money, 0);

// What to add for what happens, at time t.
export const deedEntry = (t: number, did: DeedId): Entry => ({
  t,
  m: FIRSTS[did].money,
  s: FIRSTS[did].science,
  did,
});
export const jobEntry = (t: number, j: Job): Entry => ({
  t,
  m: j.money,
  s: 0,
  job: j.id,
});
export const skipEntry = (t: number, j: Job): Entry => ({
  t,
  m: 0,
  s: 0,
  skip: j.id,
});
export const learnEntry = (x: Standing, t: number, learn: StepId): Entry => ({
  t,
  m: 0,
  s: -costOf(x, learn),
  learn,
});
export const buildEntry = (
  x: Standing,
  t: number,
  build: string,
  bill: Bill,
  site: string,
): Entry => ({
  t,
  m: -priceFor(x, bill.price, site),
  s: 0,
  build,
  worth: bill.price,
  site,
});
export const homeEntry = (
  x: Standing,
  t: number,
  home: string,
  parts: number,
  from: number,
  flown = true,
  /** Credits of it that are used up, where that is to be said. */ gone = 0,
): Entry => {
  const worth = Math.max(0, Math.min(Math.floor(parts), x.value));
  const used = Math.max(0, Math.min(Math.floor(gone), x.value - worth));
  const far = Math.min(1e9, from);
  return {
    t,
    m: backFor(x, home, worth, far, flown),
    s: 0,
    home,
    worth,
    far,
    ...(flown ? {} : { unused: true as const }),
    ...(used && { used }),
  };
}; // (prices may have gone up since it was built)
/** kg that went into a ship at a depot, or (below 0) out of it. */
export const fuelEntry = (
  x: Standing,
  t: number,
  fuel: string,
  prop: number,
  mono: number,
): Entry => ({
  t,
  m: Math.min(fuelBill(prop, mono), mostForFuel(x, fuel)),
  s: 0,
  fuel,
  prop,
  mono,
});
/** null: it goes no further. */
export const raiseEntry = (
  x: Standing,
  t: number,
  raise: string,
  work: Work,
): Entry | null => {
  const r = raiseFor(x, raise, work);
  return r && { t, m: -r.money, s: 0, raise, work, to: r.to };
};

/** Credits handed over, or come. */
export type Between = Extract<Entry, { pay: Pay } | { got: string }>;
/** What the check can't know from the list. */
export interface Facts {
  agency: string;
  /** Is it one of theirs? */
  site(id: string): boolean;
  /** The design of a ship just built, as it is now (null: it is gone already). */
  ship(id: string): Bill | null;
  /** Is it still out there? */
  there(id: string): boolean;
  /** What is handed from one agency to another: only where there are others, and they say (null: it may be). */
  between?(x: Standing, e: Between): string | null;
}
/** What repairing a pad costs: a sponsor pays for what is more than there is, or nobody could fly to earn it. */
export const mendCost = (x: Standing, h: Hurt) =>
  Math.min(Math.max(0, x.money), mendMoney(h));
export const hurtEntry = (site: string, h: Hurt): Entry => ({
  t: h.t,
  m: 0,
  s: 0,
  hurt: site,
  pad: h.pad,
  tower: h.tower,
  kind: h.kind,
});
export const mendEntry = (
  x: Standing,
  t: number,
  site: string,
): Entry | null => {
  const h = x.hurt.get(site);
  return h ? { t, m: 0 - mendCost(x, h), s: 0, mend: site } : null;
};
function wrongFuel(
  x: Standing,
  e: Extract<Entry, { fuel: string }>,
): string | null {
  const { prop, mono } = e;
  const one = (prop >= 0 && mono >= 0) || (prop <= 0 && mono <= 0);
  if (!one || !(prop || mono)) return "No such fuel";
  if (x.home.has(e.fuel)) return "Home before";
  const right = fuelEntry(x, e.t, e.fuel, prop, mono);
  if (e.m !== right.m || e.s !== 0) return "The amount is wrong";
  return -e.m > x.money ? "No credits left for fuel" : null;
}
/** May this be added to what there is? A string says why not. It only looks at whether it adds up, not at whether the flight was flown. */
export function wrong(x: Standing, e: Entry, f: Facts): string | null {
  const is = (m: number, s = 0) =>
    e.m === m && e.s === s ? null : "The amount is wrong";
  if (!(e.t >= x.t)) return "Out of order";
  if ("did" in e) {
    return !Object.hasOwn(FIRSTS, e.did)
      ? "No such deed"
      : x.done.has(e.did)
        ? "Done before"
        : is(pays(x, e.did).m, pays(x, e.did).s);
  }
  if ("retell" in e)
    return retoldIn(x).length ? is(0) : "Nothing has been found";
  if ("job" in e || "skip" in e) {
    const id = "job" in e ? e.job : e.skip;
    const j = readJob(f.agency, id);
    return !j || !offers(f.agency, x).some((o) => o.id === id)
      ? "Not a job on offer"
      : is("job" in e ? j.money : 0);
  }
  if ("learn" in e) {
    return !Object.hasOwn(STEPS, e.learn)
      ? "No such step"
      : (cantLearn(x, e.learn) ?? is(0, -costOf(x, e.learn)));
  }
  if ("build" in e) {
    const bill = f.ship(e.build);
    if (x.paid.has(e.build)) return "Built before";
    if (!f.site(e.site)) return "No such site";
    // Without a connection it may have come apart since, or been joined to another: then it can't be told whether it fitted the pad.
    return (
      cantBuild(
        x,
        bill?.price === e.worth
          ? bill
          : { price: e.worth, steps: [], wide: 0, mass: 0, odd: 0 },
        e.site,
      ).say[0] ?? is(-priceFor(x, e.worth, e.site))
    );
  }
  if ("home" in e) {
    // A piece, or two ships joined, may never have been heard of. It can't be worth more than all that was built, nor bring back more than was paid.
    return f.there(e.home)
      ? "It is still out there"
      : x.home.has(e.home)
        ? "Home before"
        : !((e.used ?? 0) >= 0) || e.worth + (e.used ?? 0) > x.value
          ? "The price is wrong"
          : is(backFor(x, e.home, e.worth, e.far, !e.unused));
  }
  if ("fuel" in e) return wrongFuel(x, e);
  if ("pay" in e || "got" in e)
    return f.between ? f.between(x, e) : "Nobody else is here";
  if ("hurt" in e) {
    const was = x.hurt.get(e.hurt);
    return !f.site(e.hurt)
      ? "No such site"
      : [e.pad, e.tower].some((n) => !(n >= 0 && n <= WORST)) ||
          e.pad + e.tower <= (was ? was.pad + was.tower : 0) ||
          e.pad < (was?.pad ?? 0) ||
          e.tower < (was?.tower ?? 0)
        ? "No such damage"
        : is(0);
  }
  if ("mend" in e) {
    const h = x.hurt.get(e.mend);
    return !h ? "It isn't damaged" : is(0 - mendCost(x, h));
  }
  const r = raiseFor(x, e.raise, e.work);
  return !f.site(e.raise)
    ? "No such site"
    : e.to !== r?.to
      ? "One level at a time"
      : (r.why ?? is(-r.money));
}
