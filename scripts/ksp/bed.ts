// The big test bed: the KSP parts mods most people have, for the survey (survey.ts) to count what of them works here.
//   pick <CKAN-meta folder> [how many]   writes bed.json: which mods, where from, and their checksums (CKAN's list, CC0)
//   fetch <folder> [first] [last]        gets each, checks it, and keeps a copy without its pictures, sounds and programs
// Run: npm run ksp:bed -- fetch .ksp/bed. The mods are their authors': the copies stay in a git-ignored folder, for testing only.
import { createHash } from "node:crypto";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  openAsBlob,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  BlobReader,
  BlobWriter,
  Uint8ArrayReader,
  Uint8ArrayWriter,
  ZipReader,
  ZipWriter,
  configure,
} from "@zip.js/zip.js";
import { fits, type Ckan } from "../../server/ckan.ts";
import { later } from "../../src/ksp/modIndex.ts";

configure({ useWebWorkers: false });
const LIST = "scripts/ksp/bed.json";
/** B: nothing on the list is bigger. */
const MOST = 1200 * 1024 * 1024;
/** ms between two mods, so as not to press the sites they come from. */
const PAUSE = 1500;

interface Meta extends Ckan {
  version: string;
  kind?: string;
  download?: string | string[];
  download_size?: number;
  download_hash?: { sha256?: string };
}
interface Wanted {
  id: string;
  name: string;
  version: string;
  /** Times CKAN's users have downloaded it. */ count: number;
  size: number;
  sha256: string;
  url: string[];
  /** Mods on the list it takes models, pictures or props from. */ needs?: string[];
  /** Only here because others need it: not counted. */ lends?: true;
}

function pick(from: string, most: number) {
  const all = new Map<string, Meta>();
  for (const d of readdirSync(from, { withFileTypes: true })) {
    if (!d.isDirectory() || d.name.startsWith(".")) continue;
    for (const f of readdirSync(`${from}/${d.name}`)) {
      if (!f.endsWith(".ckan")) continue;
      let m: Meta;
      try {
        m = JSON.parse(readFileSync(`${from}/${d.name}/${f}`, "utf8"));
      } catch {
        continue;
      }
      if (m.kind && m.kind !== "package") continue;
      const old = all.get(m.identifier);
      if (!old || later(m.version, old.version) > 0) all.set(m.identifier, m);
    }
  }
  const counts = JSON.parse(
    readFileSync(`${from}/download_counts.json`, "utf8"),
  ) as Record<string, number>;
  const entry = (m: Meta): Wanted | undefined => {
    const url = [m.download ?? []]
      .flat()
      .filter((u) => u.startsWith("https://"));
    const sha256 = m.download_hash?.sha256?.toLowerCase();
    if (!url.length || !sha256 || (m.download_size ?? 0) > MOST) return;
    return {
      id: m.identifier,
      name: m.name,
      version: m.version,
      count: counts[m.identifier] ?? 0,
      size: m.download_size ?? 0,
      sha256,
      url,
    };
  };
  const list: Wanted[] = [];
  const seen = new Map<string, string>(); // one zip can be several mods of CKAN's
  const sorted = [...all.values()].sort(
    (a, b) => (counts[b.identifier] ?? 0) - (counts[a.identifier] ?? 0),
  );
  for (const m of sorted) {
    if (list.length >= most) break;
    if (!m.tags?.includes("parts")) continue;
    const f = fits(m, all);
    const w = "why" in f ? undefined : entry(m);
    if (!w || seen.has(w.sha256)) continue;
    seen.set(w.sha256, w.id);
    if ("needs" in f && f.needs.length) w.needs = f.needs;
    list.push(w);
  }
  for (const w of [...list])
    w.needs = [
      ...new Set(
        (w.needs ?? []).flatMap((n) => {
          const it = entry(all.get(n)!);
          if (!it || it.sha256 === w.sha256) return [];
          if (!seen.has(it.sha256)) {
            seen.set(it.sha256, it.id);
            list.push({ ...it, lends: true });
          }
          return [seen.get(it.sha256)!];
        }),
      ),
    ];
  writeFileSync(LIST, `${JSON.stringify(list, null, 1)}\n`);
  const gb = list.reduce((a, w) => a + w.size, 0) / 1e9;
  console.log(
    `${list.length} (${list.filter((w) => w.lends).length} only lend), ${gb.toFixed(1)} GB`,
  );
}

