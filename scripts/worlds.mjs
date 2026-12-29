// How every world plays (scripts/playable.ts): one row for each, with what is out of its band and what to change. By hand only:
//   npm run worlds                              the game's own
//   npm run worlds -- --only Tellus,Ochre       some of them
//   npm run worlds -- --scale 0.5               as if all were that much of real size (src/config.ts, SYSTEM_SCALE)
//   npm run worlds -- plugins/farther/worlds/verda.json    and a mod's
//   npm run worlds -- --try '{"Tellus":{"gas":{"nitrogen":45,"argon":34,"oxygen":21}}}'    with another gas, `seaLevelDensity` or `warms`
//   npm run worlds -- --top Tellus=100:argon    how much of its main gas to give up for another so that its air ends there, km
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "vite";

const args = process.argv.slice(2);
const given = {};
const files = [];
for (let i = 0; i < args.length; i++)
  if (args[i].startsWith("--")) given[args[i].slice(2)] = args[++i];
  else files.push(args[i]);

const root = fileURLToPath(new URL("..", import.meta.url));
const outDir = `${root}node_modules/.worlds/${given.scale ?? "own"}`;
await build({
  root,
  configFile: false,
  publicDir: false,
  logLevel: "error",
  build: {
    ssr: true,
    outDir,
    emptyOutDir: true,
    rollupOptions: {
      input: { playable: "scripts/playable.ts", bodies: "src/sim/bodies.ts" },
    },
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
// A mod's worlds, as a worker of the game is given them (src/sim/added.ts).
globalThis.name = JSON.stringify({
  worlds: files.map((f) => ({
    id: `file.${basename(f, ".json")}`,
    mod: f,
    file: JSON.parse(readFileSync(f, "utf8")),
  })),
});
const load = (name) => import(pathToFileURL(`${outDir}/${name}.js`));
const { WORLDS, verdicts } = await load("bodies");
const { BANDS, judge, mixFor, tryAir } = await load("playable");
for (const v of verdicts)
  for (const x of [v.wrong, ...v.notes])
    if (x) console.log(`${v.name ?? v.id}: ${x}`);
const named = (n) => {
  const b = WORLDS.find((x) => x.name === n);
  if (!b) throw new Error(`no world ${n}`);
  return b;
};
if (given.top) {
  const [, name, km, gas] = /^(\w+)=([\d.]+):(.+)$/.exec(given.top);
  const mix = mixFor(named(name), km * 1000, gas);
  console.log(mix ? JSON.stringify(mix) : `No share of ${gas} does that`);
  if (mix) tryAir(named(name), { gas: mix });
}
for (const [n, c] of Object.entries(JSON.parse(given.try ?? "{}")))
  tryAir(named(n), c);

const only = given.only?.split(",");
const rows = WORLDS.filter(
  (b) => !b.star && (!only || only.includes(b.name)),
).map(judge);
const say = (x) =>
  x === undefined
    ? ""
    : !Number.isFinite(x)
      ? "never"
      : Math.abs(x) < 10
        ? x.toFixed(x < 1 && x > -1 ? 2 : 1)
        : Math.round(x).toString();
const of = Object.keys(BANDS);
const cells = [
  ["", ...of],
  ...rows.map((w) => [
    w.name,
    ...of.map(
      (m) => say(w.is[m]) + (w.fails.some((f) => f.of === m) ? "!" : ""),
    ),
  ]),
];
const wide = cells[0].map((_, i) => Math.max(...cells.map((r) => r[i].length)));
for (const r of cells)
  console.log(
    r.map((x, i) => (i ? x.padStart(wide[i]) : x.padEnd(wide[i]))).join("  "),
  );
console.log("\n!: out of its band");
for (const w of rows) {
  if (w.fails.length || w.notes.length)
    console.log(`\n${w.name}: ${w.notes.join("; ")}`);
  for (const f of w.fails)
    console.log(`  ${BANDS[f.of].is} ${say(w.is[f.of])}: ${f.do}`);
}
console.log("\nThe bands");
for (const [m, b] of Object.entries(BANDS))
  console.log(
    `  ${m.padEnd(wide.length ? 9 : 0)} ${b.is}${b.least !== undefined ? `, ${b.least} at least` : ""}${b.most !== undefined ? `, ${b.most} at most` : ""}${b.taste ? " (taste)" : ""}: ${b.why}`,
  );
