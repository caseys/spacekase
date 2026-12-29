/** Docked to other ships: held still, coasting on the shared orbit, and what is handed over. Part of a flight (flight.ts), which owns it and hands itself in as the ship. */
import { type Moored, tieChange } from "../vessel/moor";
import { type Orbit } from "./protocol";
import { Quat, Vec3, add } from "./vec";
import { BODIES } from "./bodies";
import { propagate } from "./kepler";
import {
  type Parcels,
  type Hold,
  move,
  spare,
  NONE_YET,
  sameParcel,
  known,
} from "../vessel/cargo";
import { type Deal } from "../progress/ledger";
import { type Parcel } from "../vessel/parcel";
import { Spaced } from "./spaced";
import type { Flight } from "./flight";

export const GROUND_STEP = 0.005; // the same while it touches the ground, or is about to

/** What it needs of the flight. */
type Ship = Pick<
  Flight,
  | "mode"
  | "body"
  | "t"
  | "r"
  | "v"
  | "q"
  | "w"
  | "attitude"
  | "input"
  | "pilot"
  | "setEpoch"
  | "emit"
  | "stageIdx"
  | "lost"
  | "prop"
  | "rcsProp"
  | "pumps"
  | "stores"
  | "power"
  | "def"
  | "mpStage"
  | "say"
  | "engines"
  | "reentry"
  | "rcs"
  | "railsAdvance"
  | "meeting"
  | "massProps"
  | "rigid"
  | "crowd"
  | "syncLanded"
>;

/** Joined to another ship: the orbit they share, and docking, parting and the cargo between them. One piece of a `Flight` (`flight.docked`). */
export class Docked {
  constructor(private readonly ship: Ship) {}
  /** Docked to ships of other agencies: they share that orbit, and this one stands a fixed way off it. It can't turn or thrust. */
  dock: Moored | null = null;

