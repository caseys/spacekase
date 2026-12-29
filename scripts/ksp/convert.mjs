// Converts the KSP parts in testbed.json (fetch them first: fetch.mjs) into mods of ours, in .ksp/mods/<id>.
// Run: node --experimental-strip-types scripts/ksp/convert.mjs [words of part names]
// Then, with the game running from source, add one under Mods by its address: /.ksp/mods/<id>
// Never deployed or committed: the art isn't ours to share.
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { convertPart } from "../../src/ksp/convert.ts";
import { readWords } from "../../src/ksp/words.ts";

const at = (p) => new URL(`../../.ksp/${p}`, import.meta.url),
  only = process.argv.slice(2);
const files = new Map(
  readdirSync(at("GameData"), { recursive: true }).map((f) => [
    f.toLowerCase(),
    f,
  ]),
);
const read = (p) => {
  const f = files.get(p.toLowerCase());
  return f && new Uint8Array(readFileSync(at(`GameData/${f}`)));
};
const words = readWords(
  [...files.values()]
    .filter((f) => /en-us\.cfg$/i.test(f))
    .map((f) => readFileSync(at(`GameData/${f}`), "utf8")),
);
for (const mod of JSON.parse(
  readFileSync(new URL("testbed.json", import.meta.url), "utf8"),
).mods) {
  const parts = mod.parts.filter(
    (p) =>
      !only.length ||
      only.some((o) => p.toLowerCase().includes(o.toLowerCase())),
  );
  if (!parts.length) continue;
  const list = [],
    need = new Set(),
    out = `mods/${mod.id}/`;
  rmSync(at(out), { recursive: true, force: true });
  for (const d of ["parts", "models"])
    mkdirSync(at(out + d), { recursive: true });
  for (const p of parts) {
    const t = performance.now();
    try {
      const { id, part, model, notes, needs, inside } = await convertPart(
        new TextDecoder().decode(read(p)),
        { read },
        words,
      );
      writeFileSync(
        at(`${out}parts/${id}.json`),
        JSON.stringify(part, null, 2),
      );
      writeFileSync(at(`${out}models/${id}.glb`), model);
      if (inside) {
        writeFileSync(at(`${out}models/${id}.in.glb`), inside);
        list.push(`models/${id}.in.glb`);
      }
      for (const n of needs) need.add(n);
      list.push(`parts/${id}.json`, `models/${id}.glb`);
      console.log(
        `\n${part.name}: ${(model.length / 1048576).toFixed(1)} MB, ${Math.round(performance.now() - t)} ms`,
      );
      const { desc, sources, name, ...rest } = part;
      console.log(`  ${JSON.stringify(rest)}`);
      for (const n of notes) console.log(`  - ${n}`);
    } catch (e) {
      console.log(`\n${p}: not converted: ${e.message}`);
    }
  }
  writeFileSync(
    at(`${out}plugin.json`),
    JSON.stringify(
      {
        id: mod.id,
        name: mod.name,
        version: mod.commit,
        api: 1,
        ...(need.size ? { needs: [...need] } : {}),
        author: mod.author,
        description:
          "Converted from a KSP mod, to try the converter. Not to be shared.",
        files: list,
      },
      null,
      2,
    ),
  );
}
