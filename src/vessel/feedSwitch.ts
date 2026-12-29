import { partDef } from "./catalog";
import { cutSeg, isGrip, type Compiled } from "./craft";
import { bothWays, canPass, forget } from "./feed";
import { docks } from "./pointSize";
import { starve } from "./pools";
import { LEGACY_FUEL, tankFuel } from "./propellants";

/** Does fuel stop at this port, built into a ship (CraftPart.valve): its piece is another than what it hangs from, or what is on it. */
const stops = (c: Compiled, i: number) => {
  const p = c.parts[i];
  return (
    partDef(p.def).kind === "dock" &&
    (p.cuts !== undefined ||
      (p.on !== undefined && c.parts[p.on].seg !== p.seg))
  );
};
/** The parts of a stage piece. */
const inPiece = (c: Compiled, seg: number) =>
  c.parts.flatMap((p) => (p.seg === seg ? [partDef(p.def)] : []));
/** The stage piece that part i, which heads one, gives to: what its decoupler hangs on, or the decoupler's own where that stays. */
const above = (c: Compiled, i: number) => {
  const p = c.parts[i];
  return p.cuts !== undefined ? p.seg : c.parts[p.on!].seg;
};
/** Does this part head a stage piece that can let fuel through: a decoupler, or a port, docked to another ship's or built into this one. */
export const heads = (c: Compiled, i: number) => {
  const p = c.parts[i];
  const d = partDef(p.def);
  return (
    (p.on !== undefined || p.cuts !== undefined) &&
    (d.kind === "decoupler" ||
      d.kind === "radial" ||
      (!!p.docked && docks(d)) ||
      stops(c, i)) &&
    typeof d.feed !== "boolean" && // (fixed open or shut by its part: no switch)
    d.release !== "both" && // (two pieces go: only a recompile sets both)
    !isGrip(p.via?.[1]) && // no fuel through a grabber
    canPass(inPiece(c, cutSeg(c, i)), inPiece(c, above(c, i))) &&
    // (a tank that names no fuel takes its piece's from the engine it feeds when compiled: only a recompile can say which)
    !(
      c.told &&
      c.parts.some(
        (q) =>
          q.seg === cutSeg(c, i) &&
          partDef(q.def).prop > 0 &&
          tankFuel(partDef(q.def)) === LEGACY_FUEL,
      )
    )
  );
};
/**
 * Switches CraftPart.feeds of part i on a ship that is already compiled (the same routes compile() makes), for a
 * flight that goes on. False: the part heads no piece that fuel can come out of, so nothing changed.
 */
export function setFeeds(c: Compiled, i: number, on: boolean): boolean {
  if (!heads(c, i)) return false;
  const me = c.parts[i];
  const seg = cutSeg(c, i);
  const up = above(c, i);
  const s = c.segments[seg];
  const side =
    partDef(me.def).kind === "radial" ||
    (partDef(me.def).kind === "decoupler" && s.push !== undefined);
  if (on) {
    s.feeds = up;
    if (bothWays(side, inPiece(c, up))) s.both = true;
    else delete s.both;
  } else {
    delete s.feeds;
    delete s.both;
  }
  forget(c);
  starve(c, c.parts, c.engines, () => !!c.told);
  return true;
}
