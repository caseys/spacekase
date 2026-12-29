import { dot, norm, type Vec3 } from "../sim/vec";
import type { PartModule } from "./types";

interface Settings {
  label: string;
  group: string;
}
interface State {
  on: boolean;
  /** How far down each of the part's feet has gone, m. */ ext: number[];
}

/** m, the longest any foot reaches: partFile.ts holds parts to it, and a foot's pose is its share of this. */
export const FOOT_MOST = 10;
/** A foot that leans further than this from straight down (its cosine) stays in. */
const UPRIGHT = 0.3;

/** A foot as it is in, on the ship (craft space). down: the way it goes out, unit. */
export interface Foot {
  at: Vec3;
  down: Vec3;
  reach: number;
}

/**
 * How far each foot goes out, m, so that all of them meet the ground together with the ship level. ground: how high the
 * ground under a place on the ship is, m. A slope past a foot's reach still tilts the ship.
 */
export function levelFeet(feet: Foot[], ground: (at: Vec3) => number) {
  // The ship's up is against the way its feet go: a base built lying down levels too.
  const up = norm(
    feet.reduce<Vec3>(
      (s, f) => [s[0] - f.down[0], s[1] - f.down[1], s[2] - f.down[2]],
      [0, 0, 0],
    ),
  );
  const over = feet.map((f) => dot(f.at, up) - ground(f.at));
  const low = Math.min(...over);
  return feet.map((f, i) => {
    const share = -dot(f.down, up);
    return share > UPRIGHT ? Math.min(f.reach, (over[i] - low) / share) : 0;
  });
}

/**
 * Legs that level themselves: on the way down each foot of the part (PartDef `feet`) goes out to meet the ground under it
 * (sim/contact.ts), and stays so while the ship stands. Parts with the same group switch together.
 */
export const level: PartModule<Settings, State> = {
  settings: { label: "Level by itself", group: "level" },
  state: () => ({ on: true, ext: [] }),
  launch(_, s) {
    s.ext = [];
  },
  about: () => "Its feet reach down to stand level on rough ground",
  actions: {
    toggle: {
      label: (d) => d.label,
      on: (_, s) => s.on,
      run(_, s, __, on) {
        s.on = on;
      },
    },
  },
  pose: (_, s) =>
    Object.fromEntries(s.ext.map((m, i) => [`foot${i}`, m / FOOT_MOST])),
};
