#!/usr/bin/env node
// Generates sound effects from scripts/sfx-manifest.json via the ElevenLabs sound-generation API.
// Usage: node scripts/gen-sfx.mjs [--dry-run] [--only id|prefix,...] [--force id,...] [--yes] [--model id] [--format fmt]
// Key: ELEVENLABS_API_KEY from the environment or .env.local. Existing files are never regenerated without --force.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "public/sfx");
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const val = (n) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const list = (n) => (val(n) ?? "").split(",").filter(Boolean);

const FORMAT = val("format") ?? "mp3_44100_96";
const MODEL = val("model") ?? "eleven_text_to_sound_v3";
const EXT = FORMAT.split("_")[0];
const CREDITS_PER_S = 40,
  GUARD = 3000,
  PARALLEL = 3;

function key() {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY;
  const f = path.join(root, ".env.local");
  if (fs.existsSync(f))
    for (const l of fs.readFileSync(f, "utf8").split("\n")) {
      const m = l.match(/^\s*ELEVENLABS_API_KEY\s*=\s*(.*?)\s*$/);
      if (m) return m[1].replace(/^["']|["']$/g, "");
    }
  return "";
}

const manifest = JSON.parse(
  fs.readFileSync(path.join(root, "scripts/sfx-manifest.json"), "utf8"),
);
const only = list("only"),
  force = list("force");
const lockFile = path.join(outDir, "sfx-lock.json");
fs.mkdirSync(outDir, { recursive: true });
const lock = fs.existsSync(lockFile)
  ? JSON.parse(fs.readFileSync(lockFile, "utf8"))
  : {};
const hashOf = (e) =>
  crypto
    .createHash("sha1")
    .update(JSON.stringify([e.prompt, e.duration, !!e.loop, MODEL]))
    .digest("hex")
    .slice(0, 10);
const files = (e) =>
  Array.from(
    { length: e.variants ?? 1 },
    (_, i) => `${e.id}${e.variants ? `_${i + 1}` : ""}.${EXT}`,
  );

const jobs = [];
for (const e of manifest) {
  if (only.length && !only.some((o) => e.id === o || e.id.startsWith(o)))
    continue;
  files(e).forEach((f) => {
    const exists = fs.existsSync(path.join(outDir, f));
    if (exists && !force.includes(e.id)) {
      if (lock[e.id] && lock[e.id].hash !== hashOf(e))
        console.warn(
          `! ${e.id}: manifest changed since generation (use --force ${e.id})`,
        );
      return;
    }
    jobs.push({ e, f });
  });
}
const secs = jobs.reduce((a, j) => a + j.e.duration, 0);
console.log(
  `${jobs.length} files, ${secs.toFixed(1)} s, ~${Math.round(secs * CREDITS_PER_S)} credits (${MODEL}, ${FORMAT})`,
);
if (flag("dry-run") || !jobs.length) {
  jobs.forEach((j) => console.log("  ", j.f));
  writeIndex();
  process.exit(0);
}
if (secs * CREDITS_PER_S > GUARD && !flag("yes")) {
  console.error(`Over ${GUARD} credits: re-run with --yes`);
  process.exit(1);
}
const apiKey = key();
if (!apiKey) {
  console.error("No ELEVENLABS_API_KEY in env or .env.local");
  process.exit(1);
}

async function gen({ e, f }) {
  const body = {
    text: e.prompt,
    duration_seconds: e.duration,
    prompt_influence: e.influence ?? 0.5,
    model_id: MODEL,
  };
  if (e.loop) body.loop = true;
  for (let a = 0; a < 4; a++) {
    const r = await fetch(
      `https://api.elevenlabs.io/v1/sound-generation?output_format=${FORMAT}`,
      {
        method: "POST",
        headers: { "xi-api-key": apiKey, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    if (r.ok) {
      const dest = path.join(outDir, f);
      fs.writeFileSync(dest + ".part", Buffer.from(await r.arrayBuffer()));
      fs.renameSync(dest + ".part", dest);
      lock[e.id] = { hash: hashOf(e), files: files(e) };
      fs.writeFileSync(lockFile, JSON.stringify(lock, null, 1));
      console.log("ok  ", f);
      return;
    }
    const msg = (await r.text()).slice(0, 300);
    if (r.status === 422 || r.status === 401 || r.status === 400) {
      console.error(`FAIL ${f}: ${r.status} ${msg}`);
      return;
    }
    console.warn(`retry ${f} (${r.status})`);
    await new Promise((res) => setTimeout(res, 2000 * 2 ** a));
  }
  console.error(`FAIL ${f}: gave up`);
}

let next = 0;
await Promise.all(
  Array.from({ length: PARALLEL }, async () => {
    while (next < jobs.length) await gen(jobs[next++]);
  }),
);
writeIndex();

/** public/sfx/index.json: what the runtime loads. gain is a per-sound trim, editable by hand and kept across runs. */
function writeIndex() {
  const idxFile = path.join(outDir, "index.json");
  const old = fs.existsSync(idxFile)
    ? JSON.parse(fs.readFileSync(idxFile, "utf8"))
    : {};
  const idx = {};
  for (const e of manifest) {
    const have = files(e).filter((f) => fs.existsSync(path.join(outDir, f)));
    if (have.length)
      idx[e.id] = {
        files: have,
        loop: !!e.loop,
        duration: e.duration,
        gain: old[e.id]?.gain ?? 1,
      };
  }
  fs.writeFileSync(idxFile, JSON.stringify(idx, null, 1));
}
