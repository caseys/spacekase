import { live, snap } from "./ctx";
import { online } from "./online";
import type { EvaSnap, FlightSave } from "../sim/protocol";
import { len, qRotate, sub } from "../sim/vec";
import { baseOf } from "../vessel/dock";
import { wayIn, type WayIn } from "../world/boarding";
import type { Idle } from "../world/live";

/** A seat within reach on a ship nobody is flying, looked for a few times a second. */
let other: {
  at: number;
  id: string | null;
  i: Idle | null;
  way: WayIn | null;
  /** Another player's ship, to be asked for room in (src/online/climbIn.ts). */
  theirs?: { key: string; name: string } | null;
} = {
  at: 0,
  id: null,
  i: null,
  way: null,
};
export function otherSeat(o: EvaSnap) {
  const now = performance.now();
  if (o.id === other.id && now < other.at + 250) return other;
  other = { at: now, id: o.id, i: null, way: null };
  if (o.mode === "tumble") return other;
  // (From a ship shown here from elsewhere only back into one's own, if one walked over from it.)
  const home = live.active?.guest ? online?.homeAgain() : undefined;
  for (const i of live.idle.values()) {
    if (
      !i.craft ||
      i.v.state.body !== o.body ||
      live.falling(i, snap!.t) ||
      (home !== undefined && i.v.id !== home)
    )
      continue;
    const p = live.pose(i, snap!.t);
    const d = sub(o.r, p.r);
    if (p.body !== o.body || len(d) > 80 || len(sub(o.v, p.v)) > 5) continue;
    const [x, y, z] = qRotate([-p.q[0], -p.q[1], -p.q[2], p.q[3]], d);
    const way = wayIn(i.craft, without(i.v.state, o.id), [
      x,
      y + baseOf(i.craft, i.v.state),
      z,
    ]);
    if (way) {
      other.i = i;
      other.way = way;
      break;
    }
  }
  if (!other.i && !live.active?.guest) other.theirs = online?.theirSeat(o);
  return other;
}
/** As if they weren't in it: one's own seat, kept while one rides along with somebody else (src/online/climbIn.ts). */
function without(s: FlightSave, id: string): FlightSave {
  const crew = s.crew;
  return crew?.aboard.some((c) => c.id === id)
    ? {
        ...s,
        crew: { ...crew, aboard: crew.aboard.filter((c) => c.id !== id) },
      }
    : s;
}
