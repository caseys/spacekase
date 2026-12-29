/** What mods add for the crew to wear (src/crew/mods.ts reads it). Looks only: nothing here changes what anybody can do. */

import { inWorld } from "../plugins/manifests";
import { setLook, type CrewMember } from "./roster";

/** A suit's colors, by what they are on. Those left out are as the person's job has them. */
export const SUIT_PARTS = [
  "main",
  "limbs",
  "trim",
  "boots",
  "gloves",
  "helmet",
  "rim",
  "pack",
  "belt",
] as const;
export type SuitPart = (typeof SUIT_PARTS)[number];
/** cloth: an image over the main and limb colors, `size` m high before it repeats. badge: one on the chest and the backpack. maps are three.js textures. */
export interface Outfit {
  id: string;
  name: string;
  colors: Partial<Record<SuitPart, string>>;
  cloth?: { map: unknown; aspect: number; size: number };
  badge?: { map: unknown; aspect: number };
}
/** head: on top of it, or of the helmet. chest and back: the model's +Z away from them. */
export const PLACES = ["head", "chest", "back"] as const;
export type WearAt = (typeof PLACES)[number];
export interface Gear {
  id: string;
  name: string;
  at: WearAt;
  plugin: string;
  model: string;
  size: number;
  lift: number;
  turn: number;
}

export const OUTFITS = new Map<string, Outfit>();
export const GEAR = new Map<string, Gear>();
export const anythingToWear = () => OUTFITS.size + GEAR.size > 0;

const TITLES: Record<WearAt, string> = {
  head: "Head",
  chest: "Chest",
  back: "Back",
};
const byName = (all: { id: string; name: string }[]) =>
  all.sort((a, b) => a.name.localeCompare(b.name));
/** What somebody can be dressed in, a row for each place that has anything. set: without an id, takes it off. */
export function wardrobe(c: CrewMember) {
  return [
    {
      at: "suit",
      title: "Suit",
      none: "Their own",
      now: c.outfit,
      all: byName([...OUTFITS.values()]),
      set: (id?: string) => setLook(c.id, { outfit: id ?? "" }),
    },
    ...PLACES.map((at) => ({
      at,
      title: TITLES[at],
      none: "Nothing",
      now: (c.gear ?? []).find((g) => GEAR.get(g)?.at === at),
      all: byName(
        [...GEAR.values()].filter(
          (g) => g.at === at && (inWorld(g.plugin) || c.gear?.includes(g.id)),
        ),
      ),
      set: (id?: string) =>
        setLook(c.id, {
          gear: [
            ...(c.gear ?? []).filter((g) => GEAR.get(g)?.at !== at),
            ...(id ? [id] : []),
          ],
        }),
    })),
  ].filter((r) => r.all.length);
}
