// @ts-nocheck: a tool to measure with, not part of the game
/** What a tick of the sim costs with many ships about: 1, 5 and 20 of them, small (Pathfinder L) and of about 200 parts, standing, in the air and in orbit. node test/fly/run.mjs fleet   (ONLY=<part of a row's name>, N=1,5,20) */
import { Flight } from "/src/sim/flight";
import { compile } from "/src/vessel/craft";
import { EXAMPLES } from "/src/vessel/stock";
import { partDef } from "/src/vessel/catalog";
import { attachedAt, orient } from "/src/vessel/craft";
import { propagate } from "/src/sim/kepler";
import { add, cross, norm, qRotate, scale, len } from "/src/sim/vec";
import { set } from "./ap";

/** Pathfinder L with what hangs on its sides nineteen times over: a ship of about 200 parts. */
function big() {
  const c = structuredClone(EXAMPLES.find((x) => x.name === "Pathfinder L"));
  c.name = "Big";
  let id = Math.max(...c.parts.map((p) => p.id));
  const sides = c.parts.filter((p) => /^(ladder|light|gen)\./.test(p.part));
  for (let k = 1; k < 20; k++) {
    const a = (k / 20) * 2 * Math.PI;
    for (const p of sides) {
      const [x, y, z] = p.pos;
      c.parts.push({
        ...structuredClone(p),
        id: ++id,
        sym: 0,
        pos: [
          x * Math.cos(a) + z * Math.sin(a),
          y,
          -x * Math.sin(a) + z * Math.cos(a),
        ],
        rot: p.rot + a,
      });
    }
  }
  return c;
}
/** A ship's shapes as the sim is told them, without the page: each part still on as a hull of 24 points (the page's are the drawn meshes, up to 8 pieces a part: src/render/hulls.ts). */
const hullsOf = (c, { stageIdx }) =>
  c.parts.flatMap((p, part) => {
    if (!attachedAt(c, p.seg, stageIdx)) return [];
    const d = partDef(p.def);
    return [
      {
        part,
        pts: Array.from({ length: 24 }, (_, i) => {
          const a = ((i >> 1) / 12) * 2 * Math.PI;
          const r = Math.max(0.05, i & 1 ? d.rTop : d.rBot);
          return add(
            p.pos,
            orient(p, [r * Math.cos(a), i & 1 ? d.h : 0, r * Math.sin(a)]),
          );
        }),
      },
    ];
  });
/** ms of this process's own time a call, which other work on the computer does not stretch as it does the clock's; and the clock's worst. */
const ms = (f: () => void, n: number) => {
  let worst = 0;
  const from = process.cpuUsage();
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    f();
    worst = Math.max(worst, performance.now() - t);
  }
  const used = process.cpuUsage(from);
  return { mean: (used.user + used.system) / 1000 / n, worst };
};
export function main() {
  const counts = (process.env.N ?? "1,5,20").split(",").map(Number);
  const rows: string[] = [];
  for (const [size, craft] of [
    ["small", EXAMPLES.find((x) => x.name === "Pathfinder L")],
    ["big", big()],
  ] as const) {
    const c = compile(craft);
    for (const n of counts) {
      /** n - 1 others like it: standing `gap` m apart in rows, or along its orbit. */
      const others = (f: Flight, gap: number, side = false) => {
        const s = f.save();
        const list = [];
        for (let k = 1; k < n; k++) {
          let state;
          if (s.mode === "landed") {
            const up = norm(s.pf);
            const e1 = norm(cross(up, [0, 1, 0]));
            const e2 = cross(up, e1);
            const pf = scale(
              norm(
                add(
                  s.pf,
                  add(
                    scale(e1, gap * (k % 5)),
                    scale(e2, gap * Math.floor(k / 5)),
                  ),
                ),
              ),
              len(s.pf),
            );
            state = { ...s, pf, pad: null };
          } else if (side) {
            state = {
              ...s,
              r: add(s.r, scale(qRotate(s.q, [1, 0, 0]), gap * k)),
              mode: "rails",
            };
          } else {
            const at = propagate(s.r, s.v, (gap * k) / len(s.v), f.body.mu);
            state = { ...s, r: at.r, v: at.v, mode: "rails" };
          }
          list.push({
            id: `s${k}`,
            name: `S${k}`,
            how: "mine",
            craft: c,
            hulls: hullsOf(c, { stageIdx: state.stageIdx, mods: {} }),
            state,
            track: null,
          });
        }
        f.crowd.set(list, f.t);
      };
      const run = (
        name: string,
        start: "pad" | "orbit",
        gap: number,
        fly: (f: Flight, i: number) => void,
        ticks = +(process.env.TICKS ?? 300),
        side = false,
      ) => {
        const row = `${size} ${c.parts.length} parts, ${n} ships, ${name}`;
        if (process.env.ONLY && !row.includes(process.env.ONLY)) return;
        const f = new Flight(c);
        f.reset(start, 5000);
        f.hulls = hullsOf(c, { stageIdx: f.stageIdx, mods: {} });
        for (let i = 0; i < 30; i++) f.tick(1 / 60);
        others(f, gap, side);
        let i = 0;
        const tick = ms(() => {
          fly(f, i++);
          f.tick(1 / 60);
        }, ticks);
        const snap = ms(() => f.snapshot(), 50);
        rows.push(
          `${row.padEnd(58)} tick ${tick.mean.toFixed(3)} ms (worst ${tick.worst.toFixed(1)})  snapshot ${snap.mean.toFixed(3)}  ${f.mode}${f.meeting.engaged ? " engaged" : ""} awake ${f.snapshot().others.filter((o) => o.awake).length}`,
        );
      };
      const idle = () => {};
      run("standing, 60 m apart", "pad", 60, idle);
      run("standing, 12 m apart", "pad", 12, idle);
      run("lifting off, 60 m apart", "pad", 60, (f, i) => {
        if (i === 0) f.stageDirect();
        set(f, { throttle: 1 });
      });
      run("lifting off, 12 m apart", "pad", 12, (f, i) => {
        if (i === 0) f.stageDirect();
        set(f, { throttle: 1 });
      });
      run("coasting in orbit, 200 m apart", "orbit", 200, idle);
      run("burning in orbit, 200 m apart", "orbit", 200, (f) =>
        set(f, { throttle: 0.05 }),
      );
      run("coasting in orbit, 8 m beside", "orbit", 8, idle, 300, true);
      run(
        "turning in orbit, 8 m beside",
        "orbit",
        8,
        (f) => set(f, { roll: 1, sas: "off" }),
        300,
        true,
      );
    }
  }
  console.log(rows.join("\n"));
}
