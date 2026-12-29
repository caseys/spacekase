// @ts-nocheck: a tool to measure with, not part of the game
/** Could one settle there? For every world, 200 places all over it: how often there is room for a base within a walk, and how rich the ore is there; what the sun gives; and how heavy a ship that begins one is. node test/fly/run.mjs settle */
import { AU_M, BODIES, OURS, SUN, TELLUS, useLevel } from "/src/sim/bodies";
import { hasGround, roomFor } from "/src/world/sites";
import { depositAt } from "/plugins/isru/deposits";

export function main() {
  useLevel(process.env.LEVEL ?? "standard");
  const N = +(process.env.N ?? 200);
  console.log(
    "world | room for a base near a landing | ore over 10% | over 30% | middle | sun, 1 at home",
  );
  for (const b of OURS) {
    if (b === TELLUS || !hasGround(b.id)) continue;
    const p = b.parent === SUN.id ? b : BODIES[b.parent];
    const sun = (AU_M / p.orbit.a) ** 2;
    let room = 0;
    const rich = [];
    const no = {};
    for (let i = 0; i < N; i++) {
      const y = 1 - (2 * (i + 0.5)) / N;
      const a = i * 2.399963;
      const r = Math.sqrt(1 - y * y);
      const d = [r * Math.cos(a), y, r * Math.sin(a)];
      const at = roomFor(b.id, d, []);
      if (typeof at === "string") no[at] = (no[at] ?? 0) + 1;
      else room++;
      rich.push(depositAt(b, d, b.radius).rich);
    }
    rich.sort((x, y) => x - y);
    const over = (x) =>
      Math.round((100 * rich.filter((r) => r >= x).length) / N) + "%";
    console.log(
      [
        b.name,
        Math.round((100 * room) / N) + "%",
        over(0.1),
        over(0.3),
        Math.round(rich[N >> 1] * 100) + "%",
        sun.toFixed(2),
        JSON.stringify(no),
      ].join(" | "),
    );
  }
}
