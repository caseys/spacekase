import { swapCode } from "../gate/walled";
import { done, got } from "../idb";
import { sayLine } from "../ui/messages";
import { comes } from "../waiting";
import { added, hosted, modsOff, type HostedMod } from "./choices";
import { hasCode } from "./code";
import { addFolder, local, readAgain } from "./install";
import { keptOpen, takesCode } from "./kept";
import { isHosted } from "./manifests";

/**
 * The mod being worked on: its folder, or its address on this computer, is looked at about once a second, and a save
 * is in the game. Only what the player chose here is watched, and only while the kept copy is from there: the copy says
 * which folder it was (choices.ts, folder) or has the address. A copy from anywhere else is left alone.
 */

/** A folder the player picked (what TypeScript doesn't know of it yet). */
export type Dir = FileSystemDirectoryHandle & {
  queryPermission(o: { mode: "read" }): Promise<PermissionState>;
  requestPermission(o: { mode: "read" }): Promise<PermissionState>;
};
type Picker = (o: { mode: "read" }) => Promise<Dir>;
/** The browser's question for a folder that can be read again later, where it has one (Chrome, Edge). */
export const folderPicker = () =>
  (window as { showDirectoryPicker?: Picker }).showDirectoryPicker?.bind(
    window,
  );
/** What a look saw of each file, by its name. */
type Signs = Record<string, string>;
interface Watched {
  /** An address on this computer, or a folder and the mark its copy has. */
  url?: string;
  dir?: Dir;
  mark?: string;
  /** The player switched it off. */
  off?: boolean;
  /** As the files were when last read into the game. */
  seen?: Signs;
}
/** And what only this page knows. */
interface Entry extends Watched {
  /** The browser lets the folder be read. */
  may: boolean;
  /** As last read, whether or not it went. */
  tried?: Signs;
  /** What was wrong then, and what the player has been told. */
  wrong?: string;
  told?: string;
}

const DB = "spacerace.watch";
const STORE = "watched";
const EVERY = 1000;
const all = new Map<string, Entry>();
/** Changed in a way that waits for the game to load again. */
const waiting = new Set<string>();
const listeners = new Set<() => void>();
export const onWatch = (f: () => void) => void listeners.add(f);
const changed = () => {
  for (const f of listeners) f();
};

const address = (h: HostedMod) =>
  !!h.url && !h.sum && local(new URL(h.url, location.origin));
/** Is the kept copy the one from what is watched? */
const own = (w: Watched, h: HostedMod | undefined): h is HostedMod =>
  !!h && (w.dir ? h.folder === w.mark : h.url === w.url);
function watching(id: string) {
  const w = all.get(id);
  const h = added()[id];
  return (
    !!w &&
    own(w, h) &&
    w.may &&
    !w.off &&
    !modsOff &&
    (takesCode() || !hasCode(h))
  );
}

function open() {
  const rq = indexedDB.open(DB, 1);
  rq.onupgradeneeded = () => rq.result.createObjectStore(STORE);
  return got(rq);
}
async function save(id: string) {
  const w = all.get(id);
  if (!w) return;
  const { url, dir, mark, off, seen } = w;
  try {
    const db = await open();
    const t = db.transaction(STORE, "readwrite");
    const end = done(t);
    t.objectStore(STORE).put({ url, dir, mark, off, seen }, id);
    db.close(); // (once the transaction is through)
    await end;
  } catch {
    /* no room, or private mode: watched until the page goes */
  }
}
async function load() {
  const db = await open();
  const s = db.transaction(STORE).objectStore(STORE);
  const [ids, kept] = await Promise.all([
    got(s.getAllKeys()),
    got(s.getAll() as IDBRequest<Watched[]>),
  ]);
  const old: string[] = [];
  for (const [i, w] of kept.entries()) {
    const id = ids[i] as string;
    if (all.has(id)) continue; // added again while this was read
    if (!own(w, added()[id])) {
      old.push(id);
      continue;
    }
    const may =
      !w.dir ||
      (await w.dir.queryPermission({ mode: "read" }).catch(() => "")) ===
        "granted";
    all.set(id, { ...w, may });
  }
  if (old.length && keptOpen()) {
    const t = db.transaction(STORE, "readwrite");
    for (const id of old) t.objectStore(STORE).delete(id);
  }
  db.close();
  changed();
}

