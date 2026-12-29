/**
 * baseCommands.ts: the game's commands for launch sites and what stands there (src/world/basePlan.ts): reading and
 * changing a base as a list of buildings, and making, renaming and removing sites.
 */
import { canFound, found } from "./evaMenus";
import type { Command } from "../plugins/api";
import type { Works } from "../progress/steps";
import { BODIES } from "../sim/bodies";
import type { Vec3 } from "../sim/vec";
import { FREE, buildingOf, type Built } from "../terrain/base";
import { HOME, siteById } from "../terrain/sites";
import { SHIP_LIMITS } from "../vessel/limits";
import { fmtKg } from "../vessel/resources";
import { cleanText } from "../vessel/shipFile";
import { fromList, kindLine, toList } from "../world/basePlan";
import { tooEarly, type Means } from "../world/building";
import { findRoom, latLon } from "../world/sites";
import { weighs } from "../world/stock";
import { siteNamed } from "./crewCommands";
import { before } from "../gate/before";
import type { DataOn } from "../gate/own";
import { deleteAsked } from "./shipCommands";
import { live } from "./ctx";

/** What this needs of main.ts. */
export interface BaseHooks {
  /** What there is to build with; null: building takes nothing there. */
  means: (site: string) => Means | null;
  /** How far the base is upgraded; undefined: bases aren't earned here. */
  works: (site: string) => Works | undefined;
  build: (site: string, list: Built[]) => void;
  /** Makes a site there; its id. */
  addSite: (
    body: number,
    at: { dir: Vec3; height: number },
    name: string,
  ) => string;
  /** After a site was renamed. */
  sitesChanged: () => void;
  /** Why it has to stay, if it does. */
  siteHeld: (id: string) => string | undefined;
  dropSite: (id: string) => void;
}

const SITE = {
  type: "string",
  optional: true,
  description: "The launch site's name; the one chosen now if left out",
} as const;
const idOf = (site: unknown) =>
  site === undefined ? live.world.site : siteNamed(site as string);

/** A mod's data on a launch site: it goes with the world's save (src/gate/own.ts). */
export async function baseDataOf(name: string): Promise<DataOn> {
  const id = siteNamed(name);
  const s = live.world.sites.find((x) => x.id === id)!;
  return { data: (s.data ??= {}), keep: () => live.keep() };
}

function baseText(h: BaseHooks, id: string): string {
  const s = siteById(id);
  const m = h.means(id);
  return [
    `${s.name}, ${latLon(s.up)} on ${BODIES[s.body].name}`,
    m &&
      `${fmtKg(m.left)} of material to build with, ${m.engineer ? "and an engineer there" : "but no engineer there"}`,
    JSON.stringify({ buildings: toList(s.built ?? []) }),
  ]
    .filter(Boolean)
    .join("\n");
}
const called = (list: Built[]) =>
  list.map((b) => buildingOf(b.kind).name).join(", ");
/** Throws what is missing for what is to be put up. */
function afford(h: BaseHooks, id: string, added: Built[], removed: Built[]) {
  const m = h.means(id);
  for (const b of added) {
    const why = tooEarly(b.kind, h.works(id), m && { ...m, left: Infinity });
    if (why) throw new Error(`${buildingOf(b.kind).name}: ${why}`);
  }
  const kg = (list: Built[]) => list.reduce((n, b) => n + weighs(b.kind), 0);
  const need = kg(added) - kg(removed);
  if (m && need > m.left)
    throw new Error(
      `That takes ${fmtKg(need)} of material, and there are ${fmtKg(m.left)}`,
    );
}
/** Throws if the site's buildings are no longer the same when asked again: what was worked out from them is void. */
function unchanged(id: string): () => void {
  const now = () => {
    const s = live.world.sites.find((x) => x.id === id);
    return s && JSON.stringify(s.built ?? []);
  };
  const was = now();
  return () => {
    if (now() !== was)
      throw new Error(
        "The base changed meanwhile, so nothing was done: read_base, then save_base again",
      );
  };
}
function newName(text: string): string {
  const name = cleanText(text, SHIP_LIMITS.name);
  if (!name) throw new Error("The site needs a name");
  const same = (s: { name: string }) =>
    s.name.toLowerCase() === name.toLowerCase();
  if (live.world.sites.some(same))
    throw new Error(`There is a site "${name}" already`);
  return name;
}

