// @ts-nocheck: a tool, not part of the game
/**
 * Lays the roads of Tellus and writes src/terrain/roadList.ts: several minutes. node test/fly/run.mjs roads
 * From every place to the two nearest; then whatever joins two networks that hang apart, the shortest first; then highways from
 * each city to the two that are nearest by road, on through the towns between.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import { cities } from "/src/terrain/height";
import {
  apart,
  course,
  every,
  gate,
  gentle,
  KINDS,
  LONGEST,
  nearest,
} from "/src/terrain/roads";

const TRIES = 10;
/** Processes at it at once. */
const HANDS = 3;
/** m: to join two networks. */
const JOINS = 100_000;
export async function main() {
  const t0 = performance.now();
  const all = every();
  const nCity = cities().length;
  const n = new Map(all.map((c, i) => [c, i]));
  const key = (i, j) => (i < j ? i * all.length + j : j * all.length + i);
  /** The way between two places as this kind of road; null: there is none. */
  const tried = new Map();
  const lay = (i, j, kind) => {
    if (i > j) [i, j] = [j, i];
    const k = key(i, j) * 2 + kind;
    if (!tried.has(k)) {
      const [g, h] = [gate(all[i], all[j].dir), gate(all[j], all[i].dir)];
      const w = gentle(g, h, KINDS[kind].steep, TRIES, undefined, 20_000);
      let km = 0;
      if (w) {
        const at = course(g, h, w);
        for (let x = 1; x < at.length; x++) km += apart(at[x - 1], at[x]) / 1e3;
      }
      tried.set(k, w && { i, j, kind, w, km });
    }
    return tried.get(k);
  };
  // One of the processes: lays those it is given, and is done.
  const mine = process.env.ROADS_PART;
  if (mine) {
    const jobs = JSON.parse(fs.readFileSync(mine, "utf8"));
    for (const [i, j, kind] of jobs) lay(i, j, kind);
    fs.writeFileSync(mine, JSON.stringify([...tried]));
    return;
  }
  /** All of these, by several processes. */
  const layAll = async (jobs) => {
    const parts = Array.from({ length: HANDS }, (_, h) =>
      jobs.filter((_, x) => x % HANDS === h),
    );
    const got = await Promise.all(
      parts.map(
        (p, h) =>
          new Promise((ok, no) => {
            const file = `node_modules/.fly/roads-${process.pid}-${h}.json`;
            fs.writeFileSync(file, JSON.stringify(p));
            const env = { ...process.env, ROADS_PART: file };
            spawn(process.execPath, ["test/fly/run.mjs", "roads"], {
              env,
              stdio: "inherit",
            }).on("exit", (bad) => {
              if (bad) return no(new Error(`stopped: ${bad}`));
              ok(JSON.parse(fs.readFileSync(file, "utf8")));
              fs.rmSync(file);
            });
          }),
      ),
    );
    for (const [k, w] of got.flat()) tried.set(k, w);
  };
  const up = all.map((_, i) => i);
  const root = (i) => (up[i] === i ? i : (up[i] = root(up[i])));
  const roads = new Map();
  const add = (r) => {
    roads.set(key(r.i, r.j), r);
    up[root(r.i)] = root(r.j);
  };
  const edges = new Map();
  all.forEach((a, i) =>
    nearest(a.dir, 8, a).forEach((b, rank) => {
      const m = apart(a.dir, b.dir);
      const j = n.get(b);
      if (m > JOINS) return;
      const had = edges.get(key(i, j));
      edges.set(key(i, j), { i, j, m, rank: Math.min(rank, had?.rank ?? 99) });
    }),
  );
  const sorted = [...edges.values()].sort((a, b) => a.m - b.m);
  await layAll(
    sorted.filter((e) => e.rank < 2 && e.m < LONGEST).map((e) => [e.i, e.j, 0]),
  );
  for (const e of sorted) {
    const r = e.rank < 2 && e.m < LONGEST && lay(e.i, e.j, 0);
    if (r) add(r);
  }
  const groups = () => new Set(all.map((_, i) => root(i))).size;
  console.log(
    "near ones",
    roads.size,
    "groups",
    groups(),
    "s",
    ((performance.now() - t0) / 1e3).toFixed(0),
  );
  await layAll(
    sorted.filter((e) => root(e.i) !== root(e.j)).map((e) => [e.i, e.j, 0]),
  );
  for (const e of sorted) {
    if (root(e.i) === root(e.j)) continue;
    const r = lay(e.i, e.j, 0);
    if (r) add(r);
  }
  console.log(
    "joined",
    roads.size,
    "groups",
    groups(),
    "s",
    ((performance.now() - t0) / 1e3).toFixed(0),
  );

  const next = all.map(() => []);
  for (const r of roads.values()) {
    next[r.i].push(r);
    next[r.j].push(r);
  }
  const wide = new Set();
  /** The shortest way by road from a city to another it isn't joined to yet, that can be a highway all along. */
  const reach = (from, but) => {
    for (;;) {
      const far = new Map([[from, 0]]);
      const by = new Map();
      const done = new Set();
      let end = -1;
      for (;;) {
        let k = -1;
        for (const [x, d] of far)
          if (!done.has(x) && (k < 0 || d < far.get(k))) k = x;
        if (k < 0 || far.get(k) > 1500) break;
        done.add(k);
        if (k < nCity && k !== from && !but.has(k)) {
          end = k;
          break;
        }
        for (const r of next[k]) {
          if (tried.get(key(r.i, r.j) * 2 + 1) === null) continue;
          const o = r.i === k ? r.j : r.i;
          const d = far.get(k) + r.km * (wide.has(r) ? 0.6 : 1); // (rather along one there is)
          if (d < (far.get(o) ?? Infinity)) {
            far.set(o, d);
            by.set(o, r);
          }
        }
      }
      if (end < 0) return null;
      const path = [];
      for (let k = end; k !== from;) {
        const r = by.get(k);
        path.push(r);
        k = r.i === k ? r.j : r.i;
      }
      if (path.every((r) => lay(r.i, r.j, 1))) return { end, path };
    }
  };
  let pairs = 0;
  for (let c = 0; c < nCity; c++) {
    const but = new Set();
    for (let q = 0; q < 2; q++) {
      const w = reach(c, but);
      if (!w) break;
      but.add(w.end);
      w.path.forEach((r) => wide.add(r));
      pairs++;
    }
    for (const r of next[c]) if (lay(r.i, r.j, 1)) wide.add(r);
  }
  const out = [...roads.values()].map((r) =>
    wide.has(r) ? lay(r.i, r.j, 1) : r,
  );
  const km = (k) =>
    out
      .filter((r) => r.kind === k)
      .reduce((a, r) => a + r.km, 0)
      .toFixed(0);
  const has = new Set(out.flatMap((r) => [r.i, r.j]));
  const size = new Map();
  for (const i of has) size.set(root(i), (size.get(root(i)) ?? 0) + 1);
  console.log(
    "roads",
    out.length,
    "highways",
    wide.size,
    "km",
    km(0),
    km(1),
    "city pairs",
    pairs,
    "cities on a road",
    [...has].filter((i) => i < nCity).length,
    "towns",
    [...has].filter((i) => i >= nCity).length,
    "networks",
    size.size,
    "biggest",
    [...size.values()]
      .sort((a, b) => b - a)
      .slice(0, 8)
      .join(),
    "s",
    ((performance.now() - t0) / 1e3).toFixed(0),
  );
  const file = "src/terrain/roadList.ts";
  const was = fs.readFileSync(file, "utf8");
  const top = was.slice(0, was.indexOf("= [\n") + 4);
  fs.writeFileSync(
    file,
    `${top}${out
      .sort((a, b) => b.kind - a.kind || a.i - b.i || a.j - b.j)
      .map(
        (r) =>
          `  [${r.i}, ${r.j}, ${r.kind}, "${r.w.map((t) => String.fromCharCode(65 + t)).join("")}"],\n`,
      )
      .join("")}];\n`,
  );
}
