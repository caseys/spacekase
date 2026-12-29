import type { Parts } from "../../src/gate/surface";
import type { FlightState } from "../../src/plugins/api";

/** Why the autopilot gave up, to tell the player. */
export class GaveUp extends Error {}
/** The player has the ship, or another flight has begun: nothing to tell. */
export class Taken extends Error {}

/** The longest one waitUntil may be, s. */
const STEP = 15;
/** Further off than this, s, the next burn is warped to. */
const FAR = 40;
/** How long after an order the ship is looked at, s: the sim has had it by then. */
export const SETTLE = 0.35;

export const sleep = (seconds: number) =>
  new Promise<void>((r) => setTimeout(r, seconds * 1000));
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Flies with the game's orders (ctx), as a player or an AI agent would: an order, a look at how the ship is, a wait. What the
 * climb to orbit (ascent.ts) and the modes in orbit share.
 */
export class Pilot {
  s!: FlightState;
  private auto = false;
  constructor(
    readonly ctx: Parts,
    readonly signal: AbortSignal,
    /** What it is doing now, for the tab. */
    readonly tell: (what: string) => void,
  ) {}
  /** What is asked, unless the ship is taken back first: then Taken at once, whatever comes of it later. */
  private unless<T>(ask: () => Promise<T>): Promise<T> {
    const { signal } = this;
    if (signal.aborted) return Promise.reject(new Taken());
    return new Promise((done, fail) => {
      const taken = () => fail(new Taken());
      signal.addEventListener("abort", taken);
      void ask()
        .then(done, fail)
        .finally(() => signal.removeEventListener("abort", taken));
    });
  }
  /** What is asked for and answered with; refused: given up, saying why. */
  async ask<T>(ask: () => Promise<T>): Promise<T> {
    try {
      return await this.unless(ask);
    } catch (e) {
      if (e instanceof Taken) throw e;
      throw new GaveUp(why(e));
    }
  }
  async look() {
    const s: FlightState | null = await this.unless(() =>
      this.ctx.ship.flightState(),
    );
    if (!s || s.situation === "destroyed") throw new Taken();
    return (this.s = s);
  }
  /** One order, and a look once the game has had it. */
  async order(ask: () => Promise<unknown>) {
    let no: string | null = null;
    try {
      await this.unless(ask);
      await this.unless(() => sleep(SETTLE));
    } catch (e) {
      if (e instanceof Taken) throw e;
      no = why(e);
    }
    await this.look();
    if (no !== null) throw new GaveUp(no);
  }
  /** Until one of these, or so many seconds (in steps, as one wait is at most 15 s). True: one of them came. */
  async wait(until: string[], seconds: number) {
    for (let left = seconds; left > 0; left -= STEP) {
      let no: string | null = null;
      try {
        await this.unless(() =>
          this.ctx.clock.waitUntil({ until, seconds: Math.min(STEP, left) }),
        );
      } catch (e) {
        if (e instanceof Taken) throw e;
        no = why(e);
      }
      await this.look();
      if (no === null) return true;
      if (!/^(Not yet|Stopped waiting)/.test(no)) throw new GaveUp(no);
    }
    return false;
  }
  /** A moment, s (real time), then a fresh look. */
  async pause(seconds: number) {
    await this.unless(() => sleep(seconds));
    return this.look();
  }
  /** Clears what was planned, so that what the mode plans is all there is. */
  async clear() {
    await this.look();
    while (this.s.burns > 0) await this.order(() => this.ctx.ship.deleteBurn());
  }
  /** Flies every burn planned, warping to each (Auto burn stages by itself on the way). */
  async flyBurns() {
    await this.order(() => this.ctx.ship.autoBurn({ on: true }));
    this.auto = true;
    const total = this.s.burns;
    while (this.s.burns > 0) {
      const n = total - this.s.burns + 1;
      const name = total > 1 ? `burn ${n} of ${total}` : "the burn";
      const left = this.s.to_burn;
      if (left !== null && left > FAR) {
        this.tell(`Waiting for ${name}`);
        await this.order(() => this.ctx.clock.warpTo({ what: "burn" }));
        await this.wait(["warp > 1"], 2);
        await this.wait(["warp <= 1"], 3600);
        continue;
      }
      this.tell(
        left !== null && left > 0 ? `Turning for ${name}` : `Flying ${name}`,
      );
      if (await this.wait(["burnDone"], 2)) continue;
      if (this.s.burns > 0 && !this.s.auto_burn)
        throw new GaveUp("Auto burn stopped");
    }
    await this.letGo();
  }
  async letGo() {
    if (!this.auto) return;
    this.auto = false;
    await this.ctx.ship.autoBurn({ on: false }).catch(() => {});
  }
}
