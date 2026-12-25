import { atBody } from "./axis";
import { BODIES, density, surfaceVelocity } from "./bodies";
import { CHUTE_Q, canopyBy } from "./evaChute";
import { PACK_DV, type CrewSave, type Out } from "./eva";
import { KitCrew } from "./kitCrew";
import { plays } from "./players";
import { stepsOut } from "./stepsOut";
import {
  add,
  dot,
  len,
  norm,
  qmul,
  qRotate,
  sub,
  type Quat,
  type Vec3,
} from "./vec";

/** s between two who jump, at most, and s it takes all of them. */
const APART = 0.5;
const ALL = 2;
/** m over the ground where the parachute opens of somebody nobody plays, and s after the jump at the earliest. */
const OPENS = 2000;
/** m over the ground under which it opens whatever is beside them: falling clear is for those with height to spare. */
const LATEST = 300;
const CLEAR = 1.5;
/**
 * s counted down before the first jumps from a ship in flight, alarm going, and it can still be called off: up high
 * with helmets on and the cabin let out at once, lower down only the count.
 */
const BRACE = 4;
const BRACE_LOW = 3;

export interface Player {
  id: string;
  name: string;
  role: string;
  part: number;
  seat: number;
  /** Outside, about to climb in: they walked over from a ship of their own. Where they are from the ship, in its own axes (so that it doesn't matter when it was). */
  at?: { body: number; r: Vec3; v: Vec3; q: Quat };
}

/** The crew together with those who play along, and what all of them do at once. */
export class PartyCrew extends KitCrew {
  /** Who is still to jump, in order; s to the next, and between two of them. */
  private jumping: string[] = [];
  private wait = 0;
  private gap = 0;
  /** A jump of the queue's own, not somebody asking to go. */
  private leaping = false;
  /** s still to go of helmets on and the cabin let out at once, before a bail out up high. */
  private bracing = 0;
  /** Up where the air is thin: helmets on for it. Who called it, who alone may call it off for everybody. */
  private braceHigh = false;
  private caller = "";
  /** Who walked up to the ship, to climb in at the next step. */
  private readonly climbing = new Map<string, Player>();
  /** Those who were made to jump: s until their parachute may open. */
  private readonly pulls = new Map<string, number>();

