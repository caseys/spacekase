/** Whether something waited for has hung: no news of it for so many s, however long the whole takes. */
export class Hung {
  private t = 0;
  private was: unknown;
  constructor(private most: number) {}
  reset() {
    this.t = 0;
  }
  /** news: another value whenever more of it has come. True: it has hung. */
  step(dt: number, news: unknown) {
    this.t = news === this.was ? this.t + dt : 0;
    this.was = news;
    return this.t > this.most;
  }
}
/** s without a piece of ground: a slow computer takes long for one of them. */
export const GROUND_HUNG = 60;

/** How long a flight waits behind the loading screen for its first state (resuming, switching ships): a moment past it. */
export class BootWait {
  private t = -1;
  constructor(
    private done: () => void,
    /** None came in a minute. */
    private failed: () => void,
  ) {}
  /** on: false: no longer waited for. */
  start(on = true) {
    this.t = on ? 0 : -1;
  }
  /** Not yet: its shaders are still being built. */
  hold() {
    if (this.t > 0) this.t = 0;
  }
  /** busy: something else (the pad intro, the base view) owns the loading screen. */
  step(dt: number, busy: unknown, ready: unknown) {
    if (this.t < 0 || busy) return;
    this.t += dt;
    if (this.t <= (ready ? 0.8 : 60)) return;
    this.t = -1;
    if (ready) this.done();
    else this.failed();
  }
}
