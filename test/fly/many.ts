// @ts-nocheck: a tool to measure with, not part of the game
/** The same delivery at many times, as clean or as sloppy as asked: JOB=<seed>,<flights>,<slop> node test/fly/run.mjs many. */
import { trip, ASC, settle } from "./trip";
import { SLOP } from "./mis";
import fs from "node:fs";
export function main() {
  const [seed, n, sig] = process.env.JOB!.split(",").map(Number);
  let x = seed * 7919 + 13;
  const rnd = () => (x = (x * 48271) % 2147483647) / 2147483647;
  const gauss = () =>
    Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(6.2832 * rnd());
  settle(1, 0, 60);
  const out: any[] = [];
  const name = "Pathfinder L";
  for (let i = 0; i < n; i++) {
    const t0 = 5000 + rnd() * 100 * 86400;
    const a = { ...ASC[name] };
    if (sig) {
      a.H *= 1 + 0.04 * sig * gauss();
      a.p *= 1 + 0.04 * sig * gauss();
    }
    SLOP.size = () => 0;
    SLOP.turn = () => 0;
    if (sig) {
      SLOP.size = () => 0.005 * sig * gauss();
      SLOP.turn = () => 0.0087 * sig * gauss();
    }
    const r = trip(name, a, t0, false, sig ? 1.5 * sig * gauss() : 0);
    out.push({ sig, ...r });
    fs.writeFileSync(
      `node_modules/.fly/out-${sig}-${seed}.json`,
      JSON.stringify(out),
    );
  }
}
