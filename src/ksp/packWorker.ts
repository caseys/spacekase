/// <reference lib="webworker" />
import {
  BlobReader,
  ZipReader,
  configure,
  type FileEntry,
} from "@zip.js/zip.js";
import { CACHE, PACKED, keyOf, modFile } from "../plugins/cache";
import { kspPicture, unzipped } from "../plugins/measure";
import { SMALL_FIT } from "./fit";
import { builtOf, convertBuilding } from "./building";
import { convertPart, type Source } from "./convert";
import { kids, val } from "./cfg";
import { sayIn } from "./words";
import { convertRestyled, ours, withJob } from "./restyle";
import { convertRoomOnly } from "./roomOnly";
import { MOST, type Image } from "./image";
import type { How } from "./pictures";
import { hear } from "./sounds";
import { writeMp3 } from "./mp3";
import { meshReady, squeeze } from "./mesh";
import { writeWebp } from "./webp";
import { basisHere, canKtx, writeKtx } from "./ktx";
import { Scanner, type Pack } from "./pack";

/**
 * Opens a KSP pack's zip on the player's own computer, and converts the parts they choose. Nothing is sent anywhere.
 * The zip stays on disk: only what is needed is read from it, one part at a time, and each finished model goes
 * straight to the browser's cache, so memory holds one part and its textures at most.
 */
export type ToPack =
  | { do: "open"; file: File; lent: File[] }
  | { do: "folder"; name: string; files: { path: string; file: File }[] }
  | {
      do: "convert";
      keys: string[];
      worlds: string[];
      given: boolean;
      id: string;
      at: number;
      /** How wide height pictures may be. */ wide: number;
      /** As small as they were once (fit.ts). */ small: boolean;
      /** Pictures packed for the graphics chip: slower, so not on a phone. */ chip: boolean;
    };
export type FromPack =
  | { is: "reading"; done: number; of: number }
  | { is: "trying"; done: number; of: number }
  | { is: "tried"; key: string; data: Record<string, unknown> }
  | { is: "pack"; pack: Pack }
  | { is: "ours" } // not KSP's: a mod made for this game, zipped
  | {
      is: "part";
      done: number;
      of: number;
      title: string;
      /** undefined: it didn't work, and why. */ part?: {
        id: string;
        data: Record<string, unknown>;
        size: number;
        needs: string[];
        /** It is a building, not a part. */ building?: true;
      };
      notes: string[];
      why?: string;
    }
  | {
      is: "world";
      key: string;
      title: string;
      /** undefined: it couldn't be made. */ file?: Record<string, unknown>;
      files: string[];
      size: number;
      notes: string[];
    }
  | { is: "given"; files: Record<string, unknown> }
  | { is: "sound"; file: string; size: number }
  | { is: "done" }
  | { is: "bad"; why: string };

/** Bytes of one file in a zip: a planet pack's bundle of pictures may be as big (worlds/make.ts). */
const MOST_FILE = 512 * 1024 * 1024;

configure({ useWebWorkers: false }); // this is one already
const tell = (m: FromPack) => (self as unknown as Worker).postMessage(m);
let scanner: Scanner | null = null;
let names = new Map<string, string>();
let fires: Pack["given"] = [];

/** A .png's pixels, bottom row first as the converter wants them. */
async function picture(b: Uint8Array): Promise<Image> {
  // Its size stands at the start: a huge one is made smaller as it is opened.
  const size = kspPicture(b);
  const big = [size.w, size.h];
  const k = Math.min(1, MOST / Math.max(...big));
  const bmp = await createImageBitmap(
    new Blob([b as Uint8Array<ArrayBuffer>]),
    {
      premultiplyAlpha: "none",
      colorSpaceConversion: "none",
      imageOrientation: "flipY",
      ...(k < 1
        ? {
            resizeWidth: Math.max(1, Math.round(big[0] * k)),
            resizeHeight: Math.max(1, Math.round(big[1] * k)),
            resizeQuality: "medium" as const,
          }
        : {}),
    },
  );
  const { width: w, height: h } = bmp;
  const g = new OffscreenCanvas(w, h).getContext("2d", {
    willReadFrequently: true,
  })!;
  g.drawImage(bmp, 0, 0);
  bmp.close();
  return { w, h, px: new Uint8Array(g.getImageData(0, 0, w, h).data.buffer) };
}

