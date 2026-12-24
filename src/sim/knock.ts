import { partDef, stacks } from "../vessel/catalog";
import { isFlimsy } from "../vessel/breaking";
import { attachedAt, type Compiled } from "../vessel/craft";
import { takes } from "./difficulty";
import { DENTS, SAFE_SPEED, SAFE_SPEED_LEGS, SAFE_SPEED_TOUGH } from "./limits";

/** What a blow does to the part it lands on: the ground's rules (flight.ts, press), used between ships too. */
export const BREAKS = 2.5; // times the safe speed: up to here, what hits comes off if it can

/** What can come off without taking the rest along: what sits on the side, and an engine, nose cone or the like at either end. */
export function comesOff(
  def: Compiled,
  i: number,
  fitted: (i: number) => boolean,
) {
  const p = def.parts[i];
  const d = partDef(p.def);
  if (!stacks(d)) return true;
  if (
    def.parts.some(
      (x, k) =>
        x.on === i &&
        fitted(k) &&
        (!stacks(partDef(x.def)) ||
          Math.hypot(x.pos[0] - p.pos[0], x.pos[2] - p.pos[2]) > 0.1),
    )
  ) {
    return false; // something is fixed to its side, or to a point off its middle
  }
  if (d.crew || d.prop > 0 || d.kind === "pod" || d.kind === "solid")
    return false;
  const line = def.parts.filter(
    (x, k) =>
      k !== i &&
      fitted(k) &&
      stacks(partDef(x.def)) &&
      Math.hypot(x.pos[0] - p.pos[0], x.pos[2] - p.pos[2]) < 0.1,
  );
  return (
    line.length > 0 &&
    (line.every((x) => x.pos[1] > p.pos[1]) ||
      line.every((x) => x.pos[1] < p.pos[1]))
  );
}

/** The parts that hang on part i, and it. */
function under(def: Compiled, i: number) {
  const s = new Set([i]);
  for (let n = -1; n !== s.size;) {
    n = s.size;
    def.parts.forEach((p, k) => {
      if (p.on !== undefined && s.has(p.on)) s.add(k);
    });
  }
  return s;
}
/**
 * What comes away with part i: what hangs on it, but for what is also joined to the rest of the ship (joins.ts), and all
 * that holds on to that. Without joins, all that hangs on it.
 */
export function hanging(def: Compiled, i: number) {
  const s = under(def, i);
  if (!def.ties?.length) return s;
  const ties = def.ties.filter(([a, b]) => a !== i && b !== i);
  const held = new Set<number>();
  for (const [a, b] of ties)
    if (s.has(a) !== s.has(b)) held.add(s.has(a) ? a : b);
  for (let n = -1; n !== held.size;) {
    n = held.size;
    def.parts.forEach((p, k) => {
      if (k === i || !s.has(k) || p.on === undefined || p.on === i) return;
      if (held.has(p.on)) held.add(k);
      else if (held.has(k)) held.add(p.on);
    });
    for (const [a, b] of ties)
      if (s.has(a) && s.has(b) && held.has(a) !== held.has(b))
        held.add(held.has(a) ? b : a);
  }
  for (const k of held) s.delete(k);
  return s;
}
/** Something past part i is joined to what isn't: the ship can't come apart there. */
const heldOn = (def: Compiled, i: number) => {
  if (!def.ties?.length) return false;
  const s = under(def, i);
  return def.ties.some(([a, b]) => s.has(a) !== s.has(b));
};
/** Where a ship struck on part i would break in two: the part that comes away with all that hangs on it (-1: there is no joint there). */
export function joint(
  def: Compiled,
  i: number,
  fitted: (i: number) => boolean,
): number {
  const axial = (k: number) =>
    fitted(k) &&
    stacks(partDef(def.parts[k].def)) &&
    Math.hypot(def.parts[k].pos[0], def.parts[k].pos[2]) < 0.1;
  const ok = (k: number) => {
    const on = def.parts[k].on;
    return (
      on !== undefined && on >= 0 && axial(k) && axial(on) && !heldOn(def, k)
    );
  };
  return i < 0
    ? -1
    : ok(i)
      ? i
      : def.parts.findIndex((p, k) => p.on === i && ok(k));
}

export type Blow = "bump" | "snap" | "off" | "dent" | "split" | "destroy";
/**
 * One ship running into another at `speed`, m/s: already weighed by the two masses (speed·√(mu/m), see crowd.ts), so it
 * stands for the energy the struck one takes. part: what was hit (-1: a cover). gear: its legs are down.
 */
export function blow(
  def: Compiled,
  stage: number,
  part: number,
  speed: number,
  gear: boolean,
  fitted: (i: number) => boolean,
): { what: Blow; safe: number } {
  const d = part >= 0 ? partDef(def.parts[part].def) : null;
  const leg = gear && d?.kind === "leg";
  const safe = takes(
    leg ? SAFE_SPEED_LEGS : def.tough[stage] ? SAFE_SPEED_TOUGH : SAFE_SPEED,
  );
  const over = speed / safe;
  const wing = !!d?.fin;
  // Panels, dishes and the like take much less than the hull.
  if (d && isFlimsy(d) && speed > takes(1.5) && over <= BREAKS)
    return { what: "snap", safe };
  // An engine is crushed by less than tears it off.
  if (d?.kind === "engine" && speed > safe * 0.8 && over <= DENTS)
    return { what: "snap", safe };
  if (speed <= safe) return { what: "bump", safe };
  if (
    (over <= BREAKS || wing) &&
    part >= 0 &&
    (leg || over > DENTS || wing) &&
    comesOff(def, part, fitted)
  ) {
    return { what: "off", safe };
  }
  if (over <= DENTS) return { what: "dent", safe };
  // Too hard to dent, not hard enough to smash: it parts at the joint there.
  return {
    what: over <= BREAKS && joint(def, part, fitted) >= 0 ? "split" : "destroy",
    safe,
  };
}
export const stillOn =
  (def: Compiled, stage: number, lost: ReadonlySet<number> | number[]) =>
  (i: number) =>
    attachedAt(def, def.parts[i].seg, stage) &&
    !(Array.isArray(lost) ? lost.includes(i) : lost.has(i));
