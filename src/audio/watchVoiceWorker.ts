/**
 * The watch's voice itself (watchVoice.ts): a Piper voice run by onnxruntime, on one thread, so that what draws the game
 * and flies it keeps the other cores. It takes phonemes and gives back sound.
 */
import * as ort from "onnxruntime-web/wasm";

export type ToSpeaker =
  | { load: { model: string; config: string } }
  | { id: number; phonemes: string };
export type FromSpeaker =
  | { ready: true }
  | { id: number; sound: Float32Array<ArrayBuffer>; rate: number; ms: number }
  /** That clause couldn't be made. */
  | { id: number; lost: string }
  /** It couldn't be loaded. */
  | { failed: string };

interface Config {
  audio: { sample_rate: number };
  inference: { noise_scale: number; length_scale: number; noise_w: number };
  phoneme_id_map: Record<string, number[]>;
}

const post = (m: FromSpeaker, move: Transferable[] = []) =>
  postMessage(m, { transfer: move });
let session: ort.InferenceSession;
let config: Config;

/** As Piper numbers them: a start mark, then every sound with a blank after it, then an end mark. */
function ids(phonemes: string) {
  const map = config.phoneme_id_map;
  const all = [...map["^"], ...map._];
  for (const p of phonemes.normalize("NFD"))
    if (map[p]) all.push(...map[p], ...map._);
  all.push(...map.$);
  return all;
}

async function fetched(url: string) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r;
}

async function speak(id: number, phonemes: string) {
  const from = performance.now();
  const all = ids(phonemes);
  const { noise_scale, length_scale, noise_w } = config.inference;
  const out = await session.run({
    input: new ort.Tensor("int64", BigInt64Array.from(all, BigInt), [
      1,
      all.length,
    ]),
    input_lengths: new ort.Tensor(
      "int64",
      BigInt64Array.of(BigInt(all.length)),
      [1],
    ),
    scales: new ort.Tensor(
      "float32",
      Float32Array.of(noise_scale, length_scale, noise_w),
      [3],
    ),
  });
  // (a copy of its own: what the runtime gives may be a window into its memory)
  const sound = new Float32Array(out.output.data as Float32Array);
  const ms = performance.now() - from;
  post({ id, sound, rate: config.audio.sample_rate, ms }, [sound.buffer]);
}

onmessage = async ({ data }: MessageEvent<ToSpeaker>) => {
  try {
    if ("load" in data) {
      ort.env.wasm.numThreads = 1;
      config = (await (await fetched(data.load.config)).json()) as Config;
      const model = await (await fetched(data.load.model)).arrayBuffer();
      session = await ort.InferenceSession.create(model, {
        executionProviders: ["wasm"],
      });
      post({ ready: true });
    } else await speak(data.id, data.phonemes);
  } catch (e) {
    post(
      "load" in data ? { failed: String(e) } : { id: data.id, lost: String(e) },
    );
  }
};
