import { ask, button, dialog, download, el } from "./worlds";
import { info } from "./info";
import { fromCraftFile, MOST_CRAFT, type CraftOutcome } from "../ksp/craftFile";
import type { Craft } from "../vessel/craft";
import { keepWaiting } from "../editor/mend";
import { getLacks, missingMods } from "./shipMods";
import { modsScreen } from "./mods";
import { fromWhere } from "../app/worldMods";
import { PAGE } from "./pages";
import { chooseShips } from "./shipFolder";
import { askSave, makeWorldFromSave } from "./saveWorld";
import {
  LacksMods,
  fromShipFile,
  shipFileName,
  toShipFile,
  type Lack,
} from "../vessel/shipFile";

// A ship as a file: ours (.json) or one of KSP's (.craft). Names and parts come from strangers, so all of it is written as text.

/** Save this ship as a file the browser downloads. */
export const saveShipFile = (c: Craft) =>
  download(shipFileName(c), toShipFile(c, fromWhere));

const pick = () =>
  new Promise<File[]>((ok) => {
    const i = document.createElement("input");
    i.type = "file";
    i.multiple = true;
    i.accept = ".json,.craft,.sfs,.txt,application/json";
    i.onchange = () => ok([...(i.files ?? [])]);
    i.oncancel = () => ok([]);
    i.click();
  });

export interface Opened {
  craft: Craft;
  ksp?: CraftOutcome;
  /** As KSP wrote it, if parts of it are missing. */ text?: string;
}
async function shipIn(f: File): Promise<Opened> {
  if (f.size > MOST_CRAFT) throw new Error("That file is too big to be a ship");
  const text = await f.text();
  if (text.trimStart().startsWith("{")) return { craft: fromShipFile(text) };
  if (/^\s*(ship\s*=|PART\b)/m.test(text)) {
    const ksp = fromCraftFile(text);
    return { craft: ksp.craft, ksp, text: ksp.missing ? text : undefined };
  }
  throw new Error("That file isn't a ship");
}
/** Ships of ours that wait for the page to load again, with their mods. */
const AGAIN = "spacerace.shipsAgain";
/** The mods of ships whose files name them, had first if the player likes. Gives the ships that can be read then. */
async function withMods(all: { f: File; e: LacksMods }[]): Promise<Opened[]> {
  const lacks = new Map<string, Lack>();
  for (const l of all.flatMap((x) => x.e.lacks)) {
    const was = lacks.get(l.id);
    lacks.set(l.id, {
      ...l,
      ...was,
      parts: [...new Set([...(was?.parts ?? []), ...l.parts])],
    });
  }
  const got = await getLacks(
    all.length > 1
      ? `${all.length} ships need mods`
      : `${all[0].f.name} needs mods`,
    "Its parts come from mods that aren't here or are off.",
    [...lacks.values()],
    { go: all.length > 1 ? "Open the ships" : "Open the ship" },
  );
  if (!got || got === "skip") return [];
  if (!(await modsScreen.live(got))) {
    sessionStorage.setItem(
      AGAIN,
      JSON.stringify(await Promise.all(all.map((x) => x.f.text()))),
    );
    modsScreen.reload();
    return new Promise(() => {});
  }
  const r = await readAll(all.map((x) => x.f));
  if (r.lack.length)
    await ask(
      "Some parts are still missing",
      r.lack.map((x) => `${x.f.name}: ${x.e.message}`).join("\n"),
      ["OK"],
      { player: true },
    );
  return r.got;
}
/** As the page has loaded again: those ships join the player's own. */
export async function openWaiting(keep: (c: Craft[]) => Promise<Craft[]>) {
  const text = sessionStorage.getItem(AGAIN);
  if (!text) return;
  sessionStorage.removeItem(AGAIN);
  try {
    const kept = await keep((JSON.parse(text) as string[]).map(fromShipFile));
    await ask(
      kept.length > 1 ? `${kept.length} ships added` : `${kept[0].name} added`,
      "With your ships, in the builder.",
      ["OK"],
      { player: true },
    );
  } catch (e) {
    await ask("Can't open that file", (e as Error).message, ["OK"], {
      player: true,
    });
  }
}
/** A ship from each; the player is told of those that can't be read. lack: those that need mods. */
async function readAll(all: File[]) {
  const got: Opened[] = [];
  const lack: { f: File; e: LacksMods }[] = [];
  const bad: string[] = [];
  for (const f of all) {
    try {
      got.push(await shipIn(f));
    } catch (e) {
      if (e instanceof LacksMods) {
        lack.push({ f, e });
        continue;
      }
      const why = e instanceof Error ? e.message : "That file is damaged";
      bad.push(all.length > 1 ? `${f.name}: ${why}` : why);
    }
  }
  if (bad.length)
    await ask(
      bad.length > 1 ? "Can't open those files" : "Can't open that file",
      bad.slice(0, 8).join("\n"),
      ["OK"],
      { player: true },
    );
  return { got, lack };
}
/** Choose files and read a ship from each, or choose among many of them, or those of a saved game of KSP's. null: nothing was chosen, or none could be read (the player was told why). */
export async function openShipFile(): Promise<Opened[] | null> {
  const all = await pick();
  const save = all.find((f) => /\.sfs$/i.test(f.name));
  if (save) {
    const what = await askSave(save.name);
    if (what === 1) await makeWorldFromSave(save, save.name);
    return what === 0
      ? chooseShips([{ path: save.name, file: save }], true)
      : null;
  }
  if (all.length > PAGE)
    return chooseShips(
      all.map((file) => ({ path: file.name, file })),
      true,
    );
  const { got, lack } = await readAll(all);
  if (lack.length) got.push(...(await withMods(lack)));
  return got.length ? got : null;
}

