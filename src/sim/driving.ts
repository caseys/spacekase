import { along } from "../vessel/curve";
import { difficulty } from "./difficulty";
import { EASY } from "../world/course";
import type { Contact, Drive, Rigid } from "./contact";
import { Vec3, add, cross, dot, len, norm, qRotate, scale, sub } from "./vec";
import { steered, tightest, wheelsOf, type Wheel, type Wheels } from "./wheels";
import { tiresOf } from "../modules/tuning";
import type { CPart } from "../vessel/craft";

/** What the driver does. gas: 0..1; steer: -1..1, to the right. */
export interface Pedals {
  gas: number;
  brake: boolean;
  steer: number;
  /** someone is at the controls */ manned: boolean;
  /** there is electricity */ power: boolean;
  /** something else pushes it, so its wheels roll free */ pushed?: boolean;
}

const KEEP = 0.7; // of what would tip it over: steering, gas and brake stay under this
/** The hardest the wheel brakes of what has no motor in its wheels (a plane) slow it, a share of its weight: about what brakes and tires give on dry tarmac in the tables planes are designed by (0.3 to 0.5). Rovers brake as hard as they hold and stay upright. */
const BRAKES = 0.5;
const REVERSE = 0.25; // of the top speed
const STILL = 0.25; // m/s
const WAIT = 0.35; // s of standing on the brake before it backs up
const MOTOR_USE = 1 / 0.85; // W taken for each W at the rim
const FLAT_GRIP = 0.6;
const ROUGH = 0.7; // how uneven its weight on the wheels is (0 steady, 1 off the ground) at which it eases off all it does
const EASED = 0.65; // of the speed asked for, taken off then

/**
 * Driving: how the wheels are steered, pushed and braked, so that the ship doesn't tip over by itself, whatever the gravity. The
 * contact solver does the rest. Craft axes unless it says world.
 */
export class Driving {
  wheels: Wheels | null;
  readonly flat = new Set<number>();
  /** A mod holds this wheel fast. */
  stuck: (part: number) => boolean = () => false;
  /** The bend it is steered to, 1/m to the right. */
  bend = 0;
  parked = true;
  reverse = false;
  /** s it has been parked and slow: after a while nothing holds it level any more, or that could rock it for ever. */
  stood = 0;
  /** m/s forward over the ground; how near to tipping over, 0..1; electricity used, W. */
  speed = 0;
  tip = 0;
  watts = 0;
  /** How rough the ride is, 0..1: up at once, and slowly down again. */
  rough = 0;
  private down = 0;
  private held = 0;
  private stopping = false;
  private pushed = false;
  private felt: Vec3 = [0, 0, 0];
  private on: Wheel[] = [];

  /** How the player wants a wheel to work: shares of its motor and brake, and whether it steers. */
  tuned: (part: number) => ReturnType<typeof tiresOf> = () =>
    tiresOf(undefined);

  constructor(parts: CPart[]) {
    this.wheels = wheelsOf(parts);
  }
  /** The ship's joints have moved: the wheels may be somewhere else. */
  reshape(parts: CPart[]) {
    if (this.wheels) this.wheels = wheelsOf(parts);
  }
  /** At rest: the brake is on. */
  rest() {
    this.parked = true;
    this.reverse = this.stopping = false;
    this.speed = this.tip = this.watts = this.held = this.rough = 0;
    this.felt = [0, 0, 0];
  }
  works(fitted: (part: number) => boolean) {
    return (
      !!this.wheels?.motor &&
      this.wheels.list.some(
        (w) =>
          w.tire.motor > 0 &&
          fitted(w.part) &&
          !this.flat.has(w.part) &&
          !this.stuck(w.part),
      )
    );
  }
  turnOf(w: Wheel) {
    return this.tuned(w.part).steer ? steered(w, this.bend, this.speed) : 0;
  }
  /** Steering to `want` (a bend), no faster than wheels turn. */
  private steerTo(want: number, most: number, h: number) {
    const step = most * h * (Math.abs(want) < Math.abs(this.bend) ? 4 : 2.2);
    this.bend += Math.max(-step, Math.min(step, want - this.bend));
  }
  /** Standing: only the steering moves. */
  standing(h: number, steer: number) {
    if (this.wheels?.steers) {
      const t = tightest(this.wheels);
      this.steerTo(steer * t, t, h);
    }
  }

