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
  url?: string;
  looks?: string[];
}
export const REGISTRY = new Map<string, RegistryMod>(
  (file.mods as RegistryMod[]).map((m) => [m.id, m]),
);
/** Switches that only change looks or sound, as 'holidays/christmas' (the registry says so by hand): the only ones shared between players. Anything not marked there is not shared. */
export const LOOKS = new Set(
  (file.mods as RegistryMod[]).flatMap((m) =>
    (m.looks ?? []).map((o) => `${m.id}/${o}`),
  ),
);
