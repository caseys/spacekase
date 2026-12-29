import { surfaceHeight } from "../terrain/height";
import {
  Crew,
  PACK_DV,
  type CrewSave,
  type CrewShip,
  type Fix,
  type Out,
} from "./eva";
import { BODIES } from "./bodies";
import { liftable } from "../vessel/weld";
import type { EvaInput, Word } from "./protocol";
import {
  len,
  qRotate,
  conj,
  sub,
  add,
  dot,
  norm,
  scale,
  type Vec3,
} from "./vec";
import { interior, noWay } from "../vessel/interior";
import { orient, type CCrew, type CPart } from "../vessel/craft";
import { partDef } from "../vessel/catalog";
import { lockerOf } from "../vessel/inventory";
import type { Item } from "../vessel/items";
import type { Sample } from "../progress/jobs";
import {
  REPAIR,
  changedList,
  grant,
  hand,
  pocket,
  shift,
  soundKit,
  spendHeld,
  track,
  useKit,
  wears,
  type Side,
} from "../vessel/kit";
import type { SimEvent, Snapshot, ToSim } from "./protocol";
import { atBody } from "./axis";

/** What the crew need of the flight besides the rest: the lockers, and the ship's boxes and labs for samples. */
export interface KitShip extends CrewShip {
  /** A sample into a box or lab of the ship: whether there was room. */
  stow(m: Sample): boolean;
  /** What lies in the locker of part i now (null: it has none), and putting it back as it is then. */
  locker(i: number): Item[] | null;
  setLocker(i: number, items: Item[]): void;
}
/** How far from a locker, m from the hull of its part, a hand reaches. */
const ARM = 2.2;
/** Beside a repair kit the hull is patched as if by a hand this much better. */
const KIT_HAND = 2;
/** How much of their speed they keep with both hands full. */
const SLOW = 0.55;
/** How far, m, a thing may fall below their feet when put down: no more than they can reach down to. */
const FALL = 2.2;
interface Box {
  /** A repair kit is at hand for this mending, and it was used on a hull. */
  kit: boolean;
  spent: boolean;
  /** Boarding without a jetpack: the message says nothing of one. */
  bare: boolean;
  /** The last thing the ship said. */
  said: string;
}
/** The ship as the crew see it, with the repair kit in the mending and a note of what was said. */
const wrap = (ship: KitShip, box: Box): KitShip =>
  Object.create(ship, {
    say: {
      value: (m: string) => {
        box.said = m;
        ship.say(box.bare ? m.replace(/, jetpack .*$/, "") : m);
      },
    },
    fix: {
      value: (x: Fix, h: number) => {
        const hull = x.kind === "hull" && box.kit;
        const ok = ship.fix(x, hull ? h + KIT_HAND : h);
        if (ok && hull) box.spent = true;
        return ok;
      },
    },
  });

type Person = Out | CCrew;
/** How far a point is from the axis of a part, less its width. */
function far(p: CPart, at: Vec3): number {
  const d = partDef(p.def);
  const up = orient(p, [0, 1, 0]);
  const t = Math.max(0, Math.min(d.h, dot(sub(at, p.pos), up)));
  const wide = Math.max(d.rTop, d.rBot, d.box ? Math.max(...d.box) : 0);
  return len(sub(at, add(p.pos, scale(up, t)))) - wide;
}

/**
 * The crew, and what they wear and carry (src/vessel/kit.ts): without a jetpack or a parachute there is none, what is taken off
 * lies in a pocket or a locker, and samples taken outside lie in the pockets until they go aboard.
 */
