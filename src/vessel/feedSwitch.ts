import { partDef } from "./catalog";
import { isGrip, type Compiled } from "./craft";
import { forget } from "./feed";
import { docks } from "./pointSize";
import { starve } from "./pools";
import { LEGACY_FUEL, tankFuel } from "./propellants";

/** Does this part head a stage piece that can let fuel through: a decoupler, or a port docked to another ship's. */
export const heads = (c: Compiled, i: number) => {
  const p = c.parts[i];
  const d = partDef(p.def);
  return (
    p.on !== undefined &&
    (d.kind === "decoupler" ||
      d.kind === "radial" ||
      (!!p.docked && docks(d))) &&
    !isGrip(p.via?.[1]) && // no fuel through a grabber
    // (a tank that names no fuel takes its piece's from the engine it feeds when compiled: only a recompile can say which)
    !(
      c.told &&
      c.parts.some(
        (q) =>
          q.seg === p.seg &&
          partDef(q.def).prop > 0 &&
          tankFuel(partDef(q.def)) === LEGACY_FUEL,
      )
    )
  );
};
/**
 * Switches CraftPart.feeds of part i on a ship that is already compiled (the same routes compile() makes: vessel/pools.ts), for a
 * flight that goes on. False: the part heads no piece, or its piece holds a solid motor, so nothing changed.
 */
export function setFeeds(c: Compiled, i: number, on: boolean): boolean {
  if (!heads(c, i)) return false;
  const me = c.parts[i];
  const up = c.parts[me.on!].seg;
  const solid = (seg: number) =>
    c.engines.some(
      (e) => e.seg === seg && partDef(c.parts[e.part].def).kind === "solid",
    );
  if (on && solid(me.seg)) return false;
  const s = c.segments[me.seg];
  const side =
    partDef(me.def).kind === "radial" ||
    (partDef(me.def).kind === "decoupler" && s.push !== undefined);
  const both = !side && !solid(up);
  if (on) {
    s.feeds = up;
    if (!side) s.both = true;
    else delete s.both;
  } else {
    delete s.feeds;
    delete s.both;
  }
  c.pools.forEach((q) => {
    if (q.seg !== me.seg || q.ship) return;
    delete q.feeds;
    delete q.both;
    const to = on
      ? c.pools.findIndex((r) => r.seg === up && !r.ship && r.fuel === q.fuel)
      : -1;
    if (to < 0) return;
    q.feeds = to;
    if (both) q.both = true;
  });
  forget(c);
  starve(c, c.parts, c.engines, () => !!c.told);
  return true;
}
