import { type Body } from "./bodies";
import type { Contact, Rigid } from "./contact";
import type { ControlInput } from "./protocol";
import { dot, len, norm, qRotate, scale, sub, type Vec3 } from "./vec";
import { atWorld, spinVec } from "./axis";

/**
 * A ship that has fallen over may stand itself up, with SAS on radial out or the stick: its wheels and RCS push with all they
 * have, and a few times more. That isn't how it is, but it is no fun to lose a ship to a tumble. What it has to lift is real,
 * so a light ship on a small world gets up, and one that is heavy, tall or where it weighs more stays down.
 */
const TIMES = { wheel: 3, rcs: 10 };
/** The cosine of how far it leans that counts as fallen, and as up again. */
const DOWN = 0.85;
const UP = 0.97;

/** What this needs to know of the ship. */
export interface Faller {
  /** On solid ground, and not held by a pad. */
  ground: boolean;
  /** Which way is up as it is built to stand, its own axes. */
  top: Vec3;
  rover: boolean;
  /** Its controls all work, and nobody stands outside. */
  flown: boolean;
  rigid(): { b: Rigid; com: Vec3; holds: Vec3[] };
}
export interface Placed {
  body: Body;
  t: number;
  r: Vec3;
  q: Rigid["q"];
  contact: Contact;
  input: ControlInput;
}

export class GetUp {
  /** It has fallen over, and isn't up again yet. */
  fallen = false;
  /** The pilot wants it up: SAS is on radial out (a rover's: on at all), or the stick is moved. */
  private tries = false;
  /** SAS was told to stand it up while it lay at rest, and hasn't tried yet. */
  private rouse = false;

  told(now: ControlInput, was: ControlInput | undefined) {
    if (now.sas === "radialout" && was?.sas !== "radialout") this.rouse = true;
  }
  /** Straight up from the ground it touches, world axes; from the planet, where it touches none. */
  private up({ contact, body, t, r }: Placed): Vec3 {
    const n = contact.ground;
    return n ? atWorld(body, t, n) : norm(r);
  }
  private watch(p: Placed, f: Faller) {
    const s = f.ground ? dot(qRotate(p.q, f.top), this.up(p)) : 1;
    this.fallen =
      s < DOWN || (this.fallen && f.ground && !this.stands(p, f, s));
  }
  /** Up, on its feet, and done swinging. */
  private stands(p: Placed, f: Faller, s: number) {
    if (s < UP || !p.contact.touching) return false;
    const { b, com, holds } = f.rigid();
    return (
      len(sub(b.w, spinVec(p.body))) < 0.05 &&
      p.contact.stands(b, com, scale(b.com, -1), holds)
    );
  }
  /** Each step of flight; f: null away from the ground. Which way SAS is to point it, where that is up off the ground it lies on. */
  looks(p: Placed, f: Faller | null): Vec3 | null {
    if (f) this.watch(p, f);
    else this.fallen = false;
    const { sas } = p.input;
    this.tries =
      this.fallen &&
      (stick(p.input) || sas === "radialout" || (!!f?.rover && sas !== "off"));
    return this.tries && sas === "radialout" ? this.up(p) : null;
  }
  /** At rest on its side, with the pilot at the stick: its wheels and RCS may get it up. */
  wakes(p: Placed, f: () => Faller) {
    if (!stick(p.input) && !this.rouse) return false;
    this.rouse = false;
    const now = f();
    this.watch(p, now);
    return this.fallen && now.flown;
  }
  /** It comes to rest: what to tell the pilot, if it lies there fallen over. */
  rests(p: Placed, f: Faller, say: (news: string) => void) {
    this.watch(p, f);
    if (!this.fallen || !f.flown) return;
    say(
      p.input.sas === "radialout"
        ? "Its wheels and RCS are too weak to stand it up here"
        : "Fallen over. SAS on Radial out (up) may get it on its feet",
    );
  }
  /** How hard it goes about it: how quickly it wants the turn it is after (k: as ever), and times its wheels and RCS. */
  effort(p: Placed, k: number, h: number) {
    return p.contact.touching && this.tries
      ? { k: Math.min(40, 0.5 / Math.max(h, 1e-6)), ...TIMES }
      : { k, wheel: 1, rcs: 1 };
  }
}
const stick = (i: ControlInput) => !!i.pitch || !!i.yaw || !!i.roll;
