// @ts-nocheck: a tool to measure with, not part of the game
/** The ships for many people: to orbit, and home in one piece under their parachutes. node test/fly/run.mjs crowd */
import { compile, unshielded } from "/src/vessel/craft";
import { EXAMPLES } from "/src/vessel/stock";
import { billOf } from "/src/progress/parts";
import { partDef } from "/src/vessel/catalog";
import { bestAscent, total, el, set } from "./ap";
import { len, norm, scale, sub } from "/src/sim/vec";
import { surfaceVelocity } from "/src/sim/bodies";
export function main() {
  for (const name of (process.env.SHIPS ?? "Tern,Decade").split(",")) {
    const c = EXAMPLES.find((x) => x.name === name);
    const d = compile(c);
    const b = billOf(c);
    console.log(
      name,
      "seats",
      c.parts.reduce((n, p) => n + (partDef(p.part).crew?.seats ?? 0), 0),
      "dv",
      total(d).toFixed(0),
      "shielded",
      !unshielded(c),
      JSON.stringify(b),
    );
    const { a, r, l, why } = bestAscent(c);
    if (!a) {
      console.log("  no way up:", why);
      continue;
    }
    const f = r.f;
    console.log(
      "  orbit, left",
      l.toFixed(0),
      "m/s",
      JSON.stringify(a),
      "stress",
      r.maxStress.toFixed(2),
      "g",
      r.maxG.toFixed(1),
    );
    f.warp = 1;
    const retro = () =>
      norm(
        scale(
          sub(
            f.v,
            f.altitude < f.body.atmosphere.top
              ? surfaceVelocity(f.body, f.r)
              : [0, 0, 0],
          ),
          -1,
        ),
      );
    for (let i = 0; i < 60 * 60; i++) {
      set(f, { sas: "maneuver", targetDir: retro() });
      f.tick(1 / 60);
    }
    for (
      let i = 0;
      i < 60 * 600 &&
      el(f).periapsis > f.body.radius + +(process.env.PE ?? 35000);
      i++
    ) {
      set(f, { sas: "maneuver", targetDir: retro(), throttle: 1 });
      f.tick(1 / 60);
    }
    set(f, {});
    f.tick(1 / 60);
    const shut = f.def.segments.length;
    let hot = 0;
    let open = false;
    let last = 0;
    while (
      f.stageIdx < 10 &&
      !f.def.fairings.length &&
      f.snapshot().stageIdx <
        (f.def.segments[0].detach < 0
          ? Math.max(...f.def.segments.map((s) => s.detach)) + 1
          : 0)
    ) {
      f.stageDirect();
      f.tick(1 / 60);
    }
    for (
      let i = 0;
      i < 60 * 4000 && f.mode !== "landed" && f.mode !== "destroyed";
      i++
    ) {
      const s = f.snapshot();
      hot = Math.max(
        hot,
        s.heat.bot / s.heat.botLimit,
        s.heat.top / s.heat.topLimit,
      );
      last = len(sub(f.v, surfaceVelocity(f.body, f.r)));
      if (
        !open &&
        f.altitude < 12000 &&
        0.5 * s.density * last * last * 0.06 < 1300
      ) {
        open = true;
        console.log(
          "   parachutes at",
          (f.altitude / 1000).toFixed(1),
          "km,",
          last.toFixed(0),
          "m/s",
        );
        for (let k = 0; k < 4; k++) f.stageDirect();
      }
      if (process.env.LOG && i % 1200 === 0) {
        const q = f.q;
        const n = [
          2 * (q[0] * q[1] - q[3] * q[2]),
          1 - 2 * (q[0] ** 2 + q[2] ** 2),
          2 * (q[1] * q[2] + q[3] * q[0]),
        ];
        const b = retro();
        console.log(
          "   h",
          (f.altitude / 1000).toFixed(1),
          "v",
          last.toFixed(0),
          "nose to the rear",
          (n[0] * b[0] + n[1] * b[1] + n[2] * b[2]).toFixed(2),
          "chutes",
          JSON.stringify(s.chutes),
          "charge",
          JSON.stringify(s.power),
          "rcs",
          JSON.stringify(s.rcs),
        );
      }
      set(f, open ? {} : { sas: "maneuver", targetDir: retro() });
      f.tick(1 / 60);
      if (s.ground || s.splash) break;
    }
    for (let i = 0; i < 600; i++) f.tick(1 / 60);
    const s = f.snapshot();
    console.log(
      "  down:",
      f.mode,
      f.message ?? "",
      "at",
      last.toFixed(1),
      "m/s, mass",
      (f.mass / 1000).toFixed(1),
      "t, hottest",
      hot.toFixed(2),
      "broken",
      JSON.stringify(s.broken ?? []),
      "segments",
      shut,
      "stage",
      s.stageIdx,
    );
  }
}
