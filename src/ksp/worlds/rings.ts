import { val, kids } from "../cfg.ts";
import { hex, packColor } from "./color.ts";
import { block, first, type Planet } from "./planet.ts";

/** A ring as a pack says it. map: the strip's picture, as the pack names it. */
export interface PackRing {
  inner: number;
  outer: number;
  tilt: number;
  color?: string;
  opacity?: number;
  map?: string;
}

/**
 * Radii are in thousandths of the world's radius: a ring hangs on the scaled model of its world, a sphere 1,000 units across
 * from its middle, and the ring's size is in those units (OPM's Sarnus: 1250 to 2250 of a world 5,300 km in radius, which is
 * where Saturn's rings are, 1.24 to 2.27 radii).
 */
const PER_RADIUS = 1000;
const sig = (x: number) => Number(x.toPrecision(5));

/**
 * Its rings: where each starts and ends (in thousandths of its radius, see PER_RADIUS), how far its plane leans from the
 * equator (`angle`), its picture and its color. Not read: `lockRotation`, `unlit` and the shader settings: ours are always
 * lit by the star and shadowed by the world, and are the same all round. reach: the farthest a ring may end, m.
 */
export function ringsOf(p: Planet, radius: number, reach = Infinity) {
  const out: PackRing[] = [];
  const notes: string[] = [];
  const all = kids(block(p.node, "Rings"), "Ring");
  for (const r of all.slice(0, 4)) {
    const a = first(r, "innerRadius");
    const b = first(r, "outerRadius");
    if (a === undefined || b === undefined) continue;
    const scale = radius / PER_RADIUS;
    const inner = Math.max(a * scale, radius * 1.03);
    // (A ring has to end well inside the world's own reach, or the game would refuse the world.)
    const outer = Math.min(b * scale, reach);
    if (!(outer > inner)) continue;
    const angle = first(r, "angle") ?? 0;
    const tint = val(r, "color") ? packColor(val(r, "color")!) : undefined;
    const map = val(r, "texture")?.trim();
    out.push({
      inner: sig(inner / 1000),
      outer: sig(outer / 1000),
      tilt: sig(((angle % 180) + 180) % 180),
      ...(tint && { color: hex(tint) }),
      ...(tint && tint[3] < 1 && { opacity: Math.max(0.05, sig(tint[3])) }),
      ...(map && { map }),
    });
  }
  if (all.length > out.length)
    notes.push(
      all.length > 4
        ? "Only four of its rings are taken"
        : "A ring that said nothing of where it lies was left out",
    );
  return { rings: out, notes };
}
