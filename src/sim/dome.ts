/** The shield over a launch site. It holds off the ship flown as a ship's bubble does (crowd.ts); nothing of it gets hurt. */
import { surfaceVelocity, type Body } from "./bodies";
import { add, len, scale, sub, dot, type Vec3 } from "./vec";
import { atWorld } from "./axis";

/** A ball on the ground at a launch site, round what stands at it. */
export interface Dome {
  id: string;
  body: number;
  /** its middle, planet-fixed, m */ at: Vec3;
  r: number;
}
/** m a shield stands off what it holds off, and m/s it throws off what flies into it. */
export const SKIN = 2;
export const THROW = [1, 3];

/** Other players' domes. */
export class Domes {
  list: Dome[] = [];
  /** Those the ship has been seen outside of: only they throw it off, so that nobody is flung who was inside when one came on. */
  private outside = new Set<string>();
  set(list: Dome[]) {
    // One that went down, or opened, throws nobody who is inside when it is back.
    for (const d of this.list)
      if (!list.some((x) => x.id === d.id)) this.outside.delete(d.id);
    this.list = list;
  }
  forget() {
    this.outside.clear();
  }
  /**
   * The flown ship before a step of h s. v about the planet; returns it, and how many domes threw it off. Not what rests
   * on the ground.
   */
  meet(B: Body, t: number, h: number, com: Vec3, radius: number, v: Vec3) {
    let thrown = 0;
    for (const d of this.list) {
      if (d.body !== B.id) continue;
      const off = sub(com, atWorld(B, t, d.at));
      const far = len(off);
      const n = scale(off, 1 / (far || 1));
      const gap = far - radius - d.r - SKIN;
      if (gap > 0.05) this.outside.add(d.id);
      // Far inside, it got there another way (put there, or gone over to): it stays.
      else if (gap < -20) this.outside.delete(d.id);
      const rel = sub(v, surfaceVelocity(B, com));
      const closing = -dot(rel, n);
      if (!this.outside.has(d.id) || closing <= 0 || gap - closing * h > 0.05)
        continue;
      if (len(rel) < 0.1) continue;
      const out = Math.max(THROW[0], Math.min(THROW[1], 0.3 * closing));
      v = add(v, scale(n, closing + out));
      thrown++;
    }
    return { v, thrown };
  }
}
