/**
 * physics.ts: the physics entries (the plan's 3.1): the air, the factors, the numbers, the staging lock and the controls a mod wants.
 *
 * What it is for: a mod says what holds (a thicker air, a thrust factor) as a value, and the sim reads it. No code of the mod runs in the sim.
 * What it owns: the entries (all kind "value", group "physics", rate "change"), what each mod set (so that it falls away with the
 * mod and goes to every new flight, src/app/simLink.ts), and the reading of a mod's air/*.json.
 *
 * An air file is one body's tables for one mod: `{ "body": "Tellus", "density": 1.5, "wind": [[0, [4, 0, 0]], [9000, [30, 5, 0]]] }`.
 * Each of density, sound and turbulence is a factor, or a table of [altitude m, value] rising; wind is a table of [altitude, [east, north, up] m/s].
 */
import { sendValue, valuesFrom } from "../app/simLink";
import { WORLDS } from "../sim/bodies";
import { airFiles } from "../plugins/files";
import { note } from "../plugins/manifests";
import { add, set, type Caller } from "./door";
import { mod } from "./table";
import { maybe, typed, type Shape, type ValuesOf } from "./shape";
import type { Vec3 } from "../sim/vec";

/** What went to the sim: a value is told by name and key (a body, a kind of part), each caller's own. */
const held = new Map<
  string,
  { name: string; key?: string; by: Map<string, unknown> }
>();
/** Says what to hold for a key, or null to take that key back. */
interface Read {
  key?: string;
  is: unknown | null;
}

/** The sim's name for an entry (src/sim/valueMsg.ts); the rest are the same. */
const SIM: Record<string, string> = {
  air_density: "density",
  air_sound: "sound",
  air_turbulence: "turbulence",
  fuel_flow: "fuelFlow",
  wheel_torque: "wheelTorque",
  rcs_thrust: "rcsThrust",
  turn_rate: "turnRate",
  heat_limit: "heatLimit",
  stress_limit: "stressLimit",
  chute_limit: "chuteLimit",
  landing_speed: "landingSpeed",
  landing_tilt: "landingTilt",
  stage_lock: "stage",
};
const simName = (name: string) => SIM[name] ?? name;
/** The newest caller's value for a key is the one in force. */
function tell(
  name: string,
  key: string | undefined,
  is: unknown | null,
  id: string,
) {
  const at = `${name}\n${key ?? ""}`;
  const h = held.get(at) ?? { name, key, by: new Map() };
  h.by.delete(id);
  if (is !== null) h.by.set(id, is);
  if (h.by.size) held.set(at, h);
  else held.delete(at);
  const now = [...h.by.values()].at(-1) ?? null;
  sendValue({ type: "value", name: simName(name), key, is: now });
}
/** Every value in force: for a new flight. */
valuesFrom(function* () {
  for (const h of held.values())
    yield {
      type: "value",
      name: simName(h.name),
      key: h.key,
      is: [...h.by.values()].at(-1),
    };
});

/** Adds the value; what comes back is its name and shape, for the types (`Values`). */
function entry<const N extends string, const S extends Shape>(
  name: N,
  about: string,
  input: S,
  read: (a: any) => Read,
) {
  add(
    { name, kind: "value", group: "physics", rate: "change", in: input, about },
    (a: unknown, c: Caller) => {
      if (a === null) {
        // taken back (or the mod is gone): everything this caller set under the name
        for (const h of [...held.values()])
          if (h.name === name && h.by.has(c.id)) tell(name, h.key, null, c.id);
        return;
      }
      const r = read(a);
      tell(name, r.key, r.is, c.id);
    },
  );
  return { name, in: input };
}

const num = <const O extends boolean = false>(
  description: string,
  min: number,
  max: number,
  optional: O = false as O,
) => ({ type: "number", description, min, max, optional }) as const;
const KEY = {
  type: "string",
  description: "A kind of part (or part) it is for; left out: all",
  optional: true,
} as const;
const BODY = num("The body's number", 0, 999);

