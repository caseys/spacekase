import { TELLUS, density } from "../sim/bodies";
import type { Sight } from "../sim/aims";
import { partDef } from "../vessel/catalog";
import { baseId, chosenOf, picksOf } from "../vessel/versions";
import type { Env } from "./types";

/**
 * Making an Env. Every figure is a function that is called only if a module reads it, once: nothing is worked out for modules
 * that don't ask, and a module that asks twice gets the same answer. Read only: the objects it gets are frozen copies.
 */
type Ship = Omit<
  Env,
  "flying" | "play" | "takeSamples" | "part" | "above" | "to"
>;
export type ShipFacts = { [K in keyof Ship]: () => Ship[K] } & {
  to(name: string): Sight | null;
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

/** The ship's own figures; parts' envs are made from it with forPart, and share what it has worked out. */
class ShipEnv {
  /** Not private to the language: forPart's envs reach it through their prototype. */
  readonly memo = new Map<string, unknown>();
  readonly to: (name: string) => Sight | null;
  constructor(
    readonly flying: boolean,
    readonly play: (sound: string) => void,
    readonly facts: ShipFacts,
    readonly takeSamples: Env["takeSamples"],
  ) {
    this.to = (name) => (typeof name === "string" ? facts.to(name) : null);
  }
  get(k: (typeof SHIP)[number]) {
    if (!this.memo.has(k)) this.memo.set(k, frozen(this.facts[k]()));
    return this.memo.get(k);
  }
}
for (const k of SHIP) {
  Object.defineProperty(ShipEnv.prototype, k, {
    enumerable: true,
    get(this: ShipEnv) {
      return this.get(k);
    },
  });
}

export const makeEnv = (
  flying: boolean,
  play: (sound: string) => void,
  facts: ShipFacts,
  takeSamples: Env["takeSamples"] = () => [],
): Env => new ShipEnv(flying, play, facts, takeSamples) as unknown as Env;

/** The same ship, as one of its parts asks. above: how far its bottom is off the ground, m. play: the sound it makes. */
export function forPart(
  ship: Env,
  part: PartFacts,
  above: () => number,
  play?: (sound: string) => void,
): Env {
  const memo = new Map<string, unknown>();
  const of = (k: (typeof PART)[number]) => {
    if (!memo.has(k)) memo.set(k, frozen(part[k]()));
    return memo.get(k);
  };
  const mine = {
    to: (name: string) => (typeof name === "string" ? part.to(name) : null),
  };
  for (const k of PART)
    Object.defineProperty(mine, k, { enumerable: true, get: () => of(k) });
  let a: number | undefined;
  return Object.create(ship, {
    part: { enumerable: true, value: Object.freeze(mine) },
    above: { enumerable: true, get: () => (a ??= above()) },
    ...(play ? { play: { enumerable: true, value: play } } : {}),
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
    to: () => null,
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
