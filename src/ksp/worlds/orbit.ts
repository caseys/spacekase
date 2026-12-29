import { AU_M } from "../../sim/bodies.ts";
import { nums, val } from "../cfg.ts";
import { hex, packColor } from "./color.ts";
import { block, first, Refused, type Planet } from "./planet.ts";

const DEG = 180 / Math.PI;
const turn = (d: number) => ((d % 360) + 360) % 360;
const round = (x: number, k = 1e4) => Math.round(x * k) / k;

/** The color of its line in the map, if the Orbit says one. */
function lineOf(o: ReturnType<typeof block>) {
  const raw = val(o, "color");
  const c = raw ? packColor(raw) : undefined;
  return c && c.length >= 3 && nums(raw).every(Number.isFinite)
    ? hex(c)
    : undefined;
}
/** Its reach, km, if its Properties say how far it is: KSP's sphereOfInfluence is in m. */
export function reachOf(p: Planet) {
  const r = first(block(p.node, "Properties"), "sphereOfInfluence");
  return r && r > 0 ? Number((r / 1000).toPrecision(6)) : undefined;
}

/** Where the pack puts it, in our units. star: it goes round a star, so its size is in AU of ours, else in km. */
export function orbitOf(p: Planet, star: boolean, parentMu?: number) {
  const o = block(p.node, "Orbit");
  const a = first(o, "semiMajorAxis");
  if (!o || !a || !(a > 0)) throw new Refused("It has no orbit");
  const e = first(o, "eccentricity") ?? 0;
  if (!(e >= 0 && e < 0.9))
    throw new Refused(
      "Its orbit is stretched 0.9 or more, which the game doesn't take",
    );
  let lean = first(o, "inclination") ?? 0;
  let node = first(o, "longitudeOfAscendingNode") ?? 0;
  let low = first(o, "argumentOfPeriapsis") ?? 0;
  // A negative lean is the same path turned half a way round the node line: the node and the low point both move 180 degrees.
  if (lean < 0) {
    lean = -lean;
    node += 180;
    low += 180;
  }
  const size = star ? a / AU_M : a / 1000;
  // Where it is at the start: the pack says where it was at its epoch, and the path moves on from there as in the game.
  let start =
    first(o, "meanAnomalyAtEpochD") ??
    (first(o, "meanAnomalyAtEpoch") ?? 0) * DEG;
  const epoch = first(o, "epoch") ?? 0;
  if (parentMu && epoch) start -= Math.sqrt(parentMu / a ** 3) * epoch * DEG;
  return {
    // Round one of ours it may be shrunk to fit its reach (worldFile.ts).
    fit: true,
    ...(lineOf(o) && { color: lineOf(o) }),
    ...(reachOf(p) && { reach: reachOf(p) }),
    size: Number(size.toPrecision(7)),
    ...(e && { stretch: round(e, 1e5) }),
    ...(lean && { lean: round(lean % 180, 1e3) }),
    ...(node && { node: round(turn(node), 1e3) }),
    ...(low && { low: round(turn(low), 1e3) }),
    ...(start && { start: round(turn(start), 1e3) }),
  };
}