  /** See ToSim 'moor'. */
  moor(dock: Moored | null, orbit?: Orbit, q?: Quat, push?: Vec3) {
    if (this.ship.mode === "destroyed" || this.ship.mode === "landed") return;
    if (dock && orbit) {
      this.ship.body = BODIES[orbit.body];
      const at = propagate(
        orbit.r,
        orbit.v,
        this.ship.t - orbit.t,
        this.ship.body.mu,
      );
      this.ship.r = add(at.r, dock.off);
      this.ship.v = at.v;
    }
    if (q) this.ship.q = [...q];
    const change = tieChange(this.dock?.to ?? [], dock?.to ?? []);
    this.dock = dock;
    this.ship.w = [0, 0, 0];
    this.ship.attitude.wPrev = [0, 0, 0];
    this.ship.input.throttle = this.ship.pilot.throttle = 0;
    if (push) this.ship.v = add(this.ship.v, push);
    if (!dock) this.ship.input = { ...this.ship.pilot };
    this.ship.mode = "rails";
    this.ship.setEpoch();
    if (change)
      this.ship.emit({
        type: change.came ? "dock" : "undock",
        with: { id: change.tie.id },
        port: { mine: change.tie.part },
      });
  }
  /** Kept in the save with the tanks, so that neither is ever saved without the other. */
  parcels: Parcels | undefined;
  private get hold(): Hold {
    return {
      stageIdx: this.ship.stageIdx,
      lost: [...this.ship.lost],
      prop: this.ship.prop,
      rcsProp: this.ship.rcsProp,
      stores: this.ship.pumps.binParts.length ? this.ship.stores : {},
      charge: this.ship.power.unpowered ? null : this.ship.power.charge,
      inv: this.ship.pumps.packed,
    };
  }
  /** Into its tanks, or out of them (less than 0). Returns how much it was. */
  shift(what: string, amount: number): number {
    const h = this.hold;
    const n = move(this.ship.def, h, what, amount);
    this.ship.mpStage = -1; // (things that went weigh what they do)
    this.ship.rcsProp = h.rcsProp;
    if (h.charge !== null) {
      this.ship.power.charge = h.charge;
      if (this.ship.power.charge > 0) this.ship.power.dead = false;
    }
    return n;
  }
  give(
    to: { a: string; id: string },
    what: string,
    amount: number,
    deal?: Deal,
  ) {
    if (
      this.ship.mode === "destroyed" ||
      !this.dock?.to.some((x) => x.a === to.a && x.id === to.id)
    )
      return;
    const n =
      deal && !(spare(this.ship.def, this.hold, what) >= amount - 0.001)
        ? 0
        : this.shift(what, -Math.abs(amount));
    const p = this.parcels ?? NONE_YET;
    if (n > 0) {
      this.parcels = {
        ...p,
        n: p.n + 1,
        out: [
          ...p.out,
          { n: p.n + 1, ...to, what, amount: n, ...(deal ? { deal } : {}) },
        ],
      };
    }
    this.ship.emit({ type: "gave", to, what, amount: n });
  }
  get(x: Parcel) {
    const p = this.parcels ?? NONE_YET;
    if (this.ship.mode === "destroyed" || p.got.some((y) => sameParcel(x, y)))
      return;
    const left = x.amount - this.shift(x.what, x.amount);
    this.parcels = {
      ...p,
      got: [...p.got, { a: x.a, ship: x.ship, n: x.n, left }],
    };
    this.ship.emit({ type: "got", parcel: x, left });
  }
  settled(given: number, waiting: Parcel[]) {
    this.parcels = known(this.parcels, given, waiting);
  }
  private dockSaid = new Spaced();
  /** Nobody flies docked ships: they would pull each other about. */
  holdStill() {
    const p = this.ship.pilot;
    const wants =
      p.pitch || p.yaw || p.roll || p.throttle || p.tx || p.ty || p.tz;
    if (this.dockSaid.due(!!wants, this.ship.t, 8, 300)) {
      this.ship.say("Docked with another agency's ship: undock to fly");
    }
    this.ship.input = {
      ...this.ship.input,
      pitch: 0,
      yaw: 0,
      roll: 0,
      throttle: 0,
      hold: null,
      sas: "off",
      tx: 0,
      ty: 0,
      tz: 0,
    };
  }
  /** On along the shared orbit. Other ships that come too near are held off, and don't move it. */
  coastDocked(dt: number) {
    const t0 = this.ship.t;
    const body = this.ship.body;
    this.ship.engines.updateHold(dt);
    this.ship.reentry.rest(dt);
    this.ship.rcs.rcsFire = [0, 0, 0, 0, 0, 0];
    if (!this.ship.railsAdvance(dt)) {
      this.dock = null;
      this.ship.mode = "flight";
      this.ship.input = { ...this.ship.pilot };
      this.ship.emit({ type: "undock" });
      this.ship.say(
        "Down to the edge of the air: the docking latches have let go",
      );
      return;
    }
    if (!this.ship.meeting.engaged || this.ship.body !== body) return;
    const { t: t1, r, v } = this.ship;
    for (let left = t1 - t0; left > 1e-9;) {
      this.ship.t = t1 - left;
      ({ r: this.ship.r, v: this.ship.v } = propagate(r, v, -left, body.mu));
      const mp = this.ship.massProps();
      const me = () => this.ship.meeting.me(mp, this.ship.rigid(mp), true);
      const h = this.ship.crowd.limit(
        left / Math.max(1, Math.ceil(left / GROUND_STEP - 1e-6)),
        me(),
        body.id,
        this.ship.t,
      );
      this.ship.crowd.step(
        h,
        body,
        this.ship.t,
        me(),
        null,
        this.ship.meeting.struck,
      );
      left -= h;
    }
    this.ship.t = t1;
    this.ship.r = r;
    this.ship.v = v;
  }

  /** The ships round this one go on, while it stays where it is. */
  others(dt: number) {
    const t1 = this.ship.t;
    this.ship.t -= dt;
    for (let left = dt; left > 1e-9;) {
      const mp = this.ship.massProps();
      const h0 = left / Math.max(1, Math.ceil(left / GROUND_STEP - 1e-6));
      this.ship.syncLanded();
      const h = this.ship.crowd.limit(
        h0,
        this.ship.meeting.me(mp, this.ship.rigid(mp), true),
        this.ship.body.id,
        this.ship.t,
      );
      this.ship.crowd.step(
        h,
        this.ship.body,
        this.ship.t,
        this.ship.meeting.me(mp, this.ship.rigid(mp), true),
        null,
        this.ship.meeting.struck,
      );
      left -= h;
      this.ship.t += h;
    }
    this.ship.t = t1;
    this.ship.syncLanded();
  }
}
