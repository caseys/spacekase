import { addParts, type PartDef } from "../vessel/catalog";
import { isOnline, modsOff, partsShared, type HostedMod } from "./choices";
import { PLUGIN_API, installed, isActive, takeIn } from "./manifests";

/**
 * Mods added while the game runs. A new one with nothing but code, parts, their models and sounds (a KSP pack converted here) is in at
 * once, on the page and in each worker; anything else, a mod there already, changes to other parts, buildings or
 * worlds, waits for the game to load again.
 */
export const canGoLive = (id: string, h: HostedMod) =>
  !installed.has(id) &&
  !modsOff &&
  !partsShared() &&
  !isOnline() &&
  // as the game would load it (manifests.ts, resolve)
  Number.isInteger(h.manifest.api) &&
  h.manifest.api <= PLUGIN_API &&
  (h.manifest.needs ?? []).every(isActive) &&
  h.files.every((f) =>
    /^(ui\.js|parts\/[^/]+\.json|models\/[^/]+\.glb|sounds\/[^/]+\.(mp3|ogg))$/.test(
      f,
    ),
  );
/** In from now on: its parts, those that are new. Not its models or sounds: the page has those of it (files.ts, takeFiles). */
export function goLive(id: string, h: HostedMod): PartDef[] {
  takeIn(id, h);
  return addParts(id);
}