/** lent: zips of other mods that this one takes things from. */
async function open(file: File, lent: File[]) {
  const by = new Map<string, FileEntry>();
  const others = new Map<string, FileEntry>();
  let locked = false;
  for (const [i, f] of [file, ...lent].entries()) {
    const zip = new ZipReader(new BlobReader(f));
    // One that can't be read has nothing to lend, and is no reason to refuse this one.
    const all = await (i ? zip.getEntries().catch(() => []) : zip.getEntries());
    for (const e of all) {
      if (e.directory || (i && e.encrypted)) continue;
      locked ||= e.encrypted;
      const path = e.filename.replace(/\\/g, "/");
      if (i) others.set(`lent${i}/${path}`, e);
      else by.set(path, e);
    }
  }
  if (modFile([...by.keys()]) !== null) return tell({ is: "ours" });
  if (locked)
    throw new Error(
      "The zip has a password. Unpack it and zip it again without one",
    );
  await look(
    new Scanner(
      {
        list: [...by, ...others].map(([path, e]) => ({
          path,
          size: e.uncompressedSize,
          lent: others.has(path),
        })),
        read: async (path) => {
          const e = (by.get(path) ?? others.get(path))!;
          const all = await unzipped(
            (to) => e.getData(to),
            path,
            Math.min(e.uncompressedSize, MOST_FILE),
          );
          return new Uint8Array(await new Blob(all).arrayBuffer());
        },
      },
      file.name,
    ),
  );
}

/** A folder on disk, read in place: KSP's own GameData/Squad, or any mod that is installed. */
async function folder(name: string, files: { path: string; file: File }[]) {
  const by = new Map(files.map((f) => [f.path, f.file]));
  await look(
    new Scanner(
      {
        list: files.map((f) => ({ path: f.path, size: f.file.size })),
        read: async (path) => new Uint8Array(await by.get(path)!.arrayBuffer()),
      },
      name,
    ),
  );
}
async function look(s: Scanner) {
  scanner = s;
  const pack = await s.scan((done, of) => {
    if (done % 25 === 0 || done === of) tell({ is: "reading", done, of });
  });
  fires = pack.given;
  names = new Map(pack.parts.map((p) => [p.key, p.title]));
  await s.trial(
    pack,
    (p, data) => tell({ is: "tried", key: p.key, data }),
    (done, of) => {
      if (done % 10 === 0 || done === of) tell({ is: "trying", done, of });
    },
  );
  tell({ is: "pack", pack });
}

