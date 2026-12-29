import { BODIES, OURS, lowHeight, type Body } from "../sim/bodies";
import { elements } from "../sim/kepler";
import { predict } from "../sim/predict";
import type { FlightSave } from "../sim/protocol";
import { add, dot, norm, scale, sub, type Vec3 } from "../sim/vec";
import { orbitPoint } from "../vessel/moor";
import type { Craft } from "../vessel/craft";
import type { Contents, Mark, Revert, Vessel } from "./store";

/**
 * What is saved, and how an older save is brought along. Every way a world is read goes through migrate(): the worlds of
 * one's own, imported files, backups, and the online world. Nothing is deleted because the game was updated.
 *
 * To change what is saved (World, Vessel, FlightSave, CrewSave, Craft and whatever they hold):
 *  - ONLY ADD fields, each optional or with a sensible value when absent. No version, no step. Then run
 *    `SPACECASE_WRITE=1 npm test` to record the new shape.
 *  - ANYTHING ELSE (a field removed, renamed, retyped, given another meaning): raise its version here, add one step to the
 *    list under it that brings an older save to the new one, and run `SPACECASE_WRITE=1 npm test`. Steps stay for good.
 * Money, science, deeds, learned steps, bases, designs, people, agreements and the story's notes are always carried.
 * What plugins and the story keep in world.data is theirs: it is carried as it is, and each keeps its own version inside it.
 * What an online world keeps on its server has versions and steps of its own there (src/online/rows.ts).
 */
export const VERSION = { world: 1, flight: 2, design: 1 } as const;

/** A flight as it may be read: the first ones don't say their version. Only here: lift() makes a FlightSave of it. */
type OldFlightSave = Omit<FlightSave, "ver"> & { ver?: number };
const verOf = (s: OldFlightSave) => s.ver ?? 1;

/** How far up the air went in version 1 of a flight, m. */
const WAS_AIR: Record<string, number> = {
  Tellus: 70_000,
  Nimbus: 120_000,
  Ochre: 50_000,
  Magnus: 800_000,
  Rime: 60_000,
  Thalassa: 75_000,
  Nebula: 200_000,
  Umbra: 14_000,
};
/**
 * Of a path that was clear of that air all the way round, with its low point under a low orbit of today: the same, the low point
 * lifted to one. It lies as it did, and a high point that is higher stays. Null: it is well as it is, or on its way down, or comes
 * to another world first, where a changed path would miss what it was aimed at.
 */
function raised(B: Body, r: Vec3, v: Vec3, t: number) {
  const was = OURS.includes(B) && WAS_AIR[B.name];
  if (!was) return null;
  const { e, periapsis, apoapsis, P, Q } = elements(r, v, B.mu);
  const low = B.radius + lowHeight(B);
  if (!(e < 1) || periapsis <= B.radius + was || periapsis >= low) return null;
  if (predict(B.id, r, v, t, 1)[0].end === "soi") return null;
  // (The meters over a whole kilometer are kept, so that two side by side don't come to be in one place.)
  const rp = low + (periapsis % 1000);
  const ra = Math.max(apoapsis, rp + Math.min(1000, apoapsis - periapsis));
  const e1 = (ra - rp) / (ra + rp);
  const p = rp * (1 + e1);
  const up = norm(r);
  const c = dot(up, P);
  const k = Math.sqrt(B.mu / p);
  return {
    r: scale(up, p / (1 + e1 * c)),
    v: add(scale(P, -dot(up, Q) * k), scale(Q, (e1 + c) * k)),
  };
}
/** To version 2: the air reaches higher, and a shield's kilogram takes 5.3 times as much heat with it. */
function deeperAir(s: OldFlightSave) {
  if (s.worn)
    s.worn = Object.fromEntries(
      Object.entries(s.worn).map(([i, kg]) => [i, (kg * 4.5) / 23.7]),
    );
  const B = BODIES[s.body];
  if (!B || s.mode === "landed") return;
  const was = orbitPoint(s.r, s.dock);
  const to = raised(B, was, s.v, s.t);
  if (!to) return;
  const dr = sub(to.r, was);
  const dv = sub(to.v, s.v);
  s.r = add(s.r, dr);
  s.v = to.v;
  for (const o of s.crew?.out ?? [])
    if (o.body === s.body && o.mode !== "ground" && o.mode !== "swim") {
      o.r = add(o.r, dr);
      o.v = add(o.v, dv);
    }
}

/** Step i brings a save of version i+1 to version i+2, in place. The lists are as long as the version minus one. */
export const WORLD_STEPS: ((c: Contents) => void)[] = [];
export const FLIGHT_STEPS: ((s: OldFlightSave) => void)[] = [deeperAir];
export const DESIGN_STEPS: ((c: Craft) => void)[] = [];
/** The versions and steps in use (the check tries others). */
export interface Plan {
  version: { world: number; flight: number; design: number };
  world: typeof WORLD_STEPS;
  flight: typeof FLIGHT_STEPS;
  design: typeof DESIGN_STEPS;
}
export const PLAN: Plan = {
  version: VERSION,
  world: WORLD_STEPS,
  flight: FLIGHT_STEPS,
  design: DESIGN_STEPS,
};

