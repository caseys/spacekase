// @ts-nocheck: a tool to measure with, not part of the game
/** A planned suborbital flight flown through the real simulation, as Auto burn does it. START: a file again.ts wrote (OUT). KM: how far. node test/fly/run.mjs fly */
import fs from "node:fs";
import { Flight } from "/src/sim/flight";
import { BODIES, spin, surfaceVelocity } from "/src/sim/bodies";
import { toFly, landToFly, order } from "/src/sim/suborbital";
import { groundUnder } from "/src/terrain/height";
import { dot, len, norm, qRotate, rotY, scale, sub } from "/src/sim/vec";
import { HOME, fromPad, setSites, siteById } from "/src/terrain/sites";
import { findRoom } from "/src/world/sites";
import { compile, phases } from "/src/vessel/craft";
import { set } from "./ap";
export function main() {
  const { route, site } = JSON.parse(
    fs.readFileSync(process.env.START, "utf8"),
  );
  const B = BODIES[1];
  const R = B.radius;
  const c = compile(route.craft);
  c.crew = [];
  for (const km of (process.env.KM ?? "3,20,150").split(",").map(Number)) {
    for (const kg of [0, 3000]) {
      const o = 60 / 57.3 + (km * 1000) / R;
      const two = {
        id: "two",
        name: "Second",
        body: 1,
        ...findRoom(1, [Math.cos(o), 0.002, -Math.sin(o)]),
      };
      setSites([HOME, site, two]);
      const f = new Flight(c);
      f.restore(
        structuredClone({
          ...route.end,
          t: 1e5,
          stores: { material: kg },
          prop: route.end.prop.map((p, i) =>
            i === 0 ? c.segments[0].prop : p,
          ),
        }),
        "",
      );
      for (let i = 0; i < 60; i++) f.tick(1 / 60);
      const push = () => phases(c, f.stageIdx, f.prop, f.stores)[0];
      const dv0 = push().dv;
      const at = siteById("two");
      const d = norm(fromPad(at, [1, 0, 90 / R]));
      const from = rotY(f.r, -spin(B, f.t));
      const to = scale(
        d,
        R + groundUnder(1, d) + len(from) - R - groundUnder(1, from),
      );
      let p = toFly(B, from, to, f.t + 2, push(), (x) => groundUnder(1, x));
      let again = 0;
      let off = 0;
      let said = "";
      if (typeof p === "string") {
        console.log(km, kg, p);
        continue;
      }
      const plan = `${p.dv.toFixed(0)} m/s ${(p.arrive - p.leave.t0).toFixed(0)} s`;
      for (let i = 0; i < 60 * 1500 && f.mode !== "destroyed"; i++) {
        const s = { t: f.t, r: f.r, v: f.v, mass: f.mass, F: push().F };
        const x = order(B, p, s);
        if (
          x.leg === "coast" &&
          (again === 0
            ? s.t > p.leave.t1 + 1
            : again === 1 && s.t > p.land.t0 - 15)
        ) {
          const q = landToFly(B, p, s, to, push(), (x) => groundUnder(1, x));
          if (!q) {
            said = "NO LANDING";
          } else p = q;
          again++;
        }
        const nose = qRotate(f.q, [0, 1, 0]);
        const ok = dot(nose, x.dir);
        off =
          x.leg !== "coast" && i > 300
            ? Math.max(off, Math.acos(Math.min(1, ok)) * 57.3)
            : off;
        if (x.leg === "land" && f.snapshot().ground) break;
        set(f, {
          sas: "maneuver",
          targetDir: x.dir,
          throttle: f.t < p.leave.t0 ? 0 : ok > 0.8 ? x.throttle : 0,
        });
        f.tick(1 / 60);
      }
      const speed = len(sub(f.v, surfaceVelocity(B, f.r)));
      set(f, {});
      for (let i = 0; i < 900; i++) f.tick(1 / 60);
      console.log(
        `${km} km, ${kg} kg: planned ${plan}, took ${(dv0 - push().dv).toFixed(0)} | ${f.mode} ${said} touched at ${speed.toFixed(1)} m/s, ${len(sub(rotY(f.r, -spin(B, f.t)), to)).toFixed(1)} m off, leans ${(Math.acos(Math.min(1, dot(qRotate(f.q, [0, 1, 0]), norm(f.r)))) * 57.3).toFixed(1)} | worst aim ${off.toFixed(0)} deg | ${f.message}`,
      );
    }
  }
}
