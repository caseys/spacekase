import { TELLUS, density } from "../sim/bodies";
import type { Sight } from "../sim/aims";
import { partDef } from "../vessel/catalog";
import { baseId, chosenOf, picksOf } from "../vessel/versions";
import type { Env } from "./types";

/**
 * Making an Env. Every figure is a function that is called only if a module reads it, once: nothing is worked out for modules
 * that don't ask, and a module that asks twice gets the same answer. Read only: the objects it gets are frozen copies.
 * One may be kept and used again: renewed, it works each figure out again when it is next asked.
 */
type Ship = Omit<
  Env,
  "flying" | "play" | "takeSamples" | "part" | "above" | "to"
>;
export type ShipFacts = { [K in keyof Ship]: () => Ship[K] } & {
  /** What `to` asks, as things are now. */
  sights: () => (name: string) => Sight | null;
};
export type PartFacts = {
  [
    K in "version" | "stage" | "temperature" | "sunlit" | "running" | "open"
  ]: () => Env["part"][K];
} & {
  to(name: string): Sight | null;
};

const SHIP = [
  "landed",
  "water",
  "situation",
  "body",
  "radius",
  "place",
  "time",
  "altitude",
  "height",
  "speed",
  "climb",
  "orbitSpeed",
  "airDensity",
  "mach",
  "pressure",
  "g",
  "mass",
  "throttle",
  "stage",
  "sas",
  "rcs",
  "gear",
  "crew",
  "scientist",
  "scientists",
  "fitted",
  "radiation",
  "battery",
  "stores",
  "fuelShare",
] as const;
const PART = [
  "version",
  "stage",
  "temperature",
  "sunlit",
  "running",
  "open",
] as const;
const frozen = <T>(v: T): T =>
  v && typeof v === "object" ? Object.freeze(v) : v;

/** The figures worked out so far, by their place in a list, each with the moment (ShipEnv.now) it holds for. */
class Worked {
  private readonly is: unknown[] = [];
  private readonly when: number[] = [];
  at<T>(now: number, i: number, ask: () => T): T {
    if (this.when[i] !== now) {
      this.is[i] = frozen(ask());
      this.when[i] = now;
    }
    return this.is[i] as T;
  }
}

/** The ship's own figures; parts' envs are made from it with forPart, and share what it has worked out. */
class ShipEnv {
  /** Not private to the language: forPart's envs reach these through their prototype. */
  readonly worked = new Worked();
  /** Counts how often it was renewed: what was worked out before holds no more. */
  now = 0;
  readonly to: (name: string) => Sight | null;
  constructor(
    readonly flying: boolean,
    readonly play: (sound: string) => void,
    readonly facts: ShipFacts,
    readonly takeSamples: Env["takeSamples"],
  ) {
    this.to = (name) =>
      typeof name === "string"
        ? this.worked.at(this.now, SHIP.length, facts.sights)(name)
        : null;
  }
}
SHIP.forEach((k, i) => {
  Object.defineProperty(ShipEnv.prototype, k, {
    enumerable: true,
    get(this: ShipEnv) {
      return this.worked.at<unknown>(this.now, i, this.facts[k]);
    },
  });
});

export const makeEnv = (
  flying: boolean,
  play: (sound: string) => void,
  facts: ShipFacts,
  takeSamples: Env["takeSamples"] = () => [],
): Env => new ShipEnv(flying, play, facts, takeSamples) as unknown as Env;

/** The ship as it is from now on: for one of makeEnv's that is used again, with those its parts have of it. */
export const renewEnv = (ship: Env) => {
  (ship as unknown as ShipEnv).now++;
};

/** The same ship, as one of its parts asks. above: how far its bottom is off the ground, m. play: the sound it makes (whoever keeps the env may give it another). */
export function forPart(
  ship: Env,
  part: PartFacts,
  above: () => number,
  play: (sound: string) => void = (sound) => ship.play(sound),
): Env {
  const worked = new Worked();
  const of = ship as unknown as ShipEnv;
  const mine = {
    to: (name: string) => (typeof name === "string" ? part.to(name) : null),
  };
  PART.forEach((k, i) =>
    Object.defineProperty(mine, k, {
      enumerable: true,
      get: () => worked.at<unknown>(of.now, i, part[k]),
    }),
  );
  return Object.create(ship, {
    part: { enumerable: true, value: Object.freeze(mine) },
    above: {
      enumerable: true,
      get: () => worked.at(of.now, PART.length, above),
    },
    play: { enumerable: true, writable: true, value: play },
  });
}

/** What the hangar says of the ship: standing on level ground at home, nothing aboard, nothing in sight. */
export function hangarEnv(partId: string, play: (sound: string) => void): Env {
  const B = TELLUS;
  const ship = makeEnv(false, play, {
    landed: () => true,
    water: () => false,
    situation: () => "landed",
    body: () => ({ id: B.id, name: B.name }),
    radius: () => B.radius,
    place: () => [0, 1, 0],
    time: () => 0,
    altitude: () => 0,
    height: () => 0,
    speed: () => 0,
    climb: () => 0,
    orbitSpeed: () => 0,
    airDensity: () => density(B, 0),
    mach: () => 0,
    pressure: () => 1,
    g: () => B.mu / B.radius ** 2,
    mass: () => 0,
    throttle: () => 0,
    stage: () => 0,
    sas: () => "off",
    rcs: () => false,
    gear: () => false,
    crew: () => 0,
    scientist: () => 0,
    scientists: () => 0,
    fitted: () => [],
    radiation: () => 0,
    battery: () => null,
    stores: () => ({}),
    fuelShare: () => null,
    sights: () => () => null,
  });
  return forPart(
    ship,
    {
      version: () => versionOf(partId),
      stage: () => null,
      temperature: () => 260,
      sunlit: () => true,
      running: () => false,
      open: () => true,
      to: () => null,
    },
    () => 0,
  );
}
/** The choice made of each of a part's versions. */
export function versionOf(id: string): Record<string, string> {
  const v = partDef(baseId(id)).versions;
  return v ? { ...chosenOf(v, picksOf(id)) } : {};
}
