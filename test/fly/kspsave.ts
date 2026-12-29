// @ts-nocheck: a tool to measure with, not part of the game
/**
 * A saved game of KSP's made into a world: ship by ship, what the save had against what the world has. People, fuel and charge
 * (%, as our tanks and batteries are of other sizes), cargo (kg), engines lit, parachutes used, things in lockers. Then every ship
 * is loaded as the game loads it and flown on for a while. SAVE=.../persistent.sfs node test/fly/run.mjs kspsave   (SECS=60: how long)
 */
import fs from "node:fs";
import { Flight } from "/src/sim/flight";
import { kids, num, readCfg, val, vals } from "/src/ksp/cfg";
import { flightsIn } from "/src/ksp/savedGame";
import { worldFromSave } from "/src/ksp/saveWorld";
import { unitKg } from "/src/ksp/works";
import { compile } from "/src/vessel/craft";
import { migrate } from "/src/world/migrate";
import { fromFile, toFile } from "/src/world/store";

const FUEL =
  /^(LiquidFuel|Oxidizer|SolidFuel|MonoPropellant|XenonGas|ElectricCharge)$/;
const pct = (a, b) => (b > 0 ? `${Math.round((100 * a) / b)}%` : "-");
const sum = (o: Record<string, number> | number[]) =>
  Object.values(o).reduce((a, b) => a + b, 0);
const count = (a, f) => a.filter(f).length;

/** Of one vessel of the file, read apart from the game's own reader. */
function inFile(v) {
  const parts = kids(v, "PART");
  const mods = parts.flatMap((p) => kids(p, "MODULE"));
  const named = (re) => mods.filter((m) => re.test(val(m, "name") ?? ""));
  const res = {};
  for (const r of parts.flatMap((p) => kids(p, "RESOURCE"))) {
    const e = (res[val(r, "name")] ??= [0, 0]);
    e[0] += num(r, "amount", 0);
    e[1] += num(r, "maxAmount", 0);
  }
  const share = (...n) => {
    const on = n.map((k) => res[k] ?? [0, 0]);
    return pct(
      on.reduce((a, x) => a + x[0], 0),
      on.reduce((a, x) => a + x[1], 0),
    );
  };
  const chutes = named(/^ModuleParachute$/);
  return {
    people: parts.reduce((n, p) => n + vals(p, "crew").length, 0),
    fuel: share("LiquidFuel", "Oxidizer"),
    solid: share("SolidFuel"),
    mono: share("MonoPropellant"),
    charge: share("ElectricCharge"),
    cargo: Math.round(
      Object.entries(res)
        .filter(([k]) => !FUEL.test(k))
        .reduce((a, [k, x]) => a + x[0] * (unitKg(k) ?? 0), 0),
    ),
    lit: count(
      named(/^ModuleEngines/),
      (m) => val(m, "EngineIgnited") === "True",
    ),
    chutes: count(
      chutes,
      (m) => !/^(STOWED|ACTIVE)$/.test(val(m, "persistentState") ?? ""),
    ),
    things: named(/Inventory/)
      .flatMap((m) => kids(m, "STOREDPARTS"))
      .flatMap((s) => kids(s, "STOREDPART"))
      .reduce((n, s) => n + num(s, "quantity", 1), 0),
  };
}
function inWorld(def, s) {
  const by = (re) => {
    const at = def.pools.flatMap((p, i) =>
      re.test(p.fuel ?? "") ? [[s.prop[i], p.cap]] : [],
    );
    return pct(
      at.reduce((a, x) => a + x[0], 0),
      at.reduce((a, x) => a + x[1], 0),
    );
  };
  const f = new Flight(def);
  f.restore(s, "");
  return {
    people: (s.crew?.aboard.length ?? 0) + (s.crew?.out.length ?? 0),
    fuel: by(/^(?!solid)/),
    solid: by(/^solid$/),
    mono: pct(s.rcsProp, f.rcs.rcsCap()),
    charge: s.power ? pct(s.power.charge, f.power.powerCap()) : "endless",
    cargo: Math.round(sum({ ...s.stores, xenon: 0 })),
    lit: count(
      f.engines.engs,
      (e) =>
        f.engines.litOn(e) ||
        (e.stage >= 0 && e.stage < s.stageIdx && !s.engOff.includes(e.part)),
    ),
    chutes: count(s.chuteT, (t) => !Number.isNaN(t)),
    things: def.parts.reduce(
      (n, p, i) => n + sum((s.inv?.[i] ?? p.inv ?? []).map((x) => x.n)),
      0,
    ),
  };
}

