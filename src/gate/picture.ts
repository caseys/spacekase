/**
 * picture.ts: pictures, panels and the sign a mod hands the screen as data (the plan's 4.2).
 *
 * What it is for: a walled mod has no canvas on the page. It draws on a canvas of its own and sends the picture
 * (`pictures`: an ImageBitmap, or the bytes of a PNG), then a cockpit page, a map overlay or a panel names it. It can
 * also give a panel plain HTML (`panels`), which the game cleans and shows; a press on a button or row that has an id
 * comes back as news `press` with that id, to that mod only.
 * What it owns: the pictures of each mod (and their decoding), the check of both values, and the readers the screens
 * use (`pictureOf`, `overlayImage`). A mod's pictures and panels go when its values are taken back or it is off.
 *
 * Sizes: up to 16 pictures a mod, each up to 2048 by 2048, a PNG up to 4 MB.
 */
import { setPanels, setSign, type PanelData } from "../ui/modPanels";
import { installed } from "../plugins/manifests";
import { add, type Caller } from "./door";
import {
  typed,
  typedList,
  type Fits,
  type NewsOf,
  type ValuesOf,
} from "./shape";
import type { Entry } from "./table";

/** What a mod sends: an ImageBitmap, or the bytes of a PNG. */
export type Picture = ImageBitmap | Uint8Array | ArrayBuffer;

const MOST = 16;
const SIDE = 2048;
const BYTES = 4_000_000;
const PNG = [0x89, 0x50, 0x4e, 0x47];

const bad = (why: string): never => {
  throw new Error(why);
};
const must = (ok: boolean, why: string) => void (ok || bad(why));
const rec = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

interface Held {
  src: Picture;
  /** Bytes are decoded into one; null until they are. */
  bitmap: ImageBitmap | null;
  canvas: HTMLCanvasElement | null;
}
const held = new Map<string, Map<string, Held>>();
const watching: ((mod: string) => void)[] = [];
/** Told when a mod's pictures changed, or one of them has been decoded. */
export const onPictures = (f: (mod: string) => void) => void watching.push(f);
const changed = (mod: string) => watching.forEach((f) => f(mod));

function drop(mod: string) {
  for (const h of held.get(mod)?.values() ?? []) h.bitmap?.close();
  held.delete(mod);
}

function checkOne(name: string, p: unknown) {
  if (p instanceof ImageBitmap)
    return must(
      p.width > 0 && p.height > 0 && p.width <= SIDE && p.height <= SIDE,
      `"${name}" is larger than ${SIDE} by ${SIDE}`,
    );
  const bytes =
    p instanceof Uint8Array
      ? p
      : p instanceof ArrayBuffer
        ? new Uint8Array(p)
        : bad(`"${name}" must be an ImageBitmap or the bytes of a PNG`);
  must(bytes.length <= BYTES, `"${name}" is over ${BYTES / 1e6} MB`);
  must(
    PNG.every((b, i) => bytes[i] === b),
    `"${name}" is not a PNG`,
  );
  // A small file can decode huge: its size is read first, from the header that has to come first (IHDR).
  const head =
    bytes.length >= 24
      ? new DataView(bytes.buffer, bytes.byteOffset, 24)
      : bad(`"${name}" is not a PNG`);
  must(head.getUint32(12) === 0x49484452, `"${name}" is not a PNG`);
  must(
    head.getUint32(16) <= SIDE && head.getUint32(20) <= SIDE,
    `"${name}" is larger than ${SIDE} by ${SIDE}`,
  );
}

function keep(mod: string, images: Record<string, Picture>) {
  const was = held.get(mod) ?? new Map<string, Held>();
  const now = new Map<string, Held>();
  for (const [name, src] of Object.entries(images)) {
    const old = was.get(name);
    if (old?.src === src) {
      now.set(name, old);
      continue;
    }
    old?.bitmap?.close();
    const h: Held = {
      src,
      bitmap: src instanceof ImageBitmap ? src : null,
      canvas: null,
    };
    now.set(name, h);
    if (!h.bitmap) {
      const bytes = src instanceof ArrayBuffer ? src : (src as Uint8Array);
      createImageBitmap(new Blob([bytes as BlobPart], { type: "image/png" }))
        .then((b) => {
          if (held.get(mod)?.get(name) !== h || h.bitmap) return b.close();
          h.bitmap = b;
          changed(mod);
        })
        .catch(() => {}); // (a PNG that won't open is never there)
    }
  }
  for (const [name, h] of was) if (!now.has(name)) h.bitmap?.close();
  held.set(mod, now);
  changed(mod);
}

