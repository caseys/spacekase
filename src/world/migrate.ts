import type { FlightSave } from "../sim/protocol";
import type { Craft } from "../vessel/craft";
import type { Contents, Mark, Vessel } from "./store";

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
export const VERSION = { world: 1, flight: 1, design: 1 } as const;

/** Step i brings a save of version i+1 to version i+2, in place. The lists are as long as the version minus one. */
export const WORLD_STEPS: ((c: Contents) => void)[] = [];
export const FLIGHT_STEPS: ((s: FlightSave) => void)[] = [];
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

/** What there is to tell the player, and the ships that can't be carried. */
export interface Migrated {
  /** One line for each ship that went back. */ notes: string[];
  /** Ships that were changed, to be saved. */ changed: string[];
  /** Ships taken out of the world, to be recovered at their base: nobody aboard is lost. */ home: Vessel[];
}

const readable = (s: FlightSave) => {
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
export function lift(s: FlightSave, p: Plan = PLAN): FlightSave {
  const x = structuredClone(s);
  for (let v = x.ver ?? 1; v < p.version.flight; v++) p.flight[v - 1](x);
  x.ver = p.version.flight;
  if (!readable(x)) throw new Error("not readable");
  return x;
}
const tryLift = (s: FlightSave | undefined, p: Plan): FlightSave | null => {
  try {
    return s ? lift(s, p) : null;
  } catch {
    return null;
  }
};

/** Checkpoints first: one that can't be read is let go, and ships in it that can't. */
function checkpoints(c: Contents, p: Plan) {
  const r = c.world.revert;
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
  checkpoints(c, p);
  const marks = (w.revert?.marks ?? []).slice().reverse();
  c.vessels = c.vessels.flatMap((v) => {
    if ((v.state.ver ?? 1) >= p.version.flight && readable(v.state)) return [v];
    const state = tryLift(v.state, p);
    if (state) {
      out.changed.push(v.id);
      return [{ ...v, state }];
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