async function convert(
  keys: string[],
  worlds: string[],
  given: boolean,
  id: string,
  at: number,
  small: boolean,
  wide: number,
  chip: boolean,
) {
  const s = scanner!;
  await meshReady;
  const packed = new Map<string, Uint8Array>();
  const cache = await caches.open(CACHE);
  const keep = (file: string, b: Uint8Array, type: string) =>
    cache.put(
      keyOf(id, { at }, file),
      new Response(new Blob([b as Uint8Array<ArrayBuffer>], { type }), {
        headers: {
          "content-type": type,
          ...(basis && file.endsWith(".glb") ? { [PACKED]: "1" } : {}),
        },
      }),
    );
  // Without the encoder (offline, say) pictures go as before, and the packer comes to them on a later visit.
  const basis = chip ? await basisHere().catch(() => null) : null;
  const pack = async (im: Image, how: How) =>
    basis && canKtx(im) ? writeKtx(basis, im, how) : writeWebp(im, how);
  const taken = new Set<string>();
  const sounds = new Map<string, Promise<string | undefined>>();
  /** A sound goes over once, however many engines have it. */
  const bring = (clip: string) => {
    const there = clip.toLowerCase();
    if (!sounds.has(there))
      sounds.set(
        there,
        over(clip).catch(() => undefined), // without it, then
      );
    return sounds.get(there)!;
  };
  const over = async (clip: string) => {
    const from = s.sound(clip);
    const b = from && (await s.paths.read(from));
    if (!b || b.length > (from.endsWith(".wav") ? 24 : 4) * 1024 * 1024)
      return undefined;
    const wav = from.endsWith(".wav");
    const out = wav ? await writeMp3(b) : b;
    if (!out) return undefined;
    const bare = `engine-${clip
      .split("/")
      .pop()!
      .replace(/[^\w-]+/g, "-")}`;
    let name = bare;
    for (let i = 2; taken.has(name); i++) name = `${bare}-${i}`;
    taken.add(name);
    const end = wav ? "mp3" : from.slice(-3);
    const file = `sounds/${name}.${end}`;
    await keep(file, out, end === "mp3" ? "audio/mpeg" : "audio/ogg");
    tell({ is: "sound", file, size: out.length });
    return name;
  };
  if (given) {
    const all = structuredClone(fires);
    await hear(all, bring);
    tell({
      is: "given",
      files: Object.fromEntries(
        all.map(({ id: part, from: _, ...x }) => [`flames/${part}.json`, x]),
      ),
    });
  }
  for (const [i, key] of keys.entries()) {
    const about = {
      is: "part" as const,
      done: i + 1,
      of: keys.length,
      title: names.get(key) ?? key,
    };
    try {
      const src: Source = {
        ...(small ? { fit: SMALL_FIT } : {}),
        read: (p) => s.paths.read(p),
        picture,
        pack,
        packed,
        bring,
        squeeze,
        densities: s.paths.densities,
        tankTypes: s.paths.tankTypes,
        finishes: s.paths.finishes,
        flames: s.paths.flames,
        rooms: s.paths.rooms,
        props: s.paths.props,
        rpm: s.paths.rpm,
      };
      const put = (file: string, b: Uint8Array) =>
        keep(`models/${file}`, b, "model/gltf-binary");
      if (s.node(key)!.name === "STATIC") {
        const b = await convertBuilding(s.node(key)!, src, s.words);
        await put(`${key}.glb`, b.model);
        tell({
          ...about,
          part: {
            id: key,
            data: { ...b.data, model: `${key}.glb` },
            size: b.model.length,
            needs: [],
            building: true,
          },
          notes: b.notes,
        });
        continue;
      }
      const node = s.node(key)!;
      const stand = await ours(s.stands.get(key));
      if (stand) {
        // Its models are KSP's own: ours stands in, with the name and the story of the part, and the job its modules give it.
        for (const k of ["id", "hidden"]) delete stand[k];
        const job = withJob(stand, node, {
          say: sayIn(s.words),
          densities: s.paths.densities,
        });
        stand.name = names.get(key) ?? stand.name;
        stand.sources = [
          `Stands in for the KSP part "${val(node, "name") ?? key}", whose model is KSP's own.`,
          ...(stand.sources ?? []),
        ];
        tell({
          ...about,
          part: {
            id: key,
            data: { ...job.part, name: stand.name, sources: stand.sources },
            size: 0,
            needs: job.needs,
          },
          notes: [
            "Its model is one of KSP's own: a part of ours stands in",
            ...job.notes,
          ],
        });
        continue;
      }
      const styled = s.styled.get(key);
      const roomOnly = styled && !kids(node, "MODEL").length;
      const { part, model, notes, needs, inside } = roomOnly
        ? await convertRoomOnly(node, styled, key, src, (n) =>
            convertPart(n, src, s.words),
          )
        : styled
          ? await convertRestyled(node, styled, (n) =>
              convertPart(n, src, s.words),
            )
          : await convertPart(node, src, s.words);
      if (model.length) {
        part.model = `${key}.glb`;
        await put(`${key}.glb`, model);
      }
      if (inside) {
        part.inside.model = `${key}.in.glb`;
        await put(part.inside.model, inside);
      }
      tell({
        ...about,
        part: {
          id: key,
          data: part,
          size: model.length + (inside?.length ?? 0),
          needs,
        },
        notes,
      });
      const built = builtOf(part);
      if (built)
        tell({
          ...about,
          part: { id: key, data: built, size: 0, needs: [], building: true },
          notes: ["It is too big to fly: it can be put up at a base as well"],
        });
    } catch (e) {
      if ((e as Error).name === "QuotaExceededError") {
        throw new Error(
          "This browser has no room for that many. Choose fewer parts",
          { cause: e },
        );
      }
      tell({ ...about, notes: [], why: (e as Error).message });
    }
  }
  for (const key of worlds) {
    const w = await s.worlds.make(key, wide).catch((e: Error) => e);
    if (!w || w instanceof Error) {
      tell({
        is: "world",
        key,
        title: key,
        files: [],
        size: 0,
        notes: [w instanceof Error ? w.message : "It can't be made"],
      });
      continue;
    }
    let size = 0;
    for (const p of w.pictures) {
      await keep(`worlds/${p.file}`, p.bytes, p.type);
      size += p.bytes.length;
    }
    tell({
      is: "world",
      key,
      title: w.title,
      file: w.file,
      files: w.pictures.map((p) => `worlds/${p.file}`),
      size,
      notes: w.notes,
    });
  }
  tell({ is: "done" });
}

self.onmessage = async (ev: MessageEvent<ToPack>) => {
  const m = ev.data;
  try {
    await (m.do === "open"
      ? open(m.file, m.lent)
      : m.do === "folder"
        ? folder(m.name, m.files)
        : convert(
            m.keys,
            m.worlds,
            m.given,
            m.id,
            m.at,
            m.small,
            m.wide,
            m.chip,
          ));
  } catch (e) {
    const why = (e as Error).message;
    tell({
      is: "bad",
      why: /central directory|end of|not a zip|format/i.test(why)
        ? "That isn't a zip file, or it is damaged"
        : why,
    });
  }
};
