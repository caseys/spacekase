// @ts-nocheck: a tool to measure with, not part of the game
/** From the pad to a low orbit round Ochre, at windows 137 days apart: JOB=<ship>,<first>,<count> node test/fly/run.mjs ochre */
import { EXAMPLES } from "/src/vessel/stock";
import { BODIES } from "/src/sim/bodies";
import { Flight } from "/src/sim/flight";
import { HOME, setSites } from "/src/terrain/sites";
import { ascend, left } from "./ap";
import { planet } from "./mis";
const A: any = {
  Farseer: { v0: 50, H: 45000, p: 0.55, target: 85000, coast: true },
  Colossus: { v0: 50, H: 35000, p: 0.4, target: 85000, coast: true },
};
export function main() {
  const [name, k0, n] = process.env.JOB!.split(",");
  setSites([HOME]);
  const L = console.log;
  for (let k = +k0; k < +k0 + +n; k++) {
    const t0 = 5000 + k * 86400 * 137;
    const r: any = { k, day: t0 / 86400 };
    const w = Date.now();
    console.log = () => {};
    try {
      const old = Flight.prototype.reset as any;
      (Flight.prototype as any).reset = function (s: any) {
        return old.call(this, s, t0);
      };
      let a: any;
      try {
        a = ascend(
          EXAMPLES.find((x) => x.name === name),
          A[name],
        );
      } finally {
        (Flight.prototype as any).reset = old;
      }
      if (!a.ok) throw new Error(a.why);
      const f = a.f as Flight;
      f.warp = 1;
      r.start = left(f);
      r.used = planet(f, 6, "low");
      r.left = left(f);
      r.arrive = f.t / 86400;
      r.body = BODIES[f.body.id].name;
    } catch (e) {
      r.why = (e as Error).message;
    }
    console.log = L;
    r.s = (Date.now() - w) / 1000;
    console.log(
      name,
      JSON.stringify(r, (q, v) => (typeof v === "number" ? +v.toFixed(1) : v)),
    );
  }
}
