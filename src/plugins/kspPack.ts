import type { FromPack, ToPack } from "../ksp/packWorker";
import type { Pack } from "../ksp/pack";
import { readBuilding } from "../terrain/base";
import { readPart } from "../vessel/partFile";
import { CACHE, keyOf } from "./cache";
import { added, choose, type HostedMod } from "./choices";
import { MOST, MOST_JSON } from "./install";
import { CODE } from "./code";
import { keepMod, lostMods } from "./kept";
import { settleStars } from "./starPlaces";
import { refused, widthFor } from "./kspWorlds";
import { supportOf } from "../ksp/support";
import { PLUGIN_API, installed, isActive, isHosted } from "./manifests";

/** A KSP pack's zip, from the player's own disk: opened and converted in a worker, and kept like a mod from a web address. It never leaves the computer. */
export const MOST_PARTS = 1000;

export interface Outcome {
  name: string;
  kept: { title: string; notes: string[]; building?: true }[];
  failed: { title: string; why: string }[];
  /** How many of our engines got flames from it. */ flames: number;
  /** Worlds added, and what each had to leave behind. */ worlds: {
    title: string;
    notes: string[];
  }[];
  size: number;
}
/**
 * KSP's parts were smaller here once (ksp/fit.ts), and saved ships have those. So a pack's bigger ones have an id of their own,
 * and never take the place of the smaller, whatever became of them.
 */
const bigger = (id: string) => `ksp-b-${id.slice(4)}`.slice(0, 40);
const isSmall = (f: string, d: unknown) =>
  f.startsWith("parts/") &&
  !(d as { origin?: { fit?: number } } | undefined)?.origin?.fit;
/** The game's own check of a part file: throws what is wrong with it. */
const good = (key: string, data: Record<string, unknown>, mod: string) =>
  readPart(structuredClone(data), `${mod}.${key}`, mod);
