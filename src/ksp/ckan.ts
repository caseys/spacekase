import { online, type KspMod, type KspMods } from "../app/online";
import { added } from "../plugins/choices";
import { fewest, modIndex, type Indexed } from "./modIndex";
import { squash } from "./stockParts";

/**
 * CKAN's public index of KSP mods, for the open game, where there is no mod cache of ours. CKAN-meta on GitHub holds one
 * small file per version of every mod; those say where the author's zip is and its SHA-256, but the zips themselves can't
 * be fetched from a web page, so the player gets them from the author and drops them in (ui/ckanBrowse.ts).
 * One call lists every file (about 4,000 mods); only the newest version of each is ever read. Kept in the browser.
 */
const API = "https://api.github.com/repos/KSP-CKAN/CKAN-meta/git/trees/master";
const RAW = "https://raw.githubusercontent.com/KSP-CKAN/CKAN-meta/master";
const INDEX = "spacerace.ckan.index";
const MODS = "spacerace.ckan.mods";
const DAY = 86_400_000;
const KEPT = 300;
/** Mods the game does without. */
const SKIPPED = /^(modulemanager|squad|squadexpansion|makinghistory)/i;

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
  /** Identifiers of the mods it needs. */ deps: string[];
}
interface Index {
  at: number;
  newest: Record<string, string>;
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

/** CKAN's order of versions: "1:2.0" is an epoch ("1-2.0" in the name of a file), and digits count as numbers. */
function later(a: string, b: string) {
  const parts = (v: string) => {
    const m = /^(\d+)(?::|--|-(?=v?\d+[.\d]))(.*)$/i.exec(v);
    return [m ? +m[1] : 0, ...(m ? m[2] : v).match(/\d+|[^\d]+/g)!];
  };
  const x = parts(a);
  const y = parts(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const p = x[i];
    const q = y[i];
    if (p === q) continue;
    if (p === undefined) return false;
    if (q === undefined) return true;
    const n = typeof p === "number" || /^\d/.test(String(p));
    const m = typeof q === "number" || /^\d/.test(String(q));
    if (n && m) return +p > +q;
    return String(p) > String(q);
  }
  return false;
}

let listing: Promise<Index> | null = null;
/** Every mod's newest version: from the browser if it is under a day old, else one call to GitHub (the old one if that fails). */
export function ckanIndex(): Promise<Index> {
  const old = read<Index>(INDEX);
  if (old && Date.now() - old.at < DAY) return Promise.resolve(old);
  return (listing ??= (async () => {
    try {
      const r = await fetch(`${API}?recursive=1`);
      if (!r.ok) throw new Error(`GitHub said ${r.status}`);
      const tree = (await r.json()) as { tree: { path: string }[] };
      const newest: Record<string, string> = {};
      for (const { path } of tree.tree) {
        const m = /^([^/]+)\/\1-(.+)\.ckan$/.exec(path);
        if (m && (!newest[m[1]] || later(m[2], newest[m[1]])))
          newest[m[1]] = m[2];
      }
      const now = { at: Date.now(), newest };
      write(INDEX, now);
      return now;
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
/** Names in "depends": the first of any_of stands for the others. */
const needed = (x: unknown): string[] =>
  (Array.isArray(x) ? x : []).flatMap(
    (d: { name?: string; any_of?: { name?: string }[] }) => {
      const n = d.name ?? d.any_of?.[0]?.name;
      return n && !SKIPPED.test(n) ? [n] : [];
    },
  );

const known = new Map<string, Promise<CkanMod | null>>();
/** What CKAN says of a mod's newest version: the browser has it, or it is read once from GitHub. null: there is no such mod. */
export function ckanMod(id: string): Promise<CkanMod | null> {
  let p = known.get(id);
  if (!p) {
    p = (async () => {
      const kept = read<Record<string, CkanMod>>(MODS)?.[id];
      const v = await ckanIndex().then(
        (x) => x.newest[id],
        (e: unknown) => {
          if (kept) return kept.version;
          throw e;
        },
      );
      if (kept?.version === v) return kept;
      if (!v) return null;
      const r = await fetch(`${RAW}/${id}/${id}-${v}.ckan`);
      if (!r.ok) throw new Error(`GitHub said ${r.status}`);
      const j = await r.json();
      const m: CkanMod = {
        id,
        version: v,
        name: String(j.name ?? id),
        about: String(j.abstract ?? ""),
        by: list(j.author).join(", "),
        licence: list(j.license).join(", "),
        urls: [...new Set(list(j.download))],
        sha: String(j.download_hash?.sha256 ?? "").toLowerCase(),
        size: Number(j.download_size) || 0,
        deps: needed(j.depends),
      };
      const all = read<Record<string, CkanMod>>(MODS) ?? {};
      const keys = Object.keys(all);
      if (keys.length >= KEPT) delete all[keys[0]];
      write(MODS, { ...all, [id]: m });
      return m;
    })();
    p.catch(() => known.delete(id));
    known.set(id, p);
  }
  return p;
}

/** Zips matched since the page loaded, by identifier: their mods are no longer missing. */
export const have = new Set<string>();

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
  let m = all.find((x) => x.sha === hex) ?? null;
  if (!m) {
    const known = (await modIndex().catch(() => [])).find(
      (x) => x.sha && hex.startsWith(x.sha),
    );
    m = known ? await ckanMod(known.id).catch(() => null) : null;
  }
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
  version: m.version.replace(/^\d+-(?=v?\d+[.\d])/i, ""),
  page: m.urls[0],
  url: null, // (a web page can't fetch it)
  from: m.urls[0],
  size: m.size,
});
const mods = async (ids: string[]) =>
  new Map(
    (await Promise.all(ids.map((id) => ckanMod(id).catch(() => null)))).flatMap(
      (m) => (m?.urls.length ? [[m.id, asMod(m)] as const] : []),
    ),
  );
const listed = (): Promise<Indexed[]> => modIndex().catch(() => []);
type Lookup = Omit<KspMods, "browse" | "tried" | "restore" | "ask">;
const own: Lookup = {
  async who(names) {
    const all = (await listed()).filter((m) => !m.lent);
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
    return it ? [...(await mods(it.needs)).values()] : [];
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
    const { newest } = await ckanIndex();
    const late = all.filter(
      ([, m]) => (newest[m.id] ?? m.version) !== m.version,
    );
    const at = await mods(late.map(([, m]) => m.id));
    return new Map(
      late.flatMap(([mod, { id }]) => {
        const m = at.get(id);
        return m ? [[mod, m] as const] : [];
      }),
    );
  },
};
/** What is known of KSP mods: by the server, or in the open game from CKAN and our own list. */
export const kspMods = (): Lookup => online?.kspMods ?? own;
