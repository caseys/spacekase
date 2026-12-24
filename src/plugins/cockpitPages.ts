import { tell } from "../gate/door";
import { pictureOf } from "../gate/picture";
import type { ModPage } from "../render/cockpitPages";
import type { Readout } from "../ui/hud";

/**
 * A page of a mod's own on the cockpit's screens. What it draws on is 400 units wide and 438 high, 3.2 to the
 * millimetre: no letters under 26, or they can't be read in a headset.
 */
export interface CockpitPage {
  /** In the list of pages, in capitals: up to 10 letters. */
  title: string;
  /** Only if the title changes, or two of your pages share one. */
  id?: string;
  /** Paint it, starting from a blank sheet each time. (0, 0) is the top left. */
  draw?(g: CanvasRenderingContext2D, w: number, h: number): void;
  /** For a page of a walled mod, which draws nothing here: the name of one of its pictures (the gate's `pictures`), shown over the whole screen. */
  picture?: string;
  /** What the picture depends on: it is painted again only when this changes. Without it, four times a second. */
  version?: string | number;
  /** For a page that doesn't draw: rows as in `readouts`, four to a screen. With more, the first key turns them over. */
  rows?: Readout[];
  /** Up to three, under the screen: labels of up to 6 letters. on: lit. A walled mod's has an `id` instead of `press`: a press is news `press` with it. */
  keys?: { label: string; on?: boolean; press?(): void; id?: string }[];
}

const isText = (v: unknown) => typeof v === "string";
export const areRows = (l: unknown) =>
  Array.isArray(l) &&
  l.every(
    (r) =>
      isText(r?.label) &&
      isText(r.value) &&
      (r.level == null || typeof r.level === "number") &&
      (r.note == null || isText(r.note)),
  );

/** Whose page each is, for when it fails while drawing or at a key. */
const owner = new WeakMap<CockpitPage, string>();
/** Are these usable? Those not seen before are this plugin's: the others came to it from original(). */
export function claimPages(l: CockpitPage[], plugin: string): boolean {
  const ok =
    Array.isArray(l) &&
    l.every(
      (p) =>
        isText(p?.title) &&
        !!p.title.trim() &&
        (p.id === undefined || isText(p.id)) &&
        (typeof p.draw === "function" ||
          (p.draw === undefined && (isText(p.picture) || areRows(p.rows)))) &&
        (p.version === undefined ||
          isText(p.version) ||
          typeof p.version === "number") &&
        (p.keys === undefined ||
          (Array.isArray(p.keys) &&
            p.keys.length <= 3 &&
            p.keys.every(
              (k) =>
                isText(k?.label) &&
                (typeof k.press === "function" ||
                  (k.press === undefined && isText(k.id))),
            ))),
    );
  if (ok) for (const p of l) if (!owner.has(p)) owner.set(p, plugin);
  return ok;
}

/** A mod draws here, not on the screen itself, so that nothing it does to the canvas outlasts its page. */
const SHARP = 2;
let pad: HTMLCanvasElement | null = null;

/** The pages as the screens want them. attempt: run a plugin's own code, and switch it off if that throws. */
export function modPages(
  pages: CockpitPage[],
  attempt: (plugin: string, run: () => void) => boolean,
): ModPage[] {
  return pages.map((p): ModPage => {
    const mod = owner.get(p)!;
    return {
      id: `mod:${mod}/${p.id ?? p.title}`,
      title: p.title.trim().toUpperCase(),
      version: p.version,
      rows: p.rows,
      keys: (p.keys ?? []).map((k) => ({
        label: k.label,
        on: !!k.on,
        act: "mod",
        run: () => {
          if (k.press) attempt(mod, () => k.press!());
          else tell("press", { id: k.id }, mod);
        },
      })),
      draw: p.picture
        ? (g, w, h) => {
            const b = pictureOf(mod, p.picture!);
            if (b) g.drawImage(b, 0, 0, w, h);
          }
        : p.draw &&
          ((g, w, h) => {
            pad ??= document.createElement("canvas");
            pad.width = w * SHARP;
            pad.height = h * SHARP; // (this clears it, and undoes whatever the last one set)
            const c = pad.getContext("2d")!;
            c.scale(SHARP, SHARP);
            if (attempt(mod, () => p.draw!(c, w, h)) && pad.width && pad.height)
              g.drawImage(pad, 0, 0, w, h);
          }),
    };
  });
}