  /** Orders for the next step. v: its speed over the ground, and g: gravity (both world, at the center of mass). */
  plan(
    h: number,
    b: Rigid,
    com: Vec3,
    v: Vec3,
    g: Vec3,
    p: Pedals,
    fitted: (part: number) => boolean,
    c: Contact,
    /** How much of its hold a wheel keeps on this ground (weather.ts, terrain/ground.ts), and times what it takes to roll on tarmac. */ holds: number,
    roll: number,
  ): Map<number, Drive> | null {
    const W = this.wheels;
    if (!W || !(this.on = W.list.filter((w) => fitted(w.part))).length)
      return null;
    const own = (x: Vec3) => qRotate([-b.q[0], -b.q[1], -b.q[2], b.q[3]], x);
    const gl = own(g);
    const down = (this.down = Math.max(1e-3, -dot(gl, W.up)));
    const s = (this.speed = dot(own(v), W.fwd));
    const feet = this.on.map((w) =>
      sub(sub(w.hub, scale(w.up, w.tire.radius)), com),
    );
    const far = (way: Vec3) => Math.max(0.05, ...feet.map((f) => dot(f, way)));
    const high = Math.max(
      0.1,
      -feet.reduce((x, f) => x + dot(f, W.up), 0) / feet.length,
    );
    const slope = dot(gl, W.right);
    const back = scale(W.fwd, -1);
    const left = scale(W.right, -1);
    const grip =
      0.9 *
      holds *
      Math.min(
        ...this.on.map(
          (w) => w.tire.grip * (this.flat.has(w.part) ? FLAT_GRIP : 1),
        ),
      );
    // Sideways: no tighter than keeps it on its wheels, and from sliding.
    const geo = tightest(W, s);
    const side = (way: Vec3, helps: number) =>
      Math.max(
        0.1 * down,
        Math.min(0.8 * grip * down, (KEEP * down * far(way)) / high) + helps,
      );
    const ease = Math.max(0.25, Math.min(1, (1 - this.tip) / 0.25)); // already going over: less of everything
    const want =
      p.steer *
      ease *
      Math.min(
        geo,
        (p.steer > 0 ? side(left, slope) : side(W.right, -slope)) /
          Math.max(1e-3, s * s),
      );
    this.steerTo(want, tightest(W), h); // at its rate standing still: a lock that shrinks with speed lets go no slower
    // Pedals.
    const gas = p.brake || !p.manned || !p.power ? 0 : p.gas;
    if (p.brake && p.manned) {
      if (Math.abs(s) < STILL) this.held += h;
      if (this.held > WAIT) this.reverse = p.power && W.motor;
    } else {
      if (this.reverse) this.stopping = true;
      this.reverse = false;
      this.held = 0;
    }
    if (gas > 0.005 || p.pushed) this.parked = this.stopping = false;
    else if (Math.abs(s) < STILL && !this.reverse) {
      this.parked = true;
      this.stopping = false;
    }
    if (this.reverse) this.parked = false;
    this.stood = this.parked && Math.abs(s) < STILL ? this.stood + h : 0;
    const brake =
      (p.brake && !this.reverse) || this.parked || this.stopping || !p.manned;
    this.pushed = gas > 0.005 || this.reverse;
    const holdOf = (w: Wheel) =>
      w.tire.brake * (this.stuck(w.part) ? 1 : this.tuned(w.part).brake);
    const bears = this.on.filter((w) => c.wheels.get(w.part)?.on);
    const bearing = Math.max(1, bears.length);
    const brakes = Math.max(
      1,
      bears.reduce((x, w) => x + holdOf(w), 0),
    );
    // Forward and back: nor so hard that it stands up on its back or front wheels.
    const cap = (way: Vec3) =>
      b.m *
      down *
      Math.min(
        W.motor ? Infinity : BRAKES,
        0.85 * grip,
        (KEEP * far(way)) / high,
      ) *
      ease;
    // With nobody there to drive it, it eases off: no harder than EASY, and what a slope adds.
    const eased = p.manned
      ? Infinity
      : b.m * (EASY + Math.max(0, Math.sign(s) * dot(gl, W.fwd)));
    const rear = Math.min(eased, cap(back));
    const front = Math.min(eased, cap(W.fwd));
    // What softer ground adds goes by the load that is on the wheels: next to nothing where the wings carry it.
    const drag =
      1 +
      (roll - 1) * Math.max(0, Math.min(1, dot(own(this.felt), W.up) / down));
    const out = new Map<number, Drive>();
    for (const w of this.on) {
      const t = w.tire;
      const flat = this.flat.has(w.part);
      const own = this.tuned(w.part);
      const stuck = this.stuck(w.part); // it doesn't turn: braked, no drive, no steering
      const motor =
        flat || stuck ? 0 : t.motor * (this.reverse ? own.back : own.pull);
      const d: Drive = {
        turn: own.steer && !stuck ? steered(w, this.bend, s) : 0,
        v: 0,
        most: 0.01 * drag * down * (b.m / this.on.length),
        grip: holds * (flat ? FLAT_GRIP : 1),
      };
      if (flat) d.most *= 12;
      const hold = holdOf(w);
      if (brake || stuck) {
        // Without motors its wheels share that by what the brake of each gives (a nose wheel's: next to nothing), and none drags less than it does rolling.
        const most = s > 0 ? front : rear;
        d.most =
          this.parked && Math.abs(s) < STILL
            ? hold * 2
            : W.motor
              ? Math.min(hold, most / bearing)
              : Math.max(d.most, Math.min(hold, (most * hold) / brakes));
      } else if (this.pushed && motor) {
        d.v = this.reverse
          ? -REVERSE * t.top
          : t.top *
            gas *
            (1 - difficulty().ease * EASED * Math.min(1, this.rough / ROUGH));
        const on = this.reverse ? s > d.v : s < d.v;
        d.most = on
          ? Math.min(
              motor *
                (t.pull
                  ? along(t.pull, Math.abs(s))
                  : Math.max(0, 1 - (0.8 * Math.abs(s)) / t.top)),
              (this.reverse ? front : rear) / bearing,
            )
          : Math.min(0.3 * motor, front / bearing);
      } else d.most = Math.max(d.most, 0.1 * motor);
      out.set(w.part, d);
    }
    return out;
  }
  /** After the step: what it felt, and what that took. */
  after(h: number, b: Rigid, com: Vec3, c: Contact) {
    const W = this.wheels;
    if (!W || !this.on.length) return;
    const k = 1 - Math.exp(-h / 0.12);
    this.felt = add(
      this.felt,
      scale(sub(scale(c.force, 1 / b.m), this.felt), k),
    );
    this.watts = 0;
    let bears = 0;
    for (const w of this.on) {
      const x = c.wheels.get(w.part);
      if (!x?.on) continue;
      bears++;
      if (this.pushed)
        this.watts += 10 + Math.max(0, x.push * this.speed) * MOTOR_USE;
    }
    const f = qRotate([-b.q[0], -b.q[1], -b.q[2], b.q[3]], this.felt);
    const N = dot(f, W.up);
    const shake = this.down > 0 ? Math.min(1, Math.abs(N / this.down - 1)) : 0;
    this.rough +=
      (shake - this.rough) *
      (1 - Math.exp(-h / (shake > this.rough ? 0.15 : 3)));
    let tip = 0;
    if (bears && N > 1e-3) {
      const at = this.on.map((w) =>
        sub(sub(w.hub, scale(w.up, w.tire.radius)), com),
      );
      const n = at.length;
      const mid = scale(
        at.reduce<Vec3>((s, x) => add(s, x), [0, 0, 0]),
        1 / n,
      );
      const high = Math.max(0.1, -dot(mid, W.up));
      const ring = at
        .map((x) => ({
          x,
          a: Math.atan2(dot(sub(x, mid), W.right), dot(sub(x, mid), W.fwd)),
        }))
        .sort((x, y) => x.a - y.a);
      for (let i = 0; i < n && n > 2; i++) {
        const e = sub(ring[(i + 1) % n].x, ring[i].x);
        const l = cross(W.up, e);
        if (len(l) < 0.05) continue;
        let o = norm(l);
        if (dot(sub(ring[i].x, mid), o) < 0) o = scale(o, -1);
        const d = dot(ring[i].x, o);
        // A line with wheels beyond it is no edge.
        if (at.some((x) => dot(x, o) > d + 0.05)) continue;
        tip = Math.max(tip, d < 0.02 ? 1 : (-dot(f, o) * high) / (N * d));
      }
      if (n > 3 && bears < 3) tip = Math.max(tip, 0.9);
    }
    this.tip += (Math.min(1, tip) - this.tip) * (1 - Math.exp(-h / 0.1));
  }
}
