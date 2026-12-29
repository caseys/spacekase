import { BODIES } from "./bodies";
import {
  crossed,
  doseAfter,
  reaches,
  suitRate,
  thing,
  WARN,
  type Place,
} from "./hazard";
import type { CrewShip } from "./eva";
import { isAdrift } from "../vessel/craft";
import { len, type Vec3 } from "./vec";

/** Somebody outside, as far as a hazard goes: who, where, and whether they are in the sea. */
interface Wearer {
  id: string;
  name: string;
  /** The seat's part, for someone aboard. */
  part?: number;
  /** How much of its suit is used up (saved with them). */
  worn?: number;
}
interface Who extends Wearer {
  body: number;
  r: Vec3;
  mode: string;
}
type Anyone = Wearer & Partial<Who>;
/** How much of dt may go by, and why it stops there. */
export interface Soon {
  dt: number;
  why: string;
}
const LINES = [...WARN, 1];
const place = (o: Who): Place => ({
  body: BODIES[o.body],
  alt: len(o.r) - BODIES[o.body].radius,
  swim: o.mode === "swim",
});

/**
 * How much of its suit each person has used up in a sea or air that does harm (`worn` on them, so it is saved with them). It
 * builds up there and wears off out of it; they are told at half and at four fifths, and at the whole they are lost, with what
 * did it said plainly. Those waiting by a beacon are safe: nobody is lost by waiting to be fetched.
 */
export class Suits {
  constructor(
    private readonly ship: CrewShip,
    private readonly lose: (
      o: { id: string; name: string },
      why: string,
    ) => void,
  ) {}
  /** Someone outside, for dt. False: they were lost. */
  step(o: Who, dt: number): boolean {
    const p = place(o);
    return this.busy(o, p) ? this.expose(o, p, dt) : true;
  }
  /** Someone in an open seat of the ship, for dt. False: they were lost. In a fairing or a shut bay the air doesn't reach them. */
  seated(c: Wearer, dt: number): boolean {
    const p = this.here();
    if (this.covered(c)) return this.mend(c, dt);
    return this.busy(c, p) ? this.expose(c, p, dt) : true;
  }
  /** Everyone aboard: a suit that was worn wears off, in a cabin as in a seat (those in the open are hurt again after it, by more). */
  cabin(aboard: Wearer[], dt: number) {
    for (const c of aboard) this.mend(c, dt);
  }
  /** Whichever is first, what is there already or somebody being told within dt: when, and what. */
  sooner(o: Anyone, dt: number, was: Soon | null): Soon | null {
    if (isAdrift(this.ship.def.parts[0]?.def) || this.covered(o)) return was;
    const p = o.body === undefined ? this.here() : place(o as Who);
    const s = this.busy(o, p)
      ? reaches(o.worn ?? 0, suitRate(p).rate, LINES.slice(0, -1))
      : undefined;
    return s !== undefined && s < (was?.dt ?? dt)
      ? {
          dt: Math.min(dt, s + 0.01),
          why: `${o.name}'s suit is wearing through`,
        }
      : was;
  }
  /** The first of several. */
  soonest(of: Anyone[], dt: number, was: Soon | null) {
    return of.reduce((w, o) => this.sooner(o, dt, w), was);
  }
  private here(): Place {
    const B = this.ship.body;
    return { body: B, alt: len(this.ship.r) - B.radius, swim: false };
  }
  /** In a seat that a fairing or a shut bay keeps the air from. */
  private covered(o: Wearer) {
    return o.part !== undefined && !this.ship.inWind(o.part);
  }
  private mend(o: Wearer, dt: number) {
    if (o.worn) o.worn = doseAfter(o.worn, 0, dt) || undefined;
    return true;
  }
  private busy(o: Wearer, p: Place) {
    return !!o.worn || !!p.body.sea?.hazard || !!p.body.atmosphere?.hazard;
  }
  private expose(o: Wearer, p: Place, dt: number) {
    const { rate, where, h } = suitRate(p);
    if (isAdrift(this.ship.def.parts[0]?.def)) return true;
    const was = o.worn ?? 0;
    const now = doseAfter(was, rate, dt);
    o.worn = now > 0 ? now : undefined;
    const hit = crossed(was, now, LINES);
    if (!h || !hit.length) return true;
    const what = thing(h, where);
    if (hit.includes(1)) {
      o.worn = undefined;
      this.ship.emit({ type: "hazard", where, what: "lost" });
      this.lose(o, `their suit gave way in the ${what}`);
      return false;
    }
    this.ship.say(
      hit.includes(WARN[1])
        ? `${o.name}'s suit is nearly through: out of the ${what}, now`
        : `${o.name}'s suit is wearing through in the ${what}: get out of it`,
    );
    this.ship.emit({ type: "hazard", where, what: "warn" });
    return true;
  }
}
