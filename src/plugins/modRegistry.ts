import file from "../../plugins/registry.json";

/**
 * The mod registry: what players can be offered, with what to say about it. For now it is a file in the project.
 * `looks` lists its switches that only change looks or sound: those show at once, and are shared with players played with. A mod in it is built into the game, or has a `url`: the folder to add it from (install.ts). Everything that reads it comes through here, so it can move to a server.
 */
export interface RegistryMod {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  /** The same in a few words, for a row (none: how the description begins). */
  line?: string;
  url?: string;
  looks?: string[];
  /** Part of the game, and a mod only so that another could take its place: always on, and in no list. */
  hidden?: true;
  /** Among the player's own from the start, on or not. */
  listed?: true;
}
export const REGISTRY = new Map<string, RegistryMod>(
  (file.mods as RegistryMod[]).map((m) => [m.id, m]),
);
/** Is it, or the switch of it ('comms/stations'), one the player has no say in? */
export const isHidden = (key: string) =>
  !!REGISTRY.get(key.split("/", 1)[0])?.hidden;
/** Switches that only change looks or sound, as 'holidays/christmas' (the registry says so by hand): the only ones shared between players. Anything not marked there is not shared. */
export const LOOKS = new Set(
  (file.mods as RegistryMod[]).flatMap((m) =>
    (m.looks ?? []).map((o) => `${m.id}/${o}`),
  ),
);

/** A mod made for this game, as the registry on the server lists it (server/listing.ts). It is fetched from its maker's GitHub (plugins/install.ts). */
export interface OurMod {
  id: string;
  /** Its folder there, at the version that was approved. */ url: string;
  /** The fingerprint of its files as they were approved. */ sum: string;
  name: string;
  version: string;
  author: string;
  about: string;
  /** What it may do, as in its plugin.json. */ can: string[];
  /** Ours that step aside for it, by id. Older rows have none. */ replaces?: string[];
  /** It has code. */ code: boolean;
}
/** One that was taken off the list: it goes off wherever it was added, and isn't added again. */
export interface OffMod extends OurMod {
  /** For the players who have it. */ why: string;
}
export interface OurList {
  listed: OurMod[];
  off: OffMod[];
}
/** Why a mod may not be here: this very copy, or what is at its address, was taken off the list. null: it may. */
export function barred(
  { off }: OurList,
  { id, url, sum }: Pick<OurMod, "id" | "url"> & { sum?: string },
): string | null {
  const o = off.find((x) => x.id === id && (x.sum === sum || x.url === url));
  return o
    ? o.why.replace(/[.\s]+$/, "") || "It should not be used any more"
    : null;
}