  /** Somebody comes to play along: into that seat if it is free, else another, else afloat in that part. Told again, nothing happens. */
  join(p: Player) {
    const s = this.ship;
    if (!s.whole || [...this.aboard, ...this.out].some((x) => x.id === p.id))
      return;
    const parts = [
      p.part,
      ...[...this.hatches.keys()].filter((i) => i !== p.part),
    ].filter((i) => this.hatches.has(i) && s.fitted(i));
    const seats = parts.flatMap((part) =>
      this.freeSeats(part).map((seat) => ({ part, seat })),
    );
    const at =
      (p.seat < 0 && s.fitted(p.part) ? { part: p.part, seat: -1 } : null) ??
      seats.find((x) => x.part === p.part && x.seat === p.seat) ??
      seats[0] ??
      (s.fitted(p.part) ? { part: p.part, seat: -1 } : null);
    if (!at) return;
    const c = { id: p.id, name: p.name, role: p.role, level: 1, ...at };
    if (p.at?.body !== s.body.id) return void this.aboard.push(c);
    this.out.push({
      ...stepsOut(c, s, "free", PACK_DV),
      body: s.body.id,
      r: add(s.r, qRotate(s.q, p.at.r)),
      v: add(s.v, qRotate(s.q, p.at.v)),
      q: qmul(s.q, p.at.q),
    });
    this.climbing.set(p.id, p);
  }
  override putOff(ids: string[]) {
    super.putOff(ids);
    for (const id of ids) this.remove({ id });
  }
  override save(): CrewSave {
    const s = super.save();
    return {
      ...s,
      aboard: s.aboard.filter((c) => !plays(c.id)),
      out: s.out.filter((o) => !plays(o.id)),
    };
  }
  override restore(s: CrewSave) {
    this.jumping = [];
    this.bracing = 0;
    this.pulls.clear();
    super.restore(s);
  }
  override act(id: string, what: string) {
    // One alone bailing out braces too.
    const alone =
      what === "out" &&
      !this.leaping &&
      this.ship.way === "bail" &&
      this.aboard.some((c) => c.id === id);
    if (what === "board") {
      super.act(id, what);
      // The last one in, the hatch shut: the air comes back.
      if (!this.out.length && this.aboard.some((c) => c.id === id))
        this.cabin.fill();
      return;
    }
    if (what === "stay") return this.stay(id);
    if (what !== "everyone" && !alone) return super.act(id, what);
    if (this.jumping.length) return;
    // The captain goes last.
    const others = alone
      ? []
      : this.aboard.map((c) => c.id).filter((x) => x !== id);
    this.jumping = [...others, id];
    this.gap = Math.min(APART, ALL / this.jumping.length);
    // The count, alarm going; up where the air is thin, helmets on and the cabin let out at once too. Then the first goes.
    this.braceHigh = this.cabin.thin;
    this.caller = id;
    this.wait = this.bracing = this.braceHigh ? BRACE : BRACE_LOW;
    this.ship.say(
      this.braceHigh
        ? "Bail out! Helmets on, letting the cabin out"
        : "Bail out!",
    );
    for (const x of others) this.pulls.set(x, CLEAR);
  }
  override snapshot() {
    const s = super.snapshot();
    return this.bracing > 0
      ? { ...s, helmets: s.helmets || this.braceHigh, brace: this.bracing }
      : s;
  }
  /** Called off before anybody jumped: by whoever called it, for everybody; by anyone else, only for them. */
  private stay(id: string) {
    if (this.bracing <= 0 || !this.jumping.includes(id)) return;
    if (id !== this.caller) {
      this.jumping = this.jumping.filter((x) => x !== id);
      this.pulls.delete(id);
      return;
    }
    for (const x of this.jumping) this.pulls.delete(x);
    this.jumping = [];
    this.bracing = 0;
    this.ship.say("Bail out called off");
    // The air comes back and helmets come off.
    if (this.braceHigh) this.cabin.fill();
  }
  override get abroad() {
    return this.jumping.length > 0 || this.climbing.size > 0 || super.abroad;
  }
  override step(dt: number) {
    for (const [id, p] of this.climbing) {
      this.act(id, "board");
      // (from the foot of its ladder, say: they climbed it, as everybody sees, and are in)
      if (this.out.some((o) => o.id === id)) {
        this.remove({ id });
        this.join({ ...p, at: undefined });
      }
    }
    this.climbing.clear();
    this.bracing = Math.max(0, this.bracing - dt);
    if (this.pulls.size) this.pull(dt);
    super.step(dt);
    // (after everybody has moved as far as the ship has: else they begin a step ahead of it, metres off the hatch)
    if (this.jumping.length && (this.wait -= dt) <= 0) {
      this.wait = this.gap;
      this.jump(this.jumping.shift()!);
    }
  }
  private jump(id: string) {
    const c = this.aboard.find((x) => x.id === id);
    if (!c) return;
    // Afloat where there is no hatch: by the nearest thing to one.
    if (!this.leads(c.part))
      c.part = [...this.hatches.keys()].find((i) => this.leads(i)) ?? c.part;
    this.leaping = true;
    try {
      this.act(id, "out");
    } finally {
      this.leaping = false;
    }
  }
  /** Is there a way out of this part? */
  private leads(part: number) {
    return this.hatches.has(part) && this.ship.fitted(part);
  }
  private pull(dt: number) {
    for (const [id, left] of this.pulls) {
      const o = this.out.find((x) => x.id === id);
      if (!o) {
        if (!this.aboard.some((c) => c.id === id)) this.pulls.delete(id);
        continue;
      }
      this.pulls.set(id, left - dt);
      if (o.chute >= 0 || o.mode === "ground" || o.mode === "swim")
        this.pulls.delete(id);
      else if (left <= 0 && this.mayOpen(o)) {
        this.pulls.delete(id);
        this.act(id, "chute");
      }
    }
  }
  /** Falling, low enough, and not so fast that the canopy would tear. */
  private mayOpen(o: Out) {
    if (o.mode !== "free" || o.hull) return false;
    const B = BODIES[o.body];
    const wind = sub(o.v, surfaceVelocity(B, o.r));
    const rho = density(B, len(o.r) - B.radius);
    if (rho < 1e-4 || 0.5 * rho * dot(wind, wind) > CHUTE_Q * 0.7) return false;
    const d = norm(atBody(B, this.ship.t, o.r));
    const high = len(o.r) - this.ship.ground(B, d).R;
    return high < OPENS && (high < LATEST || !canopyBy(o, this.out));
  }
}
