import { at as curveAt } from "../vessel/curve";
import type { EngineSound } from "../vessel/sound";
import { audio, type Loop } from "./engine";

/** The sound an engine brings itself (vessel/sound.ts), one engine's at a time: the biggest that burns. */
export class EngineVoice {
  private sound: EngineSound | undefined;
  private loops: Loop[] = [];
  /** Loads these, so that they are there as it lights. */
  private asked = new Set<EngineSound>();
  ready(s: EngineSound) {
    if (this.asked.has(s)) return;
    this.asked.add(s);
    for (const id of [...s.run.map((r) => r.file), s.on, s.off, s.out])
      if (id) void audio.preload(id);
  }
  /** s: what the biggest that burns brings. Says whether it is heard. */
  update(
    burns: boolean,
    s: EngineSound | undefined,
    throttle: number,
  ): boolean {
    if (s) this.ready(s);
    const here = s?.run.every((r) => audio.buffer(r.file)) ? s : undefined;
    if (here !== this.sound) {
      for (const l of this.loops) l.end(0.3);
      this.loops = (here?.run ?? []).map((r) => {
        const l = audio.loop(r.file, "engines", "ext", 0.25);
        l.start(0.05, 0);
        return l;
      });
      this.sound = here;
    }
    if (burns) this.last = here;
    here?.run.forEach((r, i) => {
      this.loops[i].set(r.loud ? Math.min(2, curveAt(r.loud, throttle)) : 1);
      const pitch = r.pitch ? curveAt(r.pitch, throttle) : 1;
      this.loops[i].setRate(Math.max(0.2, Math.min(4, pitch)));
    });
    return !!here;
  }
  /** Nothing burns any more, and nothing of it is heard. */
  quiet() {
    this.update(false, undefined, 0);
    this.last = undefined;
  }
  private last: EngineSound | undefined;
  /** What is heard as it lights or stops, if it has that. dry: for want of propellant. */
  turn(on: boolean, dry: boolean): string | undefined {
    const s = on ? this.sound : this.last;
    if (!on) this.last = undefined;
    const id = on ? s?.on : ((dry ? s?.out : undefined) ?? s?.off);
    return id && audio.buffer(id) ? id : undefined;
  }
}
