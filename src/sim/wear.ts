/** What breaks, bends, burns off and comes off the ship. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import type { Compiled } from "../vessel/craft";
import { whatGivesWay, offAirflow, gGives, GLoads, type Give } from "./tearing";
import { add, cross, dot, norm, qRotate, len, sub, type Vec3 } from "./vec";
import { partsAboard } from "./massItems";
import { gLimit, partDef, stacks } from "../vessel/catalog";
import { type MassItem } from "./massprops";
import { type HitMsg } from "./protocol";
import { type Fix } from "./eva";
import {
  breakName,
  menderOf,
  isComputer,
  canBreak,
  isFlimsy,
  foldedAt,
  plainly,
  BEND_Q,
} from "../vessel/breaking";
import { fateAt, surfaceVelocity } from "./bodies";
import { blows, bursts, cracks, volatile } from "./boom";
import type { Contact, Met, Rigid } from "./contact";
import { damageOf } from "./damage";
import { asBlow, difficulty, takes } from "./difficulty";
import { ONE_BLOW, SAFE_SPEED } from "./limits";
import {
  OneBlow,
  divides,
  hanging,
  joint,
  leaving,
  strike,
  type Blow,
} from "./knock";
import {
  Blows,
  comes,
  shatters,
  verdictOf,
  type Hit,
  type Limits,
  type Stricken,
  type Target,
} from "./impact";
import { BLAST, GEAR, IMPACT } from "./stress";
import {
  against,
  comesAt,
  rollsTo,
  shipTakes,
  type Comer,
} from "./landingLimits";
import { roughAt } from "../terrain/sites";
import { atBody } from "./axis";
import type { Flight } from "./flight";

const WAKES = 0.2; // m/s: a push that a ship at rest feels
/** Of the airframe's strength, what a dent costs and what being crushed does, and the least that is ever left. */
const DENT = 0.15;
const CRUSH = 0.3;
const LEAST = 0.4;
/** Of the speed at which rough ground bursts a tyre, from where that is said; and s between two such words. */
const SHAKES = 0.7;
const AGAIN = 20;

// ---- One set of blow rules, for the ship flown (Wear) and for those nobody flies (crowd.ts) -----------------------

/** How strong the airframe is after a dent, or after being crushed. */
export const weakened = (strength: number, what: Blow) =>
  Math.max(LEAST, strength - (what === "dent" ? DENT : CRUSH));

/**
 * The part that a knock to the hull breaks, -1: none. The one struck, if it can stop working; past bending (hard) else
 * the most easily broken of those fixed to it (part -1: of all), the first of equals. A computer only when hard, and the
 * last is spared while nobody is aboard, as the ship would be lost. No dice.
 */
function jarTarget(
  def: Compiled,
  part: number,
  hard: boolean,
  works: (i: number) => boolean,
  open: (i: number) => boolean,
  manned: boolean,
) {
  const last =
    !manned &&
    def.parts.filter((p, i) => isComputer(partDef(p.def)) && works(i)).length <
      2;
  const how = (i: number) => {
    const d = partDef(def.parts[i].def);
    if (!works(i) || !canBreak(d) || (isComputer(d) && (last || !hard)))
      return 0;
    return isFlimsy(d) && open(i) ? 4 : isComputer(d) ? 0.5 : 1;
  };
  if (part >= 0 && how(part)) return part;
  let best = -1;
  let most = 0;
  if (hard)
    def.parts.forEach((p, i) => {
      if (part >= 0 && p.on !== part) return;
      const w = how(i);
      if (w > most) {
        most = w;
        best = i;
      }
    });
  return best;
}

/**
 * jarTarget at sim time t, once a blow for each part: past bending, what has jarred is left alone for the rest of it.
 * jarred: when each part last did, the ship's own to keep.
 */
export function jarOnce(
  jarred: Map<number, number>,
  t: number,
  ...of: Parameters<typeof jarTarget>
) {
  const [, part, hard] = of;
  const at = jarred.get(part) ?? -Infinity;
  if (hard && t - at < ONE_BLOW && t >= at) return -1;
  if (hard) jarred.set(part, t);
  return jarTarget(...of);
}

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "def"
  | "fins"
  | "massProps"
  | "aboard"
  | "fitted"
  | "docked"
  | "crew"
  | "t"
  | "splitAt"
  | "realTime"
  | "emit"
  | "say"
  | "w"
  | "burnedAt"
  | "lost"
  | "prop"
  | "tanks"
  | "pumps"
  | "rcs"
  | "rcsProp"
  | "stores"
  | "chutes"
  | "mode"
  | "syncLanded"
  | "rigid"
  | "crowd"
  | "stageIdx"
  | "hulls"
  | "r"
  | "q"
  | "bottomAt"
  | "body"
  | "afloat"
  | "pad"
  | "contact"
  | "leaveRest"
  | "meeting"
  | "v"
  | "clearAlarm"
  | "survival"
  | "setEpoch"
  | "strength"
  | "broken"
  | "works"
  | "mods"
  | "airflow"
  | "breathing"
  | "attached"
  | "leaks"
  | "alarm"
  | "wheels"
  | "winged"
  | "gear"
>;
type Spent = "tyre" | "damper";
export const spentText = (what: Spent, n: number) =>
  what === "tyre"
    ? n > 1
      ? `${n} tyres burst`
      : "a tyre burst"
    : n > 1
      ? `${n} legs' dampers are spent`
      : "a leg's damper is spent";
/** What a blow did, in words, for as long as it goes on: one message that grows. what: parts by what became of them. */
interface Told {
  /** What it struck just before, and what that did. */
  led: string;
  speed: number;
  safe: number;
  how: string;
  /** Another body's blow: told without the safe speed. */
  ram?: boolean;
  what: Map<string, Set<number>>;
}

/** What breaks: parts torn off, burned off, jarred or bent, and hits by debris. One piece of a `Flight` (`flight.wear`). */
export class Wear {
  constructor(private readonly ship: Ship) {}

