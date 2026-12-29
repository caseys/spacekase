// @ts-nocheck: a tool to measure with, not part of the game
/** Every sample rocket to orbit by the same turn: in still air round a hull that minds no angle (as before 2026-12-20), with the air pushing at its nose, and in gusts too. ONLY=part of a name, OF=0,4 for a quarter of them. node test/fly/run.mjs gate */
import { EXAMPLES } from "/src/vessel/stock";
import { compile } from "/src/vessel/craft";
import { steadiness } from "/src/vessel/plane";
import { setAir } from "/src/sim/values";
import { lowHeight, TELLUS, WORLDS } from "/src/sim/bodies";
/** What holds for the air of every body (src/sim/values.ts): a number scales the game's own, a table replaces it. */
const air = (what, is) => WORLDS.forEach((b) => setAir(b.id, what, is));
import { ascend, left } from "./ap";
export function main() {
  const [k, n] = (process.env.OF ?? "0,1").split(",").map(Number);
  let gusts = 0;
  air("turbulence", gusts);
  const round = (f) => {
    for (const s of f.def.side) {
      s.nose = s.tail = undefined;
      s.long = 0;
    }
  };
  EXAMPLES.filter((c) => !process.env.ONLY || c.name.includes(process.env.ONLY))
    .filter(
      (c) =>
        !compile(c).parts.some(
          (p) => p.def.startsWith("wing.") || p.def.startsWith("wheel."),
        ),
    )
    .forEach((c, i) => {
      if (i % n !== k) return;
      const fly = (a, g, old) => {
        gusts = g;
        air("turbulence", gusts);
        const r = ascend(c, a, {
          with: (f) => {
            if (old) round(f);
          },
        });
        return { r, l: left(r.f) };
      };
      const tell = (x) =>
        x
          ? `${x.l.toFixed(0)} (stress ${x.r.maxStress.toFixed(2)}, turn over ${x.a.H / 1000} km ^${x.a.p})`
          : "no way up";
      const best = (g, old) => {
        let b = null;
        let why = "";
        let n = 0;
        for (const H of [60_000, 80_000, 110_000])
          for (const p of [0.5, 0.65]) {
            const a = {
              v0: 50,
              H,
              p,
              target: lowHeight(TELLUS) + 2_000,
              coast: true,
            };
            const x = { ...fly(a, g, old), a };
            if (x.r.ok) n++;
            else why = x.r.why;
            if (x.r.ok && (!b || x.l > b.l)) b = x;
          }
        return `${tell(b)} ${n}/6${n < 6 ? ` ${why.slice(0, 60)}` : ""}`;
      };
      console.log(
        `${c.name}: before ${best(0, true)}; now ${best(process.env.STORM ? 3 : 1)} ${JSON.stringify(steadiness(compile(c)))}`,
      );
    });
}
