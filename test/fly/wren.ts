// @ts-nocheck: a tool to look at things with, not part of the game
/** Two Wrens in one orbit, 60 m apart, as saves to look at in a browser: node test/fly/run.mjs wren (writes node_modules/.fly/wren.json). */
import { EXAMPLES } from "/src/vessel/stock";
import { bestAscent } from "./ap";
import { add, qRotate, qmul, qAxisAngle, scale } from "/src/sim/vec";
import { writeFileSync } from "node:fs";
import { billOf } from "/src/progress/parts";
export function main() {
  const craft = EXAMPLES.find((c) => c.name === "Wren");
  const f = bestAscent(craft).r.f;
  f.stageDirect?.();
  for (let i = 0; i < 120; i++) f.tick(1 / 60);
  const a = f.save();
  const b = structuredClone(a);
  const nose = qRotate(a.q, [0, 1, 0]);
  a.w = b.w = [0, 0, 0];
  b.r = add(a.r, add(scale(nose, 60), scale(qRotate(a.q, [1, 0, 0]), 4)));
  b.v = a.v;
  b.q = qmul(a.q, qAxisAngle([1, 0, 0], Math.PI));
  writeFileSync(
    "node_modules/.fly/wren.json",
    JSON.stringify({ craft, a, b, price: billOf(craft).price }),
  );
  console.log(
    a.mode,
    "stage",
    a.stageIdx,
    "rcs",
    a.rcsProp,
    "prop",
    a.prop.map(Math.round).join(),
  );
}
