#!/usr/bin/env node
// Designs character voices from text descriptions (ElevenLabs text-to-voice), saves the previews + radio versions.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { radio } from "./voice-audition.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "public/voice-test");
const key =
  process.env.ELEVENLABS_API_KEY ??
  fs
    .readFileSync(path.join(root, ".env.local"), "utf8")
    .match(/^ELEVENLABS_API_KEY=(.*)$/m)[1]
    .trim();
const TEXT =
  "Three... two... one... liftoff! Great start. Keep it steady, and in a few seconds we'll pitch over, nice and gentle, toward the east.";
const CHARS = {
  texan:
    "A gruff but cheerful veteran NASA flight director with a Texas drawl, warm, wry, quick-witted, a grin you can hear",
  nerd: "An excitable young rocket scientist who is thrilled by everything, fast, gleeful, slightly breathless, American, endlessly enthusiastic",
  brit: "A dry-witted British mission controller, deadpan and understated, lightly sarcastic but kind, calm under pressure",
  newsreel:
    "A grand 1960s newsreel announcer with a mid-Atlantic accent, theatrical, booming, confident and a little pompous, full of wonder",
  robot:
    "A friendly onboard computer co-pilot, cheerful and playful, with a slightly synthetic, smooth electronic quality, clear and precise",
  surfer:
    "A laid-back Californian engineer, relaxed and playful, easygoing and encouraging, lots of warmth, a hint of surfer drawl",
};
const only = process.argv.slice(2);
for (const [name, desc] of Object.entries(CHARS)) {
  if (only.length && !only.includes(name)) continue;
  if (fs.existsSync(path.join(out, `c_${name}_1_dry.mp3`))) continue;
  const r = await fetch(
    "https://api.elevenlabs.io/v1/text-to-voice/design?output_format=mp3_44100_128",
    {
      method: "POST",
      headers: { "xi-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        voice_description: desc,
        text: TEXT,
        model_id: "eleven_ttv_v3",
      }),
    },
  );
  if (!r.ok) {
    console.error(name, r.status, (await r.text()).slice(0, 200));
    continue;
  }
  const d = await r.json();
  const ids = [];
  d.previews.slice(0, 2).forEach((p, i) => {
    const dry = path.join(out, `c_${name}_${i + 1}_dry.mp3`);
    fs.writeFileSync(dry, Buffer.from(p.audio_base_64, "base64"));
    radio(dry, path.join(out, `c_${name}_${i + 1}.mp3`));
    ids.push(p.generated_voice_id);
  });
  fs.writeFileSync(
    path.join(out, `c_${name}.json`),
    JSON.stringify({ desc, ids }),
  );
  console.log("ok", name, ids.join(" "));
}
