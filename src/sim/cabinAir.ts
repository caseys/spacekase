/**
 * A cabin with no airlock: before its hatch opens in a vacuum, its air is pumped out, with everyone in helmets.
 * It stays empty for a while after the door was last used, and for good while nobody else is in there to want the
 * air back.
 */
import { BODIES, density } from "./bodies";
import { len, type Vec3 } from "./vec";

/** s: to pump it out, and how long after the door was used it is still empty. */
const PUMP = 7;
const KEEP = 300;
/** kg/m³: thinner air than this, and a cabin is let out before its hatch is thrown open (about 15 km up at Tellus). */
const THIN = 0.2;
/** s for the air to come back once the last one is in and the hatch is shut. */
const FILL = 4;

export interface CabinSave {
  /** When the door was last used, sim time. */
  used?: number;
  /** Being pumped out, for whoever wants to go out (or, board, climb in). */
  pumping?: { id: string; board: boolean; left: number };
  /** s still to go of the air coming back. */
  filling?: number;
}

export class CabinAir {
  private state: CabinSave = {};
  constructor(
    private readonly ship: {
      readonly t: number;
      readonly r: Vec3;
      readonly body: { id: number };
      say(text: string): void;
    },
    /** Whoever waited for the air to be out goes on their way. */
    private readonly go: { out(id: string): void; in(id: string): void },
  ) {}

  private get vacuum() {
    const B = BODIES[this.ship.body.id];
    return !B.atmosphere || density(B, len(this.ship.r) - B.radius) < 1e-4;
  }
  /** Up in space or the upper air, where a cabin holds air against little outside: no breathing out there. */
  get thin() {
    const B = BODIES[this.ship.body.id];
    return !B.atmosphere || density(B, len(this.ship.r) - B.radius) < THIN;
  }
  /** Still empty? others: somebody else is in there. */
  private empty(others: boolean) {
    const { used } = this.state;
    return used !== undefined && (!others || this.ship.t - used < KEEP);
  }
  /**
   * May the hatch open now? If not, the air starts to be pumped out, and `step` says when it has been. lock: an
   * airlock, which has its own.
   */
  opens(id: string, board: boolean, others: boolean, lock?: boolean) {
    if (lock || !this.vacuum) return true;
    // (still mostly empty: out again at once)
    if (this.state.filling !== undefined) {
      this.state = { used: this.ship.t };
      return true;
    }
    if (this.empty(others)) {
      this.state = { used: this.ship.t };
      return true;
    }
    const { pumping } = this.state;
    if (pumping)
      this.ship.say(
        `The cabin is still being pumped out: ${Math.ceil(pumping.left)} s`,
      );
    else {
      this.state = { pumping: { id, board, left: PUMP } };
      this.ship.say(`Helmets on: pumping out the cabin, ${PUMP} s`);
    }
    return false;
  }
  /** The last one is in and the hatch shut: the air comes back, and helmets come off. */
  fill() {
    if (this.vacuum && !this.state.pumping) this.state = { filling: FILL };
  }
  /** The hatch is thrown open, whatever is in there. */
  blow() {
    if (this.vacuum) this.state = { used: this.ship.t };
  }
  /** One step: the air goes, or there is air outside after all. */
  step(dt: number) {
    const { filling } = this.state;
    if (filling !== undefined) {
      if (filling - dt > 0) this.state.filling = filling - dt;
      else this.state = {};
      return;
    }
    const p = this.state.pumping;
    if (!p) return;
    p.left -= dt;
    if (p.left > 0 && this.vacuum) return;
    this.state = { used: this.ship.t };
    this.go[p.board ? "in" : "out"](p.id);
  }
  /** Being pumped out, or the air coming back. */
  get busy() {
    return !!this.state.pumping || this.state.filling !== undefined;
  }
  /** For the view: are helmets on, and how long is there still to wait. */
  view(others: boolean) {
    const left = this.state.pumping?.left;
    const { filling } = this.state;
    return {
      helmets:
        this.vacuum &&
        (left !== undefined || filling !== undefined || this.empty(others)),
      pumping: left,
      filling,
    };
  }
  save() {
    const { used, pumping, filling } = this.state;
    return used === undefined && !pumping && filling === undefined
      ? {}
      : { cabin: structuredClone(this.state) };
  }
  restore(s: CabinSave | undefined) {
    this.state = structuredClone(s ?? {});
  }
}
