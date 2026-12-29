// How our ships do what each is for (scripts/fleet.ts): one row for each, with what misses its mark. By hand only:
//   npm run fleet                               all of them
//   npm run fleet -- --only Osprey,Swallow      some
//   npm run fleet -- --sim                      what is forecast against the same flown by the sim, for a few ships (--only: others)
//   npm run fleet -- --scale 0.5                as if the worlds were that much of real size (src/config.ts, SYSTEM_SCALE)
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";

const args = process.argv.slice(2);
const given = {};
for (let i = 0; i < args.length; i++)
  given[args[i].slice(2)] = args[i] === "--sim" || args[++i];

const root = fileURLToPath(new URL("..", import.meta.url));
const outDir = `${root}node_modules/.fleet/${given.scale ?? "own"}`;
await build({
  root,
  configFile: false,
  publicDir: false,
  logLevel: "error",
  build: {
    ssr: true,
    outDir,
    emptyOutDir: true,
    rollupOptions: { input: { fleet: "scripts/fleet.ts" } },
  },
  plugins: [
    // (the mods' code, which has nothing to say here)
    {
      name: "mods",
      enforce: "pre",
      load: (id) => (id.endsWith("?mod") ? "export default {}" : undefined),
    },
    {
      name: "scale",
      transform: (code, id) =>
        given.scale && id.endsWith("src/config.ts")
          ? code.replace(
              /SYSTEM_SCALE = [\d.]+/,
              `SYSTEM_SCALE = ${Number(given.scale)}`,
            )
          : undefined,
    },
  ],
});
const {
  allowed,
  FIELD,
  MARKS,
  PLANE_MARKS,
  ROTATE,
  STALE,
  WORTH,
  against,
  cardFor,
  fleet,
  misses,
} = await import(pathToFileURL(`${outDir}/fleet.js`));
const say = (x) =>
  x === undefined
    ? ""
    : !Number.isFinite(x)
      ? "never"
      : Math.abs(x) < 10
        ? x.toFixed(x < 3 && x > -1 ? 2 : 1)
        : Math.round(x).toString();
const print = (cells) => {
  const wide = cells[0].map((_, i) =>
    Math.max(...cells.map((r) => r[i].length)),
  );
  for (const r of cells)
    console.log(
      r.map((x, i) => (i ? x.padStart(wide[i]) : x.padEnd(wide[i]))).join("  "),
    );
};
const only = given.only?.split(",");
if (given.sim) {
  const share = (x) => `${(100 * x).toFixed(1)}%`;
  print([
    ["", "", "forecast", "sim", "off", "allowed"],
    ...against(only).map((row) => {
      const { name, what, forecast, sim } = row;
      const off = forecast / sim - 1;
      const most = allowed(row);
      const bad = !(Math.abs(forecast - sim) <= most);
      const is = share(off) + (bad ? "!" : "");
      return [name, what, say(forecast), say(sim), is, share(most / sim)];
    }),
  ]);
  console.log("\n!: further off than allowed (ALLOWED, scripts/fleet.ts)");
  process.exit();
}
const { rockets, hops, planes, steps, lifts, stops, flaps, grounds, gear } =
  fleet(only);
