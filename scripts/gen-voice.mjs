#!/usr/bin/env node
// Mission Control voice lines: scripts/voice-manifest.json -> public/voice/<id>[_n].mp3 (TTS + radio effect).
// Usage: node scripts/gen-voice.mjs [--dry-run] [--only id,id] [--skip id,id] [--force id,id]
//        [--manifest file --out folder]: other lines, without an index. One with a `voice` (an ElevenLabs id) is somebody else's.
// Existing files are never regenerated without --force. Key from ELEVENLABS_API_KEY or .env.local.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { radio } from "./voice-audition.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VOICE = "WuUpkiFiSFP1ZIhbf8m4",
  MODEL = "eleven_v4";
const args = process.argv.slice(2);
const list = (n) => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 ? args[i + 1].split(",") : [];
};
const own = list("manifest")[0];
const out = own
  ? path.resolve(list("out")[0])
  : path.join(root, "public/voice");
const only = list("only"),
  skip = list("skip"),
  force = list("force");
const manifest = JSON.parse(
  fs.readFileSync(
    own ?? path.join(root, "scripts/voice-manifest.json"),
    "utf8",
  ),
);
fs.mkdirSync(out, { recursive: true });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "voice-"));
const files = (e) =>
  Array.from(
    { length: e.variants ?? 1 },
    (_, i) => `${e.id}${(e.variants ?? 1) > 1 ? `_${i + 1}` : ""}.mp3`,
  );
const jobs = [];
for (const e of manifest) {
  if (
    (only.length && !only.includes(e.id)) ||
    skip.includes(e.id) ||
    (e.draft && !only.includes(e.id))
  )
    continue; // drafts only when named
  for (const f of files(e))
    if (force.includes(e.id) || !fs.existsSync(path.join(out, f)))
      jobs.push({ e, f });
}
const chars = jobs.reduce((a, j) => a + j.e.text.length, 0);
console.log(`${jobs.length} clips, ${chars} characters`);
if (args.includes("--dry-run")) {
  jobs.forEach((j) => console.log("  ", j.f));
  process.exit(0);
}
const key =
  process.env.ELEVENLABS_API_KEY ??
  fs
    .readFileSync(path.join(root, ".env.local"), "utf8")
    .match(/^ELEVENLABS_API_KEY=(.*)$/m)[1]
    .trim();

let cost = 0;
async function gen({ e, f }) {
  for (let a = 0; a < 4; a++) {
    const r = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${e.voice ?? VOICE}?output_format=mp3_44100_128`,
      {
        method: "POST",
        headers: { "xi-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({ text: e.text, model_id: MODEL }),
      },
    );
    if (r.ok) {
      cost += Number(r.headers.get("character-cost") ?? 0);
      const dry = path.join(tmp, f);
      fs.writeFileSync(dry, Buffer.from(await r.arrayBuffer()));
      radio(dry, path.join(out, f), {
        beep: !/^(cd[123]|h_\d+|land_\w+)$/.test(e.id),
        trim: /^(h_\d+|land_\w+)$/.test(e.id),
      }); // counts and landing calls run on from each other
      console.log("ok  ", f);
      return;
    }
    if (r.status === 400 || r.status === 401 || r.status === 422) {
      console.error(`FAIL ${f}: ${r.status} ${(await r.text()).slice(0, 200)}`);
      return;
    }
    await new Promise((res) => setTimeout(res, 2000 * 2 ** a));
  }
  console.error(`FAIL ${f}: gave up`);
}
let next = 0;
await Promise.all(
  [0, 1].map(async () => {
    while (next < jobs.length) await gen(jobs[next++]);
  }),
);
console.log(`reported cost: ${cost} credits`);
if (own) process.exit();
const idx = {};
for (const e of manifest) {
  const have = files(e).filter((f) => fs.existsSync(path.join(out, f)));
  if (have.length)
    idx[e.id] = {
      files: have,
      text: e.text,
      bytes: fs.statSync(path.join(out, have[0])).size,
    };
}
fs.writeFileSync(path.join(out, "index.json"), JSON.stringify(idx, null, 1));
