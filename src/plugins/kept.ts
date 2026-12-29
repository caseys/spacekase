import { CACHE, keyOf } from "./cache";
import type { Hosted, HostedMod } from "./choices";
import { done, got } from "../idb";
import { hasCode } from "./code";
import { stopped } from "../waiting";

/**
 * The mods the player has added, kept in the browser's database: what is in their JSON files (models, images and sounds are in
 * its cache, cache.ts). Opened once, by boot.ts, before anything else of the game is loaded, as the parts there are depend on it.
 * One record for each mod, so two tabs that add one each don't undo each other.
 *
 * A browser may drop what it keeps. So a list of what was added is kept apart from it, to fetch those from the web again
 * (install.ts, fetchLost) and to ask the player for the others (ui/mods.ts).
 */
const DB = "spacerace.mods";
const STORE = "mods";
const OLD = "spacerace.mods.hosted.v1";
const LIST = "spacerace.mods.list.v1";
let all: Hosted = {};
let db: IDBDatabase | null = null;
let known = false;
/** What there is now; a change waits for a reload to be in the game. */
export const keptMods = () => all;
/** False: they couldn't be read. They may well be there, so nothing of theirs may be tidied away. */
export const keptOpen = () => known;

let shared = false;
/** Is the shared world the one that opens? Known before the parts are read: change files stay out of it. */
export const opensShared = () => shared;
let code = false;
/** May mods with code run here? Not where a player can be logged in (app/first.ts). */
export const takesCode = () => code;

/** A mod the player added, by its id. code: what its code came to (install.ts, codeMark), if it has any. */
interface Listed {
  name: string;
  url: string;
  code?: string;
  /** From the registry: the fingerprint of what was approved. */ sum?: string;
  /** Taken off the registry's list, and why: it isn't loaded (choices.ts) until a copy that may be here is added. */ off?: string;
}
function listed(): Record<string, Listed> {
  try {
    return Object.fromEntries(
      Object.entries<any>(JSON.parse(localStorage.getItem(LIST) || "{}") ?? {})
        .filter(
          ([, m]) => typeof m?.name === "string" && typeof m.url === "string",
        )
        .map(([id, m]) => [id, m as Listed]),
    );
  } catch {
    return {};
  }
}
function list(change: (l: Record<string, Listed>) => void) {
  const l = listed();
  change(l);
  try {
    localStorage.setItem(LIST, JSON.stringify(l));
  } catch {
    /* full, or private mode */
  }
}
/** Still listed, but the files they came with are gone (findGone). */
const gone = new Set<string>();
/** The mods the player added and didn't remove that the browser has dropped. */
export const lostMods = (): (Listed & { id: string })[] =>
  known
    ? Object.entries(listed())
        .filter(([id]) => !all[id] || gone.has(id))
        .map(([id, m]) => ({ ...m, id }))
    : [];
/** The mark of the code the player agreed to, for a mod added before. */
export const agreedCode = (id: string) => listed()[id]?.code;
/** Why a mod the player added isn't loaded: what the registry said when it was taken off the list. null: it is loaded. */
export const offWhy = (id: string) => listed()[id]?.off ?? null;
/** null: it may be loaded again. */
export const markOff = (id: string, why: string | null) =>
  list((l) => {
    if (!l[id]) return;
    if (why === null) delete l[id].off;
    else l[id].off = why;
  });
/** Those from a file whose models, images or sounds the browser has dropped. From the web, they are fetched again as they're needed. */
export async function findGone() {
  try {
    const c = await caches.open(CACHE);
    for (const [id, h] of Object.entries(all)) {
      const f = h.url ? undefined : h.files.find((x) => !(x in h.data));
      if (f && !(await c.match(keyOf(id, h, f)))) gone.add(id);
    }
  } catch {
    /* no cache here */
  }
}

/** Only what is a mod, whatever else got in there. */
const sound = (o: Record<string, any>): Hosted =>
  Object.fromEntries(
    Object.entries(o).filter(
      ([id, h]) =>
        h?.manifest?.id === id &&
        typeof h.url === "string" &&
        Array.isArray(h.files) &&
        h.data &&
        typeof h.data === "object",
    ),
  );
