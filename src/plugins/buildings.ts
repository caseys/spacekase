import { addBuilding, readBuilding, type ModKind } from "../terrain/base";
import { hostedData, notLoaded, pluginFiles } from "./manifests";

/** Buildings from the mods the player added: buildings/<name>.json, each called <mod>.<name>. For every thread that has to know what they are like. */
for (const f of pluginFiles<unknown>(hostedData("buildings"))) {
  try {
    addBuilding(f.id as ModKind, { ...readBuilding(f.value), mod: f.plugin });
  } catch (e) {
    notLoaded(f.path, (e as Error).message);
  }
}
