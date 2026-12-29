import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import test from "node:test";
import { Flight } from "../src/sim/flight";
import { compile } from "../src/vessel/craft";
import { readDesign } from "../src/vessel/readDesign";
import { EXAMPLES } from "../src/vessel/stock";
import {
  PLAN,
  migrate,
  DESIGN_STEPS,
  lift,
  FLIGHT_STEPS,
  VERSION,
  WORLD_STEPS,
} from "../src/world/migrate";
import {
  fromFile,
  fromText,
  newWorld,
  opened,
  toFile,
  type Contents,
} from "../src/world/store";
import {
  ROOTS,
  diff,
  schemaLines,
  shapes,
  type Kind,
  type Shape,
} from "./shapes";

/** How the online world's rows are brought along: the open game has none. */
const [online] = Object.values(
  import.meta.glob<{
    ROWS: number;
    ROW_STEPS: unknown[];
    liftRow(
      v: number | undefined,
      row: Record<string, any>,
      kind: "common" | "ship",
    ): Record<string, any>;
  }>("../src/online/rows.ts", { eager: true }),
);
const VERSIONS: Record<Kind, number> = { ...VERSION, rows: online?.ROWS ?? 1 };
/**
 * Saved worlds from each version still open, with everything that must be carried carried; and the shape of what is saved
 * has not changed without its version being raised and a step written (src/world/migrate.ts says what to do).
 * Catches: an update that quietly drops or garbles what players have earned or flown, which nobody sees until they are gone.
 * `SPACECASE_WRITE=1 npm test` records a new shape and writes the worlds of a new version.
 */
const DIR = "test/worlds";
const WRITE = !!process.env.SPACECASE_WRITE;
const HOW =
  "Then run `SPACECASE_WRITE=1 npm test` and commit test/worlds. See src/world/migrate.ts.";

/** What a world holds that must come through an update with the same values. Whoever moves a field updates this to read it from the new place, not the values. */
function facts(c: Contents) {
  const w = c.world;
  return JSON.parse(
    JSON.stringify({
      name: w.name,
      level: w.level,
      t: w.t,
      agency: w.agency,
      sites: w.sites,
      crew: w.crew,
      flags: w.flags,
      things: w.things,
      stock: w.stock,
      data: w.data,
      designs: c.designs.map((d) => ({ hash: d.hash, craft: d.craft })),
      ships: c.vessels.map((v) => ({
        id: v.id,
        name: v.name,
        design: v.design,
        aboard: v.state.crew?.aboard.map((p) => p.id),
      })),
    }),
  );
}

/**
 * The online world's rows as the server keeps them (src/online/store.ts: the "common" text and each ship's save), read as
 * the page reads them. What must come through: the same values.
 */
function rowFacts(rows: {
  common: string;
  ships: { id: string; save: string }[];
}) {
  const lifted = (text: string, kind: "common" | "ship") => {
    const { v, ...rest } = fromText(text);
    return online.liftRow(v, rest, kind);
  };
  const c = lifted(rows.common, "common");
  return JSON.parse(
    JSON.stringify({
      common: {
        name: c.name,
        crew: c.crew,
        flags: c.flags,
        data: c.data,
        site: c.site,
        home: c.home,
        plugins: c.plugins,
      },
      ships: rows.ships.map((s) => {
        const r = lifted(s.save, "ship");
        const state = lift(r.state);
        return {
          id: s.id,
          mode: state.mode,
          body: state.body,
          aboard: state.crew?.aboard.map((p) => p.id),
          flown: r.flown,
        };
      }),
    }),
  );
}

/** A world as the game of version 1 saved it. */
function make(): Record<string, Contents> {
  const craft = compile(EXAMPLES[0]);
  const f = new Flight(craft);
  for (let i = 0; i < 600; i++) f.tick(1 / 60);
  const world = (name: string) => {
    const w = newWorld(name);
    w.id = name;
    w.created = w.saved = 1;
    w.crew = {
      hired: [{ id: "c1", name: "Ada", role: "pilot" }],
      log: {},
    } as never;
    w.data = {
      progress: { money: 1234, learned: ["a", "b"] },
      story: { notes: ["n1"] },
    };
    return w;
  };
  const design = { hash: "d1", craft: EXAMPLES[0] };
  const ship = (state: ReturnType<Flight["save"]>) => ({
    id: "s1",
    name: "Ranger",
    design: "d1",
    state,
    rolledOut: 0,
    flown: true,
  });
  const pad = world("pad");
  const air = world("air");
  const ex = ship(f.save());
  air.revert = {
    vessel: "s1",
    craft: EXAMPLES[0],
    launch: { t: 0, vessels: [ship(new Flight(craft).save())] },
    marks: [{ t: 5, label: "Climb", vessels: [ex], save: ex.state }],
  };
  return {
    pad: {
      world: pad,
      vessels: [ship(new Flight(craft).save())],
      designs: [design],
    },
    air: { world: air, vessels: [ex], designs: [design] },
  };
}