export function main() {
  const file = process.env.SAVE;
  if (!file) return console.log("SAVE is not set: a persistent.sfs of KSP's");
  const text = fs.readFileSync(file, "utf8");
  const game = readCfg(text).nodes[0];
  const all = kids(kids(game, "FLIGHTSTATE")[0], "VESSEL");
  const flights = [...flightsIn(text)].filter((f) => f.craft);
  const { contents: made, notes } = worldFromSave("check", flights);
  // (as it is read again: what isn't sound is dropped there)
  const contents = fromFile(toFile(made));
  const designs = new Map(contents.designs.map((d) => [d.hash, d.craft]));
  const left = [...contents.vessels];
  const tot = [{}, {}];
  const line = (a) =>
    console.log(
      a.map((x, i) => (i ? String(x).padStart(13) : x.padEnd(26))).join(""),
    );
  const keys = Object.keys(inFile(all[0]));
  line(["save > world", ...keys, "stage"]);
  for (const v of all) {
    const was = inFile(v);
    const k = left.findIndex((x) => x.name === val(v, "name"));
    // (the rest of a flight's junk has nobody aboard, and is not brought)
    const built = flights.some((f) => f.name === val(v, "name"));
    if (!built || k < 0 || (val(v, "type") === "Debris" && !was.people)) {
      if (was.people)
        line([`(${val(v, "type")}) ${val(v, "name")}`, was.people]);
      if (was.people) tot[0].people = (tot[0].people ?? 0) + was.people;
      continue;
    }
    const [ship] = left.splice(k, 1);
    const def = compile(designs.get(ship.design));
    const s = ship.state;
    const now = inWorld(def, s);
    for (const [i, x] of [was, now].entries())
      for (const key of keys)
        if (typeof x[key] === "number")
          tot[i][key] = (tot[i][key] ?? 0) + x[key];
    line([
      ship.name.slice(0, 25),
      ...keys.map((key) => `${was[key]}>${now[key]}`),
      `${val(v, "stg")}>${s.stageIdx}/${def.nStages}`,
    ]);
    const f = new Flight(def);
    f.restore(structuredClone(s), "");
    const secs = +(process.env.SECS ?? 60);
    const [h, crew] = [f.altitude, f.crew.aboard.length];
    for (let i = 0; i < 60 * secs && f.mode !== "destroyed"; i++)
      f.tick(1 / 60);
    if (
      f.mode === "destroyed" ||
      f.lost.size !== s.lost.length ||
      f.crew.aboard.length !== crew ||
      (s.mode === "landed" && Math.abs(f.altitude - h) > 5)
    )
      console.log(
        `   after ${secs} s: ${f.mode}, ${f.lost.size} parts lost, moved ${(f.altitude - h).toFixed(1)} m: ${f.message}`,
      );
  }
  line([
    "total",
    ...keys.map((k) =>
      tot[0][k] === undefined ? "" : `${tot[0][k]}>${tot[1][k]}`,
    ),
  ]);
  const home = kids(kids(game, "ROSTER")[0], "KERBAL").filter(
    (k) => val(k, "type") === "Crew" && val(k, "state") === "Available",
  );
  const aboard = new Set(
    contents.vessels.flatMap((v) =>
      (v.state.crew?.aboard ?? []).map((c) => c.id),
    ),
  );
  console.log(
    `at the space center: ${home.length} > ${count(contents.world.crew.hired, (c) => !aboard.has(c.id))}`,
  );
  console.log(
    `migrate says: ${JSON.stringify(migrate(structuredClone(contents))?.notes ?? [])}`,
  );
  console.log(`notes (${notes.length}):`);
  for (const n of notes) console.log(`  ${n}`);
}
