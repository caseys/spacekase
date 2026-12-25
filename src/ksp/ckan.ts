import { online, type KspMod, type KspMods } from "../app/online";
import { added } from "../plugins/choices";
import { fewest, later, leftOut, modIndex, type Indexed } from "./modIndex";
import { squash } from "./stockParts";

/**
 * CKAN's public index of KSP mods, for the open game, where there is no mod cache of ours. CKAN-meta on GitHub holds one
 * small file per version of every mod; those say where the author's zip is and its SHA-256, but the zips themselves can't
 * be fetched from a web page, so the player gets them from the author and drops them in (ui/ckanBrowse.ts).
 * One call lists every file (about 4,000 mods); only the newest version of each is read, and those before it while they are
 * marked as tests. Kept in the browser.
 */
const API = "https://api.github.com/repos/KSP-CKAN/CKAN-meta/git/trees/master";
const RAW = "https://raw.githubusercontent.com/KSP-CKAN/CKAN-meta/master";
const INDEX = "spacerace.ckan.index";
const MODS = "spacerace.ckan.mods";
const DAY = 86_400_000;
const KEPT = 300;
/** How many versions back a finished one is looked for. */
const BACK = 15;

export interface CkanMod {
  id: string;
  /** As CKAN's files are named by it. */ version: string;
  name: string;
  about: string;
  by: string;
  licence: string;
  /** The author's links to the zip; none: a bundle of other mods. */ urls: string[];
  /** SHA-256 of the zip, in lower case. */ sha: string;
  size: number;
}
interface Index {
  at: number;
  /** The last versions of each mod, the newest first; without the tests that were found to come after a finished one. */
  versions: Record<string, string[]>;
}

const read = <T>(key: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
};
const write = (key: string, v: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {
    // full, or private mode: it is fetched again
  }
};

/** An epoch in the name of a file ends in "-", not ":". (Also "7-4" would pass for one, but not a date.) */
const EPOCH = /^([1-9]\d?)-(?!\d+[A-Z])/;
const versionOf = (file: string) => file.replace(EPOCH, "$1:");

let index: Index | null = null;
let listing: Promise<Index> | null = null;
/** Every mod's newest versions: from the browser if it is under a day old, else one call to GitHub (the old one if that fails). */
export function ckanIndex(): Promise<Index> {
  index ??= read<Index>(INDEX);
  if (!index?.versions) index = null; // (as it was kept before)
  const old = index;
  if (old && Date.now() - old.at < DAY) return Promise.resolve(old);
  return (listing ??= (async () => {
    try {
      const r = await fetch(`${API}?recursive=1`);
      if (!r.ok) throw new Error(`GitHub said ${r.status}`);
      const tree = (await r.json()) as { tree: { path: string }[] };
      const versions: Index["versions"] = {};
      for (const { path } of tree.tree) {
        const m = /^([^/]+)\/\1-(.+)\.ckan$/.exec(path);
        if (m) (versions[m[1]] ??= []).push(m[2]);
      }
      for (const [id, all] of Object.entries(versions))
        versions[id] = all
          .sort((a, b) => later(versionOf(b), versionOf(a)))
          .slice(0, BACK);
      index = { at: Date.now(), versions };
      write(INDEX, index);
      return index;
    } catch (e) {
      if (old) return old;
      throw e;
    } finally {
      listing = null;
    }
  })());
}

const list = (x: unknown): string[] =>
  (Array.isArray(x) ? x : x ? [x] : []).map(String);
const known = new Map<string, Promise<CkanMod | null>>();
/** One version of a mod, as its file says. test: it isn't finished. */
async function fileOf(id: string, version: string) {
  const r = await fetch(`${RAW}/${id}/${id}-${version}.ckan`);
  if (!r.ok) throw new Error(`GitHub said ${r.status}`);
  const j = await r.json();
  const mod: CkanMod = {
    id,
    version,
    name: String(j.name ?? id),
    about: String(j.abstract ?? ""),
    by: list(j.author).join(", "),
    licence: list(j.license).join(", "),
    urls: [...new Set(list(j.download))],
    sha: String(j.download_hash?.sha256 ?? "").toLowerCase(),
    size: Number(j.download_size) || 0,
  };
  return { mod, test: /^(testing|development)$/.test(j.release_status ?? "") };
}
/** The newest that is finished; or the newest of all, if none is. */
async function finished(id: string, versions: string[]): Promise<CkanMod> {
  const first = await fileOf(id, versions[0]);
  if (!first.test) return first.mod;
  for (const v of versions.slice(1)) {
    const it = await fileOf(id, v);
    if (!it.test) return it.mod;
  }
  return first.mod;
}
/** What CKAN says of a mod's newest version: the browser has it, or it is read once from GitHub. null: there is no such mod. */
export function ckanMod(id: string): Promise<CkanMod | null> {
  let p = known.get(id);
  if (!p) {
    p = (async () => {
      const kept = read<Record<string, CkanMod>>(MODS)?.[id];
      const x = await ckanIndex().catch((e: unknown) => {
        if (!kept) throw e;
        return null;
      });
      const all = x?.versions[id];
      if (kept && (!x || kept.version === all?.[0])) return kept;
      if (!x || !all) return null;
      const m = await finished(id, all);
      if (m.version !== all[0]) {
        x.versions[id] = all.slice(all.indexOf(m.version));
        write(INDEX, x);
      }
      const mods = read<Record<string, CkanMod>>(MODS) ?? {};
      const keys = Object.keys(mods);
      if (keys.length >= KEPT) delete mods[keys[0]];
      write(MODS, { ...mods, [id]: m });
      return m;
    })();
    p.catch(() => known.delete(id));
    known.set(id, p);
  }
  return p;
}