let timer = 0;
let looking = false;
/** The timer runs only while something is watched. */
function tick() {
  const any = [...all.keys()].some(watching);
  if (any) timer ||= window.setInterval(() => void look(), EVERY);
  else {
    clearInterval(timer);
    timer = 0;
  }
}
async function look() {
  if (looking || document.visibilityState !== "visible") return;
  looking = true;
  try {
    for (const [id, w] of all) if (watching(id)) await lookAt(id, w);
  } finally {
    looking = false;
    tick();
  }
}

let loaded = false;
/** What was watched before the game was loaded. */
export function startWatching() {
  if (loaded) return;
  loaded = true;
  load()
    .then(tick)
    .catch(() => {
      /* no database here */
    });
}
/** A mod the player has just added from a folder they picked, or from an address: watched if it is one on this computer. */
export function watchMod(id: string, dir?: Dir) {
  const h = added()[id];
  if (!h || (dir ? !h.folder : !address(h))) return;
  all.set(id, {
    ...(dir ? { dir, mark: h.folder } : { url: h.url }),
    may: true,
  });
  void save(id);
  tick();
  changed();
}
/** One that came from a file or a folder without a hold on it: it can be watched once the player says which folder. */
const fromFile = (h: HostedMod) => !h.url && !h.sum && !!folderPicker();
/** The folder a mod from a file is worked on in, as the player picks it: read into the game now, and watched. */
async function pickFor(id: string) {
  const dir = await folderPicker()!({ mode: "read" }).catch(() => null);
  if (!dir) return;
  const { name } = added()[id].manifest;
  try {
    const text = await (await fileAt(dir, "plugin.json"))?.text();
    if (!text) throw new Error("There is no plugin.json in that folder");
    if ((JSON.parse(text) as { id?: unknown }).id !== id)
      throw new Error("Another mod is in that folder");
    await addFolder(await filesOf(dir, listed(text, [])), crypto.randomUUID());
    watchMod(id, dir);
    if (added()[id].at !== hosted[id]?.at) waiting.add(id);
    changed();
  } catch (e) {
    sayLine(`${name} isn't watched. ${(e as Error).message}`);
  }
}
/** Is it watched now? null: it can't be. */
export function watchState(id: string): boolean | null {
  const h = added()[id];
  const w = all.get(id);
  if (modsOff || (h && !takesCode() && hasCode(h))) return null;
  if (w && own(w, h)) return watching(id);
  return h && (address(h) || fromFile(h)) ? false : null;
}
/** The switch in its menu. Called from a click: the browser asks again for a folder only then. */
export async function setWatch(id: string, on: boolean) {
  const h = added()[id];
  if (!h) return;
  let w = all.get(id);
  if (!w || !own(w, h)) {
    if (!address(h)) return on && fromFile(h) ? pickFor(id) : undefined;
    all.set(id, (w = { url: h.url, may: true }));
  }
  w.off = !on;
  if (on && w.dir && !w.may)
    w.may =
      (await w.dir.requestPermission({ mode: "read" }).catch(() => "")) ===
      "granted";
  await save(id);
  tick();
  changed();
}
/** Has it changes that wait for the game to load again? */
export const staleMod = (id: string) => waiting.has(id);