const old = (s?: OldFlightSave) => !!s && verOf(s) < VERSION.flight;
const oldShip = (v: Vessel) => old(v.state) || old(v.safe?.was.state);
/** Whether reading it changes a flight anywhere in it: a ship's, a checkpoint's or a route's. */
export function isOld({ world: w, vessels }: Contents) {
  const back = [w.revert, w.away?.flight?.revert].flatMap((r) => r ?? []);
  return (
    [...vessels, ...(w.fallen ? [w.fallen] : [])].some(oldShip) ||
    back.some(
      (r) =>
        r.launch.vessels.some(oldShip) ||
        [...(r.marks ?? []), ...(r.orbit ? [r.orbit] : [])].some(
          (m) => old(m.save) || m.vessels.some(oldShip),
        ),
    ) ||
    [...(w.routes ?? []), ...(w.away?.routes ?? [])].some((r) => old(r.orbit))
  );
}

/** What there is to tell the player, and the ships that can't be carried. */
export interface Migrated {
  /** One line for each ship that went back. */ notes: string[];
  /** Ships that were changed, to be saved. */ changed: string[];
  /** Ships taken out of the world, to be recovered at their base: nobody aboard is lost. */ home: Vessel[];
}

const readable = (s: OldFlightSave) => {
  const fin = (v: unknown) =>
    Array.isArray(v) &&
    v.length === 3 &&
    v.every((x) => typeof x === "number" && isFinite(x));
  return (
    !!s &&
    fin(s.r) &&
    fin(s.v) &&
    Array.isArray(s.prop) &&
    isFinite(s.t) &&
    Number.isInteger(s.body) &&
    typeof s.mode === "string"
  );
};
/** A flight as it is today; throws if it can't be. */
export function lift(s: OldFlightSave, p: Plan = PLAN): FlightSave {
  const x = structuredClone(s);
  for (let v = verOf(x); v < p.version.flight; v++) p.flight[v - 1](x);
  if (!readable(x)) throw new Error("not readable");
  return { ...x, ver: p.version.flight };
}
const tryLift = (s: OldFlightSave | undefined, p: Plan): FlightSave | null => {
  try {
    return s ? lift(s, p) : null;
  } catch {
    return null;
  }
};

/** Checkpoints first: one that can't be read is let go, and ships in it that can't. */
function checkpoints(r: Revert | null | undefined, p: Plan) {
  if (!r) return;
  const fix = (vs: Vessel[]) =>
    vs.flatMap((v) => {
      const state = tryLift(v.state, p);
      return state ? [{ ...v, state }] : [];
    });
  r.launch.vessels = fix(r.launch.vessels);
  const keep = (m: Mark) => {
    const save = tryLift(m.save, p);
    return save ? [{ ...m, save, vessels: fix(m.vessels) }] : [];
  };
  if (r.marks) r.marks = r.marks.flatMap(keep);
  if (r.orbit) {
    const m = keep({ ...r.orbit, label: "Orbit" })[0];
    r.orbit = m ? { ...m } : null;
  }
}

/**
 * Bring what was read to this version, in place. A ship whose flight can't be carried goes back to the last checkpoint that can
 * be read, else to where it last stood still or was in a lasting orbit (Safe), else it is recovered at its base, with its crew.
 */
export function migrate(c: Contents, p: Plan = PLAN): Migrated {
  const out: Migrated = { notes: [], changed: [], home: [] };
  const w = c.world;
  for (let v = w.format ?? 1; v < p.version.world; v++) p.world[v - 1](c);
  w.format = p.version.world;
  for (const d of c.designs) {
    for (let v = d.v ?? 1; v < p.version.design; v++) p.design[v - 1](d.craft);
    d.v = p.version.design;
  }
  checkpoints(w.revert, p);
  checkpoints(w.away?.flight?.revert, p);
  // (Where one can be put back to, too, and the one lost last.)
  const back = (v: Vessel) => {
    const was = tryLift(v.safe?.was.state, p);
    if (was) v.safe!.was.state = was;
  };
  c.vessels.forEach(back);
  const { fallen } = w;
  if (fallen) {
    fallen.state = tryLift(fallen.state, p) ?? fallen.state;
    back(fallen);
  }
  const marks = (w.revert?.marks ?? []).slice().reverse();
  c.vessels = c.vessels.flatMap((v) => {
    if (verOf(v.state) >= p.version.flight && readable(v.state)) return [v];
    const state = tryLift(v.state, p);
    if (state) {
      out.changed.push(v.id);
      if (Math.hypot(...sub(state.r, v.state.r)) < 1) return [{ ...v, state }];
      return [{ ...v, state, plan: undefined }]; // (planned from the path it was on)
    }
    out.changed.push(v.id);
    for (const m of marks) {
      const was = m.vessels.find((x) => x.id === v.id);
      if (was) {
        out.notes.push(`${v.name} went back to "${m.label}"`);
        return [{ ...v, state: was.state }];
      }
    }
    const safe = tryLift(v.safe?.was.state, p);
    if (safe && v.safe) {
      out.notes.push(`${v.name} went back to "${v.safe.label}"`);
      return [{ ...v, state: safe }];
    }
    out.notes.push(`${v.name} is back at its base, with its crew`);
    out.home.push(v);
    return [];
  });
  return out;
}