const sets = (): number[] =>
  (existsSync(DIR) ? readdirSync(DIR) : [])
    .filter((d) => /^v\d+$/.test(d))
    .map((d) => Number(d.slice(1)))
    .sort((a, b) => a - b);
const worldsOf = (v: number) =>
  readdirSync(`${DIR}/v${v}`).map((f) => `${DIR}/v${v}/${f}`);

if (WRITE) {
  // The worlds of a new version are the older ones, brought along.
  mkdirSync(DIR, { recursive: true });
  const have = sets();
  const top = Object.values(VERSIONS).reduce((a, b) => a + b) - 3;
  if (!have.includes(top)) {
    mkdirSync(`${DIR}/v${top}`, { recursive: true });
    if (!have.length) {
      for (const [n, c] of Object.entries(make()))
        writeFileSync(
          `${DIR}/v${top}/${n}.json`,
          JSON.stringify({ facts: facts(c), file: toFile(c) }, null, 1) + "\n",
        );
    } else
      for (const f of worldsOf(have.at(-1)!)) {
        const text = readFileSync(f, "utf8");
        const { facts: was, file } = JSON.parse(text);
        // One that is no world (rows.json) goes across as it is.
        writeFileSync(
          `${DIR}/v${top}/${f.split("/").pop()}`,
          file === undefined
            ? text
            : JSON.stringify(
                { facts: was, file: toFile(opened(fromText(file))) },
                null,
                1,
              ) + "\n",
        );
      }
  }
  // Worlds the game really saved (its own Export, names taken out) wait in test/worlds/new, and are kept as of this version.
  const incoming = `${DIR}/new`;
  for (const f of existsSync(incoming) ? readdirSync(incoming) : []) {
    const file = readFileSync(`${incoming}/${f}`, "utf8");
    const { rows } = JSON.parse(file);
    mkdirSync(`${DIR}/v${top}`, { recursive: true });
    writeFileSync(
      `${DIR}/v${top}/${f}`,
      JSON.stringify(
        rows
          ? { facts: rowFacts(rows), rows }
          : { facts: facts(opened(fromText(file))), file },
        null,
        1,
      ) + "\n",
    );
    unlinkSync(`${incoming}/${f}`);
  }
  writeFileSync(
    `${DIR}/shape.json`,
    JSON.stringify(
      { version: VERSIONS, shapes: shapes(), schema: schemaLines() },
      null,
      1,
    ) + "\n",
  );
}

test("saved worlds of every version still open with everything carried", () => {
  assert.equal(
    WORLD_STEPS.length,
    VERSION.world - 1,
    `WORLD_STEPS needs ${VERSION.world - 1} steps, one from each version to the next.`,
  );
  assert.equal(
    FLIGHT_STEPS.length,
    VERSION.flight - 1,
    `FLIGHT_STEPS needs ${VERSION.flight - 1} steps.`,
  );
  assert.equal(
    DESIGN_STEPS.length,
    VERSION.design - 1,
    `DESIGN_STEPS needs ${VERSION.design - 1} steps.`,
  );
  if (online) {
    assert.equal(
      online.ROW_STEPS.length,
      online.ROWS - 1,
      `ROW_STEPS needs ${online.ROWS - 1} steps.`,
    );
    assert.throws(
      () => online.liftRow(online.ROWS + 1, {}, "ship"),
      /newer version/,
      "an old page must refuse a newer row",
    );
  }
  const top = Object.values(VERSIONS).reduce((a, b) => a + b) - 3;
  assert.ok(
    sets().includes(top),
    `There are no saved worlds for version ${top} in ${DIR}. ${HOW}`,
  );
  for (const v of sets())
    for (const f of worldsOf(v)) {
      const { facts: was, file, rows } = JSON.parse(readFileSync(f, "utf8"));
      if (rows) {
        if (!online) continue;
        assert.deepEqual(
          rowFacts(rows),
          was,
          `${f}: the online world's rows no longer read the same. Fix the step for rows (ROW_STEPS) so the values come through.`,
        );
        continue;
      }
      const c = opened(fromText(file));
      assert.deepEqual(
        facts(c),
        was,
        `${f}: something that must be carried is different after the update. Fix the step (or the reading of the old save) so the values come through; never delete or reset them.`,
      );
      assert.doesNotThrow(
        () => fromFile(file),
        `${f} no longer opens as a file`,
      );
    }
});

