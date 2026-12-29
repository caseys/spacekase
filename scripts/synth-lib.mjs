// Small helpers for the sounds we synthesize ourselves (no samples, no ElevenLabs credits). Needs `ffmpeg` on the PATH.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const SR = 44100;
export const TAU = Math.PI * 2;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Seeded random, so a file is the same on every run. */
export function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Scale to `peak` (0..1), then write <dir>/<name>.mp3 (mono, 96 kbit/s); dir is public/sfx unless given. */
export function writeMp3(
  name,
  data,
  peak = 0.8,
  dir = path.join(root, "public/sfx"),
) {
  const n = data.length;
  let top = 0;
  for (let i = 0; i < n; i++) top = Math.max(top, Math.abs(data[i]));
  const wav = Buffer.alloc(44 + n * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + n * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(SR, 24);
  wav.writeUInt32LE(SR * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++)
    wav.writeInt16LE(Math.round((data[i] / top) * peak * 32767), 44 + i * 2);
  const tmp = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "synth-")),
    "s.wav",
  );
  fs.writeFileSync(tmp, wav);
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `${name}.mp3`);
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-i",
    tmp,
    "-ac",
    "1",
    "-b:a",
    "96k",
    dest,
  ]);
  console.log(path.relative(root, dest));
}
