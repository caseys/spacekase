// @ts-nocheck: a tool to measure with, not part of the game
/** Airbrakes, flat hulls, wind, and what the air costs to work out. node test/fly/run.mjs air */
import { EXAMPLES } from "/src/vessel/stock";
import { compile, surfacePose, nextId } from "/src/vessel/craft";
import { PART, partDef } from "/src/vessel/catalog";
import { readPart } from "/src/vessel/partFile";
import { Flight } from "/src/sim/flight";
import { setAir } from "/src/sim/values";
import { WORLDS } from "/src/sim/bodies";
/** What holds for the air of every body (src/sim/values.ts): a number scales the game's own, a table replaces it. */
const air = (what, is) => WORLDS.forEach((b) => setAir(b.id, what, is));
const always = (v) => [
  [-1e9, v],
  [1e9, v],
];
import { surfaceVelocity } from "/src/sim/bodies";
import { airLoads } from "/src/sim/aero";
import { add, len, norm, scale, sub } from "/src/sim/vec";
import { set } from "./ap";
const part = (id, o) =>
  PART.set(
    `t.${id}`,
    readPart({ name: id, desc: "", mass: 50, ...o }, `t.${id}`, "t"),
  );
/** Level at 2 km and 150 m/s, engine off, for so many seconds. */
function glide(c, secs, brake) {
  const f = new Flight(compile(c));
  f.reset("pad", 5000);
  const up = norm(f.r);
  f.mode = "flight";
  f.r = scale(up, len(f.r) + 2000);
  const ahead = f.nose;
  f.v = add(surfaceVelocity(f.body, f.r), scale(ahead, 150));
  for (let i = 0; i < 60 * secs; i++) {
    set(f, { sas: "plane", throttle: 0, brake });
    f.tick(1 / 60);
  }
  return {
    v: +len(sub(f.v, surfaceVelocity(f.body, f.r))).toFixed(1),
    h: Math.round(f.altitude),
    mode: f.mode,
    fin: f.snapshot?.()?.fin?.map((x) => +x.toFixed(2)),
    said: f.message,
  };
}
export function main() {
  let wind = [0, 0, 0];
  air("turbulence", 0);
  air("wind", always(wind));
  const base = { h: 1, rTop: 0.1, rBot: 0.1, srf: true, srfR: 0, srfY: 0.5 };
  part("brake", { ...base, airbrake: { area: 1.34, turn: 70 } });
  const kestrel = structuredClone(EXAMPLES.find((c) => c.name === "Kestrel"));
  const tank = kestrel.parts.find((p) => p.part === "fuse.tank");
  const r = partDef("fuse.tank").rBot;
  for (const s of [1, -1]) {
    const at = surfacePose("t.brake", [s * r, tank.pos[1] + 0.6, 0], [s, 0, 0]);
    kestrel.parts.push({
      id: nextId(kestrel),
      part: "t.brake",
      parent: tank.id,
      node: "surface",
      pos: at.pos,
      rot: at.rot,
      stage: -1,
      sym: 77,
    });
  }
  console.log("brakes in ", JSON.stringify(glide(kestrel, 8, false)));
  console.log("brakes out", JSON.stringify(glide(kestrel, 8, true)));
  wind = [20, 0, 0];
  air("wind", always(wind));
  console.log("wind 20   ", JSON.stringify(glide(kestrel, 8, false)));
  wind = [0, 0, 0];
  air("wind", always(wind));
  // A flat hull at 10 degrees to the wind: does it lift, and toward its back?
  const tankFile = partDef("fuse.tank");
  for (const lift of [undefined, { area: 1.23 }]) {
    part("flat", {
      h: tankFile.h,
      rTop: r,
      rBot: r,
      top: true,
      bottom: true,
      ...(lift ? { lift } : {}),
    });
    const c = compile({
      name: "x",
      parts: [
        {
          id: 1,
          part: "t.flat",
          parent: -1,
          node: "top",
          pos: [0, 0, 0],
          rot: 0,
          stage: -1,
        },
      ],
    });
    const f = new Flight(c);
    f.reset("pad", 0);
    const a = (10 * Math.PI) / 180;
    const L = airLoads(
      [0, 100 * Math.cos(a), 100 * Math.sin(a)],
      [0, 0, 0],
      [0, tankFile.h / 2, 0],
      1.225,
      0.3,
      c.side[0],
      1,
      f.fins,
      () => true,
    );
    console.log(
      "hull",
      lift ?? "round",
      L.F.map((x) => Math.round(x)).join(" "),
    );
  }
  for (const name of ["Colossus", "Kestrel", "Decade"]) {
    const f = new Flight(compile(EXAMPLES.find((c) => c.name === name)));
    f.reset("pad", 5000);
    f.mode = "flight";
    f.r = scale(norm(f.r), len(f.r) + 3000);
    f.v = add(surfaceVelocity(f.body, f.r), scale(f.nose, 200));
    const n = 1500;
    for (let i = 0; i < 300; i++) f.tick(1 / 60);
    const t = performance.now();
    for (let i = 0; i < n; i++) f.tick(1 / 60);
    console.log(
      name,
      ((performance.now() - t) / n).toFixed(4),
      "ms a tick",
      f.mode,
    );
  }
}
