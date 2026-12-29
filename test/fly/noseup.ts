// @ts-nocheck: a tool to measure with, not part of the game
/** What the landing forecast says of 150 ways down to Selene, low and fast, for a ship that pushes PUSH (5) times its weight there: how many can only be braked with the nose held up. node test/fly/run.mjs noseup */
import { BODIES } from "/src/sim/bodies";
import { judgeLanding } from "/src/sim/landing";
import { groundHeight } from "/src/terrain/height";
import { propagate } from "/src/sim/kepler";
import { atBody } from "/src/sim/axis";
import { len, norm } from "/src/sim/vec";
const B = BODIES[1];
const ground = (r, t) =>
  B.radius + groundHeight(1, norm(atBody(B, t, r)), B.radius);
export function main() {
  const push = Number(process.env.PUSH) || 5;
  const mass = 10_000;
  const F = (push * mass * B.mu) / B.radius ** 2;
  const skin = { limit: 1500, rn: 1 };
  const stage = {
    k: 0,
    mass,
    cdA: 5,
    engine: { F, FSL: F, mdot: F / (320 * 9.81), burn: 900, dv: 5000 },
    chutes: [],
    dry: false,
    torn: false,
    top: skin,
    tail: { ...skin, shield: false },
    stands: "legs",
    safe: 8,
    water: { own: 5, safe: 8 },
    tip: 25,
    turns: "all",
  };
  const ship = {
    stages: [stage],
    hot: { top: 290, tail: 290 },
    crew: true,
    aboard: true,
    sas: true,
    gear: true,
    power: null,
  };
  const count = {};
  for (const h of [1000, 2000, 3000, 5000, 8000, 12_000])
    for (const side of [200, 400, 671, 800, 900])
      for (const down of [0, 30, 60, 120, 200]) {
        const r0 = [ground([B.radius, 0, 0], 0) + h, 0, 0];
        const v0 = [-down, 0, -side];
        let t1 = 1;
        while (t1 < 4000) {
          const { r } = propagate(r0, v0, t1, B.mu);
          if (len(r) < ground(r, t1)) break;
          t1++;
        }
        const v = judgeLanding(ship, { body: 1, r0, v0, t0: 0, t1 }, 0);
        const say = v?.text ?? "goes by";
        count[say] = (count[say] ?? 0) + 1;
        if (v?.noseUp)
          console.log(h, side, down, say, "from", v.brakeAt.toFixed(0));
      }
  console.log(push, count);
}