  // ---- The ground ---------------------------------------------------------------------------------
  private readonly blow = new OneBlow();
  private told: Told = { led: "", speed: 0, safe: 0, how: "", what: new Map() };
  private led = { text: "", t: -Infinity };
  /** What a blow by something other than the ground did last. If that throws the ship to the ground, it is one story. */
  /** Such a line is fresh: nothing is to be said over it. */
  get leading() {
    const { t } = this.ship;
    return !!this.led.text && t >= this.led.t && t - this.led.t < 2;
  }
  /** The legs that had no damper left before this blow: the one it spends is still good for the rest of it. */
  private spent: ReadonlySet<number> = new Set();
  /** When the blow was last added to; and, while what it put in is gone through, that: however long the steps, it is one blow. */
  private blowAt = -Infinity;
  private still: number | null = null;
  private get time() {
    return this.still ?? this.ship.t;
  }
  /** This blow does so much: is it part of the last one, and no worse than what that has done? */
  private known(
    what: Blow,
    speed: number,
    safe: number,
    how: string,
    ram?: boolean,
    onward?: boolean,
  ) {
    const t = this.time;
    this.blowAt = t;
    if (!this.blow.on(t)) {
      this.spent = new Set(this.ship.wheels.driving.flat);
      this.told = {
        led: !ram && this.leading ? `${this.led.text}. ` : "",
        speed,
        safe,
        how,
        ram,
        what: new Map(),
      };
    } else if (
      // (what goes on into a part, or its mount, is no new blow: at a lesser speed it renames nothing)
      (!onward || speed >= this.told.speed) &&
      speed / safe > this.told.speed / this.told.safe
    )
      Object.assign(this.told, { speed, safe, how, ram });
    return this.blow.same(t, what);
  }
  /** Something has just broken on the ground, and that is being said. */
  get said() {
    return this.blow.on(this.ship.t);
  }
  /** Said again as it goes on: what this blow has done so far. became: "folded", say; of: which parts. */
  private tell(became: string, parts: number[] = []) {
    const s = this.ship;
    const k = this.told;
    // (folded, then torn off: only the worst of it)
    for (const [b, of] of k.what)
      if (
        (parts.filter((i) => of.delete(i)).length && !of.size) ||
        (became.startsWith("hull ") && b.startsWith("hull "))
      )
        k.what.delete(b);
    k.what.set(became, new Set([...(k.what.get(became) ?? []), ...parts]));
    const name = (i: number) => plainly(breakName(partDef(s.def.parts[i].def)));
    const what = [...k.what].map(([became, of]) =>
      became === "tyre" || became === "damper"
        ? spentText(became, of.size)
        : of.size
          ? `${[...new Set([...of].map(name))].join(", ")} ${became}`
          : became,
    );
    const safe = k.ram ? "" : ` (safe: ${+k.safe.toFixed(1)})`;
    this.say(
      `${k.led}${k.how} at ${k.speed.toFixed(1)} m/s${safe}: ${what.join("; ")}`,
      k.ram,
    );
  }
  /** How often a blow has been told of. */
  private spoke = 0;
  private say(text: string, ram?: boolean) {
    this.spoke++;
    if (ram) this.led = { text, t: this.ship.t };
    this.ship.say(text);
  }
  /** Its hull takes a blow: weaker, perhaps leaking, and something in it broken. In words, one thing each. */
  dents(what: Blow, part: number, speed: number, safe: number): string[] {
    const s = this.ship;
    const hard = what !== "dent";
    s.strength = weakened(s.strength, what);
    s.alarm("damage", "damage:hull", "Hull dented");
    if (cracks(s.def, s.prop, part, speed, safe) && !s.broken.has(part))
      return [`${this.damage([part])} cracked, and venting`];
    s.leaks.hurt(damageOf({ kind: "impact", speed, safe }).level, part);
    const jarred = this.jar(part, hard);
    return [
      `hull ${hard ? "crushed" : "dented"} (airframe at ${Math.round(s.strength * 100)}%)`,
      ...(jarred ? [`${jarred} broken`] : []),
    ];
  }
  /** A tyre bursts, or a leg's damper has given all it has. Which. */
  spends(part: number): Spent {
    const s = this.ship;
    s.wheels.driving.flat.add(part);
    s.realTime();
    s.meeting.shaped = "";
    s.emit({ type: "broken", parts: [part] });
    return partDef(s.def.parts[part].def).tire ? "tyre" : "damper";
  }
  /** Legs or wheels fold under the ship: they hang there and bear nothing (breaking.ts). */
  fold(parts: number[]) {
    const names = this.damage(parts);
    for (const i of parts) {
      const d = this.ship.mods.get(i)?.deploy;
      if (d)
        d.at = Math.min(d.at, foldedAt(partDef(this.ship.def.parts[i].def)));
    }
    return names;
  }
  /**
   * The step under way: the ship in it, how the ground takes it (null: nothing has struck yet) and the hardest of it, m/s.
   * What no longer holds (come off, or folded); what comes off, and the joint it breaks at, once the step is over.
   */
  private at: { b: Rigid; com: Vec3; comer: Comer | null; t: number } | null =
    null;
  /** m/s of another body's blow that destroyed it, until that has gone up (flight.ts goUp). */
  rammedAt: number | null = null;
  private readonly blows = new Blows();
  /** How the blow under way is told of, and in words should the spread of it be the end. */
  private how = "Hit the ground";
  /** Parts that have jarred what is on them, and when. */
  private jarredAt = new Map<number, number>();
  hardest = 0;
  /** The most any wheel or leg has borne coming down, times what it takes (scripts/fleet.ts). */
  bore = 0;
  private gone = new Set<number>();
  private torn: number[] = [];
  private smashed: number[] = [];
  private cut = -1;
  /**
   * A blow at `speed`, where `safe` would have done nothing, on this part: what gives, one step after the other
   * (knock.ts). m/s that took out of it at that point and nothing more held there; null: the ship holds; Infinity: that
   * was the end of it. why: in words, should it be. as, own: see against() (landingLimits.ts).
   */
  private hurt(
    part: number,
    speed: number,
    { safe, as, own, ram, kind }: Limits,
    how: string,
    why: (burst?: boolean) => string,
    tank = true,
  ): number | null {
    const s = this.ship;
    const there = (i: number) => s.fitted(i) && !this.gone.has(i);
    // (a propeller, which takes little, is told by its own limit only where nothing else has broken)
    const same = (what: Blow, own: number) =>
      this.known(
        what,
        speed,
        this.blow.on(this.time) ? safe : (safe * own) / as,
        how,
        ram,
        // (the spread's verdicts and a mount's come with no kind: nothing has struck there)
        kind === undefined,
      );
    const hit = {
      def: s.def,
      prop: s.prop,
      there,
      seats: s.crew.aboard.map((c) => c.part),
      flats: s.wheels.driving.flat,
      broken: s.broken,
    };
    const r = verdictOf(hit, part, speed, as, same, tank);
    if (!r) return null;
    if (r.what === "destroy") {
      const burst = "burst" in r;
      // (another body's blow has its own words for a tank)
      const fate = burst && !ram ? `a tank burst: ${why()}` : why(burst);
      if (ram) this.rammedAt = speed;
      s.mode = "destroyed";
      s.realTime();
      s.say(`Vessel destroyed: ${fate}. Backspace to reset.`);
      s.emit({ type: "destroyed", reason: fate });
      return Infinity;
    }
    if (r.what === "flat") {
      this.tell(this.spends(part), [part]);
      return null;
    }
    if (r.what === "snap") {
      this.damage([part]);
      this.tell("broken", [part]);
      return null;
    }
    if (r.what === "fold") {
      this.fold([part]);
      this.tell("folded", [part]);
      this.gone.add(part);
      return own;
    }
    const off = () => {
      // (another body's blow, so hard that nothing whole is left of it)
      const { folds } = difficulty().steps;
      const smashed =
        ram && shatters(0.5 * speed ** 2, 0.5 * (folds * r.safe) ** 2);
      for (const i of leaving(s.def, r.part, there) ?? []) {
        this.gone.add(i);
        (smashed && i === r.part ? this.smashed : this.torn).push(i);
      }
    };
    if (r.what === "off" && r.part === part) {
      off();
      return own;
    }
    s.realTime();
    if (r.what === "off") off();
    // (a blast's as on a ship nobody flies (crowd.ts take): what takes another part off dents no hull, and a split
    // dents the part at the joint)
    const at = kind === BLAST && r.what === "split" ? r.part : part;
    if (!(kind === BLAST && r.what === "off"))
      for (const x of this.dents(r.what, at, speed, as)) this.tell(x);
    if (r.what === "split" && this.maySplit()) this.cut = r.part;
    return null;
  }
  /**
   * The step is over: what came off flies on by itself. jolt, m/s: how hard the ship was struck; whoever sits in the open
   * is thrown out by enough of that.
   */
  private after(jolt: number) {
    const s = this.ship;
    // (before what has come off is gone: it passes its share on first)
    if (s.mode === "destroyed") this.blows.drop();
    else this.blows.pass(this.stricken(this.how, () => ""));
    this.flush();
    const who =
      jolt > takes(SAFE_SPEED) * difficulty().steps.folds &&
      this.throws(jolt * 0.4);
    // (a jolt that broke nothing has no blow to tell of)
    if (who && this.blow.now(s.t)) this.tell(who);
    else if (who) s.say(who);
  }
  /** What a verdict has said comes off, or parts, does. */
  private flush() {
    const s = this.ship;
    if (this.torn.length) {
      const parts = this.torn;
      this.torn = [];
      s.realTime();
      s.emit({ type: "tornOff", parts });
      this.breakOff(parts);
      this.tell("torn off", parts);
    }
    if (this.smashed.length) {
      const parts = this.smashed;
      this.smashed = [];
      s.realTime();
      s.emit({ type: "tornOff", parts });
      const { loose } = s.crowd;
      const had = new Set(loose.at(s.body, s.t));
      this.breakOff(parts);
      for (const p of loose.at(s.body, s.t)) if (!had.has(p)) loose.chaff(p);
      this.tell("smashed to bits", parts);
    }
    if (this.cut >= 0) {
      s.emit({ type: "split", part: this.cut });
      this.tell("broken in two");
      this.cut = -1;
    }
    this.gone.clear();
  }
  /** The ship as stress.ts sizes it, its mass, and what of it changes that. */
  private sizing(): [Target, number, string] {
    const s = this.ship;
    const ship = {
      def: s.def,
      stage: s.stageIdx,
      gear: s.gear,
      fitted: (i: number) => s.fitted(i),
      aboard: s.aboard(),
      seats: s.crew.aboard.map((c) => c.part),
    };
    const layout = `${s.stageIdx} ${s.lost.rev} ${s.gear}`;
    return [ship, s.massProps().m, layout];
  }
  /** The ship as its blows go (impact.ts): a blow on it is told of as `how`; why: in words, should it be the end. */
  private stricken(how: string, why: (burst?: boolean) => string): Stricken {
    return {
      sizing: () => this.sizing(),
      judge: (part, v, lim, tank) => this.hurt(part, v, lim, how, why, tank),
      jar: (part) => {
        const what = this.ship.mode !== "destroyed" && this.jar(part, true);
        if (what) this.tell(`${what} broken`);
      },
    };
  }
  /**
   * A blow from another ship, a piece, a wall or a blast (impact.ts), told of as `how`. got: as hurt() has it; told:
   * something was said of it.
   */
  ram(hit: Hit, how: string, why: (speed: number, burst?: boolean) => string) {
    const s = this.ship;
    // (what the ground has struck off in this step waits its turn)
    const { gone, torn, cut, spoke } = this;
    this.gone = new Set(gone);
    this.torn = [];
    this.cut = -1;
    const lim = comes(this.sizing()[0], hit, s.t);
    this.how = how;
    const now = this.stricken(how, (burst) => why(lim.v, burst));
    const got = this.blows.strike(now, lim);
    if (s.mode !== "destroyed") {
      this.flush();
      // Hard enough to jolt them out of an open seat (the ship's speed, not the part's).
      const who = hit.speed > takes(3) && this.throws(hit.speed * 0.6);
      if (who && this.blow.now(s.t)) this.tell(who);
      else if (who)
        this.say(`${how} at ${hit.speed.toFixed(1)} m/s: ${who}`, true);
    }
    this.gone = gone;
    this.torn = torn;
    this.cut = cut;
    return { got, told: this.spoke !== spoke };
  }
  /** A new flight: nothing is stressed. */
  calm() {
    this.blows.clear();
    this.jarredAt.clear();
  }
  /** h s of sim time: what the blows put into the ship goes on from part to part (stress.ts). */
  ripple(h: number) {
    const s = this.ship;
    if (!this.blows.busy) return;
    if (s.mode === "destroyed") return this.calm();
    const now = this.stricken(this.how, () => "torn apart by the blow");
    // However long the steps, it is one blow; and what a verdict says comes off does so at once.
    const as = <T>(fn: () => T) => {
      this.still = this.blowAt;
      const got = fn();
      this.still = null;
      return got;
    };
    this.blows.step(h, {
      sizing: now.sizing,
      jar: (i) => as(() => now.jar(i)),
      judge: (...of) =>
        as(() => {
          if (s.mode === "destroyed") return null;
          this.gone.clear();
          const got = now.judge(...of);
          // (at rest, it has to find its feet again)
          // (not on the water: it floats on, and would splash down a second time)
          const off = this.torn.length + this.smashed.length;
          if (off && s.mode === "landed" && !s.afloat()) {
            s.mode = "flight";
            s.leaveRest();
            s.meeting.quiet = true;
          }
          this.flush();
          return got;
        }),
    });
  }
  /** Whoever sits in the open is thrown out, m/s. In words ("": nobody). */
  throws(speed: number) {
    const { crew } = this.ship;
    const had = new Set(crew.out);
    crew.throwClear(Math.min(8, speed));
    const who = crew.out.flatMap((o) => (had.has(o) ? [] : [o.name]));
    return who.length ? `${who.join(", ")} thrown clear` : "";
  }
  /** When somebody last stood it on a mended leg or wheel: what comes of that hurts nothing. */
  eased = -Infinity;
  /** How it came down on the ground, m/s over it: what it was doing when it last touched nothing. */
  private came: Vec3 = [0, 0, 0];
  private cameAt = -Infinity;
  /** A step on the ground begins: `met` is told what comes against it, and `landed` is called after, with the ship where it is then. */
  landing(b: Rigid, com: Vec3) {
    const s = this.ship;
    this.at = { b, com, comer: null, t: s.t };
    this.hardest = 0;
    this.gone.clear();
    this.blows.drop();
    if (this.torn.length) this.torn = []; // (a step that ended the ship was not finished)
    this.cut = -1;
    this.smashed = [];
    if (!s.contact.touching && !s.contact.legsTake(s.t)) {
      this.came = sub(b.v, surfaceVelocity(s.body, b.com));
      this.cameAt = s.t;
    }
  }
  /** m/s² that the world it is over pulls it down with. */
  private get pull() {
    const { mu, radius } = this.ship.body;
    return mu / radius ** 2;
  }
  private comer(m: number): Comer {
    const s = this.ship;
    const w = s.wheels;
    const tail = s.def.heatBot[s.stageIdx].id;
    const legs = s.def.parts.filter(
      (p, i) => partDef(p.def).kind === "leg" && s.fitted(i),
    ).length;
    return {
      legs: w.legsOk && s.gear,
      tough: s.def.tough[s.stageIdx],
      home: s.def.home[s.stageIdx],
      tail: tail >= 0 && s.fitted(tail) ? tail : -1,
      each: (m * this.pull) / Math.max(1, legs),
      pod: s.survival?.speed ?? null,
      flat: this.said ? this.spent : w.driving.flat,
      edge: s.crew.edge,
      part: (i) => partDef(s.def.parts[i].def),
    };
  }
  met: Met = (point, raw, along, n, falls, bearing) => {
    const s = this.ship;
    // (standing, or rolling)
    if (
      (raw < 0.5 && !bearing?.past && (point.wheel || along < 2)) ||
      (s.t - this.eased < 4 && s.t >= this.eased)
    ) {
      this.hardest = Math.max(this.hardest, raw);
      return null;
    }
    if (this.gone.has(point.part)) return 0; // another corner of what has just come off
    const { at } = this;
    if (!at) return null;
    const { b, com } = at;
    at.comer ??= this.comer(b.m);
    // (a wheel or a leg takes up what comes onto it as fast as that comes)
    const down = Math.max(0, -dot(this.came, n));
    const strut =
      point.wheel || (point.leg && !at.comer.flat.has(point.part))
        ? bearing
        : null;
    const came = comesAt(
      strut?.came ?? raw,
      down,
      s.t - this.cameAt,
      falls,
      s.gear && s.wheels.hasLegs,
      point.part >= 0 ? at.comer.part(point.part) : undefined,
    );
    const into = strut ? raw : came;
    const nose = qRotate(b.q, [0, 1, 0]);
    const tilt =
      (Math.acos(Math.max(-1, Math.min(1, dot(nose, n)))) * 180) / Math.PI;
    const r = against(
      at.comer,
      s.body.id,
      point,
      into,
      along,
      tilt,
      dot(n, norm(b.com)) > 0.95,
      strut,
      came,
    );
    this.hardest = Math.max(this.hardest, r.gear ? raw : r.speed);
    if (r.gear) {
      const bears = r.speed > r.safe ? r.speed : Math.min(raw, r.safe);
      this.bore = Math.max(this.bore, (bears / r.safe) ** 2);
    }
    const how = point.wheel
      ? "Came down on a wheel"
      : point.leg
        ? "Came down on a leg"
        : "Hit the ground";
    const why = () => {
      const { m } = s.massProps();
      const own = s.def.parts
        .filter((_, i) => s.fitted(i))
        .map((p) => partDef(p.def))
        .filter((d) => d.kind === "leg");
      const on = own.length ? own : Array(4).fill(partDef("leg.fixed"));
      const legs = shipTakes(
        on.map((d) => ({ d, mass: m / on.length })),
        this.pull,
        at.comer?.edge,
      );
      return fateAt(
        s.body,
        `${s.meeting.touched ? "hit the ground" : "impact"} at ${r.speed.toFixed(1)} m/s`,
        r.safe,
        legs <= r.safe || r.legs || at.comer?.pod !== null || s.winged // (landing legs are a rocket's)
          ? ""
          : `, ${legs} with ${s.wheels.hasLegs ? "legs deployed: G" : "landing legs"}`,
      );
    };
    if (r.speed > r.safe) this.how = how;
    const got = this.blows.strike(this.stricken(how, why), {
      part: point.part,
      v: r.speed,
      into,
      safe: r.safe,
      as: r.as,
      own: r.own,
      // (a wheel or a leg passes on by its bending alone)
      J: r.gear ? (r.bends ?? 0) : 0.5 * b.m * Math.min(r.speed, into) ** 2,
      kind: r.gear ? GEAR : IMPACT,
      t: s.t,
    });
    if (r.speed > r.safe && !point.wheel)
      s.crowd.ground(
        "thud",
        add(sub(b.com, s.r), qRotate(b.q, sub(point.c, com))),
        n,
        r.speed,
      );
    return got;
  };
  landed() {
    const s = this.ship;
    if (this.gone.size && !s.meeting.touched) {
      s.meeting.touched = { t: s.t, calm: 0 };
      s.emit({ type: "touchdown", speed: this.hardest, water: false });
    }
    this.after(this.hardest);
    this.at = null;
  }
  private warnedAt = -Infinity;
  /** Its wheels roll this fast over the ground: where that is rough it shakes them as a blow from below would. */
  rolls(speed: number, b: Rigid, com: Vec3, contact: Contact) {
    const s = this.ship;
    const { wheels } = s.wheels.driving;
    if (!wheels || wheels.motor) return;
    const { roughest, helps, steps } = difficulty();
    const rolls = (w: (typeof wheels.list)[number]) =>
      rollsTo(w.tire.radius, w.tire.strength);
    const least = Math.min(...wheels.list.map(rolls));
    if (speed < SHAKES * least) return;
    for (const w of wheels.list) {
      const most = rolls(w);
      if (!contact.wheels.get(w.part)?.on) continue;
      const at = add(b.com, qRotate(b.q, sub(w.hub, com)));
      const d = norm(atBody(s.body, s.t, at));
      if (!roughAt(s.body.id, d, s.body.radius)) continue;
      if (speed <= most) {
        if (!s.wheels.rolling || this.said) continue;
        if (s.wheels.driving.flat.has(w.part)) continue; // too late
        if (s.t - this.warnedAt > AGAIN || s.t < this.warnedAt)
          s.say(
            `Rough ground: slow down, its wheels take ${least} m/s here at most`,
          );
        this.warnedAt = s.t;
        continue;
      }
      const as = Math.max(most, Math.ceil(speed / roughest));
      if (this.gone.has(w.part)) continue;
      const how = "Rolled over rough ground";
      const it = { safe: most, as, own: most, kind: GEAR };
      // Into its bending, what is past bursting its tyre at the speed it is judged at (`roughest` holds that down), of
      // the share of the ship on it: that goes on into what the wheel is fixed to. A burst tyre passes nothing on.
      const felt = (speed * most) / as;
      // (and no more than bends any wheel up to where it gives way: onGear's)
      const bent = ((helps ? steps.bends ** 2 : steps.bends) - 1) * most ** 2;
      const past = Math.max(0, felt ** 2 - (steps.bends * most) ** 2);
      const J = (0.5 * b.m * Math.min(bent, past)) / wheels.list.length;
      let got: number | null;
      if (J > 0) {
        this.how = how;
        got = this.blows.strike(
          this.stricken(how, () => ""),
          { ...it, part: w.part, v: speed, into: speed, J, t: s.t },
        );
      } else {
        // (nothing goes on: no blow for the spread to keep open, and it names nothing unless something is said)
        const { spoke } = this;
        got = this.hurt(w.part, speed, it, how, () => "");
        if (this.spoke !== spoke) this.how = how;
      }
      if (got === Infinity) break;
    }
    this.after(0);
  }
  private rubbed = -Infinity;
  /** It slides on its hull: sparks, or dust. */
  scrape(com: Vec3, { scrapes }: Contact) {
    const { t, crowd } = this.ship;
    if (!scrapes || (t - this.rubbed < 0.05 && t >= this.rubbed)) return;
    this.rubbed = t;
    crowd.ground(
      "scrape",
      add(sub(com, this.ship.r), scrapes.r),
      scrapes.n,
      scrapes.speed,
    );
  }
  /** Into the water at `speed`, lowest part first: what comes off takes some of it, and the rest goes on to the next. False: that was the end of it. */
  splash(speed: number, safe: number, own: number): boolean {
    const s = this.ship;
    const up = norm(s.r);
    const low = (i: number) => dot(qRotate(s.q, s.def.parts[i].pos), up);
    const lowest = () =>
      s.def.parts.reduce(
        (m, p, i) =>
          s.fitted(i) &&
          !this.gone.has(i) &&
          stacks(partDef(p.def)) &&
          (m < 0 || low(i) < low(m))
            ? i
            : m,
        -1,
      );
    const why = () => `impact at ${speed.toFixed(1)} m/s (safe: ${safe} m/s)`;
    this.gone.clear();
    this.how = "Hit the water";
    const now = this.stricken(this.how, why);
    let left = speed;
    while (left > safe) {
      const got = this.blows.strike(now, {
        part: lowest(),
        v: left,
        into: speed,
        safe,
        own,
        as: asBlow(left, safe, own),
        // (water does not give either: the ship takes all of what it still has)
        J: 0.5 * s.massProps().m * left ** 2,
        kind: IMPACT,
        t: s.t,
      });
      if (got === Infinity) return false;
      if (got === null) break;
      left -= got;
    }
    this.after(speed);
    return true;
  }

