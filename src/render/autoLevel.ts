import type { Preset } from "../quality";

/** The Auto button: draw the view there is at a few levels, a few times each, and find the finest that keeps up. */
export interface Trial {
  /** Draw with a level. */
  use(level: Preset): void;
  /** One frame of the view, without waiting for the screen. */
  draw(): void;
  /** When all that was asked of the graphics card is done. */
  done(): Promise<unknown>;
  /** The player has left the menu: stop. */
  left(): boolean;
}
/** ms of a frame's drawing that still fits in 1/60 s where the view is 1.7 times as heavy (in orbit, against the pad). */
const BUDGET = 9;
const SAMPLES = 3;
const FRAMES = 15;

/** ms a frame at this level; unsteady: the samples don't agree, as when something else is using the computer. */
async function time(t: Trial, level: Preset) {
  t.use(level);
  const ms: number[] = [];
  // (The first is thrown away: the level's shaders are made in it.)
  for (let s = -1; s < SAMPLES; s++) {
    const from = performance.now();
    for (let i = 0; i < FRAMES; i++) t.draw();
    await t.done();
    if (s >= 0) ms.push((performance.now() - from) / FRAMES);
    if (t.left()) return "left";
  }
  ms.sort((a, b) => a - b);
  const mid = ms[SAMPLES >> 1];
  return ms[SAMPLES - 1] - ms[0] > Math.max(2, mid * 0.35) ? "unsteady" : mid;
}

export async function findLevel(
  t: Trial,
): Promise<Preset | "unsteady" | "left"> {
  const medium = await time(t, "medium");
  if (typeof medium === "string") return medium;
  if (medium > BUDGET) {
    const low = await time(t, "low");
    return typeof low === "string" ? low : "low";
  }
  let best: Preset = "medium";
  for (const finer of ["high", "ultra"] as const) {
    const ms = await time(t, finer);
    if (typeof ms === "string") return ms;
    if (ms > BUDGET) break;
    best = finer;
  }
  return best;
}