export class KspZip {
  private w = new Worker(new URL("../ksp/packWorker.ts", import.meta.url), {
    type: "module",
  });
  pack: Pack | null = null;
  private small = false;
  /** How wide its height pictures may be. */ private wide = 2048;
  private hear: ((m: FromPack) => void) | null = null;
  private fail: ((e: Error) => void) | null = null;
  constructor() {
    this.w.onmessage = (e: MessageEvent<FromPack>) => {
      if (e.data.is === "bad") this.fail?.(new Error(e.data.why));
      else this.hear?.(e.data);
    };
    this.w.onerror = () =>
      this.fail?.(
        new Error(
          "It stopped: this device may be out of memory. Try fewer parts, or a computer",
        ),
      );
  }
  private run<T>(
    m: ToPack,
    hear: (m: FromPack, done: (t: T) => void) => void,
  ): Promise<T> {
    return new Promise<T>((ok, no) => {
      this.fail = no;
      this.hear = (x) => hear(x, ok);
      this.w.postMessage(m);
    }).finally(() => {
      this.hear = this.fail = null;
    });
  }
  /** null: it is a mod for this game (install.ts, addZip). */
  async open(
    file: File | { path: string; file: File }[],
    at: (done: number, of: number, trying: boolean) => void,
    lent: File[] = [],
    /** The id it is to have (and so the size of its parts): when it was converted before, on another device. */
    id?: string,
    /** Of that id: converted at the smaller size (not told: as its name says). */
    small?: boolean,
  ): Promise<Pack | null> {
    const bad = new Map<string, string>();
    this.pack = await this.run<Pack | null>(
      Array.isArray(file)
        ? {
            do: "folder",
            name: file[0].path.split("/")[0],
            files: file,
          }
        : { do: "open", file, lent },
      (m, done) => {
        if (m.is === "reading") at(m.done, m.of, false);
        else if (m.is === "trying") at(m.done, m.of, true);
        else if (m.is === "tried") {
          try {
            good(m.key, m.data, "x");
          } catch (e) {
            bad.set(m.key, (e as Error).message);
          }
        } else if (m.is === "pack") done(m.pack);
        else if (m.is === "ours") done(null);
      },
    );
    // One of the smaller that the browser has dropped comes back as it was, for the ships that have it. The next time, the bigger.
    const { pack } = this;
    if (pack && id) {
      this.small = small ?? !id.startsWith("ksp-b-");
      pack.id = id;
    } else
      this.small = !!pack && lostMods().some((m) => m.id === pack.id && !m.url);
    if (pack?.parts.length && !this.small && !id) {
      // (its worlds are the same as ever: those there are stay)
      const had = added()[pack.id]?.files ?? [];
      if (had.some((f) => f.startsWith("worlds/"))) pack.worlds = [];
      pack.id = bigger(pack.id);
    }
    for (const p of this.pack?.parts ?? [])
      if (!p.why && p.needs?.every(isActive)) p.why = bad.get(p.key);
    if (this.pack) {
      // The game's own check of its worlds, against ours and the other mods'.
      const fine = this.pack.worlds.flatMap((w) =>
        !w.why && w.file ? [{ key: w.key, file: w.file }] : [],
      );
      this.wide = widthFor(this.pack.id, fine);
      const no = refused(this.pack.id, fine, this.wide);
      for (const w of this.pack.worlds) w.why ??= no.get(w.key);
    }
    if (
      this.pack &&
      !this.pack.parts.length &&
      !this.pack.given.length &&
      !this.pack.worlds.length &&
      !this.pack.gone
    ) {
      throw new Error(
        "There are no KSP parts in it, and it isn't a mod for this game",
      );
    }
    return this.pack;
  }
  /** Parts of this pack that are in the game already. */
  has(): Set<string> {
    return new Set(
      Object.keys(added()[this.pack!.id]?.data ?? {})
        .filter((f) => /^(parts|buildings)\//.test(f))
        .map((f) => f.replace(/^\w+\/|\.json$/g, "")),
    );
  }
  /** It has given flames to engines of ours. */
  flames(): boolean {
    return Object.keys(added()[this.pack!.id]?.data ?? {}).some(
      (f) => !/^(parts|buildings|worlds)\//.test(f),
    );
  }
  /** flames: also those for our own engines. Convert these and keep them, in place of what was kept of this pack before. */
  async add(
    keys: string[],
    step: (done: number, of: number, title: string) => void,
    flames = false,
    worlds: string[] = [],
  ): Promise<Outcome> {
    const { id, name, version } = this.pack!;
    const at = Date.now();
    const out: Outcome = {
      name,
      kept: [],
      failed: [],
      flames: 0,
      worlds: [],
      size: 0,
    };
    const needs = new Set<string>();
    if (installed.has(id) && !isHosted(id)) {
      throw new Error(`The game already has a mod called "${id}"`);
    }
    const was = added()[id];
    if (was?.url) {
      throw new Error(
        `You already have "${was.manifest.name}" (${id}) from a web address. Remove it first`,
      );
    }
    const mod: HostedMod = {
      url: "",
      at,
      manifest: {
        id,
        name,
        version,
        api: PLUGIN_API,
        description: "Converted on this device from a KSP mod.",
      },
      files: [],
      data: {},
    };
    let json = 0;
    let globes = 0;
    const made = new Map<
      string,
      { title: string; files: string[]; notes: string[] }
    >();
    // Stopped, or out of room: what there was of this pack stays, and what was made so far goes.
    const undo = async () => {
      try {
        const c = await caches.open(CACHE);
        const mine = keyOf(id, mod, "");
        for (const r of await c.keys()) {
          if (r.url.startsWith(mine)) await c.delete(r);
        }
      } catch {
        /* no cache here */
      }
    };
    try {
      await this.run<void>(
        {
          do: "convert",
          keys,
          worlds,
          given: flames,
          id,
          at,
          wide: this.wide,
          small: this.small,
          chip: !matchMedia("(pointer: coarse)").matches,
        },
        (m, done) => {
          if (m.is === "done") return done();
          if (m.is === "sound") {
            mod.files.push(m.file);
            out.size += m.size;
          }
          if (m.is === "given") {
            Object.assign(mod.data, m.files);
            mod.files.push(...Object.keys(m.files));
            out.flames = Object.keys(m.files).length;
          }
          if (m.is === "world") {
            step(keys.length + ++globes, keys.length + worlds.length, m.title);
            if (!m.file)
              return void out.failed.push({ title: m.title, why: m.notes[0] });
            mod.data[`worlds/${m.key}.json`] = m.file;
            mod.files.push(`worlds/${m.key}.json`, ...m.files);
            made.set(m.key, { title: m.title, files: m.files, notes: m.notes });
            out.size += m.size;
            return;
          }
          if (m.is !== "part") return;
          step(m.done, m.of, m.title);
          if (!m.part) {
            return void out.failed.push({ title: m.title, why: m.why! });
          }
          const { id: key, data, size } = m.part;
          // The game's own check, as for any mod. Parts with another mod's module can be checked only while that one is on.
          if (m.part.needs.every(isActive)) {
            try {
              if (m.part.building) readBuilding(data);
              else good(key, data, id);
            } catch (e) {
              return void out.failed.push({
                title: m.title,
                why: (e as Error).message,
              });
            }
          }
          json += JSON.stringify(data).length;
          if (json > MOST_JSON) {
            return void out.failed.push({
              title: m.title,
              why: "There is no room for more parts in one mod",
            });
          }
          const file = `${m.part.building ? "buildings" : "parts"}/${key}.json`;
          mod.data[file] = data;
          const glb = `models/${key}.glb`; // (a part too big to fly is a building too, of the same model)
          mod.files.push(
            file,
            // (a part of ours that stands in has its model with the game, or with our mod: `art`)
            ...(data.model && data.art === undefined && !mod.files.includes(glb)
              ? [glb]
              : []),
          );
          if (data.inside) mod.files.push(`models/${key}.in.glb`);
          m.part.needs.forEach((n) => needs.add(n));
          out.kept.push({
            title: m.title,
            notes: m.notes,
            building: m.part.building,
          });
          out.size += size;
        },
      );
    } catch (e) {
      void undo();
      throw e;
    }
    // The game's own check again, now that its pictures are known: what it won't take is left out.
    settleStars(id, mod.data);
    const no = refused(
      id,
      [...made.keys()].map((key) => ({
        key,
        file: mod.data[`worlds/${key}.json`] as Record<string, unknown>,
      })),
      this.wide,
    );
    for (const [key, why] of no) {
      const w = made.get(key)!;
      delete mod.data[`worlds/${key}.json`];
      mod.files = mod.files.filter(
        (f) => f !== `worlds/${key}.json` && !w.files.includes(f),
      );
      out.failed.push({ title: w.title, why });
      made.delete(key);
      // its pictures are in the browser's cache already
      void caches
        .open(CACHE)
        .then((c) =>
          Promise.all(w.files.map((f) => c.delete(keyOf(id, mod, f)))),
        )
        .catch(() => undefined);
    }
    out.worlds = [...made.values()].map(({ title, notes }) => ({
      title,
      notes,
    }));
    if (!out.kept.length && !out.flames && !out.worlds.length) {
      void undo();
      return out;
    }
    if (needs.size) mod.manifest.needs = [...needs];
    if (this.pack)
      mod.manifest.support = supportOf(
        this.pack.parts,
        mod.data,
        mod.files,
        this.pack.lacks,
      );
    try {
      await keepMod(mod);
    } catch {
      void undo();
      throw new Error("This browser has no room to keep it");
    }
    if (!was) choose({ [id]: true });
    const small = Object.keys(added()).find(
      (k) => k !== id && bigger(k) === id,
    );
    if (small) await retire(small).catch(() => undefined);
    void navigator.storage?.persist?.(); // asks the browser not to clear it when the disk fills up
    return out;
  }
  close() {
    this.w.terminate();
    this.fail?.(new Error("Stopped"));
  }
}

/** The smaller parts of a pack whose bigger ones are here now: for the ships that have them, no longer in the parts list. */
async function retire(id: string) {
  const m = added()[id];
  const NOTE = " (smaller, for older ships)";
  if (m.url || m.manifest.name.endsWith(NOTE)) return;
  const data = Object.fromEntries(
    Object.entries(m.data).map(([f, d]) => [
      f,
      isSmall(f, d) ? { ...(d as object), hidden: true } : d,
    ]),
  );
  const name = m.manifest.name.slice(0, 50) + NOTE;
  await keepMod({ ...m, data, manifest: { ...m.manifest, name } });
}

/** An added mod as a zip: its folder is what a web address for mods needs, and the zip is a copy to keep. */
export async function saveZip(id: string): Promise<{ shareable: boolean }> {
  const h = added()[id];
  const cache = await caches.open(CACHE);
  const { BlobReader, BlobWriter, TextReader, ZipWriter } =
    await import("@zip.js/zip.js");
  const zip = new ZipWriter(new BlobWriter("application/zip"), {
    useWebWorkers: false,
  });
  await zip.add(
    `${id}/plugin.json`,
    new TextReader(JSON.stringify({ ...h.manifest, files: h.files }, null, 2)),
  );
  for (const f of h.files) {
    if (h.data[f]) {
      await zip.add(
        `${id}/${f}`,
        new TextReader(
          CODE.test(f)
            ? (h.data[f] as string)
            : JSON.stringify(h.data[f], null, 2),
        ),
      );
      continue;
    }
    const r = await cache.match(keyOf(id, h, f));
    if (!r) {
      throw new Error(
        "Some of its files are gone from this browser. Add its zip again first",
      );
    }
    await zip.add(`${id}/${f}`, new BlobReader(await r.blob()), { level: 1 });
  }
  let size = 0;
  for (const f of h.files) {
    if (!h.data[f]) {
      size += (await (await cache.match(keyOf(id, h, f)))!.blob()).size;
    }
  }
  const a = document.createElement("a");
  const url = URL.createObjectURL(await zip.close());
  Object.assign(a, { href: url, download: `${id}.zip` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { shareable: size <= MOST };
}
