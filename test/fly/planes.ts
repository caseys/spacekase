// @ts-nocheck: a tool to measure with, not part of the game
/** Opens every KSP craft in a folder (default SPH) and prints what came through. node test/fly/run.mjs planes   (KSP_SHIPS=the Ships folder of a KSP installation, DIR=VAB, ONLY=name) */
import fs from "node:fs";
import { fromCraftFile } from "/src/ksp/craftFile";
import { compile } from "/src/vessel/craft";
import { planeFacts } from "/src/vessel/plane";
import { orient } from "/src/vessel/craft";
import { partDef } from "/src/vessel/catalog";
import { createHash } from "node:crypto";
const require_hash = (s) =>
  createHash("sha1").update(s).digest("hex").slice(0, 10);
/** The Ships folder of a Kerbal Space Program installation: the one that holds SPH and VAB. */
const ROOT = process.env.KSP_SHIPS;
export function main() {
  if (!ROOT) {
    console.error(
      "KSP_SHIPS is not set. Set it to the Ships folder of a Kerbal Space Program installation (the one that holds SPH and VAB):\n  KSP_SHIPS=/path/to/KSP/Ships node test/fly/run.mjs planes",
    );
    process.exitCode = 1;
    return;
  }
  const dir = `${ROOT.replace(/\/$/, "")}/${process.env.DIR ?? "SPH"}`;
  for (const f of fs
    .readdirSync(dir)
    .filter(
      (f) =>
        f.endsWith(".craft") &&
        (!process.env.ONLY || f.includes(process.env.ONLY)),
    )) {
    try {
      const o = fromCraftFile(fs.readFileSync(`${dir}/${f}`, "utf8"));
      const c = compile(o.craft);
      const p = o.craft.parts;
      const r = c.parts[0];
      const nose = orient(r, [0, 1, 0]).map((x) => +x.toFixed(1));
      const belly = orient(r, [0, 0, 1]).map((x) => +x.toFixed(1));
      const x = p.filter((q) => q.mirror === "x").length;
      const t = p.filter((q) => q.mirror === true).length;
      const yaw = p.some((q) => q.sym && !q.mirror);
      if (process.env.HASH) {
        console.log(
          f.padEnd(28),
          require_hash(JSON.stringify(o.craft)),
          o.kept,
          o.swapped,
          o.missing,
        );
        continue;
      }
      const pf = planeFacts(c);
      if (process.env.COM && pf) {
        console.log(
          "   com full",
          pf.full.map((x) => x.toFixed(1)).join(","),
          "dry",
          pf.dry.map((x) => x.toFixed(1)).join(","),
          "lift",
          pf.lift.map((x) => x.toFixed(1)).join(","),
          "loose",
          pf.loose,
        );
      }
      console.log(
        `${f.padEnd(24)} ${o.total}p kept ${o.kept} swapped ${o.swapped} missing ${o.missing} | nose ${nose} belly ${belly} | x ${x} z ${t} turned ${yaw} | ${pf ? `wheels ${pf.wheels} stall ${pf.stall.toFixed(0)} ${pf.warn}` : "not a plane"}`,
      );
      if (process.env.PARTS) {
        const n = (f) => p.filter((q) => f(partDef(q.part))).length;
        console.log(
          "   engines",
          n((d) => d.engine),
          "air",
          n((d) => d.engine?.air),
          "intakes",
          n((d) => d.intake),
          "fuel kg",
          p.reduce((a, q) => a + partDef(q.part).prop, 0),
          "gear",
          n((d) => d.tire),
        );
      }
      if (process.env.DUMP) {
        for (const q of p) {
          console.log(
            "   ",
            q.id,
            q.part.padEnd(14),
            "parent",
            q.parent,
            q.node,
            q.pos.map((x) => +x.toFixed(2)).join(","),
            "rot",
            +q.rot.toFixed(2),
            q.pitch ? "pitch " + q.pitch.toFixed(2) : "",
            q.roll ? "roll " + q.roll.toFixed(2) : "",
            q.mirror ?? "",
          );
        }
      }
      if (process.env.V) console.log(o.lines.map((l) => "   " + l).join("\n"));
    } catch (e) {
      console.log(f, "ERR", e.message);
    }
  }
}
