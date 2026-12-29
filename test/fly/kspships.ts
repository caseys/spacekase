// @ts-nocheck: a tool to measure with, not part of the game
/**
 * Do KSP's ships fly once they are ours? Planes by flyplane's pilot, rockets by ap's, and what has only wheels is driven. One
 * line each. node test/fly/run.mjs kspships   (KSP_SHIPS=the Ships folder of a KSP installation, ONLY=names with commas between,
 * V=1 for a line a second)
 */
import fs from "node:fs";
import { Flight } from "/src/sim/flight";
import { lowHeight, surfaceVelocity, TELLUS } from "/src/sim/bodies";
import { levelBy } from "/src/sim/climb";
import { fromCraftFile } from "/src/ksp/craftFile";
import { compile } from "/src/vessel/craft";
import { planeFacts } from "/src/vessel/plane";
import { wheelsOf } from "/src/sim/wheels";
import { HOME, setSites } from "/src/terrain/sites";
import { dot, len, norm, qRotate, sub } from "/src/sim/vec";
import { ascend, el, left, set } from "./ap";
import { fly } from "./flyplane";

const ROOT = process.env.KSP_SHIPS;
const LOG = !!process.env.V;
/** Of each kind some; ONLY takes any other by its folder and name in full, as "VAB/Vulture". */
const DOZEN = [
  "SPH/Aeris 3A",
  "SPH/Dove",
  "SPH/Osprey",
  "SPH/Stearwing A300",
  "SPH/Mallard",
  "SPH/Ravenspear Mk3",
  "VAB/Kerbal X",
  "VAB/Kerbal 1-5",
  "VAB/Ariane 5",
  "VAB/Dynawing",
  "VAB/Slim Shuttle",
  "SPH/Prospector Rover",
  "SPH/Bug-E Buggy",
];
const lean = (f) =>
  Math.acos(Math.min(1, dot(qRotate(f.q, [0, 1, 0]), norm(f.r)))) * 57.3;
const pace = (f) => len(sub(f.v, surfaceVelocity(f.body, f.r)));

/** Straight up first, as nothing else tells a ship that can't hold its line from one that is badly flown; then to orbit. */
function rocket(craft) {
  const f = new Flight(compile(craft));
  f.reset("pad", 0);
  f.stageNext();
  let worst = 0;
  for (let i = 0; i < 60 * 40 && f.mode !== "destroyed"; i++) {
    set(f, { throttle: 1, sas: "stability" });
    f.tick(1 / 60);
    if (f.altitude > 100) worst = Math.max(worst, lean(f));
    if (LOG && i % 60 === 0)
      console.log(
        `t${f.t.toFixed(0)} h${f.altitude.toFixed(0)} v${pace(f).toFixed(0)} lean${lean(f).toFixed(0)} k${f.stageIdx} ${f.message}`,
      );
  }
  const up = {
    h40: +f.altitude.toFixed(0),
    lean: +worst.toFixed(0),
    mode: f.mode,
    msg: f.message,
  };
  let best;
  for (const p of [0.5, 0.65]) {
    const r = ascend(craft, {
      v0: 50,
      H: levelBy(TELLUS),
      p,
      target: lowHeight(TELLUS) + 2_000,
      coast: true,
      log: LOG,
    });
    const e = el(r.f);
    const at = {
      orbit: r.ok,
      why: r.why,
      apKm: +((e.apoapsis - r.f.body.radius) / 1000).toFixed(0),
      stage: `${r.f.stageIdx}/${r.f.def.nStages}`,
      left: +left(r.f).toFixed(0),
      stress: +(r.maxStress ?? 0).toFixed(2),
    };
    if (!best || at.orbit) best = at;
    if (at.orbit) break;
  }
  return { up, ...best };
}

/** Does it stand, drive off, turn and stop, all without falling over? */
function rover(craft) {
  const c = compile(craft);
  const f = new Flight(c);
  const own = () => qRotate(f.q, wheelsOf(c.parts).up);
  const tilt = () => Math.acos(Math.min(1, dot(own(), norm(f.r)))) * 57.3;
  const res: any = {};
  let worst = 0;
  let top = 0;
  const run = (what, s, o) => {
    for (let i = 0; i < 60 * s && f.mode !== "destroyed"; i++) {
      set(f, o);
      f.tick(1 / 60);
      worst = Math.max(worst, tilt());
      top = Math.max(top, pace(f));
      if (LOG && i % 60 === 0)
        console.log(
          `${what} v${pace(f).toFixed(1)} tilt${tilt().toFixed(0)} ${f.message}`,
        );
    }
    res[what] = { v: +pace(f).toFixed(1), tilt: +tilt().toFixed(0) };
  };
  run("stand", 8, { throttle: 0 });
  run("drive", 15, { throttle: 1 });
  run("turn", 8, { throttle: 0.6, yaw: 1 });
  run("stop", 10, { throttle: 0, brake: true });
  const hurt = [...f.lost, ...f.broken.keys()].map(
    (i) => c.parts[i]?.def.part ?? i,
  );
  return {
    ...res,
    top: +top.toFixed(1),
    worstTilt: +worst.toFixed(0),
    motor: wheelsOf(c.parts).motor,
    wheels: wheelsOf(c.parts).list.length,
    hurt,
    mode: f.mode,
    msg: f.message,
  };
}

export function main() {
  if (!ROOT) {
    console.error(
      "KSP_SHIPS is not set. Set it to the Ships folder of a Kerbal Space Program installation (the one that holds SPH and VAB)",
    );
    process.exitCode = 1;
    return;
  }
  setSites([
    {
      ...HOME,
      built: [{ id: "strip", kind: "runway", n: 0, e: -600, turn: 0 }],
    },
  ]);
  const want = process.env.ONLY?.split(",");
  for (const n of [
    ...DOZEN.filter((n) => !want || want.some((w) => n.includes(w))),
    ...(want ?? []).filter((w) => w.includes("/") && !DOZEN.includes(w)),
  ]) {
    const t0 = performance.now();
    let kind = "?";
    try {
      const { craft } = fromCraftFile(
        fs.readFileSync(`${ROOT}/${n}.craft`, "utf8"),
      );
      const c = compile(craft);
      kind = n.startsWith("VAB") ? "rocket" : planeFacts(c) ? "plane" : "rover";
      const r =
        kind === "rocket"
          ? rocket(craft)
          : kind === "plane"
            ? fly(craft, LOG, 60, "strip")
            : rover(craft);
      console.log(
        `${kind} ${n} ${((performance.now() - t0) / 1000).toFixed(0)}s ${JSON.stringify(r)}`,
      );
    } catch (e) {
      console.log(`${kind} ${n} ERR ${e.stack?.slice(0, 500)}`);
    }
  }
}
