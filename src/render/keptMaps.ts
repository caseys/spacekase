import { done, got } from "../idb";
import { awake } from "../waiting";

/**
 * Maps a worker works out as the game starts, which come out the same each time: kept in the browser, so that the next visit has
 * them at once. One of each kind. `made` says what it was made by and for: the worker's own file name, which has another
 * hash as soon as anything that goes into it changes, and its size. Whatever fails here, the map is worked out as before.
 */
const DB = "spacerace.maps";
const STORE = "maps";
/** Bytes. A larger one would take as long to write as it saves some computers, and be much to keep. */
const MOST = 60e6;
/** ms (awake): a database that doesn't open is not waited for. Once it is open, a read is. */
const PATIENCE = 2000;
type Pixels = Uint8Array | Uint16Array;
interface Kept {
  made: string;
  data: Pixels;
}

let db: Promise<IDBDatabase> | null = null;
function open() {
  return (db ??= new Promise((ok, no) => {
    const rq = indexedDB.open(DB, 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore(STORE);
    rq.onsuccess = () => ok(rq.result);
    rq.onerror = rq.onblocked = () => no(rq.error ?? new Error("not opened"));
  }));
}
/** null: there is none, or it was made by another version of the game. (While developing, a worker's name says nothing: never any.) */
export async function keptMap(
  kind: string,
  made: string,
): Promise<Pixels | null> {
  if (import.meta.env.DEV) return null;
  try {
    const d = await new Promise<IDBDatabase | null>((ok, no) => {
      const clock = awake(PATIENCE, () => ok(null));
      void open().then(ok, no).finally(clock.off);
    });
    if (!d) return null;
    const t = d.transaction(STORE);
    const k = await got<Kept | undefined>(t.objectStore(STORE).get(kind));
    return k?.made === made ? k.data : null;
  } catch {
    return null; // private mode
  }
}
/** Copied at once: the caller may let go of it. */
export function keepMap(kind: string, made: string, data: Pixels) {
  if (import.meta.env.DEV || data.byteLength > MOST) return;
  const copy = data.slice();
  void open()
    .then((d) => {
      const t = d.transaction(STORE, "readwrite");
      t.objectStore(STORE).put({ made, data: copy } satisfies Kept, kind);
      return done(t);
    })
    .catch(() => {
      /* no room, or private mode: it is worked out again */
    });
}
