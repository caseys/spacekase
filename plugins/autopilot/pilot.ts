import type {
  CommandAnswer,
  CommandArgs,
  FlightState,
  ModCtx,
} from "../../src/plugins/api";
import { GaveUp, Taken } from "./ascent";

/** The longest one wait_until may be, s. */
const STEP = 15;
/** Further off than this, s, the next burn is warped to. */
const FAR = 40;

/**
 * Flies with the game's commands, as a player or an AI agent would: an order, a look at how the ship is, a wait. What the
 * modes in orbit share; the climb to orbit has its own (ascent.ts).
 */
export class Pilot {
  s!: FlightState;
  private auto = false;
  constructor(
    readonly ctx: ModCtx,
    readonly signal: AbortSignal,
    /** What it is doing now, for the tab. */
    readonly tell: (what: string) => void,
  ) {}
  private hear(a: CommandAnswer) {
    if (this.signal.aborted || !a.state || a.state.situation === "destroyed")
      throw new Taken();
    this.s = a.state;
    return a;
  }
  async look() {
    this.hear(await this.ctx.commands.run("flight_state"));
    return this.s;
  }
  async order(name: string, args?: CommandArgs) {
    const a = this.hear(
      await this.ctx.commands.run(name, args, { signal: this.signal }),
    );
    if (!a.ok) throw new GaveUp(a.say);
    return a.say;
  }
  /** Until one of these, or so many seconds (in steps, as one wait is at most 15 s). True: one of them came. */
  async wait(until: string[], seconds: number) {
    for (let left = seconds; left > 0; left -= STEP) {
      const a = this.hear(
        await this.ctx.commands.run(
          "wait_until",
          { until, seconds: Math.min(STEP, left) },
          { signal: this.signal },
        ),
      );
      if (a.ok) return true;
      if (!/^(Not yet|Stopped waiting)/.test(a.say)) throw new GaveUp(a.say);
    }
    return false;
  }
  /** A moment, s (real time), then a fresh look. */
  async pause(seconds: number) {
    await new Promise((r) => setTimeout(r, seconds * 1000));
    if (this.signal.aborted) throw new Taken();
    return this.look();
  }
  /** Clears what was planned, so that what the mode plans is all there is. */
  async clear() {
    await this.look();
    while (this.s.burns > 0) await this.order("delete_burn");
  }
  /** Flies every burn planned, warping to each, and fires the next stage if one runs dry on the way. */
  async flyBurns() {
    await this.order("auto_burn", { on: true });
    this.auto = true;
    const total = this.s.burns;
    while (this.s.burns > 0) {
      const n = total - this.s.burns + 1;
      const name = total > 1 ? `burn ${n} of ${total}` : "the burn";
      const left = this.s.to_burn;
      if (left !== null && left > FAR) {
        this.tell(`Waiting for ${name}`);
        await this.order("warp_to", { what: "burn" });
        await this.wait(["warp > 1"], 2);
        await this.wait(["warp <= 1"], 3600);
        continue;
      }
      this.tell(
        left !== null && left > 0 ? `Turning for ${name}` : `Flying ${name}`,
      );
      if (await this.wait(["burnDone"], 2)) continue;
      // Burning, with nothing coming out: the stage is spent.
      if (
        this.s.to_burn === null &&
        this.s.throttle > 0 &&
        this.s.thrust_to_weight < 0.001
      ) {
        if (this.s.delta_v < 1 || this.s.stage >= this.s.stages)
          throw new GaveUp("Out of fuel");
        await this.order("stage");
      }
    }
    await this.letGo();
  }
  async letGo() {
    if (!this.auto) return;
    this.auto = false;
    await this.ctx.commands.run("auto_burn", { on: false });
  }
}
