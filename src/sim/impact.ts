import { partDef, stacks } from "../vessel/catalog";
import type { Compiled } from "../vessel/craft";
import { BREAKS, blow, comesOff, hanging, joint, type Blow } from "./knock";
import { massItems } from "./massItems";
import type { FlightSave } from "./protocol";

/**
 * What a hard blow makes of a ship's part or a loose piece (collide-everything-plan.md, sections 2 and 3). Pure
 * functions, so the chain of section 3 can be added here beside them.
 */

/** A blow on one side of a contact, whoever struck: another ship, a loose piece, a fixed wall or a blast. */
export interface Hit {
  /** The part of the struck one (-1: a cover). */
  part: number;
  /** m/s closing at the contact (0: the struck one is immovable and takes nothing). */
  u: number;
  /** The effective mass at the contact, kg (a blast: the struck one's own). */
  mu: number;
  /** The struck one's whole mass, kg. */
  m: number;
  /** m/s weighed by the two masses, u·√(mu/m), never above u: what `blow()` takes. */
  speed: number;
}
/** What the solver hands the flown ship (Meeting.struck). name: what ran into it. False: that was the end of it. */
export type Struck = (hit: Hit, name: string) => boolean;
/** The struck ship, as far as a blow cares. */
export interface Target {
  def: Compiled;
  stage: number;
  /** Its legs are down. */
  gear: boolean;
  fitted: (i: number) => boolean;
  /** What is in its tanks, by pool. */
  prop: FlightSave["prop"];
}
/** One thing a blow does: to this part, as of this speed against the safe one. */
export interface Verdict {
  what: Blow;
  part: number;
  speed: number;
  safe: number;
  /** Off, and so hard that nothing whole is left of it: chaff, not a piece. */
  shatter?: true;
}

/** A hit of u m/s through mu kg on part of a body of m kg (invM 0: it cannot be moved, and takes nothing). */
export function hitOn(
  part: number,
  u: number,
  mu: number,
  b: { m: number; invM: number },
): Hit {
  const speed = b.invM ? u * Math.sqrt(Math.min(1, mu * b.invM)) : 0;
  return { part, u: b.invM ? u : 0, mu, m: b.m, speed };
}

/**
 * The share of a blow's energy, past what breaking the part off took, that goes on into what it is fixed to. On the
 * side (a wing, a panel) the joint gives and little gets through; an end part on the axis is pushed into the stack and
 * passes more. Each brace on it carries some round the joint, up to the most a joint of that kind can.
 */
const SHARE_SIDE = 0.3;
const SHARE_END = 0.6;
const SHARE_BRACE = 0.1;
const SHARE_MOST = 0.8;
/** Joints a blow is followed through before what is left goes to the airframe: a wing tip, the wing inboard of it. */
const JOINTS = 2;

/** Part i and what would leave with it, or null: it is the airframe (it cannot come off, or somebody is in that). */
function leaving(ship: Target, i: number) {
  const { def, fitted } = ship;
  if (i < 0 || def.parts[i].on === undefined || !comesOff(def, i, fitted))
    return null;
  const parts = [...hanging(def, i)].filter(fitted);
  const held = parts.some((k) => {
    const d = partDef(def.parts[k].def);
    return !!d.crew || d.kind === "pod";
  });
  return held ? null : parts;
}

function shareOf({ def, fitted }: Target, i: number) {
  const p = def.parts[i];
  const side = !stacks(partDef(p.def)) || Math.hypot(p.pos[0], p.pos[2]) > 0.1;
  const braces = def.parts.filter(
    (x, k) =>
      fitted(k) &&
      partDef(x.def).brace &&
      (x.on === i ||
        def.ties?.some(
          ([a, b]) => (a === i && b === k) || (a === k && b === i),
        )),
  ).length;
  return Math.min(
    SHARE_MOST,
    (side ? SHARE_SIDE : SHARE_END) + braces * SHARE_BRACE,
  );
}

