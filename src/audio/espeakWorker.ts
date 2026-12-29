/**
 * Words to phonemes for the watch's voice (watchVoice.ts), with espeak-ng (GPL-3.0). espeak-ng is no part of the game's
 * build: it is a file of its own at /tts/ (deploy/tts-upload.mjs), loaded here and nowhere else. This worker takes text
 * and gives back phonemes, and there is nothing else between it and the game. An app has no /tts/, so none of it.
 */
interface Espeak {
  set_voice(name: string): number;
  synthesize_ipa(
    text: string,
    done?: (ipa: string) => void,
  ): { ipa: string } | string;
}
type Load = (options: {
  locateFile(file: string): string;
}) => Promise<{ eSpeakNGWorker: new () => Espeak }>;

export type ToEspeak =
  { load: { code: string; data: string } } | { id: number; text: string };
/** lost: that text couldn't be made into phonemes; failed: it couldn't be loaded. */
export type FromEspeak =
  | { ready: true }
  | { id: number; phonemes: string }
  | { id: number; lost: string }
  | { failed: string };

const post = (m: FromEspeak) => postMessage(m);
let espeak: Espeak;

/** Clause by clause, each with the mark that ends it, as Piper does: the voice was trained to hear them. */
function phonemes(text: string) {
  let out = "";
  for (const [, words, mark] of text.matchAll(/([^.,;:!?]*)([.,;:!?]*)/g)) {
    if (!words.trim()) continue;
    const got = espeak.synthesize_ipa(words.trim());
    const ipa = (typeof got === "string" ? got : got.ipa)
      .replace(/\([^)]*\)/g, "") // (where espeak says that it has changed language)
      .replace(/_/g, "")
      .replace(/\s+/g, " ")
      .trim();
    out += `${out ? " " : ""}${ipa}${mark.slice(0, 1)}`;
  }
  return out;
}

onmessage = async ({ data }: MessageEvent<ToEspeak>) => {
  try {
    if ("load" in data) {
      const { code, data: file } = data.load;
      const load = (
        (await import(/* @vite-ignore */ code)) as { default: Load }
      ).default;
      const module = await load({
        locateFile: (f) => (f.endsWith(".data") ? file : f),
      });
      espeak = new module.eSpeakNGWorker();
      espeak.set_voice("en-us");
      post({ ready: true });
    } else post({ id: data.id, phonemes: phonemes(data.text) });
  } catch (e) {
    post(
      "load" in data ? { failed: String(e) } : { id: data.id, lost: String(e) },
    );
  }
};
