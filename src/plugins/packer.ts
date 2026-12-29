import { CACHE, PACKED as MARK, keyOf } from "./cache";
import { keptMods } from "./kept";
import type { Packed } from "../ksp/ktxWorker";

/**
 * The catch-up packer. A KSP pack converted now has its pictures packed for the graphics chip as it is imported
 * (ksp/packWorker.ts): a quarter of the memory there. This does the same for the models stored before that, or imported
 * without the encoder: one at a time in a worker, each stored again with a mark, until none is left. After that it finds
 * nothing to do. Never during a flight: the model being worked on is dropped when one starts, and done later.
 * Not on a phone: it is slow there, and heats it.
 *
 * A model is stored whole or not at all (the cache's own rule for a put), then read back. One tab does it at a time.
 */
const WAIT = 20_000; // after the game has opened: loading comes first
let state: { done: number; of: number } | null = null;
const listeners = new Set<() => void>();
/** How far it is, for the Mods tab. null: it isn't working. */
export const packing = () => state;
export const onPacking = (f: () => void) => {
  listeners.add(f);
};
const at = (s: typeof state) => {
  state = s;
  for (const f of listeners) f();
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let begun = false;
/** Once, when the game is open. busy: the player is flying, so it waits. */
export function packKept(busy: () => boolean) {
  if (begun || matchMedia("(pointer: coarse)").matches) return;
  if (typeof caches === "undefined" || !("locks" in navigator)) return;
  begun = true;
  void sleep(WAIT)
    .then(() =>
      navigator.locks.request("spacerace-packer", { ifAvailable: true }, (l) =>
        l ? run(busy) : undefined,
      ),
    )
    .catch((e: unknown) => console.warn("The pictures were not packed", e))
    .finally(() => at(null));
}
async function run(busy: () => boolean) {
  const c = await caches.open(CACHE);
  const todo: { id: string; at: number; key: string }[] = [];
  for (const [id, h] of Object.entries(keptMods())) {
    if (h.url) continue; // from the web: it is fetched as it was approved
    for (const f of h.files) {
      if (!f.endsWith(".glb")) continue;
      const key = keyOf(id, h, f);
      const r = await c.match(key);
      if (r && !r.headers.has(MARK)) todo.push({ id, at: h.at, key });
    }
  }
  if (!todo.length) return;
  let w: Worker | null = null;
  /** null: a flight began, and the work on it was dropped. */
  const pack = (file: Uint8Array) =>
    new Promise<Packed | null>((yes, no) => {
      w ??= new Worker(new URL("../ksp/ktxWorker.ts", import.meta.url), {
        type: "module",
      });
      const watch = setInterval(() => {
        if (!busy()) return;
        w?.terminate();
        w = null;
        end(null);
      }, 500);
      const end = (p: Packed | null) => {
        clearInterval(watch);
        yes(p);
      };
      w.onmessage = (e: MessageEvent<Packed>) => end(e.data);
      w.onerror = (e) => {
        clearInterval(watch);
        no(new Error(e.message));
      };
      w.postMessage(file, [file.buffer]);
    });
  const store = (key: string, file: Uint8Array) =>
    c.put(
      key,
      new Response(file as Uint8Array<ArrayBuffer>, {
        headers: { "content-type": "model/gltf-binary", [MARK]: "1" },
      }),
    );
  try {
    for (let i = 0; i < todo.length; i++) {
      const { id, at: when, key } = todo[i];
      at({ done: i, of: todo.length });
      while (busy()) await sleep(5000);
      const old = await (await c.match(key))?.arrayBuffer();
      if (!old) continue; // the mod was removed meanwhile
      const got = await pack(new Uint8Array(old.slice(0)));
      if (!got) {
        i--;
        continue;
      }
      if ("why" in got) {
        console.warn(`${key} was not packed: ${got.why}`);
        if (got.none) return; // (offline, most likely: another visit)
      }
      if (keptMods()[id]?.at !== when) continue;
      const file = ("file" in got && got.file) || new Uint8Array(old);
      await store(key, file);
      const back = await (await c.match(key))?.arrayBuffer();
      if (back?.byteLength !== file.length) await c.put(key, new Response(old));
    }
  } finally {
    (w as Worker | null)?.terminate();
  }
}
