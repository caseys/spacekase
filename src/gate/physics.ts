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
import { showMsg } from "../app/simLink";
import { craft } from "../app/ctx";
import { WORLDS } from "../sim/bodies";
import { shipMark, type FaultKind, type Faults } from "../sim/values";
import { hasPart, partDef, PARTS, type PartDef } from "../vessel/catalog";
import { powerOf } from "../vessel/power";
import { installed } from "../plugins/manifests";
import { airFiles } from "../plugins/files";
import { note } from "../plugins/manifests";
import { add, lapse, set, type Caller } from "./door";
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
  warp_limit: "warpMost",
};
const simName = (name: string) => SIM[name] ?? name;
/** The newest caller's value for a key is the one in force; of warp limits, the lowest. */
const inForce = (name: string, by: Map<string, unknown>) =>
  name === "warp_limit"
    ? [...(by.values() as Iterable<{ most: number }>)].sort(
        (a, b) => a.most - b.most,
      )[0]
    : [...by.values()].at(-1);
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
  const now = inForce(name, h.by) ?? null;
  sendValue({ type: "value", name: simName(name), key, is: now });
}
/** Every value in force: for a new flight. The controls a mod wants were for the flight before. */
valuesFrom(
  function* () {
    for (const h of held.values())
      yield {
        type: "value",
        name: simName(h.name),
        key: h.key,
        is: inForce(h.name, h.by),
      };
  },
  () => lapse("control"),
);

