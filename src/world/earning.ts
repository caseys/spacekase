import { KEY, Program } from "../progress/program";
import {
  buildEntry,
  cantBuild,
  homeEntry,
  priceFor,
  standing,
  type Entry,
  type Facts,
  type Standing,
} from "../progress/ledger";
import { billOf, ruleTable, billToPay } from "../progress/parts";
import { withHeld } from "../sim/lockers";
import { carried } from "../vessel/kit";
import type { StepId } from "../progress/steps";
import { BODIES } from "../sim/bodies";
import { low } from "../sim/idle";
import { len, scale, sub } from "../sim/vec";
import { padsOf, siteById } from "../terrain/sites";
import {
  attachedAt,
  cloneCraft,
  compile,
  missingParts,
  type Craft,
} from "../vessel/craft";
import type { LiveWorld } from "./live";
import type { Vessel } from "./store";

/** What a design costs, and what stands in its way at the site launched from next. */
export interface Needs {
  price: number;
  /** A sponsor pays: there isn't enough for it, and it is small. */
  sponsor: boolean;
  steps: StepId[];
  /** Credits wanting; the last of `say` says so. */
  short: number;
  /** Why it can't be launched, each in a few words. None: it can. */
  say: string[];
}

/** Characters of a goal: online it goes along with what is kept of the world itself, which has little room (LIMITS.common). About 150 parts. */
const MOST_GOAL = 20 * 1024;

/** Progress in the world being played: what its ships cost, what has been paid and comes back, and the design that is the goal. */
export class Earning {
  readonly program: Program;
  constructor(
    private readonly live: LiveWorld,
    private readonly changed: () => void,
  ) {
    this.program = new Program(() => live.world, changed);
  }
  get on() {
    return this.program.on;
  }

  /**
   * What there is to build the next ship with. A ship that hasn't left the pad is made anew when another takes its
   * place, so what was paid for it counts as there (held: the launch of that other one is under way).
   */
  get now(): Standing {
    const v =
      this.live.active ?? [...this.live.idle.values()].find((i) => i.held)?.v;
    const e = v && !v.flown ? this.coming(v) : null;
    return e ? standing([...this.program.list, e]) : this.program.now;
  }
  /** What stands between the agency and this ship at a site. x: the standing it is asked of. */
  needs(c: Craft, site = this.live.world.site, x = this.now): Needs {
    const bill = billToPay(c);
    const { steps, short, say } = cantBuild(x, bill, site);
    return {
      price: bill.price,
      sponsor: bill.price > 0 && !priceFor(x, bill.price, site),
      steps,
      short,
      say,
    };
  }

  /** Something happened. Returns why it can't be added (null: it is). It never comes before what is there already. */
  add(e: Entry): string | null {
    return this.program.add(
      { ...e, t: Math.max(this.program.now.t, e.t) },
      this.facts(),
    );
  }

  /** What agencies hand each other (set by the page). */
  between: Facts["between"];