/** What the converter reads; of the rest it only asks whether it is there. */
const READ = /\.(cfg|mu|version|craft|txt|json)$/i;
async function slim(from: string, to: string) {
  const zip = new ZipReader(new BlobReader(await openAsBlob(from)));
  const out = new ZipWriter(new BlobWriter("application/zip"));
  const names = new Set<string>();
  try {
    for (const e of await zip.getEntries()) {
      if (e.directory || names.has(e.filename)) continue;
      names.add(e.filename);
      if (e.encrypted) throw new Error("The zip has a password");
      const body =
        READ.test(e.filename) && e.uncompressedSize < 96 * 1024 * 1024
          ? await e.getData(new Uint8ArrayWriter())
          : new Uint8Array();
      await out.add(e.filename, new Uint8ArrayReader(body));
    }
    const blob = await out.close();
    writeFileSync(`${to}.part`, new Uint8Array(await blob.arrayBuffer()));
    renameSync(`${to}.part`, to);
  } finally {
    await zip.close();
  }
}

async function get(w: Wanted, to: string) {
  const why: string[] = [];
  for (const u of w.url) {
    try {
      const r = await fetch(u, {
        headers: { "User-Agent": "mod-compatibility-test/1.0" },
        signal: AbortSignal.timeout(20 * 60_000),
      });
      if (!r.ok || !r.body) throw new Error(`the site says ${r.status}`);
      if (!r.url.startsWith("https://")) throw new Error("not a safe address");
      let n = 0;
      const sum = createHash("sha256");
      const watch = new Transform({
        transform(b: Buffer, _, done) {
          n += b.length;
          sum.update(b);
          done(n > MOST ? new Error("too big") : null, b);
        },
      });
      await pipeline(
        Readable.fromWeb(r.body as Parameters<typeof Readable.fromWeb>[0]),
        watch,
        createWriteStream(to),
      );
      if (sum.digest("hex") !== w.sha256)
        throw new Error("not the file CKAN's checksum is of");
      return;
    } catch (e) {
      rmSync(to, { force: true });
      why.push(`${new URL(u).host}: ${(e as Error).message}`);
    }
  }
  throw new Error(why.join("; "));
}

async function fetchAll(dir: string, first: number, last: number) {
  mkdirSync(dir, { recursive: true });
  const list = JSON.parse(readFileSync(LIST, "utf8")) as Wanted[];
  const failPath = `${dir}/not-fetched.json`;
  const failed: Record<string, string> = existsSync(failPath)
    ? JSON.parse(readFileSync(failPath, "utf8"))
    : {};
  for (const [i, w] of list.slice(first, last).entries()) {
    const to = `${dir}/${w.id}.zip`;
    if (existsSync(to)) continue;
    const raw = `${dir}/${w.id}.raw`;
    try {
      await get(w, raw);
      await slim(raw, to);
      delete failed[w.id];
      console.log(`${first + i} ${w.id}`);
    } catch (e) {
      failed[w.id] = (e as Error).message;
      console.log(`${first + i} ${w.id} NOT: ${failed[w.id]}`);
    } finally {
      rmSync(raw, { force: true });
      writeFileSync(failPath, JSON.stringify(failed, null, 1));
    }
    await new Promise((r) => setTimeout(r, PAUSE));
  }
}

const [what, dir, a, b] = process.argv.slice(2);
if (what === "pick" && dir) pick(dir, Number(a ?? 420));
else if (what === "fetch" && dir)
  await fetchAll(dir, Number(a ?? 0), Number(b ?? Infinity));
else if (what === "slim" && dir && a) await slim(dir, a);
else console.log("pick <CKAN-meta folder> [n] | fetch <folder> [first] [last]");
