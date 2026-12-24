// @ts-nocheck
import { EXAMPLES } from "/src/vessel/stock";
import { billOf } from "/src/progress/parts";
export function main() {
  for (const c of EXAMPLES) {
    const b = billOf(c);
    console.log(
      c.name.padEnd(22),
      String(b.price).padStart(8),
      (b.mass / 1000).toFixed(1).padStart(7),
      "t",
      b.steps.join(","),
    );
  }
}
