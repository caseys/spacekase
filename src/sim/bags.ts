/**
 * The bags that turn a capsule upright in the water, packed with its parachute as real ones have them: three balls round its
 * nose that blow up one after the other a few seconds after it came down. They float, and that is all they do: too much weight
 * up there, or a torn parachute, and it stays as it lies.
 */
import { partDef } from "../vessel/catalog";
import type { Compiled } from "../vessel/craft";
import type { Vec3 } from "./vec";

export interface Bag {
  /** The part it is packed in, and the middle of the ball, in the ship's own axes. */
  part: number;
  c: Vec3;
  r: number;
  /** Which of the three. */ n: number;
}
/** s in the water before the first blows up; s between them; s each takes. */
const WAIT = 4;
const APART = 0.7;
const TAKES = 2.2;
/** All of them are full by then, s in the water. */
export const FULL = WAIT + 2 * APART + TAKES;

/** A capsule: people in it, and narrower at the top. */
export const isCapsule = (id: string) => {
  const d = partDef(id);
  return !!d.crew && d.rTop < 0.75 * d.rBot;
};
/** chute: is the parachute in this part there, and whole? */
export function bagsOf(def: Compiled, chute: (part: number) => boolean): Bag[] {
  return def.chutes.flatMap(({ part }) => {
    const on = def.parts[part].on;
    if (on === undefined || !isCapsule(def.parts[on].def) || !chute(part))
      return [];
    const p = def.parts[on];
    const d = partDef(p.def);
    const r = 0.38 * d.rBot;
    const out = d.rTop + 0.75 * r;
    // (The hatch is on the side of -Z: they leave it free.)
    return [0, 1, 2].map((n) => {
      const a = (n * 2 * Math.PI) / 3;
      const c: Vec3 = [
        p.pos[0] + out * Math.sin(a),
        p.pos[1] + d.h + 0.4 * r,
        p.pos[2] + out * Math.cos(a),
      ];
      return { part, c, r, n };
    });
  });
}
/** How full the n-th is, 0 to 1, after s in the water. */
export const blownUp = (n: number, s: number) =>
  Math.min(1, Math.max(0, (s - WAIT - n * APART) / TAKES));