export class KitCrew extends Crew {
  private readonly box: Box;
  /** What was picked up from the ground in this flight (a going back in time clears it with the flight). */
  private readonly taken = new Set<string>();
  constructor(
    private readonly home: KitShip,
    box: Box = { kit: false, spent: false, bare: false, said: "" },
  ) {
    super(wrap(home, box));
    this.box = box;
  }
  private who(id: string): Person | undefined {
    return (
      this.out.find((o) => o.id === id) ?? this.aboard.find((c) => c.id === id)
    );
  }
  /** A kit in a file or old save that is not sound is made so, so that nothing draws or counts what isn't there. */
  override restore(save: CrewSave) {
    super.restore(save);
    this.taken.clear();
    for (const b of [...this.aboard, ...this.out]) {
      const k = soundKit(b.kit);
      if (k) b.kit = k;
      else delete b.kit;
    }
  }
  override act(id: string, what: string) {
    const b = this.who(id);
    const say = (m: string) => this.home.say(m);
    if (what === "out") return this.leaving(id);
    if (what === "board") return this.boarding(id);
    if (b && what === "pack" && !wears(b, "jet")) return say("No jetpack");
    if (b && what === "chute" && !wears(b, "chute")) return say("No parachute");
    if (what !== "fix" || !b) return super.act(id, what);
    // Mending with a repair kit at hand: it is used up where it helped.
    this.box.kit = !!b.kit?.items.some((i) => i.id === REPAIR);
    this.box.spent = false;
    super.act(id, what);
    if (this.box.spent) useKit(b);
    this.box.kit = this.box.spent = false;
  }
  /** They begin on foot somewhere else (planet's frame); the next step puts the rest of them there. */
  stand(id: string, at: Vec3, face: Vec3) {
    this.act(id, "out");
    const o = this.out.find((x) => x.id === id);
    if (o) Object.assign(o, { mode: "ground", pf: at, face, gv: [0, 0, 0] });
  }
  /** Out of a seat or hatch: what they have goes with them, and a jetpack that isn't there is not filled. */
  private leaving(id: string) {
    const c = this.aboard.find((x) => x.id === id);
    const bare = c?.kit && !wears(c, "jet");
    if (c && bare) c.dv = PACK_DV;
    super.act(id, "out");
    const o = this.out.find((x) => x.id === id);
    if (c && o && c.kit) o.kit = c.kit;
    if (bare) {
      if (o) o.dv = 0;
      else if (c) c.dv = 0;
    }
  }
  /** Into a seat or through the hatch: samples go into the ship's boxes and labs as far as there is room. */
  private boarding(id: string) {
    const o = this.out.find((x) => x.id === id);
    const bare = o?.kit && !wears(o, "jet");
    if (o && bare) o.dv = PACK_DV;
    this.box.bare = !!bare;
    super.act(id, "board");
    this.box.bare = false;
    const c = this.aboard.find((x) => x.id === id);
    if (c && o?.kit) c.kit = o.kit;
    if (bare) {
      if (c) c.dv = 0;
      else if (o) o.dv = 0;
    }
    if (c) hand(c, (s) => this.home.stow(s));
  }
  override throwClear(speed: number, all = false) {
    const kits = new Map(
      this.aboard.flatMap((c): [string, NonNullable<CCrew["kit"]>][] =>
        c.kit ? [[c.id, c.kit]] : [],
      ),
    );
    super.throwClear(speed, all);
    for (const o of this.out) {
      const k = kits.get(o.id);
      if (k) o.kit = k;
    }
  }
  override step(dt: number) {
    const had = this.out.filter((o) => o.kit?.items.length || o.kit?.hands);
    super.step(dt);
    for (const o of had) {
      if (this.who(o.id)) continue;
      const how = this.box.said.split(" was lost: ")[1] ?? "lost";
      for (const i of [
        ...o.kit!.items,
        ...(o.kit!.hands ? [o.kit!.hands] : []),
      ])
        this.home.emit({
          type: "thingLost",
          who: o.id,
          thing: i.id,
          n: i.n,
          how,
        });
    }
  }

