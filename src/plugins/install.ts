import game from "../../game.json";
import { comes, NotCome, stopped, wentOn } from "../waiting";
import { readGiven } from "../vessel/flames";
import { added as worldsThere } from "../sim/added";
import { tryWorlds } from "../sim/bodies";
import { readPart, safeText } from "../vessel/partFile";
import { readRules, whole, type PartFile } from "../vessel/partChanges";
import { artOf } from "../vessel/catalog";
import { readBuilding } from "../terrain/base";
import { sourceOf } from "./parts";
import { readItem } from "./items";
import { CACHE, keyOf, modFile } from "./cache";
import { added, chosen, choose, hosted, type HostedMod } from "./choices";
import { CODE, hasCode } from "./code";
import { heightsOf, readHeights } from "./heightPng";
import { checkManifest } from "./manifestCheck";
import { LeaveOut, checkModel, checkPicture, unzipped } from "./measure";
import { settleStars } from "./starPlaces";
import {
  dropMod,
  keepMod,
  keptOpen,
  lostMods,
  takesCode,
  agreedCode,
} from "./kept";
import {
  PLUGIN_API,
  SEASON_DAY,
  installed,
  isActive,
  isHosted,
  type Manifest,
} from "./manifests";
import { barred, type OurList } from "./modRegistry";

/**
 * Adding a mod from a web address: a folder anywhere on the web with a plugin.json that lists its files. Parts,
 * paints, decorations, models and sounds, and code where it may run (code.ts), which the player is asked about. Everything is fetched and checked once, when it is added, and kept
 * in the browser, so the game doesn't depend on that site afterwards and the mod changes only when it's updated.
 */
/** The most a mod from a web address may weigh, bytes. */
export const MOST = 64 * 1024 * 1024;
const MOST_ZIP = 512 * 1024 * 1024;
const MOST_FILE = 128 * 1024 * 1024; // from a file on this computer
const FILE =
  /^(?:(?:parts|changes|air|flames|paints|scenery|decor|crew|suits|gear|worlds|buildings|items)\/[\w.-]+\.json|models\/[\w.-]+\.glb|(?:paints|suits|worlds)\/[\w.-]+\.(?:png|jpg|jpeg|webp)|sounds\/[\w.-]+\.(?:mp3|m4a|wav|ogg)|songs\/[\w.-]+\.(?:mp3|m4a))$/;
const TYPES: Record<string, string> = {
  json: "application/json",
  glb: "model/gltf-binary",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
};
export const MOST_JSON = 16 * 1024 * 1024; // all of it is read as the game starts, and handed to its workers
/** Of one file from this computer. */
const mostOf = (f: string) => (/\.js(on)?$/.test(f) ? MOST_JSON : MOST_FILE);
const MOST_FILES = 400;
const MOST_FILES_ZIP = 5000; // each file from the web is a request
export const local = (u: URL) =>
  ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);

async function getFile(
  base: string,
  file: string,
  redirect: RequestRedirect = "follow",
  stop?: AbortSignal,
): Promise<Blob> {
  let b: Blob;
  try {
    b = (
      await comes(new URL(file, base).href, {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-cache",
        redirect,
        stop,
        most: file.endsWith(".json") || CODE.test(file) ? MOST_JSON : MOST,
      })
    ).body;
  } catch (e) {
    const { kind, status } = e instanceof NotCome ? e : ({} as NotCome);
    throw new Error(
      kind === "refused"
        ? `There is no ${file} at that address (${status})`
        : kind === "big"
          ? `${file} is too big`
          : kind === "cut"
            ? `The connection was lost getting ${file}`
            : `Couldn't get ${file}. The site can't be reached, or doesn't let other sites use its files (CORS)`,
      { cause: e },
    );
  }
  const type = TYPES[file.split(".").pop()!]; // hosts often call everything text/plain
  await checkFile(file, b);
  return b.slice(0, b.size, type);
}
/** A response's body, given up on once it is past `most` bytes: what the site says of its size isn't taken for it. */
async function readUpTo(
  r: Response,
  most: number,
  name: string,
  at: (done: number, of: number) => void = () => {},
) {
  const of = Number(r.headers.get("content-length")) || 0;
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let done = 0;
  const reader = r.body!.getReader();
  try {
    for (;;) {
      if (Math.max(of, done) > most) break;
      const x = await reader.read();
      if (x.done) return chunks;
      chunks.push(x.value);
      at((done += x.value.length), of);
    }
  } catch (e) {
    throw new Error(`The connection was lost getting ${name}`, { cause: e });
  }
  void reader.cancel();
  throw new Error(`${name} is too big`);
}
/** Is it what it says, and of a size to open? */
const checkFile = async (file: string, b: Blob) => {
  const type = TYPES[file.split(".").pop()!];
  if (type === TYPES.glb) await checkModel(file, b);
  else if (type?.startsWith("image/")) await checkPicture(file, b);
};

