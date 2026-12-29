import { done, got } from "../idb";
import type { Craft } from "../vessel/craft";
import { stopped } from "../waiting";

/**
 * The player's saved designs, in the browser's database, one record each, so two tabs that save one each don't undo each
 * other. Read once, by boot.ts; after that they are in memory, and what changes is written behind.
 *
 * They were in localStorage once, which has room for a few MB in all. The latest of them are still written there too, as many
 * as fit in MIRROR: that is what goes along between the game's two sides (src/online/carry.ts), and where an older version of
 * the game in another tab reads and writes them. MARKS says how each was when it was last in the database as well: one that
 * is otherwise was written there by somebody else, and is taken in. One that is missing there says nothing.
 */
export const LS_CRAFTS = "spacerace.crafts.v1";
const MARKS = "spacerace.crafts.marks";
const DB = "spacerace.crafts";
const STORE = "crafts";
/** Characters. All of it is there three times over while it is under way from one side to the other. */
const MIRROR = 1_000_000;
type Crafts = Record<string, Craft>;

let db: IDBDatabase | null = null;
/** All there are, the latest last. null: the database couldn't be read, and localStorage has what there is. */
let all: Crafts | null = null;
let others: BroadcastChannel | null = null; // only on the page: an open one keeps node from ending

const parsed = (key: string): Record<string, any> => {
  try {
    const o = JSON.parse(localStorage.getItem(key) ?? "{}");
    return o && typeof o === "object" && !Array.isArray(o) ? o : {};
  } catch {
    return {};
  }
};
const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x));
/** Short, and as good as different for two different designs. */
export function markOf(x: unknown): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const c of JSON.stringify(x)) {
    const n = c.codePointAt(0)!;
    a = Math.imul(a ^ n, 2654435761);
    b = Math.imul(b ^ n, 1597334677);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
const now = (): Crafts => all ?? parsed(LS_CRAFTS);
/** Each time a copy: whoever asks may change it. */
export const savedCrafts = (): Crafts => copy(now());
export const craftNames = () => Object.keys(now());
export function savedCraft(name: string): Craft | undefined {
  const a = now();
  return Object.hasOwn(a, name) ? copy(a[name]) : undefined;
}
/** With these in it, as the latest. */
function withThese(was: Crafts, put: Crafts, drop: string[] = []): Crafts {
  const next = { ...was };
  for (const name of [...drop, ...Object.keys(put)]) delete next[name];
  return Object.assign(next, put);
}

/** What somebody who doesn't know of the database has written to localStorage. */
function strangers(): Crafts {
  const marks = parsed(MARKS);
  return Object.fromEntries(
    Object.entries(parsed(LS_CRAFTS)).filter(
      ([name, c]) => marks[name] !== markOf(c),
    ),
  );
}
/** Write the latest there. Gives their marks, for once they are in the database too. */
function mirror(): Record<string, string> {
  let room = MIRROR;
  const some: [string, Craft][] = [];
  for (const e of Object.entries(now()).reverse()) {
    room -= JSON.stringify(e).length;
    if (room < 0) break;
    some.push(e);
  }
  some.reverse();
  try {
    localStorage.setItem(LS_CRAFTS, JSON.stringify(Object.fromEntries(some)));
  } catch {
    localStorage.removeItem(LS_CRAFTS); // full. Better none than old ones
  }
  return Object.fromEntries(some.map(([name, c]) => [name, markOf(c)]));
}
function mark(marks: Record<string, string>) {
  try {
    localStorage.setItem(MARKS, JSON.stringify(marks));
  } catch {
    localStorage.removeItem(MARKS); // they are all taken in again, which changes nothing
  }
}

async function open() {
  let fresh = false;
  const rq = indexedDB.open(DB, 1);
  rq.onupgradeneeded = () => {
    fresh = true;
    rq.result.createObjectStore(STORE);
  };
  const d = await got(rq);
  const shut = () => {
    if (db === d) db = null;
  };
  d.onclose = shut;
  d.onversionchange = () => {
    d.close();
    shut();
  }; // a newer version of the game in another tab
  return { d, fresh };
}
/** The latest last, as far as the marks tell. */
async function read(d: IDBDatabase): Promise<Crafts> {
  const s = d.transaction(STORE).objectStore(STORE);
  const [keys, crafts] = await Promise.all([
    got(s.getAllKeys()),
    got(s.getAll()),
  ]);
  const kept: Crafts = Object.fromEntries(
    keys.map((k, i) => [k as string, crafts[i]]),
  );
  const late = Object.keys(parsed(MARKS)).filter((n) => Object.hasOwn(kept, n));
  return withThese(kept, Object.fromEntries(late.map((n) => [n, kept[n]])));
}
async function write(put: Crafts, drop: string[]) {
  let t: IDBTransaction;
  try {
    t = db!.transaction(STORE, "readwrite");
  } catch {
    db = (await open()).d; // closed without a word
    t = db.transaction(STORE, "readwrite");
  }
  const end = done(t);
  const s = t.objectStore(STORE);
  for (const name of drop) s.delete(name);
  for (const [name, c] of Object.entries(put)) s.put(c, name);
  await end;
}

/**
 * One saved under a name the database has, by a page that never saw what it has there (it went on without it, or the latest
 * didn't have room for it): both are kept, the older one under the next free name. A marked one was seen.
 */
function besides(kept: Crafts, came: Crafts): Crafts {
  const marks = parsed(MARKS);
  const taken = { ...kept, ...came };
  const put = { ...came };
  for (const [name, c] of Object.entries(came)) {
    const was = kept[name];
    if (!was || Object.hasOwn(marks, name) || markOf(was) === markOf(c))
      continue;
    let n = 2;
    while (Object.hasOwn(taken, `${name} (${n})`)) n++;
    const other = `${name} (${n})`;
    put[other] = taken[other] = { ...was, name: other };
  }
  return put;
}

async function start() {
  const { d, fresh } = await open();
  if (fresh) localStorage.removeItem(MARKS); // the first time, or the browser has dropped it
  const kept = await read(d);
  db = d;
  // (What was saved while it was read is in too: nothing is awaited from here until it is all taken in.)
  const came = besides(kept, strangers());
  all = withThese(kept, came);
  const marks = mirror();
  await write(came, []);
  mark(marks);
  others = new BroadcastChannel(DB);
  others.onmessage = () => {
    if (db)
      void read(db).then(
        (c) => {
          all = c;
        },
        () => {
          /* as it was */
        },
      );
  };
  // An older version of the game in another tab has saved one.
  window.addEventListener("storage", (e) => {
    if (e.key === LS_CRAFTS && Object.keys(strangers()).length)
      changeCrafts([]).catch((x: unknown) => console.error("Not kept", x));
  });
}
/** The database was read: all designs are known. */
export const designsOpen = () => all !== null;
/**
 * Before the game. Never fails: without the database, there is what localStorage has. It is waited for till it is there, or
 * stop: then it is read on behind the game, and the older designs join when it is.
 */
export async function openDesigns(stop: AbortSignal) {
  const reading = start().catch((e: unknown) =>
    console.error("Saved designs could not be read", e),
  );
  await Promise.race([reading, stopped(stop)]);
}

/** Save these, each under its name, and drop those. They are there at once; it throws, and undoes that, if there is no room. */
export async function changeCrafts(crafts: Craft[], drop: string[] = []) {
  const put: Crafts = Object.fromEntries(crafts.map((c) => [c.name, copy(c)]));
  if (!all) {
    // Taken into the database the next time there is one: nothing marks them.
    localStorage.setItem(
      LS_CRAFTS,
      JSON.stringify(withThese(parsed(LS_CRAFTS), put, drop)),
    );
    return;
  }
  const was = withThese(all, strangers());
  const every = withThese(strangers(), put, drop);
  const next = (all = withThese(was, put, drop));
  // First: if the page goes away before the database has them, they are taken from there the next time.
  const marks = mirror();
  try {
    await write(every, drop);
  } catch (e) {
    // Only what this one did: another may have come after it.
    const back = { ...all };
    for (const name of [...drop, ...Object.keys(put)])
      if (back[name] === next[name]) {
        if (Object.hasOwn(was, name)) back[name] = was[name];
        else delete back[name];
      }
    all = back;
    mirror();
    throw e;
  }
  mark(marks);
  others?.postMessage(0);
}
