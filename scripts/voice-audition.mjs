#!/usr/bin/env node
// Voice audition: one line per candidate voice (ElevenLabs TTS, eleven_v4), then the radio treatment via ffmpeg.
// Writes public/voice-test/<name>.mp3 (radio) and <name>_dry.mp3. Key from ELEVENLABS_API_KEY or .env.local.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "public/voice-test");
fs.mkdirSync(out, { recursive: true });
const key =
  process.env.ELEVENLABS_API_KEY ??
  fs
    .readFileSync(path.join(root, ".env.local"), "utf8")
    .match(/^ELEVENLABS_API_KEY=(.*)$/m)[1]
    .trim();

export const radio = (src, dst, { beep = true, trim = false } = {}) => {
  if (trim) {
    // cut the silence the voice leaves at both ends: counts have to keep up with the ground
    const cut = "silenceremove=start_periods=1:start_threshold=-40dB",
      tight = `${src}.wav`;
    execFileSync("ffmpeg", [
      "-y",
      "-v",
      "error",
      "-i",
      src,
      "-af",
      `${cut},areverse,${cut},areverse`,
      tight,
    ]);
    src = tight;
  }
  const dur = parseFloat(
    execFileSync("ffprobe", [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "csv=p=0",
      src,
    ]).toString(),
  );
  const lead = beep ? 0.22 : 0.03,
    total = (lead + dur + (beep ? 0.12 : 0.05)).toFixed(2);
  const ms = (x) => Math.round(x * 1000);
  const fc = [
    `[0:a]highpass=f=400,lowpass=f=3100,acompressor=threshold=-26dB:ratio=6:attack=3:release=80,acrusher=bits=11:mix=0.2:mode=log,volume=1.5,adelay=${ms(lead)}|${ms(lead)}[v]`,
    `anoisesrc=color=pink:d=${total}:a=0.05,bandpass=f=1500:w=2500,volume=0.5[bed]`,
  ];
  if (beep)
    fc.push(
      `sine=f=1450:d=0.09,afade=t=in:d=0.01,afade=t=out:st=0.07:d=0.02,volume=0.35[beep]`,
      `anoisesrc=color=white:d=0.09:a=0.5,bandpass=f=2200:w=1800,afade=t=out:st=0.03:d=0.06,volume=0.5,adelay=${ms(lead + dur)}|${ms(lead + dur)}[sq]`,
      `[v][beep][sq][bed]amix=inputs=4:normalize=0,alimiter=limit=0.9[o]`,
    );
  else fc.push(`[v][bed]amix=inputs=2:normalize=0,alimiter=limit=0.9[o]`);
  execFileSync("ffmpeg", [
    "-y",
    "-v",
    "error",
    "-i",
    src,
    "-filter_complex",
    fc.join(";"),
    "-map",
    "[o]",
    "-t",
    total,
    "-ac",
    "1",
    "-b:a",
    "96k",
    dst,
  ]);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const LINE =
    "Three... two... one... liftoff! Great start. Keep it steady, and in a few seconds we'll pitch over, nice and gentle, toward the east.";
  const VOICES = {
    jessica: "cgSgspJ2msm6clMCkdW9",
    laura: "FGY2WhTYpPnrIDTdsKH5",
    will: "bIHbv24MWmeRgasZH58o",
    liam: "TX3LPaxmHKxFdv7VOQHJ",
    charlie: "IKne3meq5aSn9XLyUdCD",
    chris: "iP95p4xoKVk53GoZ742B",
    sarah: "EXAVITQu4vr4xnSDxMaL",
    daniel: "onwK4e9ZLuTAKqWW03F9",
    alice: "Xb7hH8MSUJpSbSDYk0k2",
  };
  for (const [name, id] of Object.entries(VOICES)) {
    const dry = path.join(out, `${name}_dry.mp3`);
    if (!fs.existsSync(dry)) {
      const r = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${id}?output_format=mp3_44100_128`,
        {
          method: "POST",
          headers: { "xi-api-key": key, "Content-Type": "application/json" },
          body: JSON.stringify({ text: LINE, model_id: "eleven_v4" }),
        },
      );
      if (!r.ok) {
        console.error(name, r.status, (await r.text()).slice(0, 200));
        continue;
      }
      fs.writeFileSync(dry, Buffer.from(await r.arrayBuffer()));
    }
    radio(dry, path.join(out, `${name}.mp3`));
    console.log("ok", name);
  }
}
