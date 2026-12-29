import type { ModuleStates } from "../modules/types";
import { carries } from "../modules/joints";
import { orient, type Compiled } from "../vessel/craft";
import {
  asPosed,
  bendsOf,
  beyond,
  jointIs,
  jointOf,
  jointsOf,
  linksOf,
  poseHulls,
  poseShip,
  sense,
} from "../vessel/pose";
import type { Hull } from "./hull";
import { massProps, type MassItem, type MassProps } from "./massprops";
import {
  add,
  conj,
  cross,
  dot,
  len,
  qRotate,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "./vec";

/** What of a flight its joints work on (flight.ts). */
interface Ship {
  readonly def: Compiled;
  readonly mods: Map<number, ModuleStates>;
  hulls: Hull[];
  /** What it is made of now: a lump for each part that is there, in their order. */
  lumps(): MassItem[];
  fitted(part: number): boolean;
  /** It stands on something: that holds it, and not its own middle. */
  readonly grounded: boolean;
  /** N, of its engines. */
  thrustForce(): Vec3;
  massProps(): MassProps;
  readonly body: { mu: number };
  readonly r: Vec3;
  readonly q: Quat;
  w: Vec3;
  /** Its parts have other places now: all that was worked out from them is worked out again. */
  reshaped(): void;
  /** Only what it weighs, and where its middle is. */
  reweigh(): void;
  /** Its middle was there in its own axes, and is here now: it goes on where it was. */
  recentred(was: Vec3, now: Vec3): void;
  /** Standing: it is no longer at rest. */
  stir(): void;
}
/** How far a joint goes before the solid pieces of the ship are moved after it: degrees, a piston m. */
const COARSE = 1;
const COARSE_M = 0.03;

/** The joints of a ship in flight: whether they can lift what is on them, and what their moving does to the rest of it. */
export class Bending {
  private joints: number[] = [];
  /** The solid pieces as built, and how the joints were when they were last moved. */
  private built: Hull[] = [];
  private at = "";
  /** N·m·s its moving parts have of their own, in the ship's axes. */
  private own: Vec3 = [0, 0, 0];
  /** They have moved since the solid pieces were last put exactly where they are. */
  private loose = false;
  constructor(private readonly ship: Ship) {}

  get any() {
    return this.joints.length > 0;
  }
  private state(i: number) {
    return jointIs(this.ship.mods.get(i));
  }
  /** One has moved in this step. (One that is told to but can't, for want of power or for its load, does not keep the ship from its rest.) */
  moving = false;
  /** A flight starts, or goes on from a save: they are as they were left. */
  start() {
    const { ship } = this;
    this.joints = jointsOf(ship.def);
    this.own = [0, 0, 0];
    this.moving = false;
    poseShip(ship.def, ship.mods);
    if (this.any) this.solid(true);
  }
  /** The page has made the ship's solid pieces, as built. */
  shapes(built: Hull[]) {
    this.built = built;
    this.solid(true);
  }
  private solid(now: boolean) {
    const at = this.joints
      .flatMap((i) => {
        const p = this.ship.def.parts[i];
        const all = linksOf(p);
        return bendsOf(this.ship.mods, i, p).map((x, k) =>
          Math.round(x / (all[k].slides ? COARSE_M : COARSE)),
        );
      })
      .join();
    if (!now && at === this.at) return;
    this.at = at;
    if (this.any) this.ship.reshaped();
    this.ship.hulls = poseHulls(this.ship.def, this.built);
  }

  /** What pushes the ship, m/s² in its own axes: what a thing aboard weighs is the other way. */
  private get pushed(): Vec3 {
    const { r, q, body, grounded } = this.ship;
    return qRotate(
      conj(q),
      grounded
        ? scale(r, body.mu / len(r) ** 3)
        : scale(this.ship.thrustForce(), 1 / this.ship.massProps().m),
    );
  }

  /**
   * Before they move: can they? One half of the ship stands on the ground, or is pushed by its engines: the one that reaches
   * furthest down. The joint carries the other.
   */
  weigh() {
    let lumps: MassItem[] | null = null;
    for (const i of this.joints) {
      const s = this.state(i);
      if (!s || s.at === s.to) continue;
      const { ship } = this;
      const p = ship.def.parts[i];
      const set = jointOf(p)!;
      const axis = orient(p, set.axis);
      const pivot = add(p.pos, orient(p, [0, set.pivot, 0]));
      const far = beyond(ship.def, i);
      const { pushed } = this;
      const load = [0, 0];
      const low = [Infinity, Infinity];
      const parts = ship.def.parts.flatMap((_, k) =>
        ship.fitted(k) ? [k] : [],
      );
      (lumps ??= ship.lumps()).forEach((x, k) => {
        const half = +far.has(parts[k]);
        const f = scale(pushed, -x.m);
        load[half] += dot(set.slides ? f : cross(sub(x.c, pivot), f), axis);
        low[half] = Math.min(low[half], dot(x.c, pushed));
      });
      const carried = +(low[0] <= low[1]);
      // Turning the top one way is turning what is under it the other.
      const way =
        Math.sign(s.to - s.at) *
        (carries(set, p.via?.[1]) || set.whole ? -1 : 1) *
        sense(axis, set) *
        (carried ? 1 : -1);
      const against = -way * load[carried];
      // Lowering it, it stops at what it can hold; from there it can still lift it back.
      s.over = against > 0 ? against > 1.1 * set.hold : -against > set.hold;
    }
  }

  /** They have moved, in dt: the ship's parts go along, and the rest of it answers. */
  move(dt: number) {
    if (!this.joints.length || !(dt > 0)) return;
    const { ship } = this;
    this.moving = !asPosed(ship.def, ship.mods, this.joints);
    if (!this.moving) {
      if (this.own.some((x) => x !== 0)) {
        // They have stopped: what turned one way in them turns the ship again.
        const m = ship.massProps();
        if (!ship.grounded) this.turn(m, m, [0, 0, 0]);
        this.own = [0, 0, 0];
      }
      if (this.loose) this.solid(true);
      this.loose = false;
      return;
    }
    const before = ship.lumps();
    const was = massProps(before);
    poseShip(ship.def, ship.mods);
    this.loose = true;
    ship.reweigh();
    this.solid(false);
    const after = ship.lumps();
    const now = massProps(after);
    if (ship.grounded) {
      this.own = [0, 0, 0];
      ship.stir();
      return;
    }
    let L: Vec3 = [0, 0, 0];
    before.forEach((x, k) => {
      const y = after[k];
      const a = sub(x.c, was.com);
      const b = sub(y.c, now.com);
      L = add(L, scale(cross(b, sub(b, a)), y.m / dt));
    });
    ship.recentred(was.com, now.com);
    this.turn(was, now, L);
    this.own = L;
  }
  /** Nothing from outside turns it: what its parts take up, the whole gives, and the other way round. */
  private turn(was: MassProps, now: MassProps, own: Vec3) {
    this.ship.w = this.ship.w.map(
      (w, k) => (was.I[k] * w + this.own[k] - own[k]) / now.I[k],
    ) as Vec3;
  }
}