/** What was typed or pasted, as an address: with or without https://. */
function addressOf(address: string) {
  const s = address.trim();
  let u: URL;
  try {
    u = new URL(
      /^(https?:\/\/|\/)/i.test(s)
        ? s
        : `${/^(localhost|127\.0\.0\.1)\b/.test(s) ? "http" : "https"}://${s}`,
      location.origin,
    );
  } catch {
    throw new Error("That isn't a web address");
  }
  if (u.protocol !== "https:" && !local(u) && u.origin !== location.origin) {
    throw new Error("The address must start with https://");
  }
  return u;
}
/** A page of GitHub's as the folder with the files themselves: github.com/maker/repo, or that and /tree/v1.0.0/folder. null: it is no such page. */
export function githubFolder(address: string): string | null {
  const u = addressOf(address);
  const m =
    /^\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|blob)\/(.+?))?\/*$/.exec(
      u.pathname,
    );
  if (!/^(www\.)?github\.com$/.test(u.hostname) || !m) return null;
  const [, maker, repo, at = "HEAD"] = m;
  return `https://raw.githubusercontent.com/${maker}/${repo}/${at.replace(/\/?plugin\.json$/, "")}/`;
}
/** Are two addresses of the same repo on GitHub? */
const sameRepo = (a: string, b: string) => {
  const [x, y] = [a, b].map(
    (u) =>
      /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\//i.exec(u)?.[0],
  );
  return !!x && x.toLowerCase() === y?.toLowerCase();
};
/** The folder an address means: with or without plugin.json or the last slash. */
function folderOf(address: string) {
  const u = new URL(githubFolder(address) ?? addressOf(address));
  u.search = u.hash = u.username = u.password = "";
  u.pathname = u.pathname.replace(/\/plugin\.json$/, "").replace(/\/*$/, "/");
  return u.href;
}

function readManifest(
  raw: any,
  most: number,
): { manifest: Manifest; files: string[] } {
  const bad: string[] = [];
  const words = (v: unknown) =>
    Array.isArray(v) && v.every((x) => typeof x === "string");
  if (!raw || typeof raw !== "object")
    throw new Error("plugin.json isn't a mod's");
  if (
    typeof raw.id !== "string" ||
    !/^[a-z0-9][\w-]{0,39}$/i.test(raw.id) ||
    raw.id in {} ||
    // (names the gate uses for itself: "modules.work", the callers "agent" and "sandbox", the log's "game")
    ["modules", "gate", "game", "agent", "sandbox"].includes(raw.id)
  ) {
    bad.push('"id" must be letters, digits, _ and - (40 at most)');
  }
  if (typeof raw.name !== "string" || !raw.name.trim())
    bad.push('"name" is missing');
  if (!Number.isInteger(raw.api)) bad.push('"api" must be a whole number');
  for (const k of ["needs", "after", "replaces"]) {
    if (raw[k] !== undefined && !words(raw[k]))
      bad.push(`"${k}" must be a list of mod ids`);
  }
  if (
    raw.options !== undefined &&
    !(
      Array.isArray(raw.options) &&
      raw.options.every(
        (o: any) =>
          /^[\w-]{1,40}$/.test(o?.id) &&
          typeof o.name === "string" &&
          ["boolean", "undefined"].includes(typeof o.on) &&
          (o.season === undefined ||
            (Array.isArray(o.season) &&
              o.season.length === 2 &&
              o.season.every((d: unknown) => SEASON_DAY.test(String(d))))),
      )
    )
  ) {
    bad.push('"options" must be a list of { id, name, on }');
  }
  if (!words(raw.files) || !raw.files.length)
    bad.push('"files" must list every file the mod has');
  else {
    const code = raw.files.filter(
      (f: string) => /\.[cm]?[jt]sx?$/.test(f) && !CODE.test(f),
    );
    const odd = raw.files.filter(
      (f: string) => !FILE.test(f) && !CODE.test(f) && !code.includes(f),
    );
    if (code.length) {
      bad.push(
        `a mod's code must be plain JavaScript in one file, ui.js (sim.js and parts.js are no longer run), not ${code.slice(0, 5).join(", ")}`,
      );
    }
    if (odd.length)
      bad.push(`these can't be in a mod: ${odd.slice(0, 5).join(", ")}`);
    if (raw.files.length > most) bad.push(`it has more than ${most} files`);
  }
  if (bad.length)
    throw new Error(`Its plugin.json has a mistake: ${bad.join("; ")}`);
  if (raw.api > PLUGIN_API)
    throw new Error("It needs a newer version of the game");
  const text = (v: string | number | undefined, most: number) =>
    safeText(String(v ?? "")).slice(0, most);
  const asks = {
    ...(raw.can !== undefined ? { can: raw.can } : {}),
    ...(raw.runs !== undefined ? { runs: raw.runs } : {}),
  };
  const wrong = checkManifest({
    id: raw.id,
    name: "?",
    version: "?",
    api: raw.api,
    ...asks,
  }).bad;
  if (wrong.length)
    throw new Error(`Its plugin.json has a mistake: ${wrong.join("; ")}`);
  return {
    files: [...new Set<string>(raw.files)],
    manifest: {
      id: raw.id,
      name: text(raw.name, 60),
      version: text(raw.version ?? "?", 20),
      api: raw.api,
      needs: raw.needs,
      after: raw.after,
      ...(raw.replaces ? { replaces: raw.replaces } : {}),
      ...asks,
      ...(raw.options
        ? {
            options: raw.options.slice(0, 20).map((o: any) => ({
              id: o.id,
              name: text(o.name, 40),
              on: o.on !== false,
              ...(o.season ? { season: o.season } : {}),
            })),
          }
        : {}),
      ...(raw.author ? { author: text(raw.author, 60) } : {}),
      ...(raw.description ? { description: text(raw.description, 300) } : {}),
    },
  };
}

/** Where a mod's files come from: a web folder, or a zip on this computer. */
interface From {
  /** '' for a zip. */ url: string;
  /** A folder that is watched: its mark (choices.ts). */ folder?: string;
  most: number;
  /** Given up on. */ stop?: AbortSignal;
  text(file: string): Promise<string>;
  blob(file: string): Promise<Blob>;
}
const onWeb = (
  url: string,
  stop?: AbortSignal,
  redirect?: RequestRedirect,
): From => {
  const blob = (f: string) => getFile(url, f, redirect, stop);
  return {
    stop,
    url,
    most: MOST,
    text: async (f) => (await blob(f)).text(),
    blob,
  };
};
const sha256 = async (b: BufferSource) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", b))]
    .map((x) => x.toString(16).padStart(2, "0"))
    .join("");
/** The same, with a fingerprint taken of each file as it is read. sum: of all that were. */
function printed(from: From) {
  const prints: Record<string, string> = {};
  return {
    prints,
    sum: () =>
      sha256(
        new TextEncoder().encode(
          JSON.stringify(
            Object.keys(prints)
              .sort()
              .map((f) => [f, prints[f]]),
          ),
        ),
      ),
    from: {
      ...from,
      text: async (f) => {
        const text = await from.text(f);
        prints[f] = await sha256(new TextEncoder().encode(text));
        return text;
      },
      blob: async (f) => {
        const b = await from.blob(f);
        prints[f] = await sha256(await b.arrayBuffer());
        return b;
      },
    } satisfies From,
  };
}
/** A mod at a web address, read and not added: for whoever sends it in to the registry, and for the admin who looks at it. */
export async function lookInto(address: string) {
  const url = folderOf(address);
  const { from, sum } = printed(onWeb(url));
  const { value } = await getJson(from, "plugin.json");
  const { manifest, files } = readManifest(value, MOST_FILES);
  if (installed.has(manifest.id) && !isHosted(manifest.id))
    throw new Error(`The game already has a mod called "${manifest.id}"`);
  const got = new Map([
    ["plugin.json", new Blob([JSON.stringify(value, null, 2)])],
  ]);
  let size = 0;
  let json = 0;
  for (let i = 0; i < files.length; i += 6) {
    await Promise.all(
      files.slice(i, i + 6).map(async (f) => {
        const text = f.endsWith(".json") || CODE.test(f);
        const b = text ? new Blob([await from.text(f)]) : await from.blob(f);
        got.set(f, b);
        size += b.size;
        if (text) json += b.size;
        if (size > MOST || json > MOST_JSON)
          throw new Error("The mod is too big");
      }),
    );
  }
  return { url, manifest, files: got, size, sum: await sum() };
}
/** The zip an address is of, or null: it is a mod's folder. */
export function zipAt(address: string): URL | null {
  const u = addressOf(address);
  return /\.zip$/i.test(u.pathname) ? u : null;
}
/** Has the server fetch a zip into the player's own storage and gives it from there (src/online/modset.ts, stored): for an address "storage:" and its SHA-256. */
export const fromStorage = {
  get: null as
    null | ((u: URL, stop: AbortSignal, name: string) => Promise<File>),
};
/** Fetch a zip, to be opened like one from this computer. at: bytes so far, and of how many (0: the site doesn't say). */
export async function getZip(
  u: URL,
  stop: AbortSignal,
  at: (done: number, of: number) => void,
  name = decodeURIComponent(u.pathname.split("/").pop()!),
): Promise<File> {
  if (u.protocol === "storage:" && fromStorage.get)
    return fromStorage.get(u, stop, name);
  let r: Response;
  try {
    r = await fetch(u, {
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "default",
      signal: stop,
    });
  } catch (e) {
    throw new Error(
      "That site doesn't let the game fetch it. Download the zip, then drop it here",
      { cause: e },
    );
  }
  if (!r.ok)
    throw new Error(`There is no ${name} at that address (${r.status})`);
  return new File(await readUpTo(r, MOST_ZIP, name, at), name);
}
async function getJson(from: From, file: string) {
  const text = await from.text(file);
  if (from.url && /^\s*</.test(text))
    throw new Error(`There is no ${file} at that address`); // a web page instead
  try {
    return { size: text.length, value: JSON.parse(text) };
  } catch (e) {
    throw new Error(`${file} isn't valid JSON: ${(e as Error).message}`, {
      cause: e,
    });
  }
}
/** Which version of a mod is at the address it was added from. null: it can't be told. */
export async function versionAt(url: string, id: string) {
  try {
    const m = JSON.parse(
      await (await getFile(url, "plugin.json")).text(),
    ) as Partial<Manifest> | null;
    return m?.id === id && typeof m.version === "string" ? m.version : null;
  } catch {
    return null;
  }
}
/**
 * Fetch a mod, check it and keep it: new, or over the copy there was. `expect`: the id it must have. `sum`: the fingerprint it must
 * have, from the registry (one that was from there, and is fetched again, has to be the same too). Throws what to tell the player.
 */
export function addMod(
  address: string,
  expect?: string,
  stop?: AbortSignal,
  sum?: string,
): Promise<Manifest> {
  const url = folderOf(address);
  const lost = lostMods().find((m) => m.id === expect && m.url === url);
  return take(onWeb(url, stop), expect, sum ?? lost?.sum);
}
/** A watched address on this computer, read again after a change there (watch.ts). */
export function readAgain(id: string, url: string): Promise<Manifest> {
  return take(onWeb(url, undefined, "error"), id, undefined, true);
}
/** The same from a zip of a mod's folder, such as "Export" writes. */
export async function addZip(file: File): Promise<Manifest> {
  const { BlobReader, ZipReader, configure } = await import("@zip.js/zip.js");
  configure({ useWebWorkers: false });
  const zip = new ZipReader(new BlobReader(file));
  const all = new Map(
    (await zip.getEntries()).flatMap((e) =>
      e.directory ? [] : [[e.filename.replace(/\\/g, "/"), e] as const],
    ),
  );
  let left = MOST_ZIP;
  return addFiles([...all.keys()], (f) => {
    const e = all.get(f);
    if (!e) return undefined;
    const { uncompressedSize: size } = e;
    const blob = async (type?: string) =>
      new Blob(
        await unzipped(
          (to) => e.getData(to),
          f,
          Math.min(size, mostOf(f)),
          (n) => {
            if ((left -= n) < 0) throw new Error("The mod is too big");
          },
        ),
        { type },
      );
    return { size, text: async () => (await blob()).text(), blob };
  });
}
/**
 * The same from a mod's folder on this computer. folder: a mark for one that will be watched. watched: the id of the mod
 * whose watched folder this is, read again after a save (watch.ts).
 */
export function addFolder(
  files: { path: string; file: File }[],
  folder?: string,
  watched?: string,
): Promise<Manifest> {
  const all = new Map(files.map((f) => [f.path, f.file]));
  return addFiles(
    [...all.keys()],
    (path) => {
      const f = all.get(path);
      return (
        f && {
          size: f.size,
          text: () => f.text(),
          blob: async (type) => f.slice(0, f.size, type),
        }
      );
    },
    folder,
    watched,
  );
}
interface Entry {
  size: number;
  text(): Promise<string>;
  blob(type: string): Promise<Blob>;
}
async function addFiles(
  names: string[],
  get: (name: string) => Entry | undefined,
  folder?: string,
  watched?: string,
): Promise<Manifest> {
  const top = modFile(names);
  if (top === null) throw new Error("There is no plugin.json in it");
  const entry = (f: string) => {
    const e = get(top + f);
    if (!e) throw new Error(`There is no ${f} in it`);
    if (e.size > mostOf(f)) throw new Error(`${f} is too big`);
    return e;
  };
  const from: From = {
    url: "",
    folder,
    most: MOST_ZIP,
    text: async (f) => entry(f).text(),
    blob: async (f) => {
      const type = TYPES[f.split(".").pop()!];
      const b = await entry(f).blob(type);
      await checkFile(f, b);
      return b;
    },
  };
  return take(from, watched, undefined, !!watched);
}
/** Asks the player whether a mod's code may run (ui/mods.ts). changed: its new code, where only that is new to them. Until there is anybody to ask, it may not. */
let mayRun = async (_m: Manifest, _changed?: string) => false;
export const askCode = (f: typeof mayRun) => {
  mayRun = f;
};
/** Asks the registry why a mod may not be added (ui/mods.ts). null: it may, or there is nobody to ask. */
let offList = async (_m: {
  id: string;
  url: string;
  sum: string;
}): Promise<string | null> => null;
export const askOff = (f: typeof offList) => {
  offList = f;
};
/** Tells one version of a mod's code, and of what it asks to be allowed, from another. */
async function codeMark(
  data: HostedMod["data"],
  code: string[],
  can: string[] = [],
) {
  const text = JSON.stringify([
    ...[...code].sort().map((f) => [f, data[f]]),
    ...(can.length ? [["can", ...[...can].sort()]] : []), // (marks from before this had none)
  ]);
  return sha256(new TextEncoder().encode(text));
}
/** The registry's list, asked before there is a game: the online part, which asks it later, isn't loaded yet. null: it can't be told. */
async function listAtStart(stop: AbortSignal): Promise<OurList | null> {
  const g: { host: string; online?: string; sandbox?: string } = game;
  const app =
    location.protocol === "game:" || location.hostname === "game.localhost";
  // (as src/online/listing.ts: the sandbox has no server, and asks the online address)
  const origin = app
    ? `https://${g.online || g.host}`
    : g.sandbox && location.hostname === g.sandbox
      ? `${location.protocol}//${g.online || g.host}`
      : "";
  try {
    const r = await comes(`${origin}/api/mods`, {
      credentials: "omit",
      stop,
    });
    const l = JSON.parse(await r.body.text()) as OurList;
    return Array.isArray(l?.off) ? l : null;
  } catch {
    return null;
  }
}
/**
 * Before the game starts: get the mods from the web again that the browser has dropped, till they are there or stop. True:
 * there are some, after a reload.
 */
export async function fetchLost(stop: AbortSignal): Promise<boolean> {
  const TRIED = "spacerace.mods.fetched";
  try {
    const last = Number(localStorage.getItem(TRIED));
    if (!navigator.onLine || Date.now() - last < 3_600_000) return false;
    // Marked first: not at every start, a device that dies of one would die at each, and a browser that keeps nothing would go round for ever.
    localStorage.setItem(TRIED, String(Date.now()));
  } catch {
    return false; // private mode
  }
  // (what comes later would ask its questions in the middle of the game)
  const done = new AbortController();
  stop.addEventListener("abort", () => done.abort(), { once: true });
  const lost = () => lostMods().filter((m) => m.url && m.off === undefined);
  const list = lost().some((m) => m.sum) ? await listAtStart(stop) : null;
  // (one from the registry that can't be checked isn't fetched either)
  const unchecked = list ? [] : lost().filter((m) => m.sum);
  if (!stop.aborted)
    for (const m of unchecked)
      wentOn(`the mod "${m.id}"`, "the registry's list can't be had");
  // (one taken off isn't fetched: the game marks it and says why once it is up, ui/mods.ts)
  const due = () =>
    lost().filter((m) => !m.sum || (list && barred(list, m) === null));
  const got = stop.aborted
    ? []
    : due().map((m) =>
        addMod(m.url, m.id, done.signal).then(
          () => true,
          (e) => {
            console.error(`The mod "${m.id}" could not be fetched again`, e);
            return false;
          },
        ),
      );
  await Promise.race([Promise.all(got), stopped(stop)]);
  done.abort();
  const some = due().length < got.length;
  // Gone on without, with nothing fetched: the next start tries again.
  if (!some && (stop.aborted || unchecked.length))
    localStorage.removeItem(TRIED);
  return some;
}
/** Its worlds, against ours and those of the other mods that are on. One round another mod's may wait for that. */
async function checkWorlds(
  { manifest: { id, name, needs }, data }: HostedMod,
  blobs: Map<string, Blob>,
) {
  const own = Object.entries(data).flatMap(([f, file]) =>
    f.startsWith("worlds/")
      ? [{ id: `${id}.${f.slice(7, -5)}`, mod: name, file }]
      : [],
  );
  if (!own.length) return;
  const wide = new Map<string, number>();
  for (const { id: world, file } of own) {
    const at = `worlds/${world.split(".")[1]}.json`;
    const color = (file as { look?: { picture?: unknown } } | null)?.look
      ?.picture;
    const heights = heightsOf(file);
    const strips = (
      (file as { rings?: { picture?: unknown }[] } | null)?.rings ?? []
    ).map((r) => r?.picture);
    const normals = (file as { look?: { normals?: unknown } } | null)?.look
      ?.normals;
    const tiles = Object.values(
      (
        file as {
          look?: { tiles?: Record<string, { picture?: unknown } | number[]> };
        } | null
      )?.look?.tiles ?? {},
    ).map((t) => (Array.isArray(t) ? undefined : t?.picture));
    for (const p of [color, normals, ...tiles, heights?.name, ...strips])
      if (typeof p === "string" && !blobs.has(`worlds/${p}`))
        throw new Error(`${at} uses worlds/${p}, which isn't in "files"`);
    if (typeof color === "string") {
      const pic = await createImageBitmap(blobs.get(`worlds/${color}`)!).catch(
        () => {
          throw new Error(`worlds/${color} isn't a picture we can read`);
        },
      );
      const { width, height } = pic;
      pic.close();
      if (Math.max(width, height) > 4096)
        throw new Error(`worlds/${color} may be at most 4096 wide`);
    }
    if (heights) {
      const pic = await readHeights(
        await blobs.get(`worlds/${heights.name}`)!.arrayBuffer(),
        heights.widest,
      ).catch((e) => {
        throw new Error(`worlds/${heights.name}: ${(e as Error).message}`, {
          cause: e,
        });
      });
      wide.set(world, pic.w);
    }
  }
  const others = worldsThere().filter((w) => !w.id.startsWith(`${id}.`));
  const { verdicts } = tryWorlds([
    ...others,
    ...own.map((w) => ({ ...w, wide: wide.get(w.id) })),
  ]);
  const bad = verdicts.find(
    (v) =>
      v.wrong && own.some((w) => w.id === v.id) && !(v.lost && needs?.length),
  );
  if (bad)
    throw new Error(
      `worlds/${bad.id.split(".")[1]}.json has a mistake: ${bad.wrong}`,
    );
}
/** Takes out the files that were refused, and the JSON files that can't do without them. files: each, and why. */
function goWithout(mod: HostedMod, files: Map<string, string>) {
  const out = new Set(files.keys());
  // (a Set goes on with what is added to it on the way)
  for (const f of out) {
    const [dir, name] = f.split("/");
    const part = name.endsWith(".json");
    // A model may be anything's. A picture is used beside itself, and a part that is gone by other parts.
    const from = part ? "parts/" : dir === "models" ? "" : `${dir}/`;
    const called = part
      ? [`"${mod.manifest.id}.${name.slice(0, -5)}"`]
      : [`"${name}"`, `"${f}"`];
    if (part && dir !== "parts") continue;
    for (const [d, raw] of Object.entries(mod.data)) {
      if (CODE.test(d) || !d.startsWith(from)) continue;
      const text = JSON.stringify(raw);
      if (called.some((c) => text.includes(c))) out.add(d);
    }
  }
  for (const f of out) delete mod.data[f];
  const kept = mod.files.filter((f) => !out.has(f));
  mod.left = [...files.values()];
  if (!kept.length) throw new Error(mod.left[0]);
  mod.files.splice(0, Infinity, ...kept); // (the list that is checked below)
}
async function take(
  source: From,
  expect?: string,
  approved?: string,
  watched = false,
): Promise<Manifest> {
  const { url, folder } = source;
  const { from, prints, sum } = printed(source);
  const { manifest, files } = readManifest(
    (await getJson(from, "plugin.json")).value,
    url ? MOST_FILES : MOST_FILES_ZIP,
  );
  const { id } = manifest;
  if (expect && id !== expect)
    throw new Error(`The mod at that address is "${id}", not "${expect}"`);
  if (installed.has(id) && !isHosted(id))
    throw new Error(`The game already has a mod called "${id}"`);
  const code = files.filter((f) => CODE.test(f));
  if (code.length && !takesCode())
    throw new Error(
      "It has code, and that runs in your own worlds only. Open one of them and add it there",
    );
  const was = added()[id];
  // (the registry's, added again from its own address, is held to what was approved)
  if (url && was?.url === url) approved ??= was.sum;
  const before = lostMods().find((m) => m.id === id && m.url === url);
  // (the registry's goes over an older one from there, or from its maker's repo before it was listed)
  if (
    was &&
    was.url !== url &&
    !(approved && (was.sum || sameRepo(was.url, url)))
  ) {
    throw new Error(
      `You already have "${was.manifest.name}" (${id}) from ${was.url ? "a web address" : "a file"}. Remove it first`,
    );
  }
  // A watched one only goes over its own copy: from that address on this computer, or from that folder.
  const itsOwn =
    !!was &&
    (url
      ? was.url === url && local(new URL(url))
      : !!folder && was.folder === folder);
  if (watched && !itsOwn)
    throw new Error("It was added from somewhere else since");
  const mod: HostedMod = { url, at: Date.now(), manifest, files, data: {} };
  if (folder) mod.folder = folder;
  const blobs: [string, Blob][] = [];
  const left = new Map<string, string>();
  let size = 0;
  let json = 0;
  for (let i = 0; i < files.length; i += 6) {
    await Promise.all(
      files.slice(i, i + 6).map(async (f) => {
        // a few at a time, so a mod that's too big stops early
        if (f.endsWith(".json")) {
          const j = await getJson(from, f);
          mod.data[f] = j.value;
          json += j.size;
        } else if (CODE.test(f)) {
          const text = await from.text(f);
          if (/^\s*</.test(text)) throw new Error(`${f} isn't code`); // a web page instead
          mod.data[f] = text;
          json += text.length;
        } else {
          const b = await from.blob(f).catch((e) => {
            // (one from the registry has to be as it was approved)
            if (!(e instanceof LeaveOut) || approved) throw e;
            left.set(f, e.message);
            return null;
          });
          if (!b) return;
          blobs.push([f, b]);
          size += b.size;
        }
        if (size > from.most || json > MOST_JSON)
          throw new Error("The mod is too big");
      }),
    );
  }
  if (left.size) goWithout(mod, left);
  const print = await sum();
  const off = await offList({ id, url, sum: print });
  if (off) throw new Error(`We took it off the list of SpaceKase mods: ${off}`);
  if (approved) {
    if (print !== approved)
      throw new Error(
        "Its files have changed since we checked it, so it wasn't added. Its maker has to send in the new version",
      );
    Object.assign(mod, { sum: approved, prints });
  }
  // Its parts may use modules from its own code, or from a mod it needs: checkable only while that one is on. The game checks them again as it loads.
  if ((manifest.needs ?? []).every(isActive)) {
    for (const f of Object.keys(mod.data)) {
      if (!f.startsWith("parts/")) continue;
      let uses: (string | undefined)[];
      try {
        const own = (name: string): PartFile => ({
          id: name,
          value: mod.data[`parts/${name.slice(id.length + 1)}.json`],
          plugin: id,
          path: f,
        });
        const { value } = whole(own(`${id}.${f.slice(6, -5)}`), (name) =>
          name.startsWith(`${id}.`) ? own(name) : sourceOf(name),
        );
        const d = readPart(value, `${id}.${f.slice(6, -5)}`, id);
        uses = artOf(d) === id ? [d.model, d.inside?.model] : [];
      } catch (e) {
        throw new Error(`${f} has a mistake: ${(e as Error).message}`, {
          cause: e,
        });
      }
      for (const m of uses)
        if (m && !files.includes(`models/${m}`))
          throw new Error(`${f} uses models/${m}, which isn't in "files"`);
    }
  }
  for (const [f, raw] of Object.entries(mod.data)) {
    if (!/^(flames|changes|buildings|items)\//.test(f)) continue;
    try {
      if (f.startsWith("changes/")) readRules(raw, id, f);
      else if (f.startsWith("items/"))
        readItem(raw, `${id}.${f.slice(6, -5)}`, id);
      else if (f.startsWith("buildings/")) readBuilding(raw);
      else readGiven(raw);
    } catch (e) {
      throw new Error(`${f} has a mistake: ${(e as Error).message}`, {
        cause: e,
      });
    }
  }
  settleStars(id, mod.data);
  await checkWorlds(mod, new Map(blobs));
  for (const [f, raw] of Object.entries<any>(mod.data)) {
    const uses = /^(gear|buildings|items)\//.test(f)
      ? raw?.model === undefined && f.startsWith("items/")
        ? []
        : [`models/${raw?.model}`]
      : f.startsWith("suits/")
        ? [raw?.cloth, raw?.badge].filter(Boolean).map((x) => `suits/${x}`)
        : [];
    for (const u of uses)
      if (!files.includes(u))
        throw new Error(`${f} uses ${u}, which isn't in "files"`);
  }
  const mark = code.length
    ? await codeMark(mod.data, code, [
        ...(manifest.can ?? []),
        ...(manifest.replaces ?? []).map((id) => `replaces ${id}`),
      ])
    : undefined;
  // Asked once: not for the same code fetched again, a newer copy with other data only, or one being worked on that is watched, unless it wants to be allowed more or to replace more.
  // From a file, anybody's may have the same id, so there it has to be the same code.
  // One from the registry was looked at by us, and the list says what it can do.
  const noMore =
    (!!url || watched) &&
    !!was &&
    hasCode(was) &&
    (manifest.can ?? []).every((g) => was.manifest.can?.includes(g)) &&
    (manifest.replaces ?? []).every((g) => was.manifest.replaces?.includes(g));
  const agreed =
    !!approved ||
    agreedCode(id) === mark ||
    (noMore && (watched || code.every((f) => was.data[f] === mod.data[f])));
  from.stop?.throwIfAborted();
  if (
    mark &&
    !agreed &&
    !(await mayRun(
      manifest,
      noMore ? (mod.data[code[0]] as string) : undefined,
    ))
  )
    throw new Error(was ? "It was not updated" : "It was not added");
  if (watched && added()[id]?.at !== was.at)
    throw new Error("It was added from somewhere else since");
  try {
    const c = await caches.open(CACHE);
    for (const [f, b] of blobs) await c.put(keyOf(id, mod, f), new Response(b));
  } catch {
    if (!url) {
      await caches
        .open(CACHE)
        .then((c) =>
          Promise.all(blobs.map(([f]) => c.delete(keyOf(id, mod, f)))),
        )
        .catch(() => {
          /* tidied up later */
        });
      throw new Error("This browser has no room to keep it");
    }
    /* no cache here, or no room: they're fetched as the game loads */
  }
  try {
    await keepMod(mod, mark);
  } catch {
    throw new Error("This browser has no room to keep it");
  }
  if (!was && !(before && id in chosen())) choose({ [id]: true });
  if (!url) void navigator.storage?.persist?.(); // nowhere to get it again: asks the browser not to clear it when the disk fills up
  return manifest;
}

export async function removeMod(id: string) {
  await dropMod(id);
  choose({ [`only:${id}`]: false }); // (added again, it is as any other)
}

/** A URL for one of a running mod's files: the kept copy, or the site's if that's gone. */
export async function fileUrl(id: string, file: string) {
  const h = hosted[id];
  let b: Blob | undefined;
  try {
    b = await (
      await (await caches.open(CACHE)).match(keyOf(id, h, file))
    )?.blob();
  } catch {
    /* no cache here */
  }
  if (!b && !h.url) {
    throw new Error(
      `This browser has dropped ${h.manifest.name}'s files. Add its zip again under Mods`,
    );
  }
  if (!b) {
    b = await getFile(h.url, file);
    if (h.prints && h.prints[file] !== (await sha256(await b.arrayBuffer())))
      throw new Error(
        `${file} of ${h.manifest.name} has changed since we checked it`,
      );
    try {
      await (await caches.open(CACHE)).put(keyOf(id, h, file), new Response(b));
    } catch {
      /* kept next time, if there is room */
    }
  }
  return URL.createObjectURL(b);
}

/** Drop the kept files of mods since removed or updated. Not while the game is open in another tab: it may be running with them. */
export async function tidy() {
  const open = () =>
    void navigator.locks?.request(
      "spacerace.mods",
      { mode: "shared" },
      () => new Promise(() => {}),
    ); // for as long as this page is there
  if (navigator.locks) {
    await navigator.locks
      .request("spacerace.mods", { ifAvailable: true }, (free) =>
        free ? sweep() : undefined,
      )
      .catch(() => {});
  } else await sweep();
  open();
}
async function sweep() {
  if (!keptOpen()) return; // it isn't known what there is: what looks left over may not be
  try {
    const c = await caches.open(CACHE);
    const keep = Object.entries(added()).map(([id, h]) => keyOf(id, h, ""));
    for (const r of await c.keys()) {
      if (
        !keep.some((k) => r.url.startsWith(k)) &&
        !(
          Date.now() - Number(new URL(r.url).pathname.split("/")[3]) <
          3_600_000
        )
      ) {
        await c.delete(r);
      } // a new one may be on its way in, in another tab
    }
  } catch {
    /* no cache here */
  }
}
