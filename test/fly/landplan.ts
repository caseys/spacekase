// @ts-nocheck: a tool to measure with, not part of the game
/**
 * A landing from orbit on any world with ground, flown by following only the plan the Land button makes (landingPlan,
 * src/sim/suborbital.ts): without air as Auto burn and a pilot on the mark do; with air, its burn, tail first down,
 * canopies and braking as it says. WORLD: names (mod worlds of plugins/farther too). SHIP, KM: orbit height over the air.
 * node test/fly/run.mjs landplan
 */
import fs from "node:fs";
import { addWorlds } from "/src/sim/added";

export async function main() {
  addWorlds(
    ["verda", "ember"].map((n) => ({
      id: `farther.${n}`,
      mod: "Farther",
      file: JSON.parse(fs.readFileSync(`plugins/farther/worlds/${n}.json`)),
    })),
  );
  const { set, left } = await import("./ap");
  const { EXAMPLES } = await import("/src/vessel/stock");
  const { Flight } = await import("/src/sim/flight");
  const { WORLDS, surfaceVelocity } = await import("/src/sim/bodies");
  const { compile, phases } = await import("/src/vessel/craft");
  const { landerOf } = await import("/src/vessel/lander");
  const { landingPlan, landToFly, order } = await import("/src/sim/suborbital");
  const { judgeLanding } = await import("/src/sim/landing");
  const { groundUnder } = await import("/src/terrain/height");
  const { atBody } = await import("/src/sim/axis");
  const { dot, len, norm, qRotate, sub, scale } = await import("/src/sim/vec");

  const worlds = (process.env.WORLD ?? "Selene,Cinder,Ochre,Verda,Ember").split(
    ",",
  );
  for (const world of worlds) {
    const B = WORLDS.find((b) => b.name === world);
    const ground = (p) => groundUnder(B.id, p);
    const air = !!B.atmosphere;
    const name = process.env.SHIP ?? "Pathfinder L";
    const f = new Flight(compile(EXAMPLES.find((c) => c.name === name)));
    f.reset("pad", 0);
    // Down to the stage with the legs.
    while (f.stageIdx < f.def.nStages - 1) {
      const p = phases(f.def, f.stageIdx, f.prop)[0];
      if (f.def.legs[f.stageIdx] && p.F > 0 && p.F < 1e5) break;
      f.stageDirect();
    }
    f.body = B;
    f.mode = "flight";
    const km = Number(process.env.KM ?? 30);
    const R = B.radius + (B.atmosphere?.top ?? 0) + km * 1000;
    f.r = [R, 0, 0];
    f.v = [0, 0, -Math.sqrt(B.mu / R)];
    const at0 = left(f);
    const ship = () => ({
      ...landerOf(f.def, f.snapshot(), new Set()),
      aboard: true,
    });
    const about = `${world} (${(B.mu / B.radius ** 2).toFixed(2)} m/s2, ${air ? `air to ${B.atmosphere.top / 1000} km` : "no air"}, ${at0.toFixed(0)} m/s)`;
    const got = landingPlan(
      B,
      { t: f.t, r: f.r, v: f.v },
      f.t + 120,
      ship(),
      ground,
    );
    if (typeof got === "string" || got.kind === "short") {
      console.log(about, "|", got);
      continue;
    }
    const DT = 1 / 30;
    let end = "time is up";
    let top = 0;
    const turn = (dir, throttle) => {
      const nose = qRotate(f.q, [0, 1, 0]);
      set(f, {
        sas: "maneuver",
        targetDir: dir,
        throttle: dot(nose, dir) < 0.8 ? 0 : throttle,
      });
    };
    const over = () => sub(f.v, surfaceVelocity(B, f.r));
    const height = () => {
      const pf = atBody(B, f.t, f.r);
      return len(pf) - B.radius - ground(pf);
    };
    if (got.kind === "braking") {
      let plan = got.flight;
      console.log(
        `${about}: burn ${plan.leave.dv.toFixed(0)} m/s, brake ${plan.land.dv.toFixed(0)} m/s at T+${(plan.land.t0 - f.t).toFixed(0)} s`,
      );
      let again = 0;
      for (let i = 0; i < 7200 / DT; i++) {
        const F = phases(f.def, f.stageIdx, f.prop)[0].F;
        const o = order(B, plan, { t: f.t, r: f.r, v: f.v, mass: f.mass, F });
        turn(o.dir, o.throttle);
        if (
          !f.snapshot().thrust &&
          f.t >= plan.leave.t1 + 1 &&
          f.t <= plan.land.t0 - 2 &&
          (!again || (again === 1 && f.t > plan.land.t0 - 20))
        ) {
          again++;
          const p = phases(f.def, f.stageIdx, f.prop)[0];
          plan =
            landToFly(
              B,
              plan,
              { t: f.t, r: f.r, v: f.v },
              got.flight.to,
              { F: p.F, mdot: p.mdot, m0: f.mass },
              ground,
            ) ?? plan;
        }
        if (f.t > plan.land.t0 && height() < 60) top = len(over());
        f.tick(DT);
        if (
          f.mode === "destroyed" ||
          (f.t > plan.land.t0 && f.snapshot().ground)
        )
          break;
      }
    } else {
      const v = got.verdict;
      console.log(
        `${about}: burn ${got.dv.toFixed(0)} m/s; ${v.text}; chutes from ${v.margins.chute === null ? "-" : `${(v.margins.chute / 1000).toFixed(1)} km`}, brake ${v.brakeAt === null ? "not needed" : "as said"}, stage ${v.stage - f.stageIdx} times`,
      );
      let burnt = 0;
      let brakeAt = v.brakeAt;
      let asked = 0;
      let lit = false;
      let slow = false;
      for (let i = 0; i < 14400 / DT; i++) {
        const h = height();
        const vs = over();
        if (f.t < got.t + 60 && f.t > got.t - 200 && burnt < got.dv) {
          // Its burn, as planned: retrograde.
          const acc = phases(f.def, f.stageIdx, f.prop)[0].F / f.mass;
          const throttle =
            f.t >= got.t - got.dv / acc / 2
              ? Math.min(1, (got.dv - burnt) / acc + 0.05)
              : 0;
          turn(scale(norm(f.v), -1), throttle);
          if (throttle) burnt += (f.snapshot().thrust / f.mass) * DT;
        } else {
          // Tail first; stage and canopies when the forecast has them; full throttle from the time it says.
          if (f.t > got.t && f.stageIdx < v.stage && h < B.atmosphere.top * 0.5)
            f.stageNext();
          if (
            v.margins.chute !== null &&
            h <= v.margins.chute * 1.02 &&
            len(vs) < 600 &&
            !asked
          ) {
            asked = 1;
            f.stageNext();
          }
          // The forecast from where it is, as the card has it.
          if (i % 30 === 0 && h < B.atmosphere.top) {
            const now = judgeLanding(
              ship(),
              { body: B.id, r0: f.r, v0: f.v, t0: f.t, t1: f.t + 3000 },
              f.t,
            );
            if (now) brakeAt = now.brakeAt;
          }
          lit ||= brakeAt !== null && f.t >= brakeAt - 1;
          const g = B.mu / dot(f.r, f.r);
          const acc = phases(f.def, f.stageIdx, f.prop)[0].F / f.mass;
          const down = -dot(vs, norm(f.r));
          slow ||= lit && len(vs) < 10;
          // Full throttle from when it says until it stands still, then let down gently.
          const throttle = !lit
            ? 0
            : slow
              ? Math.max(
                  0,
                  Math.min(1, (g + (down - Math.min(8, h / 10 + 1))) / acc),
                )
              : 1;
          turn(len(vs) > 2 ? scale(norm(vs), -1) : norm(f.r), throttle);
          if (h < 60) top = len(vs);
        }
        f.tick(DT);
        if (
          f.mode === "destroyed" ||
          (f.t > got.t + 300 && f.snapshot().ground)
        )
          break;
      }
    }
    if (f.mode === "destroyed") end = f.message;
    else if (f.snapshot().ground) {
      for (let k = 0; k < 150; k++) {
        set(f, { sas: "stability", throttle: 0 });
        f.tick(DT);
      }
      end = `${f.mode === "destroyed" ? f.message : "down"} at ${top.toFixed(1)} m/s, ${left(f).toFixed(0)} m/s left (used ${(at0 - left(f)).toFixed(0)})`;
    }
    console.log(`  ${end}`);
  }
}
