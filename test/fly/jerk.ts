// @ts-nocheck: a tool to measure with, not part of the game
/**
 * What a key held a moment too long does to a climb: at 9 km under full thrust, following its path, the nose is pressed to one
 * side for so many seconds and let go, SAS on. Says how far it goes within 6 s (past 90 degrees the air has turned it over) and the most side load, of what the airframe takes.
 * LEVEL: how much side load ships take; standard if left out.
 * SHIP="Sparrow,Tern" AX=pitch node test/fly/run.mjs jerk
 */
import { Flight } from "/src/sim/flight";
import { surfaceVelocity, useLevel } from "/src/sim/bodies";
import { poleOf } from "/src/sim/pole";
import { compile } from "/src/vessel/craft";
import { add, cross, dot, len, norm, qRotate, scale, sub } from "/src/sim/vec";
import { STOCK } from "/src/vessel/stock";
import { set } from "./ap";

function jerk(def, press: number) {
  const f = new Flight(def);
  f.reset("pad", 0);
  f.stageNext();
  let from = null;
  let most = 0;
  let load = 0;
  for (let i = 0; i < 60 * 150; i++) {
    const up = norm(f.r);
    const east = norm(cross(poleOf(f.body), up));
    const vs = sub(f.v, surfaceVelocity(f.body, f.r));
    const speed = len(vs);
    const nose = qRotate(f.q, [0, 1, 0]);
    if (!from && f.altitude > 9000) from = { i, nose };
    if (from) {
      const s = (i - from.i) / 60;
      most = Math.max(most, Math.acos(Math.min(1, dot(nose, from.nose))));
      load = Math.max(load, f.stress);
      if (s > 6 || f.mode === "destroyed")
        return `${((most * 180) / Math.PI).toFixed(0)}° ${(load * 100).toFixed(0)}%${f.mode === "destroyed" || f.def !== def ? " broke" : ""}`;
      set(f, {
        sas: "stability",
        throttle: 1,
        [process.env.AX ?? "yaw"]: s < press ? -1 : 0,
      });
    } else
      set(f, {
        sas: "maneuver",
        throttle: 1,
        targetDir:
          speed > 60
            ? norm(vs)
            : speed > 30
              ? norm(add(up, scale(east, 0.17)))
              : up,
      });
    f.tick(1 / 60);
    if (f.mode === "destroyed") return f.message;
  }
  return "never got there";
}
export function main() {
  useLevel(process.env.LEVEL ?? "standard");
  const only = process.env.SHIP?.split(",");
  for (const { craft } of STOCK) {
    const def = compile(craft);
    if (only ? !only.includes(craft.name) : def.nStages < 2) continue;
    const by = [0.5, 1, 1.5, 2].map((s) => `${s} s ${jerk(def, s)}`);
    console.log(craft.name.padEnd(16), by.join("  "));
  }
}
