// @ts-nocheck: a tool to measure with, not part of the game
/** Builds planes out of converted KSP parts and flies them with flyplane's pilot. node test/fly/run.mjs kspplane   (MOD=a folder of converted parts, V=1 for a line a second) */
import fs from "node:fs";
import { PART } from "/src/vessel/catalog";
import { readPart } from "/src/vessel/partFile";
import { autoStage, compile, nextId, surfacePose } from "/src/vessel/craft";
import { stackOn } from "/src/vessel/craft";
import { planeFacts } from "/src/vessel/plane";
import { rotY } from "/src/sim/vec";
import { partDef } from "/src/vessel/catalog";
import { fly } from "./flyplane";

const MOD = process.env.MOD ?? ".ksp/mods/ksp-planes";
const BELLY = -Math.PI / 2;
const BACK = Math.PI / 2;
const side = (c, to, part, a, y, sym) => {
  const d = partDef(to.part);
  const r = d.rBot + (d.rTop - d.rBot) * (y / d.h);
  const u = rotY([1, 0, 0], a);
  const at = surfacePose(
    part,
    [to.pos[0] + u[0] * r, to.pos[1] + y, to.pos[2] + u[2] * r],
    u,
  );
  c.parts.push({
    id: nextId(c),
    part,
    parent: to.id,
    node: "surface",
    pos: at.pos,
    rot: at.rot,
    stage: -1,
    sym,
    ...(sym ? { mirror: "x" } : {}),
  });
};
const both = (c, to, part, y, sym) => {
  for (const a of [0, Math.PI]) side(c, to, part, a, y, sym);
};
/** A jet of their parts on our cockpit, tanks and wheels. */
export function jet(name, engine, wing, tail, fin, mouth, tanks = 3, at = 0.1) {
  const c = { name, parts: [] };
  const seat = stackOn(c, null, "cockpit.jet");
  stackOn(c, seat, mouth, "top");
  let aft = seat;
  for (let i = 0; i < tanks; i++) aft = stackOn(c, aft, "fuse.tank");
  stackOn(c, aft, engine);
  // The engine is heavy and at the very back: so the small surfaces go ahead and the wings behind.
  const mid = c.parts.find((p) => p.part === "fuse.tank");
  both(c, aft, wing, at, 1);
  both(c, mid, tail, 0.8, 2);
  side(c, aft, fin, BACK, 0.1, 0);
  side(c, seat, "gear.nose.L", BELLY, 1.2, 0);
  for (const a of [-0.5, 0.5]) side(c, aft, "gear.main.L", BELLY + a, 0.6, 3);
  autoStage(c);
  return c;
}
export function load() {
  for (const f of fs.readdirSync(`${MOD}/parts`)) {
    const id = `ksp-planes.${f.replace(/\.json$/, "")}`;
    try {
      PART.set(
        id,
        readPart(
          JSON.parse(fs.readFileSync(`${MOD}/parts/${f}`, "utf8")),
          id,
          "ksp-planes",
        ),
      );
    } catch (e) {
      console.log("BAD", id, e.message);
    }
  }
}
export const K = (s) => `ksp-planes.${s}`;
export const planes = () => [
  jet(
    "Wheesley, swept",
    K("jetengine"),
    K("sweptwing2"),
    K("canardcontroller"),
    K("tailfin"),
    K("circularintake"),
  ),
  jet(
    "Panther, delta",
    K("turbojet"),
    K("deltawing"),
    K("tailfin"),
    K("winglet3"),
    K("ramairintake"),
    3,
  ),
  jet(
    "Rapier, Big-S",
    K("rapier"),
    K("wingshuttledelta"),
    K("tailfin"),
    K("wingshuttlerudder"),
    K("circularintake"),
    4,
  ),
  (() => {
    const c = jet(
      "Goliath and bits",
      K("jetengine"),
      K("airlinermainwing"),
      K("elevon3"),
      K("airlinertailfin"),
      K("circularintake"),
      4,
    );
    const t = c.parts.filter((p) => p.part === "fuse.tank");
    side(c, t[0], K("turbofansize2"), BELLY, 0.3, 0);
    side(c, t[1], K("airscoop"), BACK - 0.6, 0.6, 0);
    side(c, t[1], K("intakeradiallong"), BACK + 0.6, 0, 0);
    side(c, t[2], K("airbrake1"), BACK, 0.2, 0);
    side(c, t[2], K("wingshuttleelevon1"), BELLY + 0.9, 0.2, 0);
    return c;
  })(),
  jet(
    "Juno, swept",
    K("minijetengine"),
    K("sweptwing2"),
    K("elevon3"),
    K("r8winglet"),
    K("miniintake"),
    2,
  ),
];
export function main() {
  load();
  for (const c of planes()) {
    if (process.env.ONLY && !c.name.includes(process.env.ONLY)) continue;
    const t = performance.now();
    const p = planeFacts(compile(c));
    console.log(
      c.name,
      JSON.stringify({ stall: p?.stall, loose: p?.loose, warn: p?.warn }),
    );
    console.log(
      "  ",
      JSON.stringify(fly(c, !!process.env.V)),
      Math.round(performance.now() - t),
      "ms",
    );
  }
}