export function baseCommands(h: BaseHooks): Command[] {
  const bases: Command[] = [
    {
      name: "list_buildings",
      description: "What can be built at a launch site.",
      readOnly: true,
      run: () => FREE.map(kindLine).join("\n"),
    },
    {
      name: "read_base",
      description:
        "What stands at a launch site, as the list save_base takes. north and east are meters from the middle of the pad to the middle of the building; faces is where its front and its road are.",
      readOnly: true,
      input: { site: SITE },
      run: ({ site }) => baseText(h, idOf(site)),
    },
    {
      name: "save_base",
      group: "build",
      description: `Change what stands at a launch site: give the whole list, as it should be. One that stands there keeps its "id", and moves if "north", "east" or "faces" change. A new one has no "id": {"kind": "hangar"} alone gets a place (hangars and garages beside a paved runway, if there is one), or give it "north" and "east", and "faces": east, north, west or south. "open": true opens its doors. Roads are laid by themselves. Nothing is changed if something can't stand where it is. The answer is the base as it is now.
Example: {"buildings": [{"id": "gravel"}, {"kind": "hangar"}, {"kind": "tower", "north": 80, "east": 60, "faces": "south"}]}`,
      input: {
        site: SITE,
        base: {
          type: "object",
          description: '{"buildings": [...]}',
        },
        remove: {
          type: "boolean",
          optional: true,
          description: "true: what stands there and isn't in the list goes",
        },
      },
      run: async ({ site, base, remove }, who) => {
        const id = idOf(site);
        const check = unchanged(id); // (the player and other commands go on while this waits)
        const { list, added, removed } = await fromList(
          siteById(id),
          (base as { buildings?: unknown }).buildings,
        );
        check();
        if (removed.length && !remove)
          throw new Error(
            `The list leaves out: ${called(removed)}. Put them in, or "remove": true to take them away`,
          );
        afford(h, id, added, removed);
        if (added.length) {
          const kinds = added.map((b) => b.kind);
          const r = await before("before_build", {
            site: siteById(id).name,
            kinds,
          });
          if (!r.ok) throw new Error(r.say || "It is being asked already");
        }
        if (siteById(id).built?.length)
          await deleteAsked(who, siteById(id).name, "replace");
        check();
        afford(h, id, added, removed); // (the material may have gone meanwhile)
        h.build(id, list);
        const news = [
          added.length && `Built: ${called(added)}`,
          removed.length && `Removed: ${called(removed)}`,
        ].filter(Boolean);
        return [...news, baseText(h, id)].join("\n");
      },
    },
  ];
  const places: Command[] = [
    {
      name: "found_base",
      description:
        'Found a base where the one outside stands, on another world than home, as their "Found a base" does: a plaque is planted, and its pad is a walk away.',
      input: { name: { type: "string", description: "What to call it" } },
      run: async ({ name }) => {
        const title = newName(name as string);
        if (!canFound())
          throw new Error(
            "Somebody outside has to stand on the ground of another world, well away from any base of yours there",
          );
        const why = await found(title);
        if (why) throw new Error(why);
        if (!live.world.sites.some((s) => s.name === title))
          throw new Error("It wasn't founded: see what the game said");
        return `${title} is founded`;
      },
    },
    {
      name: "create_site",
      group: "build",
      description: `Make a new launch site on ${BODIES[HOME.body].name}, at the nearest place to the one given that has room. Elsewhere a base begins with a crew landing there. It isn't chosen by itself: go_to_pad takes its name.`,
      input: {
        name: { type: "string", description: "What to call it" },
        latitude: {
          type: "number",
          min: -90,
          max: 90,
          description: "Degrees, north positive",
        },
        longitude: {
          type: "number",
          min: -180,
          max: 180,
          description: "Degrees, east positive",
        },
      },
      run: ({ name, latitude, longitude }) => {
        const title = newName(name as string);
        const lat = ((latitude as number) * Math.PI) / 180;
        const lon = ((longitude as number) * Math.PI) / 180;
        const room = findRoom(HOME.body, [
          Math.cos(lat) * Math.cos(lon),
          Math.sin(lat),
          -Math.cos(lat) * Math.sin(lon),
        ]);
        if (typeof room === "string")
          throw new Error(`${room}. Try somewhere else`);
        return `Made.\n${baseText(h, h.addSite(HOME.body, room, title))}`;
      },
    },
    {
      name: "rename_site",
      group: "build",
      description: "Give a launch site another name.",
      input: {
        site: { type: "string", description: "Its name now" },
        name: { type: "string", description: "Its new name" },
      },
      run: ({ site, name }) => {
        const id = siteNamed(site as string);
        const title = newName(name as string);
        live.world.sites.find((s) => s.id === id)!.name = title;
        h.sitesChanged();
        return `It is called ${title} now`;
      },
    },
    {
      name: "remove_site",
      group: "delete",
      description:
        "Remove a launch site and all that stands there, for good. Only if the player asked for it, or you made it.",
      input: { site: { type: "string", description: "Its name" } },
      run: async ({ site }, who) => {
        const id = siteNamed(site as string);
        const why = h.siteHeld(id);
        if (why) throw new Error(`It has to stay: ${why}`);
        await deleteAsked(who, siteById(id).name);
        h.dropSite(id);
        return "Removed";
      },
    },
  ];
  return [...bases, ...places].map((c) => ({ ...c, anywhere: true }));
}