/** After KSP ships were opened: a short line of what was swapped and what is missing, the whole list behind the "i". */
export function tellOpened(ships: Opened[]) {
  const all = ships.flatMap((s) => s.ksp ?? []);
  if (!all.length) return;
  // For when their mods are here.
  keepWaiting(
    ships.flatMap(({ craft, ksp, text }) =>
      ksp && text
        ? [{ craft, text, missing: ksp.missing, gone: ksp.gone }]
        : [],
    ),
  ).catch((e: unknown) => console.error("Not kept", e));
  const sum = (k: "total" | "swapped" | "missing" | "aside") =>
    all.reduce((n, x) => n + x[k], 0);
  const o = {
    total: sum("total"),
    swapped: sum("swapped"),
    missing: sum("missing"),
    aside: sum("aside"),
    gone: [...new Set(all.flatMap((x) => x.gone))],
    lines:
      all.length === 1
        ? all[0].lines
        : all
            .filter((x) => x.missing || x.aside)
            .map(
              (x) =>
                `${x.craft.name}: ${x.missing} missing${x.gone.length ? ` (${x.gone.join(", ")})` : ""}`,
            ),
  };
  if (all.length === 1 && !o.swapped && !o.missing && !o.aside) return;
  let stop: (() => void) | undefined;
  const { box, close } = dialog(
    all.length === 1 ? all[0].craft.name : `${all.length} ships added`,
    () => stop?.(),
  );
  const row = el("div", "info-row");
  const i = info("craft-file", "the parts of this ship", o.lines);
  const bits = [
    o.swapped ? `${o.swapped} of ${o.total} parts swapped for ours` : "",
    o.missing ? `${o.missing} missing` : "",
    o.aside ? `${o.aside} set aside` : "",
  ].filter(Boolean);
  row.append(
    el("span", "wd-text", bits.length ? `${bits.join(", ")}.` : ""),
    ...(o.lines.length ? [i.button] : []),
  );
  const acts = el("div", "wd-acts");
  acts.append(button("Close", close));
  const from = el("div", "wd-mods");
  box.append(row, i.box, from, acts);
  if (o.gone.length)
    void missingMods(o.gone, from, acts, close).then((s) => {
      stop = s;
    });
}
