// @ts-nocheck: a tool to measure with, not part of the game
/** The chapter on Selene, flown: the probe on wheels lands and drives. node test/fly/run.mjs magpie */
import { compile } from "/src/vessel/craft";
import { EXAMPLES } from "/src/vessel/stock";
import { billOf } from "/src/progress/parts";
import { total } from "./ap";
import { trip, settle, ASC } from "./trip";
import { Flight } from "/src/sim/flight";
import { len, sub, norm, rotY } from "/src/sim/vec";
import { spin } from "/src/sim/bodies";
import { set } from "./ap";
export function main() {
  for (const n of ["Magpie", "Pathfinder L"]) {
    const c = EXAMPLES.find((x) => x.name === n);
    const b = billOf(c);
    console.log(
      n,
      JSON.stringify(b),
      "dv",
      total(compile(c)).toFixed(0),
      compile(c).wheels?.list?.length,
    );
  }
  ASC.Magpie = { v0: 50, H: 45000, p: 0.4, target: 85000, coast: true };
  settle(1, 0, 60);
  let f = null;
  const old = Flight.prototype.tick;
  Flight.prototype.tick = function (d) {
    f = this;
    return old.call(this, d);
  };
  for (const t0 of [5000, 60000]) {
    const r = trip("Magpie", ASC.Magpie, t0, !!process.env.LOG);
    console.log(JSON.stringify(r));
    if (!r.ok) continue;
    for (const e of f.def.engines) {
      if (f.setEngine) f.setEngine(e.part, false, 1);
      else f.engOff.add(e.part);
    }
    const at = () => norm(rotY(f.r, -spin(f.body, f.t)));
    const a = at();
    let top = 0;
    for (let i = 0; i < 60 * 400 && f.mode !== "destroyed"; i++) {
      const s = f.snapshot();
      const v = s.drive?.speed ?? 0;
      top = Math.max(top, Math.abs(v));
      set(f, { throttle: Math.abs(v) < 6 ? 0.4 : 0, sas: "stability" });
      f.tick(1 / 60);
      if (i % 1800 === 0) {
        console.log(
          " s",
          i / 60,
          f.mode,
          "went",
          (len(sub(at(), a)) * f.body.radius).toFixed(0),
          "v",
          v,
          "press",
          Object.keys(s.press ?? {}).join(),
          "charge",
          JSON.stringify(s.power),
          f.stageIdx,
        );
      }
    }
  }
}