/** A table of [altitude m, value], rising, in bounds. */
function table(t: unknown, lo: number, hi: number, triple = false) {
  if (!Array.isArray(t) || !t.length || t.length > 64)
    throw new Error("A table has 1 to 64 points");
  let last = -Infinity;
  for (const p of t) {
    const [h, v] = Array.isArray(p) ? p : [];
    const vs = triple ? v : [v];
    if (
      !Number.isFinite(h) ||
      h <= last ||
      !Array.isArray(vs) ||
      (triple && vs.length !== 3) ||
      !vs.every((x) => Number.isFinite(x) && x >= lo && x <= hi)
    )
      throw new Error(
        `A table is points of [altitude, ${triple ? "[east, north, up]" : "value"}], altitudes rising, values from ${lo} to ${hi}`,
      );
    last = h;
  }
  return t;
}

// The air, for one body: a factor on what the game works out, or a table by altitude.
const AIR_BOUNDS = {
  density: [0, 1000],
  sound: [1, 5000],
  turbulence: [0, 100],
} as const;

/**
 * Every physics value: the shape of each is written here and nowhere else (the types of what a mod sets, `Values`,
 * are made from it), with one line in src/gate/surface.ts. Factors on what the sim works out, and numbers that replace its
 * limits: `key` narrows one to a kind of part; those of the whole ship have none (the sim reads them without one).
 */
