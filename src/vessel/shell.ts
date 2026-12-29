import type { Bit, Piece, Side } from "../sim/aero";
import { add, type Vec3 } from "../sim/vec";
import { folds, partDef, stacks } from "./catalog";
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

/** Which parts are out of the wind: in a bay, or under one of these fairings. */
export function enclosed(parts: CPart[], fairings: Compiled["fairings"]) {
  const held = inBays(parts);
  return (i: number) => {
    const [x, y, z] = parts[i].pos;
    return (
      held.has(i) ||
      fairings.some(
        (f) =>
          y >= f.y0 - 0.01 &&
          y < f.y1 + f.nose &&
          Math.hypot(x - f.x, z - f.z) < f.r,
      )
    );
  };
}

/**
 * What the wind meets end on: the hull of a ship as the pieces it narrows and widens in (aero.ts, widens), and what sticks out at
 * its sides. Wings and fins, and what a bay or a fairing holds, are in neither. fairings: those still on it.
 */
export function piecesOf(
  parts: CPart[],
  fairings: Compiled["fairings"],
): { pieces: Piece[]; bits: Bit[] } {
  const at = (x: number, z: number) =>
    `${Math.round(x * 10)},${Math.round(z * 10)}`;
  const out = enclosed(parts, fairings);
  const pieces: Piece[] = [];
  const bits: Bit[] = [];
  for (const [i, p] of parts.entries()) {
    const d = partDef(p.def);
    const way = orient(p, [0, 1, 0])[1];
    const [x, y, z] = p.pos;
    if (d.fin || out(i)) continue;
    const upright = Math.abs(way) >= 0.99;
    if (!upright || !(stacks(d) || d.prop > 0)) {
      bits.push(bitOf(p, upright ? 1 : Math.abs(way)));
      continue;
    }
    const column = at(x, z);
    pieces.push(
      way < 0
        ? { y0: y - d.h, y1: y, r0: d.rTop, r1: d.rBot, column, x, z }
        : {
            y0: y,
            y1: y + d.h,
            r0: d.rBot,
            r1: d.rTop,
            column,
            x,
            z,
            open: !!d.intake,
            domed:
              d.kind === "chute" ||
              d.shape === "dockshield" ||
              d.shape === "claw",
          },
    );
  }
  for (const { x, z, r, y0, y1, nose } of fairings) {
    const column = at(x, z);
    pieces.push(
      { y0, y1, r0: r, r1: r, column, x, z },
      { y0: y1, y1: y1 + nose, r0: r, r1: 0, column, x, z },
    );
  }
  return { pieces, bits };
}
/** A part at the side as the wind sees it end on. up: the cosine of its lean; what leans shows its length too. A folded leg lies flat; a wheel stands out where its hub is. */
export function bitOf(p: CPart, up: number): Bit {
  const d = partDef(p.def);
  const wide = d.kind === "leg" ? 0.15 : Math.max(d.rTop, d.rBot);
  const hub = d.tire && !folds(d) ? d.tire.hub : [0, d.h / 2, 0];
  const [x, y0, z] = add(p.pos, orient(p, [hub[0], hub[1], hub[2]]));
  // (liftAt moves the height its drag turns the ship by; x and z are only about what hides what)
  const y = y0 + (d.liftAt ? orient(p, d.liftAt)[1] : 0);
  const long = (2 * wide * d.h * Math.sqrt(1 - up * up)) / Math.PI;
  return { x, y, z, r: Math.sqrt(wide * wide * up + long) };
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
  if (led && d && d.rBot > 0 && (home || (d.kind === "shield" && slim < 3.5))) {
    const [x, y, z] = d.liftAt ? orient(led, d.liftAt) : [0, 0, 0];
    return {
      long: 0,
      round: [
        0.9 * Math.PI * d.rBot ** 2,
        led.pos[1] + BALL * d.rBot + y,
        led.pos[0] + x,
        led.pos[2] + z,
      ],
    };
  }
  return { long: Math.max(0, Math.min(1, (slim - 1.5) / 2)) };
}
