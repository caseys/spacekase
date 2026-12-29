/**
 * items.ts: a mod's things to carry, items/<name>.json (formats.ts, ItemJson).
 *
 * What it is for: each becomes a part that can only be packed, so lockers, pockets, hands, the ground and saves know it as
 * they know the game's own things. It is listed only where lockers are packed, and costs nothing (`thing: "unlisted"`).
 * What it owns: the check of an item file. The catalog reads them (parts.ts), and install.ts checks them as a mod is added.
 */
import type { PartDef } from "../vessel/catalog";
import { readPart, safeText } from "../vessel/partFile";

const FIELDS = [
  "name",
  "desc",
  "mass",
  "volume",
  "stack",
  "model",
  "shape",
  "color",
  "use",
];
const GESTURES = ["kneel", "work", "wave", "thumb"];
const plain = (v: unknown): v is Record<string, any> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const words = (v: unknown, most: number): v is string =>
  typeof v === "string" && !!v.trim() && v.length <= most;
const amount = (v: unknown) => typeof v === "number" && v > 0 && v <= 1e5;

/** What is wrong with an item file, in words. */
function badItem(raw: Record<string, any>): string[] {
  const bad = Object.keys(raw)
    .filter((k) => !FIELDS.includes(k))
    .map((k) => `unknown field "${k}"`);
  const need = (ok: boolean, say: string) => {
    if (!ok) bad.push(say);
  };
  const { name, desc, mass, volume, stack, model, shape, color, use } = raw;
  need(words(name, 40), '"name" must be text of at most 40 letters');
  need(
    desc === undefined || words(desc, 300),
    '"desc" must be text of at most 300 letters',
  );
  need(amount(mass), '"mass" must be kg, more than 0 and at most 100000');
  need(
    amount(volume),
    '"volume" must be liters, more than 0 and at most 100000',
  );
  need(
    stack === undefined ||
      (Number.isInteger(stack) && stack >= 1 && stack <= 1000),
    '"stack" must be a whole number of 1 to 1000',
  );
  need(
    model === undefined || /^[\w.-]+\.glb$/.test(String(model)),
    '"model" must be the name of a .glb in models/',
  );
  need(
    shape === undefined || shape === "box" || shape === "can",
    '"shape" must be box or can',
  );
  need(
    color === undefined || /^#[0-9a-f]{6}$/i.test(String(color)),
    '"color" must be a color like #4f8fdc',
  );
  if (use === undefined) return bad;
  need(
    plain(use) &&
      Object.keys(use).every((k) =>
        ["label", "gesture", "spends"].includes(k),
      ) &&
      words(use.label, 24) &&
      (use.gesture === undefined || GESTURES.includes(use.gesture)) &&
      (use.spends === undefined || typeof use.spends === "boolean"),
    `"use" must be { label (at most 24 letters), gesture? (${GESTURES.join(", ")}), spends? (true or false) }`,
  );
  return bad;
}

/** One item file as the part it is carried as. Throws one error naming everything wrong with it. */
export function readItem(raw: unknown, id: string, plugin: string): PartDef {
  if (!plain(raw)) throw new Error("not an item file");
  const bad = badItem(raw);
  if (bad.length) throw new Error(bad.join("; "));
  // As wide and high as a cube of its liters, m.
  const side = Math.cbrt(raw.volume / 1000);
  const d = readPart(
    {
      name: raw.name,
      desc: raw.desc ?? "",
      category: "Cargo",
      look: "steel",
      mass: raw.mass,
      prop: 0,
      packs: {
        volume: raw.volume,
        ...(raw.stack !== undefined && { stack: raw.stack }),
      },
      h: side,
      rTop: side / 2,
      rBot: side / 2,
      srfR: side / 2,
      top: false,
      bottom: false,
      srf: true,
      srfTarget: false,
      hidden: true,
      thing: "unlisted",
      ...(raw.model !== undefined && { model: raw.model }),
      sources: ["A mod's item."],
    },
    id,
    plugin,
  );
  const { use } = raw;
  d.item = {
    shape: raw.shape ?? "box",
    color: raw.color ?? "#9aa3ad",
    ...(use && { use: { ...use, label: safeText(use.label) } }),
  };
  return d;
}