/** A mod's picture by its name, or null if it hasn't sent it (or its bytes aren't decoded yet). */
export const pictureOf = (mod: string, name: string): ImageBitmap | null =>
  held.get(mod)?.get(name)?.bitmap ?? null;

/** The same on a canvas, for what the game draws as a texture. The same canvas each time for the same picture. */
export function canvasOf(mod: string, name: string): HTMLCanvasElement | null {
  const h = held.get(mod)?.get(name);
  if (!h?.bitmap) return null;
  if (!h.canvas) {
    h.canvas = document.createElement("canvas");
    h.canvas.width = h.bitmap.width;
    h.canvas.height = h.bitmap.height;
    h.canvas.getContext("2d")!.drawImage(h.bitmap, 0, 0);
  }
  return h.canvas;
}

/**
 * A map overlay that names a picture (`picture: "name"`) gets it as its `image`; one that has an `image` already is
 * left. Throws why not. mod: whose pictures.
 */
export function overlayImage(
  o: { image?: HTMLCanvasElement; picture?: unknown },
  mod: string,
) {
  if (o.image instanceof HTMLCanvasElement) return;
  must(typeof o.picture === "string", "An overlay needs a picture (its name)");
  const c = canvasOf(mod, o.picture as string);
  must(
    !!c,
    `The picture "${String(o.picture)}" is not here: send it with pictures first (bytes take a moment)`,
  );
  o.image = c!;
}

/** The entries' own shapes are the one place their fields are written: the types of `images` and `panels` come from them (`Values`). */
const picturesValue = {
  name: "pictures",
  kind: "value",
  group: "show",
  rate: "frame",
  in: {
    images: typed<Record<string, Picture>>(
      "{ name: ImageBitmap | PNG bytes }: up to 16, each up to 2048 by 2048. A cockpit page, a map overlay or a panel names one.",
    ),
  },
  about:
    "Pictures the mod draws, by name, for its cockpit pages, map overlays and panels to show. Send the whole set each time; a name left out is let go.",
} as const satisfies Entry;
add(picturesValue, (is: Fits<typeof picturesValue.in> | null, c: Caller) => {
  if (is === null) return drop(c.id);
  must(rec(is.images), "images must be an object");
  const names = Object.keys(is.images);
  must(names.length <= MOST, `Up to ${MOST} pictures`);
  for (const name of names) {
    must(/^[\w-]{1,40}$/.test(name), `"${name}" can't be a picture's name`);
    checkOne(name, is.images[name]);
  }
  keep(c.id, is.images);
});

const panelsValue = {
  name: "panels",
  kind: "value",
  group: "show",
  in: {
    panels: typedList<PanelData>(
      "A list of panels: { id, title, in: [flight, map, builder], open?, about?, rows?, html?, picture?, size? }. rows are a part menu's, with `id` where a function would be (a slider with done: true is told only when let go, and with words, one for each step from min, shows those); html is cleaned (no scripts, no handlers); a press on a button or row with an id is news `press`.",
    ),
  },
  about:
    "Panels over the flight view, the map or the builder: rows of controls, a box of plain HTML, a picture, or all three. Set again when the content changes. Presses come back as news `press` with the id.",
} as const satisfies Entry;
add(panelsValue, (is: Fits<typeof panelsValue.in> | null, c: Caller) => {
  // (checks them first)
  setPanels(
    c.id,
    is === null ? null : is.panels,
    (name) => pictureOf(c.id, name),
    c.added && (installed.get(c.id)?.name ?? c.id),
  );
});

const signValue = {
  name: "sign",
  kind: "value",
  group: "show",
  in: {
    text: {
      type: "string",
      description: "What it says: one line, up to 120 letters",
    },
    id: { type: "string", description: "What a press of it is told as" },
  },
  about:
    "A sign of the mod's own at the top of the view, which is a button: what the mod is doing, and a way to stop it. A press comes back as news `press` with the id. None takes it away.",
} as const satisfies Entry;
add(signValue, (is: Fits<typeof signValue.in> | null, c: Caller) =>
  setSign(c.id, is),
);

declare module "./types" {
  interface Values extends ValuesOf<
    typeof picturesValue | typeof panelsValue | typeof signValue
  > {}
}

const pressNews = {
  name: "press",
  kind: "news",
  group: "show",
  in: { id: { type: "string", description: "The id of the row or key" } },
  about:
    "A button or row of the mod's own was pressed: one with an id in its panel (rows or HTML) or a key of its cockpit page, one in a part's menu or a map tab, or something done outside (`crewActions`). info { id, value? }; value is what a slider, choice, text or color was set to. Told to that mod only.",
} as const satisfies Entry;
declare module "./types" {
  interface News extends NewsOf<typeof pressNews> {}
}
add(pressNews);