/** Zips matched since the page loaded, by identifier: their mods are no longer missing. */
export const have = new Set<string>();

/** In place of its version, for a zip that isn't CKAN's newest. */
const OLDER = "older";
const matched = new WeakMap<File, Promise<CkanMod | null>>();
/** The mod whose zip this is: one whose file was read before, or that our own list knows (modIndex.ts). */
export function ckanMatch(f: File): Promise<CkanMod | null> {
  const was = matched.get(f);
  if (was) return was;
  const now = match(f);
  matched.set(f, now);
  const forget = () => matched.delete(f); // (its file may be read later)
  now.then((m) => {
    if (!m) forget();
  }, forget);
  return now;
}
async function match(f: File): Promise<CkanMod | null> {
  const all = Object.values(read<Record<string, CkanMod>>(MODS) ?? {}).filter(
    (m) => m.sha,
  );
  if (!crypto.subtle || f.size > 512 * 1024 * 1024) return null;
  const sum = new Uint8Array(
    await crypto.subtle.digest("SHA-256", await f.arrayBuffer()),
  );
  const hex = [...sum].map((b) => b.toString(16).padStart(2, "0")).join("");
  // (One zip may be there twice, once as what others need of it.)
  const ours = (await listed())
    .filter((x) => x.sha && hex.startsWith(x.sha))
    .sort((a, b) => +a.lent - +b.lent)[0];
  const now = ours && (await ckanMod(ours.id).catch(() => null));
  const m = !now
    ? (all.find((x) => x.sha === hex) ?? null)
    : !now.sha || now.sha === hex
      ? now
      : { ...now, sha: hex, version: OLDER };
  if (m) have.add(m.id);
  return m;
}

// ---- What the server's catalog tells where there is one (app/online.ts, KspMods) -----------------------------------
const MINE = "spacerace.ckan.mine";
/** The most mods named for one lot of ships. */
const MOST = 40;
/** The player's mods from CKAN, by their ids here. */
const mine = () =>
  read<Record<string, { id: string; version: string }>>(MINE) ?? {};
const asMod = (m: CkanMod): KspMod => ({
  name: m.name,
  version: m.version.replace(EPOCH, ""),
  page: m.urls[0],
  url: null, // (a web page can't fetch it)
  from: m.urls[0],
  size: m.size,
});
/** Throws if none can be told of because CKAN's list can't be reached. */
const mods = async (ids: string[]) => {
  let gone: unknown;
  const all = await Promise.all(
    ids.map((id) =>
      ckanMod(id).catch((e: unknown) => {
        gone = e;
        return null;
      }),
    ),
  );
  if (gone && !all.some(Boolean)) throw gone as Error;
  return new Map(
    all.flatMap((m) => (m?.urls.length ? [[m.id, asMod(m)] as const] : [])),
  );
};
const listed = (): Promise<Indexed[]> => modIndex().catch(() => []);
type Lookup = Omit<
  KspMods,
  "offers" | "note" | "tried" | "restore" | "ask" | "limit" | "keeps"
>;
const own: Lookup = {
  async who(names) {
    const all = (await modIndex()).filter((m) => !m.lent);
    const has = fewest(
      all.map((m) => [m.id, m.has]),
      names.map(squash),
      MOST,
    );
    const at = await mods(Object.keys(has));
    return [...at].map(([id, m]) => ({ ...m, parts: has[id] }));
  },
  find: mods,
  async needs(zip) {
    const m = await ckanMatch(zip);
    const it = m && (await listed()).find((x) => x.id === m.id);
    // (it can be opened without them)
    const at = it && (await mods(it.needs).catch(() => null));
    return at ? [...at.values()] : [];
  },
  async skipped(zip) {
    const m = await ckanMatch(zip);
    const it = m && (await listed()).find((x) => x.id === m.id);
    return it ? leftOut(it) : [];
  },
  idOf: (mod) => mine()[mod]?.id,
  async added(zip, mod) {
    const m = await ckanMatch(zip);
    const { [mod]: _, ...rest } = mine();
    write(
      MINE,
      m ? { ...rest, [mod]: { id: m.id, version: m.version } } : rest,
    );
  },
  removed(mod) {
    const { [mod]: _, ...rest } = mine();
    write(MINE, rest);
  },
  async newer() {
    const all = Object.entries(mine()).filter(([mod]) => added()[mod]);
    if (!all.length) return new Map();
    const { versions } = await ckanIndex();
    const isLate = (m: { id: string; version: string }) =>
      (versions[m.id]?.[0] ?? m.version) !== m.version;
    const late = all.filter(([, m]) => isLate(m));
    const at = await mods(late.map(([, m]) => m.id));
    return new Map(
      late.flatMap(([mod, had]) => {
        const m = at.get(had.id);
        // (Asked again: the newer one may have turned out to be a test.)
        return m && isLate(had) ? [[mod, m] as const] : [];
      }),
    );
  },
};
/** What is known of KSP mods: by the server, or in the open game from CKAN and our own list. */
export const kspMods = (): Lookup => online?.kspMods ?? own;
