// Records plugins/holidays/songs/*.mp3 with the ElevenLabs music API, from the lyrics below, then has the vocals
// transcribed so the words can be checked.
// Run: node scripts/gen-holiday-songs.mjs <folder for takes> [--only id] [--takes n]. Copy the take you like into the mod.
// Key: ELEVENLABS_API_KEY or .env.local.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const STYLE = [
  "1980s heavy metal",
  "cheesy over-the-top arena metal anthem",
  "powerful male lead vocalist, loud and upfront in the mix",
  "crystal clear diction, every word easy to understand",
  "soaring clean melodic metal tenor",
  "galloping palm-muted guitars",
  "twin harmony lead guitars",
  "big gated reverb drums",
  "150 BPM",
  "E minor",
  "polished production",
];
const NOT = [
  "growling",
  "screaming",
  "mumbled vocals",
  "female vocals",
  "lo-fi",
  "spoken word",
];
const CHORUS = [
  "huge anthemic chorus",
  "male lead vocal loud and clear, with gang vocals behind",
  "sleigh bells",
  "full band at maximum energy",
  "soaring lead guitar",
];
const END = [
  "one huge final ringing power chord",
  "cymbal crash",
  "clean ending",
];
const SONGS = {
  "holidays-in-space": [
    ["[Intro]\n{screaming guitar riff}", 3500, STYLE],
    [
      "[Verse]\nSnow on the launch pad, lights on the tree!\nBolting on boosters with my family!",
      8000,
      [...STYLE, "confident male lead vocal"],
    ],
    [
      "[Chorus]\nPrograde, Santa! Light up the night!\nStage those presents, we're in orbit tonight!\nHolidays in space!",
      12000,
      CHORUS,
    ],
    ["[Outro]", 3500, END],
  ],
  "merry-and-metal": [
    ["[Intro]\n{triumphant twin guitar harmony}", 3500, STYLE],
    [
      "[Verse]\nKissed apoapsis, high over the snow!\nPeriapsis calling, the candles aglow!",
      8500,
      [...STYLE, "confident male lead vocal"],
    ],
    [
      "[Chorus]\nOrbit or crater, we gave it our all!\nMerry and metal, happy holidays, y'all!\nHome for the holidays!",
      12000,
      CHORUS,
    ],
    ["[Outro]", 3500, END],
  ],
  // Short ones for one moment of a flight each.
  "liftoff-sleigh": [
    ["[Intro]\n{galloping guitar riff and sleigh bells}", 3000, STYLE],
    [
      "[Chorus]\nLight the candle, ring the bell!\nLiftoff! Liftoff! Noel! Noel!",
      9000,
      CHORUS,
    ],
    ["[Outro]", 3000, END],
  ],
  "jingle-orbit": [
    ["[Intro]\n{soaring twin guitar harmony}", 3500, STYLE],
    [
      "[Chorus]\nOrbit, baby! Round we go!\nRocking the world above the snow!",
      9500,
      CHORUS,
    ],
    ["[Outro]", 3000, END],
  ],
  "fruitcake-crash": [
    ["[Intro]\n{heavy descending guitar riff}", 3000, STYLE],
    [
      "[Chorus]\nCrash and burn on Christmas Eve!\nWe'll build another, don't you grieve!",
      9000,
      CHORUS,
    ],
    ["[Outro]", 3000, END],
  ],
  "yule-log-drop": [
    [
      "[Chorus]\nStage it! Cut it loose!\nDrop it like a yule log!",
      7500,
      CHORUS,
    ],
    ["[Outro]", 3000, END],
  ],
  "cozy-cockpit": [
    [
      "[Chorus]\nStrap in tight where it's warm and bright!\nCockpit carols all through the night!",
      8500,
      CHORUS,
    ],
    ["[Outro]", 3000, END],
  ],
  "silent-spacewalk": [
    [
      "[Chorus]\nOut the hatch on a silent night!\nFloating free in the Christmas light!",
      8500,
      CHORUS,
    ],
    ["[Outro]", 3000, END],
  ],
};
const arg = (n) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const out = process.argv[2],
  only = arg("only"),
  takes = Number(arg("takes") ?? 1);
if (!out || out.startsWith("--"))
  throw new Error("Say which folder to put the takes in");
mkdirSync(out, { recursive: true });
const key =
  process.env.ELEVENLABS_API_KEY ??
  readFileSync(new URL("../.env.local", import.meta.url), "utf8").match(
    /^\s*ELEVENLABS_API_KEY\s*=\s*["']?([^"'\s]+)/m,
  )?.[1];

async function record(id, take) {
  const chunks = SONGS[id].map(([text, duration_ms, positive_styles]) => ({
    text,
    duration_ms,
    positive_styles,
    negative_styles: NOT,
    context_adherence: "high",
  }));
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
    throw new Error(`${id}: ${r.status} ${(await r.text()).slice(0, 400)}`);
  const audio = Buffer.from(await r.arrayBuffer()),
    file = path.join(out, `${id}-${take}.mp3`);
  writeFileSync(file, audio);
  const cost = [...r.headers]
    .filter(([k]) => /cost|credit/.test(k))
    .map((h) => h.join("="))
    .join(" ");
  const f = new FormData();
  f.set("model_id", "scribe_v2");
  f.set("file", new Blob([audio], { type: "audio/mpeg" }), "song.mp3");
  const t = await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
    method: "POST",
    headers: { "xi-api-key": key },
    body: f,
  });
  console.log(
    `${file}\n  ${cost || "no cost given"}\n  heard: ${t.ok ? (await t.json()).text : `${t.status} ${(await t.text()).slice(0, 200)}`}`,
  );
}
const ids = Object.keys(SONGS).filter((id) => !only || id === only);
const done = await Promise.allSettled(
  ids.flatMap((id) =>
    Array.from({ length: takes }, (_, i) => record(id, i + 1)),
  ),
);
for (const d of done)
  if (d.status === "rejected") {
    console.error(d.reason.message);
    process.exitCode = 1;
  }
