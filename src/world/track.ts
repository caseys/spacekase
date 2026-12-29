import type { Quat, Vec3 } from "../sim/vec";

/**
 * One part of a ship's course. t0: owner's time it begins, s. stage: how many stages it has fired. h: the ground under it
 * then, m above the planet's radius: should the terrain change, it stands on the new.
 */
export type Stretch = { t0: number } & (
  | {
      on: "ground";
      body: number;
      pf: Vec3;
      qpf: Quat;
      stage: number;
      h: number;
    }
  | {
      on: "coast" | "power";
      body: number;
      r: Vec3;
      v: Vec3;
      q: Quat;
      stage: number;
      /** Coasting only. */ dock?: Berth;
    }
  | { on: "gone"; why: string }
);
/**
 * Docked to ships of other agencies: r and v are the orbit they share, and this one is `off` from it.
 * to: whose and which, and what port of this ship holds it. Two are docked while both say so.
 */
export interface Berth {
  off: Vec3;
  to: { a: string; id: string; part: number; end: string }[];
}
export interface Course {
  /** Up to its owner's clock this happened; after that it is a forecast. */
  stretches: Stretch[];
  /** How far the owner worked it out (null: for good). Past this nobody knows. */
  until: number | null;
  /** What its design doesn't tell, by the number of the part: broken off, and unfolded (legs, panels). */
  lost: number[];
  open: number[];
}

/** The server adds whose it is (a) and the change it came with (rev). Ships and sites are told apart by a and id together. */
export interface ShipNews {
  a: string;
  id: string;
  rev: number;
  name: string;
  design: string;
  shield: boolean;
  /** Vessel.debris, with nobody aboard or out (absent: a ship, or a server that doesn't say). */
  debris?: true;
  course: Course;
}
export interface AgencyNews {
  id: string;
  rev: number;
  name: string;
  color: string;
  /** The livery's other two (absent: never chosen). */ second?: string;
  body?: string;
  shield: boolean;
  clock: number;
}
