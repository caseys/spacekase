/** How long a flight waits behind the loading screen for its first state (resuming, switching ships): a moment past it, or 20 s at most. */
export class BootWait {
  private t = -1;
  constructor(private done: () => void) {}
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
    if (this.t > (ready ? 0.8 : 20)) {
      this.t = -1;
      this.done();
    }
  }
}