test("what is saved has not changed without a version and a step", () => {
  if (!existsSync(`${DIR}/shape.json`))
    assert.fail(`${DIR}/shape.json is missing. ${HOW}`);
  const rec = JSON.parse(readFileSync(`${DIR}/shape.json`, "utf8")) as {
    version: Record<Kind, number>;
    shapes: Record<Kind, Shape>;
    schema: string[];
  };
  const now = shapes();
  const problems: string[] = [];
  for (const kind of Object.keys(ROOTS) as Kind[]) {
    if (kind === "rows" && !online) continue; // the open game has none
    const d = diff(rec.shapes[kind] ?? {}, now[kind]);
    if (d.removed.length && VERSIONS[kind] <= rec.version[kind])
      problems.push(
        `Saved ${kind} data lost or changed: ${d.removed.join(", ")}. Add instead of change. If it has to change: raise ${kind === "rows" ? "ROWS in src/online/rows.ts" : `VERSION.${kind} in src/world/migrate.ts`} to ${rec.version[kind] + 1} and add a step to ${kind === "rows" ? "ROW" : kind.toUpperCase()}_STEPS that brings an older save along, without losing anything.`,
      );
    else if (d.requiredAdded.length)
      problems.push(
        `New required field in saved ${kind} data: ${d.requiredAdded.join(", ")}. Make it optional (older saves have none), or write a step.`,
      );
    else if (d.added.length || d.removed.length)
      problems.push(
        `Saved ${kind} data changed (${[...d.added, ...d.removed].join(", ")}).`,
      );
  }
  const old = schemaLines();
  const was = rec.schema;
  if (was.length && old.length && was.some((h, i) => old[i] !== h))
    problems.push(
      "A deployed line of SCHEMA in server/schema.ts was changed. Never change one: add a new line after it.",
    );
  else if (old.length !== was.length && old.length)
    problems.push("SCHEMA in server/schema.ts has new lines.");
  assert.equal(problems.length, 0, `\n${problems.join("\n")}\n${HOW}\n`);
});

test("a flight that can't be carried goes back: checkpoint, else last stop, else base", () => {
  // A step that can't read a flight with this throttle stands for a change that can't carry some ships.
  const BAD = 0.123;
  const plan = {
    ...PLAN,
    version: { ...PLAN.version, flight: 2 },
    flight: [
      (s: { throttle: number }) => {
        if (s.throttle === BAD) throw new Error("unreadable");
      },
    ] as never,
  };
  const { file } = JSON.parse(readFileSync(`${DIR}/v1/air.json`, "utf8"));
  const c = opened(fromText(file));
  const ship = (id: string, throttle: number) => ({
    ...structuredClone(c.vessels[0]),
    id,
    name: id,
    state: { ...structuredClone(c.vessels[0].state), throttle, ver: 1 },
  });
  const [kept, stop, base, older] = ["kept", "stop", "base", "older"].map(
    (id) => ship(id, BAD),
  );
  const at = (v: typeof kept, throttle: number) => ({
    ...v,
    state: { ...v.state, throttle },
  });
  const mark = (label: string, vs: (typeof kept)[]) => ({
    t: 1,
    label,
    vessels: vs,
    save: ship("x", 0.5).state,
  });
  c.vessels = [kept, stop, base, older];
  // "kept" and "older" have checkpoints: the newest of "older" is unreadable, so its older one is the one.
  stop.safe = { label: "Orbit", was: at(stop, 0.5) };
  c.world.revert!.marks = [
    mark("Old", [at(kept, 0.5), at(older, 0.4)]),
    mark("New", [at(older, BAD)]),
  ];
  const m = migrate(c, plan);
  const by = (id: string) => c.vessels.find((v) => v.id === id)?.state.throttle;
  assert.equal(by("kept"), 0.5, "the checkpoint comes before anything else");
  assert.equal(
    by("older"),
    0.4,
    "the latest checkpoint that can be read, not one that can't",
  );
  assert.equal(by("stop"), 0.5, "no checkpoint: where it last stood still");
  assert.deepEqual(
    m.home.map((v) => v.id),
    ["base"],
    "nothing to go back to: it is recovered at its base",
  );
  assert.equal(
    by("base"),
    undefined,
    "a ship that can't be read stays out of the world",
  );
  assert.equal(
    m.notes.length,
    4,
    "the player is told of each ship in one line",
  );
});

/**
 * A version or a mod's update can take a point away while a ship still has a part on it. If loading dropped or refused that
 * part, the player's own ship, or another player's in flight, would lose it without a word.
 */
test("a part on a point that is gone stays on the ship", () => {
  const c = structuredClone(EXAMPLES[0]);
  const last = c.parts[c.parts.length - 1];
  const id = Math.max(...c.parts.map((p) => p.id)) + 1;
  c.parts.push({ ...last, id, parent: c.parts[0].id, node: "gone", sym: 0 });
  assert.equal(compile(c).parts.length, c.parts.length);
  assert.equal(
    readDesign(JSON.stringify(c), () => true)?.parts.length,
    c.parts.length,
  );
});
