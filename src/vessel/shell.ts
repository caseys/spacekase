import type { Piece, Side } from "../sim/aero";
import type { Vec3 } from "../sim/vec";
import { partDef, stacks } from "./catalog";
import { orient, unorient, type Compiled, type CPart } from "./craft";

/** Parts that lie in a cargo bay (PartDef.bay), and which one: by their middle, in the bay's own axes. */
export function inBays(parts: CPart[]): Map<number, number> {
  const out = new Map<number, number>();
  parts.forEach((b, at) => {
    const d = partDef(b.def);
    if (!d.bay) return;
    const r = Math.max(d.rTop, d.rBot);
    parts.forEach((p, i) => {
      if (i === at) return;
      const mid = orient(p, [0, partDef(p.def).h / 2, 0]);
      const [x, y, z] = unorient(
        b,
        p.pos.map((v, k) => v + mid[k] - b.pos[k]) as Vec3,
      );
      const within = d.box
        ? Math.abs(x) < d.box[0] && Math.abs(z) < d.box[1]
        : Math.hypot(x, z) < r * 0.98;
      if (y > 0.02 && y < d.h - 0.02 && within) out.set(i, at);
    });
  });
  return out;
}

/** Asks which of these parts lie in a bay that is still on. The bays are looked for once. */
export function bayed(parts: CPart[]) {
  const bays = [...inBays(parts)];
  return (on: (p: CPart) => boolean) =>
    new Set(bays.flatMap(([i, b]) => (on(parts[b]) ? [parts[i]] : [])));
}

/** What the wind meets end on: the hull of a ship as the pieces it narrows and widens in (aero.ts, widens). fairings: those still on it. */
export function piecesOf(
  parts: CPart[],
  fairings: Compiled["fairings"],
): Piece[] {
  const at = (x: number, z: number) =>
    `${Math.round(x * 10)},${Math.round(z * 10)}`;
  const held = inBays(parts);
  const out = parts.flatMap((p, i): Piece[] => {
    const d = partDef(p.def);
    const way = orient(p, [0, 1, 0])[1];
    const [x, y, z] = p.pos;
    if (
      d.fin ||
      held.has(i) ||
      Math.abs(way) < 0.99 ||
      !(stacks(d) || d.prop > 0) ||
      fairings.some(
        (f) =>
          y >= f.y0 - 0.01 &&
          y < f.y1 + f.nose &&
          Math.hypot(x - f.x, z - f.z) < f.r,
      )
    )
      return [];
    const column = at(x, z);
    return [
      way < 0
        ? { y0: y - d.h, y1: y, r0: d.rTop, r1: d.rBot, column }
        : {
            y0: y,
            y1: y + d.h,
            r0: d.rBot,
            r1: d.rTop,
            column,
            open: !!d.intake,
            domed:
              d.kind === "chute" ||
              d.shape === "dockshield" ||
              d.shape === "claw",
          },
    ];
  });
  for (const f of fairings) {
    const column = at(f.x, f.z);
    out.push(
      { y0: f.y0, y1: f.y1, r0: f.r, r1: f.r, column },
      { y0: f.y1, y1: f.y1 + f.nose, r0: f.r, r1: 0, column },
    );
  }
  return out;
}

/** A round shield is a piece of a ball about this many of its radii deep. */
const BALL = 2.4;
/**
 * How a ship meets the air bottom first. led: its lowest part; home: made to come home; slim: how long for its width. A capsule
 * or a short ship on a heat shield comes down shield first by itself: air pushes square to the shield, so through the middle of that ball.
 */
export function leads(
  led: CPart | null,
  home: boolean,
  slim: number,
): Pick<Side, "long" | "round"> {
  const d = led && partDef(led.def);
  if (led && d && d.rBot > 0 && (home || (d.kind === "shield" && slim < 3.5)))
    return {
      long: 0,
      round: [0.9 * Math.PI * d.rBot ** 2, led.pos[1] + BALL * d.rBot],
    };
  return { long: Math.max(0, Math.min(1, (slim - 1.5) / 2)) };
}
