// @ts-nocheck: a tool to measure with, not part of the game
/** How far the ships for many people go: into orbit round Selene, and what is left to come home with. node test/fly/run.mjs far */
import { EXAMPLES } from "/src/vessel/stock";
import { bestAscent, left } from "./ap";
import { toSelene } from "./mis";
export function main() {
  for (const name of (process.env.SHIPS ?? "Decade").split(",")) {
    const L = console.log;
    const { r } = bestAscent(EXAMPLES.find((x) => x.name === name));
    const f = r.f;
    const a = left(f);
    f.warp = 1;
    console.log = () => {};
    try {
      toSelene(f);
    } catch (e) {
      console.log = L;
      console.log(name, "no:", e.message);
      continue;
    }
    console.log = L;
    console.log(
      name,
      "round body",
      f.body.name,
      f.mode,
      "there for",
      (a - left(f)).toFixed(0),
      "left",
      left(f).toFixed(0),
    );
  }
}
