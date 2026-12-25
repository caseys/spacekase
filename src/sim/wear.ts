/** What breaks, bends, burns off and comes off the ship. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import {
  whatGivesWay,
  offAirflow,
  whatBurns,
  gGives,
  GLoads,
  type Give,
} from "./tearing";
import { add, dot, norm, qRotate, len, scale, sub, type Vec3 } from "./vec";
import { massItems } from "./massItems";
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
import { seeded } from "./seeded";
import { fateAt, surfaceVelocity } from "./bodies";
import { bursts, cracks } from "./boom";
import type { Contact, Met, Rigid } from "./contact";
import { damageOf } from "./damage";
import { asBlow, difficulty, takes } from "./difficulty";
import { SAFE_SPEED } from "./limits";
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
  against,
  landingLimits,
  wheelTakes,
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

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "def"
  | "fins"
  | "massProps"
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
  what: Map<string, Set<number>>;
}

/** What breaks: parts torn off, burned off, jarred or bent, and hits by debris. One piece of a `Flight` (`flight.wear`). */
export class Wear {
  constructor(private readonly ship: Ship) {}

  // ---- The ground ---------------------------------------------------------------------------------
  private readonly blow = new OneBlow();
  private told: Told = { led: "", speed: 0, safe: 0, how: "", what: new Map() };
  private led = { text: "", t: -Infinity };
  /** What a blow by something other than the ground did. If that throws the ship to the ground, it is one story. */
  leads(text: string) {
    this.led = { text, t: this.ship.t };
    this.ship.say(text);
  }
  /** Such a line is fresh: nothing is to be said over it. */
  get leading() {
    const { t } = this.ship;
    return !!this.led.text && t >= this.led.t && t - this.led.t < 2;
  }
  /** The legs that had no damper left before this blow: the one it spends is still good for the rest of it. */
  private spent: ReadonlySet<number> = new Set();
  /** This blow does so much: is it part of the last one, and no worse than what that has done? */
  private known(what: Blow, speed: number, safe: number, how: string) {
    const { t } = this.ship;
    if (!this.blow.on(t)) {
      this.spent = new Set(this.ship.wheels.driving.flat);
      this.told = {
        led: this.leading ? `${this.led.text}. ` : "",
        speed,
        safe,
        how,
        what: new Map(),
      };
    } else if (speed / safe > this.told.speed / this.told.safe)
      Object.assign(this.told, { speed, safe, how });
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
    s.say(
      `${k.led}${k.how} at ${k.speed.toFixed(1)} m/s (safe: ${+k.safe.toFixed(1)}): ${what.join("; ")}`,
    );
  }
  /** Its hull takes a blow: weaker, perhaps leaking, and something in it broken. In words, one thing each. */
  dents(what: Blow, part: number, speed: number, safe: number): string[] {
    const s = this.ship;
    const hard = what !== "dent";
    s.strength = Math.max(LEAST, s.strength - (hard ? CRUSH : DENT));
    s.alarm("damage", "damage:hull", "Hull dented");
    if (cracks(s.def, s.prop, part, speed, safe) && !s.broken.has(part))
      return [`${this.damage([part])} cracked, and venting`];
    s.leaks.hurt(damageOf({ kind: "impact", speed, safe }).level, part);
    const { bends } = difficulty().steps;
    const jarred = this.jar(hard ? 1 : (speed / safe - 1) / (bends - 1), part);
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
  private at: { b: Rigid; com: Vec3; comer: Comer | null } | null = null;
  hardest = 0;
  private gone = new Set<number>();
  private torn: number[] = [];
  private cut = -1;
  /**
   * A blow at `speed`, where `safe` would have done nothing, on this part: what gives, one step after the other
   * (knock.ts). m/s that took out of it at that point and nothing more held there; null: the ship holds; Infinity: that
   * was the end of it. why: in words, should it be. as, own: see against() (landingLimits.ts).
   */
  private hurt(
    part: number,
    speed: number,
    { safe, as, own }: { safe: number; as: number; own: number },
    how: string,
    why: () => string,
  ): number | null {
    const s = this.ship;
    const seats = s.crew.aboard.map((c) => c.part);
    const there = (i: number) => s.fitted(i) && !this.gone.has(i);
    const r = strike(s.def, part, speed, as, there, seats);
    if (r.what === "bump") return null;
    const burst = bursts(s.def, s.prop, part, speed, as);
    if (r.what === "destroy" || burst) {
      const fate = burst ? `a tank burst: ${why()}` : why();
      s.mode = "destroyed";
      s.realTime();
      s.say(`Vessel destroyed: ${fate}. Backspace to reset.`);
      s.emit({ type: "destroyed", reason: fate });
      return Infinity;
    }
    // (what stands out from the hull and gives way does not spare the hull behind it)
    // (and a propeller, which takes little, is told by its own limit only where nothing else has broken)
    const known = (what: Blow = "bump") =>
      this.known(
        what,
        speed,
        this.blow.on(s.t) ? safe : (safe * r.safe) / as,
        how,
      );
    if (r.what === "flat") {
      if (s.wheels.driving.flat.has(part)) return null;
      known();
      this.tell(this.spends(part), [part]);
      return null;
    }
    if (r.what === "snap") {
      if (s.broken.has(part)) return null;
      known();
      this.damage([part]);
      this.tell("broken", [part]);
      return null;
    }
    if (r.what === "fold") {
      known();
      this.fold([part]);
      this.tell("folded", [part]);
      this.gone.add(part);
      return own;
    }
    const off = () => {
      for (const i of leaving(s.def, r.part, there) ?? []) {
        this.gone.add(i);
        this.torn.push(i);
      }
    };
    if (r.what === "off" && r.part === part) {
      known();
      off();
      return own;
    }
    // The hull itself: a blow goes on, and only what is worse than it has done does anything more.
    if (known(r.what)) return null;
    s.realTime();
    if (r.what === "off") off();
    for (const x of this.dents(r.what, part, speed, as)) this.tell(x);
    if (r.what === "split" && this.maySplit()) this.cut = r.part;
    return null;
  }
  /**
   * The step is over: what came off flies on by itself. jolt, m/s: how hard the ship was struck; whoever sits in the open
   * is thrown out by enough of that.
   */
  private after(jolt: number) {
    const s = this.ship;
    if (this.torn.length) {
      const parts = this.torn;
      this.torn = [];
      s.realTime();
      s.emit({ type: "tornOff", parts });
      this.breakOff(parts);
      this.tell("torn off", parts);
    }
    if (this.cut >= 0) {
      s.emit({ type: "split", part: this.cut });
      this.tell("broken in two");
      this.cut = -1;
    }
    this.gone.clear();
    const who =
      jolt > takes(SAFE_SPEED) * difficulty().steps.folds &&
      this.throws(jolt * 0.4);
    // (a jolt that broke nothing has no blow to tell of)
    if (who && this.blow.now(s.t)) this.tell(who);
    else if (who) s.say(who);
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
  /** A step on the ground begins: `met` is told what comes against it, and `landed` is called after, with the ship where it is then. */
  landing(b: Rigid, com: Vec3) {
    const s = this.ship;
    this.at = { b, com, comer: null };
    this.hardest = 0;
    this.gone.clear();
    if (this.torn.length) this.torn = []; // (a step that ended the ship was not finished)
    this.cut = -1;
    if (!s.contact.touching)
      this.came = sub(b.v, surfaceVelocity(s.body, b.com));
  }
  private comer(): Comer {
    const s = this.ship;
    const w = s.wheels;
    return {
      legs: w.legsOk && s.gear,
      tough: s.def.tough[s.stageIdx],
      pod: s.survival?.speed ?? null,
      drives: !!w.driving.wheels?.motor,
      flat: this.said ? this.spent : w.driving.flat,
    };
  }
  met: Met = (point, raw, along, n, falls) => {
    const s = this.ship;
    // (standing, or rolling)
    if (
      (raw < 0.5 && (point.wheel || along < 2)) ||
      (s.t - this.eased < 4 && s.t >= this.eased)
    ) {
      this.hardest = Math.max(this.hardest, raw);
      return null;
    }
    if (this.gone.has(point.part)) return 0; // another corner of what has just come off
    const { at } = this;
    if (!at) return null;
    const { b, com } = at;
    // Being thrown over strikes nothing harder than coming down did, or than the ship falls at; where it may come down
    // softly, only coming down counts.
    const down = Math.max(0, -dot(this.came, n));
    const into = Math.min(
      raw,
      difficulty().soft ? down : Math.max(down, falls),
    );
    const nose = qRotate(b.q, [0, 1, 0]);
    const tilt =
      (Math.acos(Math.max(-1, Math.min(1, dot(nose, n)))) * 180) / Math.PI;
    at.comer ??= this.comer();
    const r = against(
      at.comer,
      s.body.id,
      point,
      into,
      along,
      tilt,
      dot(n, norm(b.com)) > 0.95,
    );
    this.hardest = Math.max(this.hardest, r.speed);
    const how = point.wheel
      ? "Came down on a wheel"
      : point.leg
        ? "Came down on a leg"
        : "Hit the ground";
    const got = this.hurt(point.part, r.speed, r, how, () => {
      const legs = landingLimits(s.body.id, true, false, null).speed;
      return fateAt(
        s.body,
        `${s.meeting.touched ? "hit the ground" : "impact"} at ${r.speed.toFixed(1)} m/s`,
        r.safe,
        legs <= r.safe || r.legs || at.comer?.pod !== null || s.winged // (landing legs are a rocket's)
          ? ""
          : `, ${legs} with ${s.wheels.hasLegs ? "legs deployed: G" : "landing legs"}`,
      );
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
    const takes = wheelTakes(false);
    const { rough, roughest } = difficulty();
    const most = Math.floor(takes / rough);
    if (speed < SHAKES * most) return;
    for (const w of wheels.list) {
      if (!contact.wheels.get(w.part)?.on) continue;
      const at = add(b.com, qRotate(b.q, sub(w.hub, com)));
      const d = norm(atBody(s.body, s.t, at));
      if (!roughAt(s.body.id, d, s.body.radius)) continue;
      if (speed <= most) {
        if (!s.wheels.rolling || this.said) continue;
        if (s.wheels.driving.flat.has(w.part)) continue; // too late
        if (s.t - this.warnedAt > AGAIN || s.t < this.warnedAt)
          s.say(
            `Rough ground: slow down, its wheels take ${most} m/s here at most`,
          );
        this.warnedAt = s.t;
        continue;
      }
      const as = Math.max(most, Math.ceil(speed / roughest));
      const it = { safe: most, as, own: most };
      this.hurt(w.part, speed, it, "Rolled over rough ground", () => "");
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
    let left = speed;
    while (left > safe) {
      const as = asBlow(left, safe, own);
      const it = { safe, own, as };
      const got = this.hurt(lowest(), left, it, "Hit the water", why);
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
  /**
   * g on the ship over a step of h, from the speed and place it had before (gravity is not felt): parts near their limit
   * are warned of, then break off. free: nothing but air and engines pushed it (ground blows are graded elsewhere).
   */
  underG(h: number, v0: Vec3, r0: Vec3, free: boolean) {
    const s = this.ship;
    const g = free
      ? len(
          add(scale(sub(s.v, v0), 1 / h), scale(r0, s.body.mu / len(r0) ** 3)),
        ) / 9.81
      : 0;
    const gives = (i: number) =>
      s.fitted(i)
        ? gGives(
            s.def,
            i,
            (k) => s.fitted(k),
            !!s.docked.dock,
            s.crew.aboard.map((p) => p.part),
          )
        : null;
    const due = this.gs.step(h, s.t, g, s.def, (i) => !!gives(i));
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
    for (const i of due) {
      const give = gives(i);
      if (!give || (give.event.type === "split" && !this.maySplit())) continue;
      this.give(give);
      return;
    }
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
  /** Struts and braces: more airframe strength, up to half as much again. */
  get braced() {
    const sum = this.ship.def.parts.reduce((s, _, i) => s + this.braceOf(i), 0);
    return 1 + Math.min(0.5, sum);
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
  tearOff(part: number, load: number) {
    const why = `too much air on it (${load.toFixed(1)}x)`;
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
  /** An end that is too hot burns off what stands out there, one thing at a time, before the end itself goes. */
  burnOff(end: "top" | "bottom", temp: number, face: number) {
    if (
      this.ship.t - this.ship.burnedAt < 1 &&
      this.ship.t >= this.ship.burnedAt
    )
      return true;
    const part = whatBurns(
      this.ship.def,
      this.ship.fins,
      end,
      temp,
      face,
      (i) => this.ship.fitted(i),
    );
    if (part < 0) return false;
    const off = this.comesAway(part, "too hot");
    if (!off) return false;
    this.ship.burnedAt = this.ship.t;
    if (!off.length) return true;
    this.ship.emit({ type: "tornOff", parts: off });
    this.ship.say(`${this.breakOff(off).join(", ")} burned off: too hot`);
    return true;
  }
  /** These parts are gone. Their names. */
  breakOff(parts: number[]) {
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
    const pieces = [...by.values()].map((parts) => ({
      parts,
      items: massItems(this.ship.def, (i) => parts.includes(i), {
        prop: this.ship.prop,
        tank: levels,
        stores: this.ship.stores,
        bins: this.ship.pumps.bins(),
        mono: 0,
        held: this.ship.pumps.packed,
      }),
    }));
    for (const p of parts) {
      if (this.ship.lost.has(p)) continue;
      const bins = this.ship.pumps.bins();
      // Its propellant goes with it.
      if (this.ship.fitted(p) && levels[p] > 0) {
        const { pool } = this.ship.def.parts[p];
        const left = this.ship.prop[pool] - levels[p];
        this.ship.prop[pool] = left > 1e-5 ? left : 0; // (no crumb to burn on)
      }
      levels[p] = 0;
      this.ship.lost.add(p);
      this.ship.pumps.keepStores(bins);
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
      for (const { parts, items } of pieces) this.shed(parts, items);
      this.ship.alarm("damage", `damage:torn:${fresh[0]}`, "Part lost");
    }
    return torn;
  }
  /** Parts that have come off fly on as one solid piece (loose.ts), from where they were. */
  private shed(parts: number[], items: MassItem[]) {
    if (this.ship.mode === "landed") this.ship.syncLanded();
    const b = this.ship.rigid(this.ship.massProps());
    this.ship.crowd.loose.make(
      {
        def: this.ship.def,
        stage: this.ship.stageIdx,
        parts,
        items,
        hulls: this.ship.hulls,
        base: add(
          this.ship.r,
          qRotate(this.ship.q, [0, -this.ship.bottomAt(this.ship.stageIdx), 0]),
        ),
        q: this.ship.q,
        t: this.ship.t,
        com: b.com,
        v: b.v,
        w: b.w,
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
      const what = this.jar(0.6, -1);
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
  /**
   * A knock that dents the hull may break something. hard: how likely, 0..1; part: what was hit (-1: anything). A computer
   * takes a harder one, and the last is spared while nobody is aboard, as the ship would be lost.
   */
  jar(hard: number, part: number): string {
    const roll = seeded(this.ship.t, hard, ...this.ship.r);
    if (roll() >= hard) return "";
    const last =
      !this.ship.crew.manned &&
      this.ship.def.parts.filter(
        (p, i) => isComputer(partDef(p.def)) && this.ship.works(i),
      ).length < 2;
    const at = (i: number): number => {
      const d = partDef(this.ship.def.parts[i].def);
      return !this.ship.works(i) ||
        this.gone.has(i) ||
        !canBreak(d) ||
        (isComputer(d) && (last || hard < 0.5))
        ? 0
        : isFlimsy(d) && this.ship.mods.get(i)?.deploy?.at > 0.2
          ? 4
          : isComputer(d)
            ? 0.5
            : 1;
    };
    const w = this.ship.def.parts.map((_, i) => at(i));
    const all = w.reduce((a, b) => a + b, 0);
    if (part >= 0 && w[part]) return this.damage([part]);
    let n = roll() * all;
    const i = all ? w.findIndex((x) => x > 0 && (n -= x) < 0) : -1;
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