/** Adds the value; what comes back is its name and shape, for the types (`Values`). */
function entry<const N extends string, const S extends Shape>(
  name: N,
  about: string,
  input: S,
  read: (a: any, id: string) => Read,
  group: "physics" | "fly" = "physics",
) {
  add(
    { name, kind: "value", group, rate: "change", in: input, about },
    (a: unknown, c: Caller) => {
      if (a === null) {
        // taken back (or the mod is gone): everything this caller set under the name
        for (const h of [...held.values()])
          if (h.name === name && h.by.has(c.id)) tell(name, h.key, null, c.id);
        return;
      }
      const r = read(a, c.id);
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

/** The ship flown, for what is said of its parts by their places. */
function flown() {
  if (!craft) throw new Error("No ship is flown");
  return craft.parts;
}
/** Which parts each fault is for. */
const FAULTS: Record<FaultKind, (d: PartDef) => boolean> = {
  engine: (d) => !!d.engine,
  chute: (d) => d.kind === "chute",
  panel: (d) => powerOf(d)?.source === "sun",
  generator: (d) => ["nuclear", "fuel"].includes(powerOf(d)?.source ?? ""),
  battery: (d) => !!powerOf(d)?.store,
  wheel: (d) => !!d.tire,
  gyro: (d) => !!d.wheel,
  rcs: (d) => !!d.rcs,
};
/** The faults a kind of part can have. */
export const faultsOf = (d: PartDef) =>
  (Object.keys(FAULTS) as FaultKind[]).filter((k) => FAULTS[k](d));
type Held = Faults & { why: string };
/** The faults in force: the newest mod's. */
const faultsNow = () =>
  [...(held.get("faults\n")?.by.values() ?? [])].at(-1) as Held | undefined;
/** The row in a part's menu that says why it doesn't work. */
export function faultRows(parts: readonly { def: string }[], i: number) {
  const f = faultsNow();
  return f?.parts[i] && f.mark === shipMark(parts)
    ? [{ kind: "info" as const, text: `Not working: ${f.why}` }]
    : [];
}
function readFaults(a: any, id: string): Read {
  const parts = flown();
  const said = Object.entries(a.parts ?? {});
  if (said.length > 64) throw new Error("64 parts at most");
  if (a.why !== undefined && a.why.length > 60)
    throw new Error('"why" is 60 letters at most');
  if (!said.length) return { is: null };
  for (const [i, kind] of said) {
    const p = parts[Number(i)];
    if (!p || String(Number(i)) !== i)
      throw new Error(`The ship has no part ${i.slice(0, 8)}`);
    if (!Object.hasOwn(FAULTS, kind as string))
      throw new Error(`A fault is one of: ${Object.keys(FAULTS).join(", ")}`);
    if (!FAULTS[kind as FaultKind](partDef(p.def)))
      throw new Error(`Part ${i} can't have the fault "${String(kind)}"`);
  }
  const mark = shipMark(parts);
  const why: string = a.why || (installed.get(id)?.name ?? id);
  const was = held.get("faults\n")?.by.get(id) as Held | undefined;
  const fresh = said.filter(
    ([i, kind]) => was?.mark !== mark || was.parts[Number(i)] !== kind,
  );
  if (fresh.length) {
    const names = [
      ...new Set(fresh.map(([i]) => partDef(parts[Number(i)].def).short)),
    ];
    showMsg(
      `${names.slice(0, 3).join(", ")}${names.length > 3 ? " and more" : ""}: not working (${why})`,
    );
  }
  return { is: { mark, parts: { ...a.parts }, why } };
}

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
    "partRate",
    'A factor on what parts make or use. what: "power", what solar panels, fuel cells and generators (engines\' too) make; "drain", what parts draw from the battery; "make", what drills, converters and other modules turn out, and take in with it (power too); left out, all three. part: a part\'s place in the ship flown (its number), a part id or a kind of part; left out: all. The narrowest said counts. A place holds only while the ship has the same list of parts (not after docking or splitting). What the whole ship draws (RCS valves, driving, turning) takes only what is said of all parts. Holds for the ship flown, not for ships left to themselves. No factor takes it back.',
    {
      factor: num("Times the game's own", 0, 10, true),
      part: {
        type: "string",
        or: "number",
        description: "A part's number, a part id or a kind of part",
        optional: true,
      },
      what: {
        type: "string",
        description: '"power", "drain" or "make"; left out: all',
        enum: ["power", "drain", "make"],
        optional: true,
      },
    },
    (a) => {
      let who = "";
      if (typeof a.part === "number") {
        const parts = flown();
        if (!parts[a.part]) throw new Error(`The ship has no part ${a.part}`);
        who = `#${a.part}/${shipMark(parts)}`;
      } else if (a.part !== undefined) {
        if (
          typeof a.part !== "string" ||
          !(PARTS.some((p) => p.kind === a.part) || hasPart(a.part))
        )
          throw new Error('"part" is a part\'s number, id or kind');
        who = a.part;
      }
      return { key: `${a.what ?? ""}|${who}`, is: a.factor ?? null };
    },
  ),
  entry(
    "faults",
    'Parts of the ship flown that don\'t work while this holds: { parts: { 3: "engine" } } by the part\'s number. "engine" (goes out, won\'t light), "chute" (won\'t open; an open one stays), "panel" and "generator" (make nothing), "battery" (holds nothing: what no longer fits is lost), "wheel" (held fast), "gyro" (a reaction wheel gives no turn), "rcs". why: what the pilot is told, 60 letters at most; left out: the mod\'s name. Falls away when the ship docks or splits. No parts takes it back.',
    {
      parts: maybe(
        typed<Record<number, FaultKind>>('{ [part number]: "engine" | … }'),
      ),
      why: { type: "string", optional: true },
    },
    readFaults,
  ),
  entry(
    "warp_limit",
    "Time warp goes no faster than `most` while this holds, and faster warp comes down; the player is told which mod and why. With several mods the lowest counts. Nothing takes it back.",
    {
      most: num("The fastest warp, 1 or more", 1, 1e9),
      reason: {
        type: "string",
        description: "Said to the player: one line, up to 120 letters",
        optional: true,
      },
    },
    (a, id) => {
      if (a.reason !== undefined && !/^.{0,120}$/.test(a.reason))
        throw new Error("reason must be one line of up to 120 letters");
      const why = `${id}: ${a.reason || `Time warp held at ${a.most}×`}`;
      return { is: { most: a.most, why } };
    },
    "fly",
  ),
  entry(
    "stage_lock",
    'Holds staging, with the reason said to the pilot ("staging held: …"). No reason lets go.',
    { reason: { type: "string", optional: true } },
    (a) => ({ is: a.reason || null }),
  ),
  entry(
    "control",
    "What the mod wants the ship to do. Sticks (pitch, yaw, roll, throttle, hold) replace the pilot's own; aims are followed by the game every tick: `place` holds the ship `off` m from another ship (or its docking port, `axis`), closing no faster than `most` m/s; `push` makes a change of velocity, as `ship.closeIn` tells one; `point` turns the nose to a direction or to the player's target. Say it a few times a second at most, on change. None takes it all back, and it ends with the flight: set it again for the next.",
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
      push: maybe(
        typed<{ dv: Vec3; main?: boolean; throttle?: number }>(
          "Make a change of velocity: { dv: [x,y,z] what is still to be made (m/s, world axes), main?: the main engine makes it, else RCS, throttle?: how far to open it for that, 0 to 1 }. Say it again as it shrinks",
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
        ["pitch", "yaw", "roll", "throttle", "hold", "place", "push", "point"]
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