  // ---- Paying, and getting it back ---------------------------------------------------------------------
  /** What the ledger's check asks about. */
  private facts(): Facts {
    return {
      agency: this.live.world.agency.id,
      site: (id) => this.live.world.sites.some((s) => s.id === id),
      ship: (id) => {
        const v = this.live.all.find((x) => x.id === id);
        const c = v && this.live.craftOf(v);
        return c ? billToPay(c) : null;
      },
      there: () => false, // one that is coming home is taken out right after
      between: this.between,
    };
  }
  /** A new ship is on the pad. Returns whether a sponsor paid, or why it couldn't be paid for. */
  pay(v: Vessel, site: string): { sponsor: boolean; why: string | null } {
    const e = buildEntry(
      this.program.now,
      this.live.world.t,
      v.id,
      billToPay(this.live.craftOf(v)!),
      site,
    );
    return { sponsor: e.m === 0, why: this.add(e) };
  }
  private landed(v: Vessel) {
    const c = this.live.craftOf(v);
    const s = v.state;
    // (a glider held on its cable has never left, though the sim has it as flying)
    const pf = s.mode === "landed" ? s.pf : v.flown ? null : low(s);
    if (!c || !pf) return null;
    const far = this.live.world.sites
      .filter((x) => x.body === s.body)
      .flatMap((x) => padsOf(siteById(x.id)))
      .map((p) => len(sub(pf, scale(p.up, BODIES[p.body].radius + p.deck))));
    const made = compile(c);
    // As they are now: what is in the lockers counts, not what the design had.
    const left = c.parts.flatMap((p, i) =>
      attachedAt(made, made.parts[i].seg, s.stageIdx) && !s.lost.includes(i)
        ? [withHeld(p, s.inv, i)]
        : [],
    );
    // What the crew carry counts too, once: it lies in their pockets and nowhere else.
    const kept = s.crew ? carried(s.crew) : [];
    return {
      worth:
        billOf({ parts: left }).price +
        kept.reduce(
          (n, i) =>
            n + (ruleTable().get(i.id.split("@", 1)[0])?.price ?? 0) * i.n,
          0,
        ),
      far: Math.min(Infinity, ...far),
      flown: v.flown,
    };
  }
  /** What to write down for a ship if it is taken out of the world where it stands (null: nothing comes back). */
  private coming(v: Vessel): Entry | null {
    const x = this.program.now;
    const l = x.home.has(v.id) ? null : this.landed(v);
    // It takes no more off what was built than is its own: one bought cheap (a mod's prices) leaves the others theirs.
    const paid = x.paid.get(v.id);
    let others = 0;
    for (const [id, p] of x.paid)
      if (id !== v.id && !x.home.has(id)) others += p;
    const own =
      paid === undefined ? Infinity : Math.max(paid, x.value - others);
    const e =
      l && homeEntry(x, x.t, v.id, Math.min(l.worth, own), l.far, l.flown);
    return e?.m ? e : null;
  }
  /** A ship whose flight could not be read is recovered at its base: what was paid for it comes back, as for one that was never flown. */
  homeUnread(v: Vessel): number {
    const c = this.on ? this.live.craftOf(v) : null;
    if (!c) return 0;
    const x = this.program.now;
    const e = homeEntry(x, x.t, v.id, billOf(c).price, 0, false);
    return e.m && !this.add({ ...e, t: this.live.world.t }) ? e.m : 0;
  }
  /** What would come back for it if it were recovered now. */
  owed(v: Vessel): number {
    return (this.on && this.coming(v)?.m) || 0;
  }
  /** It is being recovered: what comes back for it. To be called while it is still there. */
  home(v: Vessel): number {
    const e = this.on ? this.coming(v) : null;
    return e && !this.add({ ...e, t: this.live.world.t }) ? e.m : 0;
  }

  // ---- The goal ------------------------------------------------------------------------------------------
  /** The design that is worked towards (null: none). Going back in time leaves it. */
  get goal(): Craft | null {
    const g = this.live.world.data?.[KEY]?.goal as Craft | undefined;
    return g && Array.isArray(g.parts) && typeof g.name === "string" ? g : null;
  }
  /** Returns why it can't be the goal (null: it is). */
  setGoal(c: Craft | null): string | null {
    if (c && JSON.stringify(c).length > MOST_GOAL)
      return "Too many parts for a goal";
    const at = ((this.live.world.data ??= {})[KEY] ??= {});
    if (c) at.goal = cloneCraft(c);
    else delete at.goal;
    this.changed();
    return null;
  }
  /** What the goal still needs, for whoever shows it. */
  get goalNeeds(): { name: string; say: string[] } | null {
    const g = this.goal;
    return (
      g && {
        name: g.name,
        say: missingParts(g).length
          ? ["Has parts of a mod that isn't on"]
          : this.needs(g).say,
      }
    );
  }
  isGoal(c: Craft) {
    const g = this.goal;
    return !!g && same(g, c);
  }
}
/** The same parts in the same places, whatever is set on them. */
const same = (a: Craft, b: Craft) =>
  a.parts.length === b.parts.length &&
  a.parts.every(
    (p, i) =>
      p.part === b.parts[i].part &&
      p.pos.every((x, k) => Math.abs(x - b.parts[i].pos[k]) < 1e-6),
  );
