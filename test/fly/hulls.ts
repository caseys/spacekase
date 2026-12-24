// @ts-nocheck: a tool to measure with, not part of the game
/** What every sample ship's hull is like to the wind, stage by stage. node test/fly/run.mjs hulls */
import { EXAMPLES } from "/src/vessel/stock";
import { compile } from "/src/vessel/craft";
export function main() {
  for (const e of EXAMPLES) {
    const c = compile(e);
    c.cd.forEach((cd, k) =>
      console.log(
        `${k ? "" : e.name}`.padEnd(15),
        k,
        `A ${c.area[k].toFixed(1)}`.padEnd(8),
        `long ${(c.top[k] - c.bottom[k]).toFixed(0)}`.padEnd(9),
        `cd ${cd.toFixed(2)}`,
        (c.wave?.[k] ?? []).map((x) => (x * cd).toFixed(2)).join(" "),
        c.back ? `back ${(cd * c.back[k]).toFixed(2)}` : "",
      ),
    );
  }
}
