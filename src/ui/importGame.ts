import { lacksOf } from "../app/worldMods";
import { fromFile } from "../world/store";
import { BrowserStore } from "../world/store";
import { makeWorldFromSave } from "./saveWorld";
import { getLacks, onlyThere } from "./shipMods";
import { ask } from "./worlds";

const pick = () =>
  new Promise<File | null>((ok) => {
    const i = document.createElement("input");
    i.type = "file";
    i.accept = ".json,.sfs,application/json";
    i.onchange = () => ok(i.files?.[0] ?? null);
    i.oncancel = () => ok(null);
    i.click();
  });

/** Choose a world of ours, or a KSP save (persistent.sfs), and bring it in as a world. */
export async function importWorld() {
  const f = await pick();
  if (!f) return;
  if (/\.sfs$/i.test(f.name)) {
    // (a save by itself has no folder to name the game after)
    const game = /^persistent\.sfs$/i.test(f.name) ? "KSP game" : f.name;
    return void (await makeWorldFromSave(f, `${game}/${f.name}`));
  }
  try {
    const c = fromFile(await f.text());
    const db = await BrowserStore.open();
    await db.save({ world: c.world, put: c.vessels, designs: c.designs });
    const lacks = lacksOf(c);
    if (lacks.length)
      await getLacks(
        `${c.world.name} needs more mods`,
        "The world is here. What needs them is kept, but can't be used without them.",
        lacks,
        { close: "Not now", go: "Done", came: onlyThere },
      );
  } catch (e) {
    await ask("Not imported", (e as Error).message, ["Close"]);
  }
}