/** A file in a folder, or null: there is none. */
async function fileAt(dir: Dir, path: string): Promise<File | null> {
  const names = path.split("/");
  const file = names.pop()!;
  try {
    let d: FileSystemDirectoryHandle = dir;
    for (const n of names) d = await d.getDirectoryHandle(n);
    return await (await d.getFileHandle(file)).getFile();
  } catch (e) {
    if ((e as Error).name === "NotAllowedError") throw e;
    return null;
  }
}
/** plugin.json and these files of a folder, those that are there. */
async function filesOf(dir: Dir, names: string[]) {
  const out: { path: string; file: File }[] = [];
  for (const path of new Set(["plugin.json", ...names])) {
    const file = await fileAt(dir, path);
    if (file) out.push({ path, file });
  }
  return out;
}
/** The files its plugin.json lists; those it had, if it can't be read. */
function listed(text: string, had: string[]): string[] {
  try {
    const { files } = JSON.parse(text) as { files: unknown };
    // (names of its own files only, never an address elsewhere)
    if (Array.isArray(files))
      return files.filter(
        (f): f is string =>
          typeof f === "string" && /^(?:[\w-]+\/)?[\w.-]+$/.test(f),
      );
  } catch {
    /* half written, or a mistake: told as it is read */
  }
  return had;
}
async function folderSigns(dir: Dir, had: string[]): Promise<Signs> {
  const sign = (f: File | null) => (f ? `${f.lastModified} ${f.size}` : "-");
  const plugin = await fileAt(dir, "plugin.json");
  const out: Signs = { "plugin.json": sign(plugin) };
  for (const f of listed((await plugin?.text()) ?? "", had))
    out[f] = sign(await fileAt(dir, f));
  return out;
}
/** Text is compared as it is; of the other files, what the server says of them. Throws if it can't be reached. */
async function webSigns(url: string, had: string[]): Promise<Signs> {
  const sign = async (f: string) => {
    const text = f === "ui.js" || f.endsWith(".json");
    const r = await comes(new URL(f, url).href, {
      method: text ? "GET" : "HEAD",
      cache: "no-store",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error", // (nothing from anywhere else)
      refusedToo: true,
    });
    if (!r.ok) return "-";
    if (text) return r.body.text();
    return ["last-modified", "etag", "content-length"]
      .map((h) => r.headers.get(h))
      .join(" ");
  };
  const plugin = await sign("plugin.json");
  const out: Signs = { "plugin.json": plugin };
  for (const f of listed(plugin, had)) out[f] = await sign(f);
  return out;
}
/** The names that aren't as they were. */
const differ = (a: Signs, b: Signs) =>
  Object.keys({ ...a, ...b }).filter((f) => a[f] !== b[f]);

async function lookAt(id: string, w: Entry) {
  const h = added()[id];
  const { name } = h.manifest;
  let now: Signs;
  try {
    now = w.dir
      ? await folderSigns(w.dir, h.files)
      : await webSigns(w.url!, h.files);
  } catch (e) {
    if ((e as Error).name === "NotAllowedError") {
      w.may = false;
      changed();
    }
    return; // the server is down, or the like: looked at again
  }
  if (!watching(id)) return; // switched off or removed meanwhile
  if (!w.seen) {
    w.seen = now;
    return save(id);
  }
  if (!differ(w.tried ?? w.seen, now).length) {
    // (told only once it has stayed so for a look: a file half saved is no mistake)
    if (w.wrong && w.wrong !== w.told)
      sayLine(`${name} wasn't reloaded. ${(w.told = w.wrong)}`);
    return;
  }
  w.tried = now;
  const what = differ(w.seen, now);
  if (!what.length) {
    w.wrong = undefined; // back as it was
    return;
  }
  try {
    if (w.dir)
      await addFolder(await filesOf(w.dir, Object.keys(now)), w.mark, id);
    else await readAgain(id, w.url!);
  } catch (e) {
    w.wrong = (e as Error).message;
    return;
  }
  w.seen = now;
  w.wrong = w.told = undefined;
  takeUp(id, what);
  await save(id);
}
/** Kept anew: a change to its code alone goes into the running game, anything else waits for it to load again. */
function takeUp(id: string, what: string[]) {
  const kept = added()[id];
  const run = isHosted(id) ? hosted[id] : null;
  const code = kept.data["ui.js"];
  if (
    run &&
    what.join() === "ui.js" &&
    typeof code === "string" &&
    typeof run.data["ui.js"] === "string"
  ) {
    run.data["ui.js"] = code; // (for walls that haven't started yet)
    if (!waiting.has(id)) run.at = kept.at; // nothing of it to reload for
    swapCode(id, code);
  } else waiting.add(id);
  const { name } = kept.manifest;
  sayLine(
    waiting.has(id)
      ? `${name} changed. Reload the game to see it`
      : `${name} reloaded`,
  );
  changed();
}
