// @ts-nocheck: a tool to measure with, not part of the game
/** Ships laid on their side: which get up by themselves, with SAS told to hold Radial out? node test/fly/run.mjs tipped */
import { Flight } from "/src/sim/flight";
import { BODIES, spin, surfaceVelocity } from "/src/sim/bodies";
import { groundUnder } from "/src/terrain/height";
import { compile } from "/src/vessel/craft";
import { EXAMPLES } from "/src/vessel/stock";
import { partDef } from "/src/vessel/catalog";
import {
  add,
  sub,
  dot,
  norm,
  qAxisAngle,
  qRotate,
  qmul,
  rotY,
  scale,
} from "/src/sim/vec";
import { set } from "./ap";
const WORLDS = (process.env.ON ?? "1,2,4").split(",").map(Number);
/** Level ground near there: the least slope of a few hundred places. */
const found = new Map();
const flat = (b) => {
  if (!found.has(b)) {
    const R = BODIES[b].radius;
    let best = null,
      least = Infinity;
    for (let i = 0; i < 400; i++) {
      const d = norm([0.6 + i * 0.0007, 0.1, 0.7 - i * 0.0003]),
        h = [
          [0, 0],
          [8, 0],
          [-8, 0],
          [0, 8],
          [0, -8],
        ].map(([x, y]) => groundUnder(b, norm(add(d, [x / R, y / R, 0])))),
        w = Math.max(...h) - Math.min(...h);
      if (w < least) {
        least = w;
        best = d;
      }
    }
    found.set(b, best);
  }
  return found.get(b);
};
export async function main() {
  console.log(
    "worlds",
    WORLDS.map(
      (b) =>
        `${BODIES[b].name} ${(BODIES[b].mu / BODIES[b].radius ** 2).toFixed(2)}`,
    ).join(", "),
  );
  for (const ex of EXAMPLES.filter(
    (e) => !process.env.SHIP || process.env.SHIP.split(",").includes(e.name),
  )) {
    const c = compile(ex),
      k = +(process.env.K ?? c.nStages);
    let out = "",
      head = "";
    for (const b of WORLDS) {
      const B = BODIES[b];
      const got = [];
      for (const [tilt, about] of [
        [90, [1, 0, 0]],
        [120, [0, 0, 1]],
      ]) {
        const dp = flat(b),
          d = rotY(dp, spin(B, 0)),
          f = new Flight(c);
        f.reset("orbit", 0);
        const s = f.save();
        const q0 = (() => {
          const y = [0, 1, 0],
            ax = norm([d[2], 0, -d[0]]);
          return qAxisAngle(ax, Math.acos(dot(y, d)));
        })();
        const prop = c.segments.map((x) => x.prop * 0.4),
          tall = c.top[k] - c.bottom[k];
        f.restore(
          {
            ...s,
            body: b,
            t: 0,
            stageIdx: k,
            prop,
            mode: "flight",
            pad: null,
            w: [0, 0, 0],
            r: scale(
              d,
              B.radius + groundUnder(b, dp) + Math.max(3, tall * 0.2),
            ),
            v: surfaceVelocity(B, scale(d, B.radius)),
            q: qmul(q0, qAxisAngle(about, tilt / 57.3)),
          },
          "",
        );
        if (!f.gear && !process.env.UP) f.toggleGear?.(); // legs out
        // set down, not dropped
        for (let i = 0; i < 60 * 25; i++) {
          const vs = surfaceVelocity(B, f.r);
          f.v = add(vs, scale(sub(f.v, vs), 0.97));
          set(f, { sas: "off" });
          f.tick(1 / 60);
          if (f.mode === "landed" || f.mode === "destroyed") break;
        }
        const lean = () =>
            Math.acos(Math.min(1, dot(qRotate(f.q, [0, 1, 0]), norm(f.r)))) *
            57.3,
          l0 = lean();
        let t = null;
        if (!head) {
          const mp = f.massProps();
          let wh = 0;
          c.parts.forEach((p, i) => {
            if (f.fitted(i)) wh += partDef(p.def).wheel?.torque ?? 0;
          });
          head = `${ex.name} st ${k}: ${(mp.m / 1000).toFixed(1)} t, ${tall.toFixed(1)} m, wheels ${(wh / 1000).toFixed(1)} kNm, RCS ${(f.rcsTorque(0, 1, mp.com) / 1000).toFixed(1)}, I ${(mp.I[0] / 1000).toFixed(0)}, turn ${f.turnRate.toFixed(2)}`;
        }
        for (
          let i = 0;
          i < 60 * +(process.env.SECS ?? 40) && f.mode !== "destroyed";
          i++
        ) {
          set(f, {
            sas: "radialout",
            rcs: true,
            pitch: process.env.STICK ? -1 : 0,
          });
          if (i === 0 && !f.rcsOn) f.toggleRcs?.();
          f.tick(1 / 60);
          if (lean() < 12 && t === null) t = i / 60;
        }
        got.push(
          f.mode === "destroyed"
            ? "lost"
            : `${l0.toFixed(0)}>${lean().toFixed(0)}${t !== null ? ` ${t.toFixed(0)}s` : ""} ${f.mode[0]}${f.getUp.fallen ? "" : " UP"}`,
        );
      }
      out += ` | ${B.name}: ${got.join(", ")}`;
    }
    console.log(head + out);
  }
}