export const physicsValues = [
  ...(Object.keys(AIR_BOUNDS) as (keyof typeof AIR_BOUNDS)[]).map((q) =>
    entry(
      `air_${q}` as const,
      `A body's ${q}: a factor on the game's own (factor), or a table (table: [[altitude m, value], …], rising). Neither takes it back.`,
      {
        body: BODY,
        factor: num(
          "Times the game's own",
          q === "sound" ? 0.01 : 0,
          100,
          true,
        ),
        table: maybe(typed<[number, number][]>("[[altitude m, value], …]")),
      },
      (a) => ({
        key: String(a.body),
        is:
          a.factor !== undefined
            ? a.factor
            : a.table === undefined
              ? null
              : table(a.table, AIR_BOUNDS[q][0], AIR_BOUNDS[q][1]),
      }),
    ),
  ),
  entry(
    "wind",
    "A body's wind: a table [[altitude m, [east, north, up] m/s], …], rising. No table takes it back.",
    {
      body: BODY,
      table: maybe(
        typed<[number, Vec3][]>("[[altitude m, [east, north, up] m/s], …]"),
      ),
    },
    (a) => ({
      key: String(a.body),
      is: a.table === undefined ? null : table(a.table, -500, 500, true),
    }),
  ),
  ...(
    [
      ["thrust", "Engine thrust"],
      ["fuel_flow", "Engine fuel flow"],
      ["wheel_torque", "A reaction wheel's torque"],
      ["rcs_thrust", "An RCS thruster's thrust"],
    ] as const
  ).map(([name, about]) =>
    entry(
      name,
      `${about}: a factor on the game's own. No factor takes it back.`,
      { factor: num("Times the game's own", 0, 100, true), key: KEY },
      (a) => ({ key: a.key, is: a.factor ?? null }),
    ),
  ),
  ...(
    [
      ["drag", "Air drag on the ship (not its parachutes)"],
      ["heating", "Heating in the air"],
      ["turn_rate", "How fast a ship may turn"],
    ] as const
  ).map(([name, about]) =>
    entry(
      name,
      `${about}: a factor on the game's own. No factor takes it back.`,
      { factor: num("Times the game's own", 0, 100, true) },
      (a) => ({ is: a.factor ?? null }),
    ),
  ),
  ...(
    [
      ["heat_limit", "The heat an end of the ship stands (key: its name)", 1e6],
      ["chute_limit", "The push of the air a parachute stands, Pa", 1e5],
    ] as const
  ).map(([name, about, max]) =>
    entry(
      name,
      `${about}: a number that replaces the game's own. No number takes it back.`,
      { number: num("The new limit", 0, max, true), key: KEY },
      (a) => ({ key: a.key, is: a.number ?? null }),
    ),
  ),
  entry(
    "stress_limit",
    "The push of the air sideways the ship stands, Pa: a number that replaces the game's own. No number takes it back.",
    { number: num("The new limit (the sim divides by it)", 1, 1e9, true) },
    (a) => ({ is: a.number ?? null }),
  ),
  ...(
    [
      ["landing_speed", "The fastest a landing is safe, m/s", 1000],
      ["landing_tilt", "The most a landing may lean, degrees", 180],
    ] as const
  ).map(([name, about, max]) =>
    entry(
      name,
      `${about}: a number that replaces the game's own, on rock or on water. No number takes it back.`,
      {
        number: num("The new limit", 0, max, true),
        on: {
          type: "string",
          description: '"rock" or "water"',
          enum: ["rock", "water"],
        },
      },
      (a) => {
        if (a.on !== "rock" && a.on !== "water")
          throw new Error('"on" is "rock" or "water"');
        return { key: a.on, is: a.number ?? null };
      },
    ),
  ),
  entry(
    "stage_lock",
    'Holds staging, with the reason said to the pilot ("staging held: …"). No reason lets go.',
    { reason: { type: "string", optional: true } },
    (a) => ({ is: a.reason || null }),
  ),
  entry(
    "control",
    "What the mod wants the ship to do. Sticks (pitch, yaw, roll, throttle, hold) replace the pilot's own; aims are followed by the game every tick: `place` holds the ship `off` m from another ship (or its docking port, `axis`), closing no faster than `most` m/s; `point` turns the nose to a direction or to the player's target. Say it a few times a second at most, on change. None takes it all back.",
    {
      pitch: num("-1 to 1", -1, 1, true),
      yaw: num("-1 to 1", -1, 1, true),
      roll: num("-1 to 1", -1, 1, true),
      throttle: num("0 to 1", 0, 1, true),
      hold: num("Altitude hold: the climb rate to keep, m/s", -1e4, 1e4, true),
      place: maybe(
        typed<{
          d: Vec3;
          v: Vec3;
          at: number;
          off: number;
          axis?: Vec3 | null;
          most?: number;
          least?: number;
        }>(
          "Hold a place off a ship: { d: [x,y,z] where it is from here (m, world axes), v: [x,y,z] how it moves against us (m/s), at: the time that was seen (s), off: how far off to hold (m), axis?: [x,y,z] its port's way out, most?: close no faster than (m/s), least?: and no slower than (m/s) }",
        ),
      ),
      point: maybe(
        typed<{ dir: Vec3 } | { target: true }>(
          "Point the nose: { dir: [x,y,z] a direction in world axes } or { target: true } at the player's target",
        ),
      ),
    },
    // only what is said replaces the pilot's own (their altitude hold stays theirs)
    (a) => {
      const is = Object.fromEntries(
        ["pitch", "yaw", "roll", "throttle", "hold", "place", "point"]
          .filter((k) => a[k] !== undefined)
          .map((k) => [k, a[k]]),
      );
      return { is: Object.keys(is).length ? is : null };
    },
  ),
];
declare module "./types" {
  interface Values extends ValuesOf<(typeof physicsValues)[number]> {}
}

/** The active mods' air/*.json, set for each mod. */
for (const f of airFiles()) {
  const c = mod(f.plugin, ["physics"]);
  try {
    const v = f.value as Record<string, unknown>;
    const body = WORLDS.find((b) => b.name === v?.body || b.id === v?.body);
    if (!body) throw new Error(`"body" is not a body of the game`);
    for (const [q, name] of [
      ["density", "air_density"],
      ["sound", "air_sound"],
      ["turbulence", "air_turbulence"],
      ["wind", "wind"],
    ] as const) {
      const is = v[q];
      if (is === undefined) continue;
      const args =
        typeof is === "number"
          ? { body: body.id, factor: is }
          : { body: body.id, table: is };
      void set(c, name, args).then((r) => {
        if (!r.ok) note(f.plugin, `air/${f.file}: ${q}: ${r.say}`);
      });
    }
  } catch (e) {
    note(f.plugin, `air/${f.file}: ${(e as Error).message}`);
  }
}
