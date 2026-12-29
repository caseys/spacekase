import { attachedAt, orient, type Compiled } from "../vessel/craft";
import { packs, partDef } from "../vessel/catalog";
import type { FlightSave } from "../sim/protocol";
import { REACH_SEAT } from "../sim/eva";
import { Vec3, add, dot, len, scale, sub } from "../sim/vec";

/** m: an arm's length from a hatch, a seat or a rung; and how far apart rungs can be to climb from one ladder to the next. */
const REACH = 1.6;
const GAP = 1.2;
export interface WayIn {
  part: number;
  seat: number;
  open: boolean;
}

const fromLine = (p: Vec3, a: Vec3, up: Vec3, l: number) =>
  len(sub(p, add(a, scale(up, Math.max(0, Math.min(l, dot(sub(p, a), up)))))));

/**
 * A way into a ship that nobody is flying, for someone at `at` (craft space): a hatch or an open seat with room in
 * it, within reach or at the top of a ladder that is.
 */
export function wayIn(c: Compiled, s: FlightSave, at: Vec3): WayIn | null {
  const on = (i: number) =>
    attachedAt(c, c.parts[i].seg, s.stageIdx) && !s.lost.includes(i);
  if (
    c.fairings.some(
      (f) =>
        attachedAt(c, f.seg, s.stageIdx) &&
        Math.hypot(at[0] - f.x, at[2] - f.z) < f.r + REACH &&
        at[1] > f.y0 - REACH,
    )
  ) {
    return null;
  }
  const rungs = c.parts.flatMap((p, i) => {
    const l = partDef(p.def).ladder;
    return l && on(i)
      ? [{ a: add(p.pos, orient(p, l.base)), up: orient(p, l.up), len: l.len }]
      : [];
  });
  let best: WayIn | null = null;
  let bd = REACH;
  c.parts.forEach((p, part) => {
    const def = partDef(p.def);
    const d =
      def.crew ??
      (def.airlock && { hatch: def.airlock.hatch, seats: 0, sit: undefined });
    if (
      !d ||
      !on(part) ||
      (packs(def) && !((s.mods?.[part]?.deploy?.at ?? 0) >= 1))
    )
      return;
    const taken = new Set(
      (s.crew?.aboard ?? []).filter((x) => x.part === part).map((x) => x.seat),
    );
    const seat = def.crew
      ? Array.from({ length: d.seats }, (_, i) => i).find((i) => !taken.has(i))
      : -1; // an airlock has no seat: they float in it
    if (seat === undefined) return;
    const hatch = add(p.pos, orient(p, d.hatch));
    let near = len(sub(at, hatch)) - (d.sit ? REACH_SEAT - REACH : 0);
    // Down from the hatch, ladder by ladder.
    const left = new Set(rungs);
    const ends: Vec3[] = [hatch];
    for (let e = ends.pop(); e; e = ends.pop()) {
      for (const r of left) {
        if (fromLine(e, r.a, r.up, r.len) > GAP) continue;
        left.delete(r);
        ends.push(r.a, add(r.a, scale(r.up, r.len)));
        near = Math.min(near, fromLine(at, r.a, r.up, r.len) + 0.01);
      }
    }
    if (near < bd) {
      bd = near;
      best = { part, seat, open: !!d.sit };
    }
  });
  return best;
}
