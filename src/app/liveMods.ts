import { mendShips, mended } from "../editor/mend";
import { added, forWorker } from "../plugins/choices";
import { addWalls } from "../gate/walled";
import { canGoLive, goLive } from "../plugins/live";
import { hostedWalls } from "../plugins/manifests";
import type { PartDef } from "../vessel/catalog";
import type { Craft } from "../vessel/craft";
import { markOf } from "../editor/kept";
import { ask } from "../ui/worlds";
import { postHere } from "./simLink";
import { live } from "./ctx";
import { modList } from "./worldMods";
import { audio } from "../audio/engine";
import { takeFiles } from "../plugins/files";

/** Ships from KSP that got parts of mods (editor/mend.ts): as the page loaded, or as a mod was added. */
export function tellMended() {
  const fixed = mended();
  if (!fixed) return;
  const [n, whole] = fixed;
  void ask(
    n === 1 ? "A ship got its parts" : `${n} ships got their parts`,
    whole === n
      ? "They have all their parts now."
      : whole
        ? `${whole} of them have all their parts now. The others still miss some.`
        : "Some parts from other mods are still missing.",
    ["OK"],
  );
}

interface Builder {
  readonly shown: Craft;
  load(c: Craft): void;
  addParts(all: PartDef[]): void;
}
/** Newly added mods in the game at once, where they can be (plugins/live.ts), and the ships that were waiting for them put together. */
export const liveMods =
  (editor: Builder, renew: () => void) =>
  async (ids: string[]): Promise<boolean> => {
    const all = added();
    if (!ids.length || !ids.every((id) => all[id] && canGoLive(id, all[id])))
      return false;
    for (const id of ids) {
      const parts = goLive(id, all[id]);
      void audio.addSounds(takeFiles(id));
      postHere({ type: "addMod", id, mod: forWorker(id) }); // (also while riding along: it is this page's sim that will fly them)
      editor.addParts(parts);
    }
    renew();
    if (live) {
      // (no world yet on the title)
      addWalls(hostedWalls().filter((w) => ids.includes(w.id)));
      live.partsCame();
      live.world.plugins = [
        ...(live.world.plugins ?? []).filter((p) => !ids.includes(p.id)),
        ...modList().filter((m) => ids.includes(m.id)),
      ];
    }
    try {
      for (const [was, now] of await mendShips())
        if (
          editor.shown.name === was.name &&
          markOf(editor.shown) === markOf(was)
        )
          editor.load(now);
      tellMended();
    } catch (e) {
      console.error("Ships not put together again", e); // the next load tries again
    }
    return true;
  };