async function read(d: IDBDatabase) {
  const s = d.transaction(STORE).objectStore(STORE);
  const [keys, values] = await Promise.all([
    got(s.getAllKeys()),
    got(s.getAll()),
  ]);
  return sound(
    Object.fromEntries(keys.map((k, i) => [k as string, values[i]])),
  );
}
/** They were in localStorage once, which has room for a few MB only. */
function old(): Hosted {
  try {
    return sound(JSON.parse(localStorage.getItem(OLD) || "{}") ?? {});
  } catch {
    return {};
  }
}

/** late: the game has started without them, so they stay unread. */
async function open(late = () => false) {
  const rq = indexedDB.open(DB, 1);
  rq.onupgradeneeded = () => rq.result.createObjectStore(STORE);
  const d = await got(rq);
  const before = Object.entries(old()).filter(([, h]) => !hasCode(h));
  d.onversionchange = () => {
    d.close();
    if (db === d) db = null;
  }; // a newer version of the game in another tab
  d.onclose = () => {
    if (db === d) db = null;
  }; // the browser lets go of it, as a phone does with a page long out of sight
  if (before.length) {
    const t = d.transaction(STORE, "readwrite");
    const s = t.objectStore(STORE);
    const end = done(t);
    for (const [id, h] of before) {
      const had = s.getKey(id);
      had.onsuccess = () => {
        if (had.result === undefined) s.put(h, id);
      };
    }
    await end;
    localStorage.removeItem(OLD);
  }
  const there = await read(d);
  if (late()) return d.close();
  all = there;
  db = d;
  known = true;
  const l = listed();
  const fresh = Object.entries(all).filter(([id]) => !l[id]);
  if (fresh.length)
    list((to) => {
      for (const [id, h] of fresh)
        to[id] = { name: h.manifest.name, url: h.url };
    });
}
let others: BroadcastChannel | null = null; // only on the page: an open one keeps node (the tests) from ending
/**
 * Before the game. Never fails: without them it starts with the mods built in. They are waited for till they are there, or
 * stop. withCode: those with code may run here. online: the shared world is opened.
 */
export async function openKept(
  withCode: boolean,
  online: boolean,
  stop: AbortSignal,
) {
  code = withCode;
  shared = online;
  const reading = open(() => stop.aborted).then(
    () => true,
    (e: unknown) => console.error("Added mods could not be read", e),
  );
  await Promise.race([reading, stopped(stop)]);
  if (!db) all = old();
  if (typeof BroadcastChannel === "undefined") return;
  others = new BroadcastChannel(DB);
  others.onmessage = () => {
    if (db) {
      void read(db).then(
        (m) => {
          all = m;
        },
        () => {
          /* as it was */
        },
      );
    }
  };
}

async function write(f: (s: IDBObjectStore) => void) {
  if (!db) await open();
  let t: IDBTransaction;
  try {
    t = db!.transaction(STORE, "readwrite");
  } catch {
    await open();
    t = db!.transaction(STORE, "readwrite");
  } // closed without a word
  const end = done(t);
  f(t.objectStore(STORE));
  await end;
  others?.postMessage(0);
}
/** Throws when the browser has no room for it. mark: of its code, if it has any. */
export async function keepMod(h: HostedMod, mark?: string) {
  const { id, name } = h.manifest;
  await write((s) => s.put(h, id));
  all = { ...all, [id]: h };
  gone.delete(id);
  list((l) => {
    l[id] = {
      name,
      url: h.url,
      ...(mark ? { code: mark } : {}),
      ...(h.sum ? { sum: h.sum } : {}),
    };
  });
}
export async function dropMod(id: string) {
  await write((s) => s.delete(id));
  const { [id]: _gone, ...rest } = all;
  all = rest;
  gone.delete(id);
  list((l) => {
    delete l[id];
  });
}

/** A mod on its way from the game's old address (src/online/moved.ts), and its files that aren't JSON. */
export interface Moved {
  mod: HostedMod;
  files: [string, Blob][];
}
/** Keep those that aren't here yet: the files first, so a mod is never without them. */
export async function takeIn(mods: Moved[]) {
  for (const { mod, files } of mods) {
    const id = mod?.manifest?.id;
    if (!id || all[id] || !sound({ [id]: mod })[id]) continue;
    if (hasCode(mod)) continue; // nobody was asked about it
    try {
      const c = await caches.open(CACHE);
      for (const [f, b] of files)
        await c.put(keyOf(id, mod, f), new Response(b));
      await keepMod(mod);
    } catch (e) {
      console.error(`The mod "${id}" was not brought over`, e);
    }
  }
}