/** A table of what has marks, and under it what there is to say of each. */
const table = (rows, marks, name) => {
  if (!rows.length) return;
  const of = Object.keys(marks);
  print([
    ["", ...of],
    ...rows.map((w) => {
      const bad = misses(w.is, marks);
      return [
        name(w),
        ...of.map((m) => say(w.is[m]) + (bad.includes(m) ? "!" : "")),
      ];
    }),
  ]);
  console.log("");
  for (const w of rows) console.log(`${name(w)}: ${w.notes.join("; ")}`);
  console.log("");
  for (const [m, x] of Object.entries(marks))
    console.log(
      `  ${m.padEnd(8)} ${x.is}${x.least !== undefined ? `, ${x.least} at least` : ""}${x.most !== undefined ? `, ${x.most} at most` : ""}: ${x.why}`,
    );
  console.log("");
};
table(rockets, MARKS, (w) => `${w.name}, ${w.job}`);
table(planes, PLANE_MARKS, (w) => `${w.name} ${w.mode}`.trim());
if (steps.length) {
  const both = (l, k) => l.goes.map((g) => say(g[k])).join(" > ");
  print([
    ["", "", "leaves at, m/s", "run, m", "shorter by", "takes off with"],
    ...steps.map((l) => [
      l.name,
      l.load,
      both(l, "v"),
      both(l, "x") + (l.goes.some((g) => g.tail) ? ", tail strikes!" : ""),
      `${Math.round(100 * l.saves)}%`,
      (l.set ? "a step" : "flaps in") + (l.set === l.picks ? "" : "!"),
    ]),
  ]);
  console.log(
    `\nTakeoff with flaps in > a step out, the nose lifted at ${ROTATE} times the slowest it leaves the ground at, and what it takes off with in stock.ts: a step where that makes the run at least ${100 * WORTH}% shorter, or where the long runway has no margin without. !: that is no longer what the rule picks\n`,
  );
}
if (lifts.length) {
  print([
    [
      "",
      "",
      "leaves at, m/s",
      "after, m",
      `times ${ROTATE}`,
      "kept",
      "off",
      "should say",
    ],
    ...lifts.map((l) => {
      const to = ROTATE * l.least;
      const off = l.lifts === undefined ? "" : (l.lifts - to).toFixed(1);
      return [
        l.name,
        l.load,
        Number.isFinite(l.least) ? l.least.toFixed(1) : "never",
        say(l.run),
        say(to),
        say(l.lifts),
        off,
        off && l.lifts !== cardFor(l.least) ? `${say(cardFor(l.least))}!` : "",
      ];
    }),
  ]);
  console.log(
    "\nThe slowest each leaves the ground at in the sim and climbs on, and the speed kept in stock.ts to lift the nose at, which its card says and Mission Control goes by. !: what is kept is off by more than rounding\n",
  );
  print([
    ["", "", "run, m", "kept", `times ${FIELD}`, "card", "runway", "fits"],
    ...lifts.map((l) => {
      const needs = FIELD * l.takes;
      return [
        l.name,
        l.load,
        say(l.takes),
        l.kept === undefined
          ? ""
          : say(l.kept) +
            (Math.abs(l.kept - l.takes) <= STALE * l.takes ? "" : "!"),
        say(needs),
        say(l.cardRun) + (l.cardRun < needs ? "!" : ""),
        say(l.runway),
        needs <= l.runway ? "yes" : l.takes <= l.runway ? "in margin!" : "no!",
      ];
    }),
  ]);
  console.log(
    `\nFrom standstill to wheels off with the nose lifted at what its card says, the run kept for it in stock.ts, the runway its card says it needs, and what is ahead of where it starts. !: what is kept is more than ${100 * STALE}% off, the card is short, or the runway is. in margin: it gets off, with less than the margin to spare\n`,
  );
}
if (stops.length) {
  print([
    [
      "",
      "",
      "comes in, m/s",
      "touches at",
      "sinking",
      "to stop, m",
      "kept",
      `times ${FIELD}`,
      "card",
      "takes off from",
      "m",
      "stops there",
    ],
    ...stops.map((l) => {
      const needs = FIELD * l.run;
      return [
        l.name,
        l.load,
        say(l.at),
        say(l.touch),
        say(l.sink),
        say(l.run),
        l.kept === undefined
          ? ""
          : say(l.kept) +
            (Math.abs(l.kept - l.run) <= STALE * l.run ? "" : "!"),
        say(needs),
        say(l.card) + (l.card < needs ? "!" : ""),
        l.kind,
        say(l.room),
        needs <= l.room ? "yes" : l.run <= l.room ? "in margin!" : "no!",
      ];
    }),
  ]);
  console.log(
    `\nFrom the first touch to a standstill on tarmac with the brakes on, the flaps out to land and in from there, set down at the start of the runway: only the last few metres down are flown, the run kept for it in stock.ts (the longer of light and as it starts), and the shortest paved runway that takes its takeoff with that load. !: what is kept is more than ${100 * STALE}% off, its card is short, or it doesn't stop there. in margin: it stops, with less than the margin to spare\n`,
  );
}
if (flaps.length) {
  const both = (l, k) => l.halts.map((h) => say(h[k])).join(" > ");
  print([
    [
      "",
      "",
      "slowest, m/s",
      "touches at",
      "to stop, m",
      "nose, degrees",
      "higher, m",
      "most g",
    ],
    ...flaps.map((l) => [
      l.name,
      l.load,
      both(l, "slow"),
      both(l, "touch"),
      both(l, "run"),
      say(l.nose),
      say(l.higher),
      say(l.most),
    ]),
  ]);
  console.log(
    "\nFlaps in > all the way out, on tarmac; and what putting them out does in 5 s of level flight in plane mode\n",
  );
}
if (grounds.length) {
  const kinds = ["grass", "gravel", "airstrip", "runway"];
  const kept = (l, i) =>
    say(l.kept?.[i]) +
    (Math.abs((l.kept?.[i] ?? NaN) - l.runs[i]) <= STALE * l.runs[i]
      ? ""
      : "!");
  print([
    ["", "", "to take off, m", "kept", "to stop, m", "kept", ...kinds],
    ...grounds.map((l) => [
      l.name,
      l.of,
      say(l.runs[0]),
      kept(l, 0),
      say(l.runs[1]),
      kept(l, 1),
      ...kinds.map((k) => (k in l.fits ? (l.fits[k] ? "yes" : "no") : "")),
    ]),
  ]);
  console.log(
    `\nOn each surface (terrain/ground.ts), hold empty: the takeoff run with tanks full, the longer stop of light and full, what is kept for them in stock.ts, and which runways take the longer of the two with ${Math.round(100 * FIELD - 100)}% more. !: what is kept is more than ${100 * STALE}% off\n`,
  );
}
if (gear.length) {
  const share = (x) => (x < 10 ? x.toFixed(2) : Math.round(x).toString());
  print([
    ["", "", "down at, m/s", "takes, m/s", "Easy", "Standard", "Hard"],
    ...gear.map((l) => [
      l.name,
      l.load,
      l.sink ? say(l.sink) : "as it lands",
      l.says.map((x) => (Number.isFinite(x) ? x.toFixed(1) : "?")).join(" / "),
      ...l.got.map(
        (g) =>
          `${share(g.bore)} ${g.fate}${!l.sink && g.fate !== "holds" ? "!" : ""}`,
      ),
    ]),
  ]);
  console.log(
    "\nWhat coming down does to its wheels or legs on each level: the most that one of them bore, times what it takes (up to 1 it holds, to 1.5 it is bent, to 2.5 it folds, past that it is torn off), and what the ship's own figure says it takes. !: a landing as it should be broke something\n",
  );
}
for (const h of hops)
  console.log(
    `${h.name}: push ${say(h.pad)}; up to ${h.tops.map(([l, km]) => `${Math.round(km)} km ${l}`).join(", ")}${h.chute ? `; comes down at ${say(h.chute)} m/s` : ""}`,
  );
console.log("\n!: misses its mark");
