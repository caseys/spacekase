import game from "../../game.json";
import { fromWhere, lacksOf, modsOf } from "../app/worldMods";
import { isHosted } from "../plugins/manifests";
import { BrowserStore, fromFile, toFile, type Contents } from "../world/store";
import { makeWorldFromSave } from "./saveWorld";
import { getLacks, onlyThere } from "./shipMods";
import { ask, download } from "./worlds";

/** A world of ours, or a KSP save (persistent.sfs), chosen on the title (shelfRows.ts): brought in as a world. */
export async function importWorld(f: File) {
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
    await ask("Not imported", (e as Error).message, ["Close"], {
      player: true,
    });
  }
}
/** The other way: a world kept here, written out as a file. c: as it is now, if it is the one open. */
export async function exportWorld(id: string, name: string, c?: Contents) {
  const all = c ?? (await (await BrowserStore.open()).load(id));
  if (!all) return;
  download(
    `${name.replace(/[^\w -]+/g, "").trim() || "world"}.${game.name.toLowerCase()}.json`,
    toFile({ ...all, world: { ...all.world, revert: null } }),
  );
  // (where the others are to be had is in the file)
  const own = modsOf(all, (m) => isHosted(m) && !fromWhere(m));
  if (own) {
    await ask(
      "Send the mods too",
      `Ships in this world have parts from ${own}. Anyone you give the world to needs ${own.includes(", ") ? "those mods" : "that mod"} as well: by web address, or from the file that Export writes: right-click or hold the mod under Mods.`,
      ["OK"],
      { player: true },
    );
  }
}