  private readonly gs = new GLoads();
  /** The g limit's part in the rattle (Snapshot.stress). */
  get strain() {
    return this.gs.strain;
  }
  private warned = false;
  /** How part i would give way under g, if it can. */
  private gives(i: number, why?: string) {
    const s = this.ship;
    return s.fitted(i)
      ? gGives(
          s.def,
          i,
          (k) => s.fitted(k),
          !!s.docked.dock,
          s.crew.aboard.map((p) => p.part),
          why,
        )
      : null;
  }
  /** The g that the weakest part still on it takes, of those that underG breaks off. Infinity: none can give way. */
  takesG() {
    return this.ship.def.parts.reduce((least, p, i) => {
      const takes = gLimit(partDef(p.def));
      return takes < least && this.gives(i) ? takes : least;
    }, Infinity);
  }
  /**
   * g on the ship over a step of h: parts near their limit are warned of, then break off. felt: m/s², as the flight found
   * it (Flight.lastFelt). free: nothing but air and engines pushed it (ground blows are graded elsewhere).
   */
  underG(h: number, felt: number, free: boolean) {
    const s = this.ship;
    const g = free ? felt / 9.81 : 0;
    s.crew.underG(g, h);
    const due = this.gs.step(h, s.t, g, s.def, (i) => !!this.gives(i));
    if (!this.gs.strain) {
      this.warned = false;
      s.clearAlarm("g");
      return;
    }
    const d = partDef(s.def.parts[this.gs.worst].def);
    if (!this.warned) {
      this.warned = true;
      s.say(`Warning: ${g.toFixed(0)} g, ${d.name} takes ${gLimit(d)}`);
    }
    if (this.gs.strain >= 1) s.alarm("damage", "g", `${d.name}: too many g`);
    const why = s.chutes.justOpened()
      ? "the parachute opened too fast, too many g"
      : undefined;
    for (const i of due) {
      const give = this.gives(i, why);
      if (!give || (give.event.type === "split" && !this.maySplit())) continue;
      this.give(give);
      return;
    }
  }
  /**
   * The heat is through an end or a length of the hull: it comes away, or the ship parts at the joint by it. False: it can't,
   * short of losing the crew.
   */
  burnThrough(i: number) {
    const s = this.ship;
    const seats = s.crew.aboard.map((p) => p.part);
    const d = i < 0 ? null : s.def.parts[i];
    // (a capsule, and what somebody sits in or all else hangs on, is the end of it)
    if (!d || (d.on ?? -1) < 0 || partDef(d.def).kind === "pod") return false;
    if (seats.includes(i)) return false;
    const give = gGives(
      s.def,
      i,
      (k) => s.fitted(k),
      !!s.docked.dock,
      seats,
      "burned through",
    );
    if (!give) return false;
    if (give.event.type !== "split" || this.maySplit()) this.give(give);
    return true;
  }
  /** Not two breaks in two before the page has made the first; and held to another ship, it holds together too. */
  maySplit() {
    const s = this.ship;
    if (s.docked.dock) return false;
    if (s.t - s.splitAt < 3 && s.t >= s.splitAt) return false;
    s.splitAt = s.t;
    s.alarm("damage", `damage:split:${s.t}`, "Broke apart");
    return true;
  }
  private give(give: Give) {
    this.ship.realTime();
    const gone = this.breakOff(give.torn);
    this.wobble(give.torn[0]);
    this.ship.emit(give.event);
    this.ship.say(give.text(gone));
  }