/**
 * The one judge of blows on ships, flown (Meeting.struck) or not (Crowd.damage): what to do, in the order to do it. A
 * blow lands on the part that was hit, weighed by that part's mass; only what its joint passes on is weighed by the
 * whole ship (section 2). A blow on the airframe itself is `blow()` on the whole ship, one verdict.
 */
export function judge(ship: Target, hit: Hit): Verdict[] {
  const { def, stage, gear } = ship;
  let gone = new Set<number>();
  const there = (i: number) => ship.fitted(i) && !gone.has(i);
  const out: Verdict[] = [];
  let at = hit.part;
  // J: the blow's energy, then what is left of it past each joint.
  let E = 0.5 * Math.min(hit.mu, hit.m) * hit.u ** 2;
  for (let n = 0; n < JOINTS; n++) {
    const now = { ...ship, fitted: there };
    const parts = leaving(now, at);
    if (!parts) break;
    const m = Math.max(
      1,
      massItems(def, (i) => parts.includes(i), {
        prop: ship.prop,
        stores: {},
        bins: {},
        mono: 0,
      }).reduce((sum, x) => sum + x.m, 0),
    );
    const speed = Math.min(hit.u, Math.sqrt((2 * E) / Math.min(m, hit.m)));
    const r = blow(def, stage, at, speed, gear, there);
    // Past safe, what can come off does, whole: denting and splitting are for the airframe.
    const what = r.what === "bump" || r.what === "snap" ? r.what : "off";
    const limit = 0.5 * (BREAKS * r.safe) ** 2;
    const shatter = what === "off" && shatters(0.5 * speed ** 2, limit);
    // What comes off takes what is in it along, so no tank goes up in the ship (safe without end).
    const v: Verdict = {
      what,
      part: at,
      speed,
      safe: what === "off" ? Infinity : r.safe,
    };
    if (shatter) v.shatter = true;
    out.push(v);
    // A leg that is down is made to take the blow and give way: it takes what `blow()` lets a whole ship put on it
    // (BREAKS times the leg's safe speed, by the ship's mass, not its own), and its joint passes on the least.
    const leg = gear && partDef(def.parts[at].def).kind === "leg";
    const share = leg ? SHARE_SIDE : shareOf(now, at);
    if (what === "off") {
      // What hangs on it goes too, not struck itself (speed 0).
      for (const k of parts)
        if (k !== at) out.push({ ...v, part: k, speed: 0 });
      gone = new Set([...gone, ...parts]);
    }
    E = Math.max(0, E - (leg ? hit.m : m) * limit) * share;
    at = def.parts[at].on ?? -1;
  }
  if (!out.length) {
    const r = blow(def, stage, at, hit.speed, gear, ship.fitted);
    return [{ ...r, part: at, speed: hit.speed }];
  }
  // What got through: the airframe's own rungs. It came through a joint, so no tank is struck (part -1) unless the
  // ship parts there.
  const speed = Math.sqrt((2 * E) / hit.m);
  const r = blow(def, stage, -1, speed, gear, there);
  if (r.what !== "bump") {
    const cut =
      r.what === "destroy" && speed <= r.safe * BREAKS
        ? joint(def, at, there)
        : -1;
    out.push({
      what: cut >= 0 ? "split" : r.what,
      part: cut,
      speed,
      safe: Infinity,
    });
  }
  return out;
}

/** Times a part's limit that a piece takes before it turns to chaff whole. */
export const SHATTER = 4;

/** J per kg: what a loose piece of this part takes before it is past coming off whole (½·(BREAKS·safe)², with the safe speed `blow()` picks). */
export function limitOf(def: Compiled, stage: number, part: number): number {
  const { safe } = blow(def, stage, part, 0, false, () => true);
  return 0.5 * (BREAKS * safe) ** 2;
}

/** A blow of `perKg` J per kg of the piece (½·speed², the speed weighed by the masses as `blow()` takes it) is past the shatter level. */
export const shatters = (perKg: number, limit: number) =>
  perKg > SHATTER * limit;