  /** Is this locker within their reach: from outside, at an arm's length of its part; from inside, where they can float to. */
  private reaches(b: Person, part: number): boolean {
    const s = this.home;
    const p = s.def.parts[part];
    if (!p || !s.whole || !s.fitted(part)) return false;
    if ("mode" in b) {
      if (b.body !== s.body.id || b.mode === "tumble") return false;
      const l = qRotate(conj(s.q), sub(b.r, s.r));
      return far(p, [l[0], l[1] + s.base, l[2]]) <= ARM;
    }
    if (!s.fitted(b.part)) return false;
    if (b.part === part) return true;
    const g = interior(s.def, (i) => s.fitted(i));
    return g.modules.has(part) && g.modules.has(b.part)
      ? !noWay(s.def, g, b.part, part)
      : len(sub(s.def.parts[b.part].pos, p.pos)) <= 3.5;
  }
  /** A sample taken on foot lies in their pockets, if there is room; else it is for the ship, as it was. */
  pocket(id: string, m: Sample): boolean {
    const o = this.out.find((x) => x.id === id);
    return !!o && pocket(o, m);
  }
  /** Moves a thing between what somebody has, a locker they can reach (part) and the ground beside them. */
  carry(m: Extract<ToSim, { type: "carry" }>): Word {
    return this.ack(m.token, this.moved(m));
  }
  /** Says something happened (the sim of a hose tells how much went through it). */
  tell(e: SimEvent) {
    this.home.emit(e);
  }
  /** Why the order was refused, as it was said. */
  private why = "";
  /** What became of an order: for whoever waits for it, and with a token told to mods too. */
  private ack(token: number | undefined, ok: boolean): Word {
    const word = { ok, ...(!ok && this.why && { why: this.why }) };
    this.why = "";
    if (token !== undefined) this.home.emit({ type: "moved", token, ...word });
    return word;
  }
  private no(why: string) {
    this.home.say(why);
    this.why = why;
    return false;
  }
  private moved(m: Extract<ToSim, { type: "carry" }>): boolean {
    const b = this.who(m.id);
    if (!b) return false;
    const s = this.home;
    let side: Side | null = null;
    if (m.part !== undefined) {
      const lock = lockerOf(s.def.parts[m.part]?.def ?? "");
      const items = s.locker(m.part);
      if (!lock || !items) return false;
      if (!this.reaches(b, m.part)) return this.no("Too far from it");
      side = { lock, items };
    }
    const out = "mode" in b ? b : null;
    const ground = m.from.at === "ground" || m.to.at === "ground";
    if (ground && !out) return this.no("Go outside first");
    // Put down: where it will lie, on what is really there, found before it leaves their hands.
    let lay: { at: Vec3; bare: boolean } | null = null;
    if (m.to.at === "ground" && out) {
      if (!m.room) return this.no("Nothing more can be put down here");
      const why = this.layer(out);
      if (typeof why === "string") return this.no(why);
      lay = why;
    }
    // What they can lift goes by the pull where they stand, as the welding tool's does.
    const g =
      out && (out.mode === "ground" || out.hull)
        ? BODIES[out.body].mu / dot(out.r, out.r)
        : 0;
    // What lies on the ground is taken once, whoever asks twice.
    if (m.ref && this.taken.has(m.ref)) return this.no("It has been taken");
    const r = shift(b, side, m.from, m.to, m.n, PACK_DV, liftable(g));
    if (!r.ok) return this.no(r.why);
    if (m.ref && m.from.at === "ground") this.taken.add(m.ref);
    track(b, r.thing, m.from, m.to, m.ship);
    if (side) s.setLocker(m.part!, r.part);
    const { thing } = r;
    const base = { who: m.id, thing: thing.id, n: thing.n, t: s.t };
    if (m.to.at === "ground" && out)
      s.emit({
        type: "putDown",
        ...base,
        where: "ground",
        body: out.body,
        at: lay!.at,
        ...(lay!.bare && { bare: true }),
        ...(thing.kept && { kept: thing.kept }),
      });
    else if (m.from.at === "ground")
      s.emit({ type: "pickedUp", ...base, ref: m.ref });
    else if (side && m.from.at === "part")
      s.emit({ type: "pickedUp", ...base });
    else if (side && m.to.at === "part")
      s.emit({ type: "putDown", ...base, where: "ship" });
    return true;
  }
  /** A mod gives or takes a thing (ctx.ship.giveItem and takeItem), wherever the person or the locker is. */
  grant(m: Extract<ToSim, { type: "grant" }>): Word {
    this.why = this.granted(m) ?? "";
    return this.ack(m.token, !this.why);
  }
  private granted(m: Extract<ToSim, { type: "grant" }>): string | null {
    if (m.id !== undefined) {
      const b = this.who(m.id);
      return b ? grant(b, m.item, m.n) : "They are not here";
    }
    const s = this.home;
    const part = m.part ?? -1;
    const lock = lockerOf(s.def.parts[part]?.def ?? "");
    const items = lock && s.locker(part);
    if (!lock || !items) return "That part has no locker";
    if (!s.fitted(part)) return "That part is gone";
    const r = changedList(lock, items, m.item, m.n);
    if (typeof r === "string") return r;
    s.setLocker(part, r);
    return null;
  }
  /** A thing of theirs, in a free place or a locker they reach, is used up (it went on to a ship as a part). Only if it is the thing that was said. */
  spend(m: Extract<ToSim, { type: "spend" }>): Word {
    return this.ack(m.token, this.spent(m));
  }
  private spent(m: Extract<ToSim, { type: "spend" }>): boolean {
    const b = this.who(m.id);
    const s = this.home;
    if (b && m.used && m.from.at === "hands") return spendHeld(b, m.thing);
    if (!b || (m.from.at !== "pocket" && m.from.at !== "part")) return false;
    let side: Side | null = null;
    if (m.from.at === "part") {
      const lock = lockerOf(s.def.parts[m.part ?? -1]?.def ?? "");
      const items = m.part === undefined ? null : s.locker(m.part);
      if (!lock || !items) return false;
      if (!this.reaches(b, m.part!)) return this.no("Too far from it");
      side = { lock, items };
    }
    const list = side ? side.items : (b.kit?.items ?? []);
    // (i below 0: the last of this thing there is)
    const i =
      m.from.i >= 0 ? m.from.i : list.map((x) => x.id).lastIndexOf(m.thing);
    if (list[i]?.id !== m.thing) return this.no("It is not there any more");
    const r = shift(b, side, { ...m.from, i }, { at: "ground" }, 1, PACK_DV, 0);
    if (!r.ok) return this.no(r.why);
    if (side) s.setLocker(m.part!, r.part);
    if (m.used) return true;
    s.emit({
      type: "putDown",
      who: m.id,
      thing: m.thing,
      n: 1,
      t: s.t,
      where: "ship",
    });
    return true;
  }
  /**
   * Where something put down by somebody lies, fixed to the planet: a little ahead of them, on what is under it (the pad's deck, a
   * roof, a stair, a rock, bare ground), not on the walkway that moves away. A reason, in words, where nothing can lie.
   */
  private layer(o: Out): { at: Vec3; bare: boolean } | string {
    const s = this.home;
    const B = BODIES[o.body];
    if (o.mode !== "ground") return "Stand on firm ground to put it down";
    const pf = atBody(B, s.t, o.r);
    const ahead = sub(o.face, scale(norm(pf), dot(o.face, norm(pf))));
    const p = add(pf, scale(norm(ahead), 0.8));
    const d = norm(p);
    const g = this.ground(B, scale(d, len(pf)), d, true);
    if (g.water) return "It would sink: put it down on dry ground";
    // What they stand on may go away (the walkway): it must not fall out of their reach.
    if (len(pf) - g.R > FALL) return "It would fall away from here";
    const bare = B.radius + surfaceHeight(B.id, d, B.radius); // (a pad's deck isn't)
    return { at: scale(d, g.R), bare: Math.abs(g.R - bare) < 0.05 };
  }
  /** With both hands full they walk, slowly: and the tool is not theirs. */
  override setInput(id: string, i: EvaInput) {
    super.setInput(
      id,
      this.out.find((o) => o.id === id)?.kit?.hands
        ? { ...i, run: false, move: scale(i.move, SLOW) }
        : i,
    );
  }
  override snapshot(): Snapshot["crew"] {
    const s = super.snapshot();
    s.out = s.out.map((e, i) => {
      const { kit } = this.out[i];
      return kit
        ? {
            ...e,
            kit,
            ready: e.ready && wears(this.out[i], "chute"),
          }
        : e;
    });
    const lockers = this.home.def.parts.flatMap((p, i) =>
      lockerOf(p.def) ? [i] : [],
    );
    if (!lockers.length) return s;
    const near: Record<string, number[]> = {};
    for (const b of [...this.out, ...s.aboard]) {
      const mine = lockers.filter((i) => this.reaches(b, i));
      if (mine.length) near[b.id] = mine;
    }
    return Object.keys(near).length ? { ...s, near } : s;
  }
}