  private braceOf(i: number) {
    return this.ship.fitted(i)
      ? (partDef(this.ship.def.parts[i].def).brace ?? 0)
      : 0;
  }
  private bracing?: {
    def: Compiled;
    k: number;
    lost: Ship["lost"];
    rev: number;
    by: number;
  };
  /** Struts and braces: more airframe strength, up to half as much again. Added up anew only when parts have gone. */
  get braced() {
    const { def, stageIdx: k, lost } = this.ship;
    const b = this.bracing;
    if (b?.def === def && b.k === k && b.lost === lost && b.rev === lost.rev)
      return b.by;
    const sum = def.parts.reduce((s, _, i) => s + this.braceOf(i), 0);
    const by = 1 + Math.min(0.5, sum);
    this.bracing = { def, k, lost, rev: lost.rev, by };
    return by;
  }
  /**
   * Air that is too much for the ship takes things off in turn: first the wings and fins that stand out farthest (the ship
   * flies worse for it, steering most of all), then, with those gone, it breaks in two where it bends most. False: nothing
   * is left to give, and the ship is lost as before.
   */
  tearUnderLoad(q: number, c: number): boolean {
    // Struts go first: the one farthest out snaps, and the ship is that much less braced.
    const com = this.ship.massProps().com;
    const far = (i: number) => len(sub(this.ship.def.parts[i].pos, com));
    const strut = this.ship.def.parts
      .flatMap((_, i) => (this.braceOf(i) ? [i] : []))
      .sort((a, b) => far(b) - far(a))[0];
    if (strut !== undefined) {
      this.ship.realTime();
      this.ship.emit({ type: "tornOff", parts: [strut] });
      this.ship.say(
        `${this.breakOff([strut]).join(", ")} snapped: the air was too much for it`,
      );
      return true;
    }
    const give = whatGivesWay(
      this.ship.def,
      this.ship.fins,
      this.ship.massProps().com,
      offAirflow(q, c),
      (i) => this.ship.fitted(i),
      !!this.ship.docked.dock,
      this.ship.crew.aboard.map((p) => p.part),
    );
    if (!give) return false;
    if (give.event.type === "split" && !this.maySplit()) return true;
    this.give(give);
    return true;
  }
  /** One wing or fin gives way to the air. */
  tearOff(part: number, why: string) {
    const off = this.comesAway(part, why);
    if (!off?.length) return;
    this.ship.realTime();
    this.ship.emit({ type: "tornOff", parts: off });
    this.ship.say(`${this.breakOff(off).join(", ")} torn off: ${why}`);
    this.wobble(part);
  }
  /**
   * What goes when this part gives way: it and all that hangs on it. With somebody's seat among that the ship parts at the
   * joint by it instead (empty: nothing else to do), as under g (tearing.ts gGives). Null: it can't, and holds.
   */
  comesAway(part: number, why: string): number[] | null {
    const s = this.ship;
    // (all of the ship hangs on its first part)
    if ((s.def.parts[part].on ?? -1) < 0) return [part];
    const fitted = (i: number) => s.fitted(i);
    const off = [...hanging(s.def, part)].filter(fitted);
    const seats = s.crew.aboard.map((p) => p.part);
    if (!seats.some((x) => off.includes(x))) return off;
    const k = s.docked.dock ? -1 : joint(s.def, part, fitted);
    if (k < 0 || divides(s.def, k, seats)) return null;
    if (this.maySplit()) {
      s.realTime();
      s.emit({ type: "split", part: k });
      s.say(`Broke apart: ${why}`);
    }
    return [];
  }
  /** Something big gone from one side: the ship is turned by it, and is harder to hold (its fins do less now). */
  private wobble(part: number | undefined) {
    const p = this.ship.def.parts[part ?? -1]?.pos;
    if (!p || this.ship.docked.dock || Math.hypot(p[0], p[2]) < 0.01) return;
    const k = 0.4 / Math.hypot(p[0], p[2]);
    this.ship.w = add(this.ship.w, [p[2] * k, 0, -p[0] * k]);
  }
  /**
   * Skin that is too hot burns off what stands out there, one thing a second. which: the part to go, -1 none. True while
   * something is going or has just gone.
   */
  burnOff(which: () => number) {
    if (
      this.ship.t - this.ship.burnedAt < 1 &&
      this.ship.t >= this.ship.burnedAt
    )
      return true;
    const part = which();
    if (part < 0) return false;
    const off = this.comesAway(part, "too hot");
    if (!off) return false;
    this.ship.burnedAt = this.ship.t;
    if (!off.length) return true;
    this.ship.emit({ type: "tornOff", parts: off });
    this.ship.say(`${this.breakOff(off).join(", ")} burned off: too hot`);
    this.wobble(part);
    return true;
  }
  /** These parts are gone. Their names. also: kg more that the piece with that part in it goes off with (an engine lit on the wrong fuel, engines.ts misfire). */
  breakOff(parts: number[], also?: { part: number; kg: number }) {
    const torn: string[] = [];
    // What leaves, with what it weighs while it is still part of the ship.
    const fresh = [...new Set(parts)].filter(
      (p) => this.ship.def.parts[p] && !this.ship.lost.has(p),
    );
    // Kg in each part, before any of it is gone.
    const levels = [...this.ship.tanks.sync(this.ship.def, this.ship.prop)];
    // Each with what hangs on it: two wings gone at once are two pieces.
    const by = new Map<number, number[]>();
    for (const p of fresh) {
      let root = p;
      for (;;) {
        const { on } = this.ship.def.parts[root];
        if (on === undefined || !fresh.includes(on)) break;
        root = on;
      }
      by.set(root, [...(by.get(root) ?? []), p]);
    }
    const all = partsAboard(this.ship.def, this.ship.aboard(), (i) =>
      this.ship.fitted(i),
    );
    const full = this.ship.rcsProp / (this.ship.rcs.rcsCap() || 1);
    const pieces = [...by.values()].map((parts) => ({
      parts,
      fire: parts.reduce(
        (kg, p) =>
          kg +
          volatile(
            partDef(this.ship.def.parts[p].def),
            blows(
              this.ship.def.pools[this.ship.def.parts[p].pool]?.fuel,
              levels[p],
            ),
            (all.find((x) => x.part === p)?.mono ?? 0) * full,
          ),
        also && parts.includes(also.part) ? also.kg : 0,
      ),
      items: all.flatMap((x) => (parts.includes(x.part) ? [x.at] : [])),
    }));
    for (const p of parts) {
      if (this.ship.lost.has(p)) continue;
      const [bins, mono] = [this.ship.pumps.bins(), this.ship.rcs.rcsCap()];
      // Its propellant goes with it.
      if (this.ship.fitted(p) && levels[p] > 0) {
        const { pool } = this.ship.def.parts[p];
        const left = this.ship.prop[pool] - levels[p];
        this.ship.prop[pool] = left > 1e-5 ? left : 0; // (no crumb to burn on)
      }
      levels[p] = 0;
      this.ship.lost.add(p);
      this.ship.pumps.keepStores(bins, mono);
      torn.push(partDef(this.ship.def.parts[p].def).name);
      this.ship.def.chutes.forEach((c, i) => {
        if (c.part === p) this.ship.chutes.chuteT[i] = -Infinity;
      });
    }
    if (fresh.length) {
      this.ship.tanks.touch();
      this.ship.tanks.sync(this.ship.def, this.ship.prop, levels);
    }
    if (fresh.length && this.ship.mode !== "destroyed") {
      for (const p of pieces)
        if (p.items.length) this.shed(p.parts, p.items, p.fire);
      this.ship.alarm("damage", `damage:torn:${fresh[0]}`, "Part lost");
    }
    return torn;
  }
  /** Parts that have come off fly on as one solid piece (loose.ts), from where they were. */
  private shed(parts: number[], items: MassItem[], fire: number) {
    if (this.ship.mode === "landed") this.ship.syncLanded();
    const mp = this.ship.massProps();
    const down: Vec3 = [0, -this.ship.bottomAt(this.ship.stageIdx), 0];
    // Within a step the flight still has the ship where that began: it is where the step's solver has it (`at`).
    const at = this.at?.t === this.ship.t ? this.at : null;
    const q = at ? at.b.q : this.ship.q;
    const base = at
      ? sub(at.b.com, qRotate(q, at.com))
      : add(this.ship.r, qRotate(q, down));
    const com = add(base, qRotate(q, mp.com));
    const still = this.ship.rigid(mp);
    const w = at ? at.b.w : still.w;
    const v = at
      ? add(at.b.v, cross(w, sub(com, add(base, qRotate(q, at.com)))))
      : still.v;
    this.ship.crowd.loose.make(
      {
        def: this.ship.def,
        stage: this.ship.stageIdx,
        parts,
        items,
        fire,
        hulls: this.ship.hulls,
        base,
        q,
        t: this.ship.t,
        com,
        v,
        w,
      },
      this.ship.body.id,
    );
  }
  /** A push from outside (staging reaction, debris collision) and what the collision broke. */
  hit(m: HitMsg) {
    if (this.ship.mode === "destroyed") return;
    if (this.ship.mode === "landed") {
      // At rest, a nudge does nothing; a blow, or the loss of something it stood on, and it has to find its feet again.
      if (
        this.ship.afloat() ||
        this.ship.pad?.held ||
        (!m.destroy &&
          !m.lost.length &&
          !m.dent &&
          len(m.dv) + len(m.dw) * this.ship.contact.reach < WAKES)
      ) {
        return;
      }
      this.ship.mode = "flight";
      this.ship.leaveRest();
      this.ship.meeting.quiet = true;
    }
    if (!this.ship.docked.dock) {
      this.ship.v = add(this.ship.v, m.dv);
      this.ship.w = add(this.ship.w, m.dw);
    }
    const at = `${m.speed.toFixed(1)} m/s`;
    if (m.destroy || m.dent || m.lost.length || m.speed > 0.3)
      this.ship.realTime();
    if (this.ship.survival) {
      if (this.ship.mode === "rails") this.ship.setEpoch();
      return;
    } // pushed about, never hurt
    if (m.destroy) {
      this.ship.mode = "destroyed";
      this.ship.say(
        `Vessel destroyed: struck by debris at ${at}. Backspace to reset.`,
      );
      this.ship.emit({ type: "destroyed", reason: "debris" });
      return;
    }
    const torn = this.breakOff(m.lost);
    if (torn.length)
      this.ship.say(`Debris hit at ${at}: ${torn.join(", ")} torn off`);
    else if (m.dent) {
      this.ship.strength = Math.max(0.4, this.ship.strength - 0.15);
      this.ship.alarm("damage", "damage:hull", "Hull dented");
      this.ship.leaks.hurt(1, -1);
      const what = this.jar(-1, true);
      this.ship.say(
        `Debris hit at ${at}: hull dented (airframe at ${Math.round(this.ship.strength * 100)}%)${what ? `, ${what} broken` : ""}`,
      );
    } else if (m.speed > 0.3) this.ship.say(`Bumped by debris at ${at}`);
    if (this.ship.mode === "rails") this.ship.setEpoch();
  }
  fault(i: number): Fix | null {
    const d =
      this.ship.broken.has(i) && this.ship.fitted(i)
        ? partDef(this.ship.def.parts[i].def)
        : null;
    return d && { kind: "part", part: i, name: breakName(d), job: menderOf(d) };
  }
  /** Broken, and not just its computer: nothing about it moves or runs. */
  idleBroken(i: number) {
    return (
      this.ship.broken.has(i) &&
      !isComputer(partDef(this.ship.def.parts[i].def))
    );
  }
  /** These stop working. Their names. */
  damage(parts: number[]) {
    for (const i of parts) {
      this.ship.broken.add(i);
      this.ship.alarm("damage", `damage:broken:${i}`, "Part broken");
    }
    if (parts.length) {
      this.ship.realTime();
      this.ship.emit({ type: "broken", parts });
    }
    return [
      ...new Set(
        parts.map((i) =>
          plainly(breakName(partDef(this.ship.def.parts[i].def))),
        ),
      ),
    ].join(", ");
  }
  /** A knock to the hull breaks what jarOnce says. Its name. */
  private jar(part: number, hard: boolean): string {
    const s = this.ship;
    const i = jarOnce(
      this.jarredAt,
      this.time,
      s.def,
      part,
      hard,
      (k) => s.works(k) && !this.gone.has(k),
      (k) => s.mods.get(k)?.deploy?.at > 0.2,
      s.crew.manned,
    );
    return i < 0 ? "" : this.damage([i]);
  }
  /** Panels and dishes left open bend when the wind gets strong. */
  bend() {
    if (this.ship.mode !== "flight" || !this.ship.body.atmosphere) return;
    const v = len(this.ship.airflow.overAir());
    if (0.5 * this.ship.breathing.air() * v * v < BEND_Q) return;
    const bent: number[] = [];
    for (const [i, s] of this.ship.mods) {
      const p = this.ship.def.parts[i];
      if (
        !(s.deploy?.at > 0.2) ||
        !this.ship.works(i) ||
        !isFlimsy(partDef(p.def))
      )
        continue;
      if (
        this.ship.def.fairings.some(
          (f) =>
            this.ship.attached(f.seg) &&
            p.pos[1] >= f.y0 &&
            p.pos[1] < f.y1 + f.nose &&
            Math.hypot(p.pos[0] - f.x, p.pos[2] - f.z) < f.r + 0.1,
        )
      ) {
        continue;
      }
      bent.push(i);
    }
    if (bent.length) {
      this.ship.say(
        `${this.damage(bent)} bent by the wind: fold it before flying fast. An engineer can mend it`,
      );
    }
  }
}
