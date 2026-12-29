// Records the score for the second half of the trailer (about 72 s) with the ElevenLabs music API:
// calm and airy, a build, then metal with one sung line. Section starts are in SECTIONS, for cutting to the picture.
// Run: node scripts/gen-trailer-music.mjs <folder for takes> [--takes n] [--first n]. Costs credits: ask first.
// Key: ELEVENLABS_API_KEY or .env.local. The key can't transcribe, so the sung words are checked by ear.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const BASE = [
  "airy futuristic cinematic electronic",
  "slightly dark and mysterious, inspirational",
  "E minor",
  "great production quality",
];
const CALM = [
  ...BASE,
  "slow shimmering synth arpeggios",
  "wide evolving pads and deep sub swells",
  "no drums",
  "75 BPM",
];
const BUILD = [
  ...BASE,
  "pulsing synth bass",
  "taiko toms and rising tension",
  "distorted guitar drones creeping in",
  "building energy",
];
const METAL = [
  "epic cinematic heavy metal",
  "E minor",
  "galloping palm-muted heavy guitars",
  "double kick drums, big drums",
  "twin harmony lead guitars",
  "150 BPM",
  "great production quality",
];
const VOICE = [
  "powerful female rock vocalist",
  "soaring clean voice, loud and upfront in the mix",
  "crystal clear diction, every word easy to understand",
];
const NO_VOICE = ["vocals", "singing", "choir"];
const NO_DRUMS = [
  ...NO_VOICE,
  "drums",
  "percussion",
  "distorted guitars",
  "heavy",
  "fast tempo",
];
const NO_SCREAM = [
  "growling",
  "screaming",
  "male vocals",
  "mumbled vocals",
  "spoken word",
  "lo-fi",
];

// [name, start s, text, ms, styles, negative styles]
const SECTIONS = [
  [
    "calm",
    0,
    "[Intro]\n{airy synth pads, slow shimmering arpeggio}",
    12000,
    CALM,
    NO_DRUMS,
  ],
  [
    "calm 2",
    12,
    "[Verse]\n{the arpeggio climbs slowly, soft low bass swell, still no drums}",
    10000,
    CALM,
    NO_DRUMS,
  ],
  [
    "build",
    22,
    "[Build]\n{pulse and toms enter, tension rises}",
    12000,
    BUILD,
    NO_VOICE,
  ],
  [
    "build 2",
    34,
    "[Build]\n{snare roll, riser, the tempo doubles}",
    10000,
    [...BUILD, "150 BPM"],
    NO_VOICE,
  ],
  [
    "metal",
    44,
    "[Instrumental]\n{galloping heavy guitar riff, full band}",
    10000,
    METAL,
    NO_VOICE,
  ],
  [
    "sung line",
    54,
    "[Chorus]\nBuild it! Light it! Take it high!\nNot one of ours: now it's your sky!",
    14000,
    [...METAL, ...VOICE, "huge anthemic chorus"],
    NO_SCREAM,
  ],
  [
    "end",
    68,
    "[Outro]",
    4000,
    [
      ...METAL,
      "one huge final ringing power chord",
      "cymbal crash",
      "clean ending",
    ],
    NO_VOICE,
  ],
];

const arg = (n) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const out = process.argv[2],
  takes = Number(arg("takes") ?? 1),
  first = Number(arg("first") ?? 1);
if (!out || out.startsWith("--"))
  throw new Error("Say which folder to put the takes in");
mkdirSync(out, { recursive: true });
const key =
  process.env.ELEVENLABS_API_KEY ??
  readFileSync(new URL("../.env.local", import.meta.url), "utf8").match(
    /^\s*ELEVENLABS_API_KEY\s*=\s*["']?([^"'\s]+)/m,
  )?.[1];

async function record(take) {
  const chunks = SECTIONS.map(
    ([, , text, duration_ms, positive_styles, negative_styles]) => ({
      text,
      duration_ms,
      positive_styles,
      negative_styles,
      context_adherence: "high",
    }),
  );
  const r = await fetch(
    "https://api.elevenlabs.io/v1/music?output_format=mp3_44100_128",
    {
      method: "POST",
      headers: { "xi-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({
        composition_plan: { chunks },
        model_id: "music_v2_5",
      }),
    },
  );
  if (!r.ok)
    throw new Error(
      `take ${take}: ${r.status} ${(await r.text()).slice(0, 400)}`,
    );
  const file = path.join(out, `trailer-music-${take}.mp3`);
  writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  const info = [...r.headers]
    .filter(([k]) => /cost|credit|song/.test(k))
    .map((h) => h.join("="))
    .join(" ");
  console.log(`${file}\n  ${info || "no cost given"}`);
}
const done = await Promise.allSettled(
  Array.from({ length: takes }, (_, i) => record(first + i)),
);
for (const d of done)
  if (d.status === "rejected") {
    console.error(d.reason.message);
    process.exitCode = 1;
  }
console.log(SECTIONS.map(([name, at]) => `${name} ${at} s`).join(", "));
