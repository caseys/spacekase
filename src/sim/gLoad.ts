/**
 * What hard g does to those aboard, in steps, long before it kills them (difficulty.ts, crewG). First their sight greys out,
 * sooner the harder it is, and it is back seconds after. Left in it, it makes them ill, as a fouled suit does (unwell.ts),
 * and that takes minutes to pass.
 */
import { difficulty } from "./difficulty";

export interface Pressed {
  /** How far their sight has gone, 0..1. Absent: not at all. */ grey?: number;
  /** How ill it has made them, 0..1. Absent: not at all. */ queasy?: number;
}
/** From this share of what they live through on. */
const FROM = 0.5;
/** s until all is grey at the most they live through, and until it is gone again. */
const GOES = 3;
const BACK = 4;
/** Greyer than this for this many s makes somebody as ill as can be; and s until that has passed. */
const DEEP = 0.5;
const SICKENS = 12;
/** Ill enough to show (unwell.ts). */
const ILL = 0.5;
const HEALS = 600;

const put = (c: Pressed, k: keyof Pressed, x: number) => {
  if (x > 0) c[k] = Math.min(1, x);
  else delete c[k];
};
/** h s under g. say: told as their sight begins to go, and as somebody falls ill. */
export function presses(
  who: readonly (Pressed & { name: string })[],
  g: number,
  h: number,
  say: (text: string) => void,
) {
  const most = difficulty().crewG;
  const from = most * FROM;
  const hard = Math.min(1.5, (g - from) / (most - from));
  if (hard > 0 && who.length && !who.some((c) => c.grey))
    say(`${g.toFixed(0)} g: the crew's sight is going`);
  for (const c of who) {
    const grey = c.grey ?? 0;
    if (hard <= 0 && !grey) continue;
    // (each g has its own depth of grey, which they get to and stay at)
    const to = Math.min(1, Math.max(0, 1.5 * hard));
    put(
      c,
      "grey",
      grey < to
        ? Math.min(to, grey + (h * Math.max(0.2, hard)) / GOES)
        : Math.max(to, grey - h / BACK),
    );
    if ((c.grey ?? 0) <= DEEP) continue;
    const was = c.queasy ?? 0;
    put(c, "queasy", was + (h * c.grey!) / SICKENS);
    if (was < ILL && c.queasy! >= ILL) say(`${c.name} is ill from the g`);
  }
}
/** dt s go by, flying or not. felt: g is told of meanwhile (presses); else there is none, and their sight comes back. */
export function wearsOff(who: readonly Pressed[], dt: number, felt: boolean) {
  for (const c of who) {
    if (c.queasy) put(c, "queasy", c.queasy - dt / HEALS);
    if (c.grey && !felt) put(c, "grey", c.grey - dt / BACK);
  }
}
