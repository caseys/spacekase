// Makes plugins/holidays/sounds/*.mp3 with the ElevenLabs sound-generation API, like gen-sfx.mjs (~40 credits a second).
// Run: node scripts/gen-holiday-sounds.mjs [--force id]. Files that exist are kept. Key: ELEVENLABS_API_KEY or .env.local.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
const SOUNDS = [
  {
    id: "ho-ho-ho",
    duration: 4,
    prompt:
      'Santa Claus laughing warmly and calling out from a little way off: "Ho, ho, ho!" Deep, jolly old man\'s belly laugh, outdoors, clean recording, no music',
  },
  {
    id: "sleigh-bells",
    duration: 8,
    prompt:
      "Sleigh bells jingling in a brisk steady trotting rhythm, passing by from far to near to far, light whoosh of air, clean recording, no music, no voices",
  },
];
const force = process.argv[process.argv.indexOf("--force") + 1],
  env = new URL("../.env.local", import.meta.url);
const key =
  process.env.ELEVENLABS_API_KEY ??
  readFileSync(env, "utf8").match(
    /^\s*ELEVENLABS_API_KEY\s*=\s*["']?([^"'\s]+)/m,
  )?.[1];
if (!key)
  throw new Error("No ELEVENLABS_API_KEY in the environment or .env.local");
await Promise.all(
  SOUNDS.map(async ({ id, duration, prompt }) => {
    const file = new URL(
      `../plugins/holidays/sounds/${id}.mp3`,
      import.meta.url,
    );
    if (existsSync(file) && force !== id) return;
    const r = await fetch(
      "https://api.elevenlabs.io/v1/sound-generation?output_format=mp3_44100_96",
      {
        method: "POST",
        headers: { "xi-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify({
          text: prompt,
          duration_seconds: duration,
          prompt_influence: 0.6,
          model_id: "eleven_text_to_sound_v3",
        }),
      },
    );
    if (!r.ok)
      throw new Error(`${id}: ${r.status} ${(await r.text()).slice(0, 300)}`);
    writeFileSync(file, Buffer.from(await r.arrayBuffer()));
    console.log("ok", id);
  }),
);
