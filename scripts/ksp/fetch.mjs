// Fetches the KSP parts in testbed.json, at the exact commits named there, into .ksp/GameData (git-ignored: the art isn't ours to share).
// Run: node scripts/ksp/fetch.mjs
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = fileURLToPath(new URL("../../.ksp/GameData/", import.meta.url)),
  MOST = 90 * 1024 * 1024;
const { mods } = JSON.parse(
  readFileSync(new URL("testbed.json", import.meta.url), "utf8"),
);
const base = (p) =>
  p
    .split("/")
    .pop()
    .replace(/\.[^.]+$/, "")
    .toLowerCase();
let total = 0,
  fetched = 0;
const counted = new Set();

for (const mod of mods) {
  const r = await fetch(
    `https://api.github.com/repos/${mod.repo}/git/trees/${mod.commit}?recursive=1`,
  );
  if (!r.ok) throw new Error(`${mod.repo}: GitHub says ${r.status}`);
  const files = (await r.json()).tree
    .filter((f) => f.type === "blob" && f.path.startsWith(mod.root))
    .map((f) => ({ ...f, at: f.path.slice(mod.root.length) }));
  const byPath = new Map(files.map((f) => [f.at.toLowerCase(), f]));
  const get = async (f) => {
    const to = join(OUT, f.at);
    if (!to.startsWith(OUT)) throw new Error(`${f.at} is outside the folder`);
    if (!counted.has(to)) {
      counted.add(to);
      total += f.size;
    }
    if (total > MOST) throw new Error("More than 90 MB: stopped");
    const right = (b) =>
      createHash("sha1")
        .update(`blob ${b.length}\0`)
        .update(b)
        .digest("hex") === f.sha;
    if (existsSync(to)) {
      const b = readFileSync(to);
      if (right(b)) return b;
    }
    const res = await fetch(
      `https://raw.githubusercontent.com/${mod.repo}/${mod.commit}/${f.path.split("/").map(encodeURIComponent).join("/")}`,
    );
    const b = Buffer.from(await res.arrayBuffer());
    if (!res.ok || !right(b))
      throw new Error(`${f.path} isn't what it should be (${res.status})`);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, b);
    fetched++;
    return b;
  };
  for (const part of mod.parts) {
    const cfg = (await get(byPath.get(part.toLowerCase()))).toString("utf8");
    for (const [, model] of cfg.matchAll(/^\s*model\s*=\s*(\S+)/gm)) {
      const mu = byPath.get(`${model}.mu`.toLowerCase());
      if (!mu) {
        console.warn(`${part}: ${model}.mu isn't in this mod`);
        continue;
      }
      // The textures it names lie beside it. Their names are plain text in the file.
      const text = (await get(mu)).toString("latin1").toLowerCase(),
        dir = dirname(mu.at);
      for (const f of files)
        if (
          dirname(f.at) === dir &&
          /\.(dds|png|tga)$/i.test(f.at) &&
          text.includes(`${base(f.at)}.`)
        )
          await get(f);
    }
    for (const [, tex] of cfg.matchAll(/^\s*texture\s*=\s*([^\s,]+)/gm)) {
      const f = byPath.get(`${tex}.dds`.toLowerCase());
      if (f) await get(f);
    }
  }
  for (const f of files)
    if (/localization\/[^/]*en-us[^/]*\.cfg$/i.test(f.at)) await get(f);
}
console.log(
  `${fetched} files fetched, ${(total / 1048576).toFixed(1)} MB in all`,
);
