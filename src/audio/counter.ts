/** A radiation counter's clicks, at random as the real thing: the more there is, the faster. Silent while there is next to none. */
import { audio } from "./engine";

let due = 0;
/** Under this (% a day) the counter says nothing: the reading shows 0. */
const QUIET = 0.095;
/** rate: % a day where somebody is (what the walls let through). Call every frame. */
export function clicks(dt: number, on: boolean, rate: number) {
  if (!on || rate < QUIET || !audio.ready || audio.isPaused) {
    due = 0;
    return;
  }
  const perSecond = Math.min(42, 0.4 + 2.4 * Math.sqrt(Math.max(0, rate)));
  due += dt * perSecond;
  if (Math.random() > 1 - Math.exp(-due)) return;
  due = 0;
  const ctx = audio.ctx!;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  const t = ctx.currentTime + Math.random() * dt;
  o.type = "square";
  o.frequency.setValueAtTime(2300 + Math.random() * 500, t);
  o.frequency.exponentialRampToValueAtTime(700, t + 0.006);
  g.gain.setValueAtTime(0.05, t);
  g.gain.exponentialRampToValueAtTime(0.0005, t + 0.012);
  o.connect(g).connect(audio.input("effects", "hull"));
  o.start(t);
  o.stop(t + 0.015);
  o.onended = () => g.disconnect();
}
