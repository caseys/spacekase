import { fromCraftFile, MOST_CRAFT, type CraftOutcome } from "../ksp/craftFile";
import { flightsIn, gameOf, shelfOf, shipFilesIn } from "../ksp/savedGame";
import { markOf } from "../editor/kept";
import type { Craft } from "../vessel/craft";
import { fromShipFile } from "../vessel/shipFile";
import { info } from "./info";
import { askSave, makeWorldFromSave } from "./saveWorld";
import { PAGE, pager, pagesOf } from "./pages";
import type { Opened } from "./shipFiles";
import { button, dialog, el } from "./worlds";

interface Picked {
  path: string;
  file: File;
}
/** A ship that was found: what it is listed under, and what it is here. */
interface Row {
  shelf: string;
  craft: Craft;
  /** None: it is a ship of ours. */ ksp?: CraftOutcome;
  /** As KSP wrote it, if parts of it are missing. */ text?: string;
}
const MB = 1024 * 1024;
/** What a browser can bear, also a slow one with little memory. */
const MOST_SAVE = 50 * MB;
const MOST_READ = 200 * MB;
const MOST_SHIPS = 500;
const MOST_ADD = 50;
/** What was found. bad: files that can't be read, and why. big: saves over the limit. stopped: there is more, and why it isn't here. */
interface Haul {
  rows: Row[];
  bad: string[];
  big: string[];
  stopped?: "ships" | "read";
}

export const pickFolder = () =>
  new Promise<Picked[] | null>((ok) => {
    const i = document.createElement("input");
    Object.assign(i, { type: "file", webkitdirectory: true });
    i.onchange = () =>
      ok(
        [...(i.files ?? [])].map((f) => ({
          path: f.webkitRelativePath || f.name,
          file: f,
        })),
      );
    i.oncancel = () => ok(null);
    i.click();
  });

/** Choose files with ships, or a folder of KSP's and then ships from it. file: opens files. null: nothing was chosen. */
export function openShips(
  file: () => Promise<Opened[] | null>,
): Promise<Opened[] | null> {
  return new Promise((ok) => {
    let going = false; // what was chosen takes this one's place
    const { box, close } = dialog("Open ships", () => {
      if (!going) ok(null);
    });
    const go = (what: () => Promise<Opened[] | null>) => {
      going = true;
      ok(what());
      close();
    };
    const i = info("ksp-folder", "ships from KSP", [
      "A file can be a ship saved here, or a .craft of KSP's. You can choose several at once.",
      "KSP keeps each saved game in a folder of its own, in the folder called saves. It has that game's rockets and planes, and one file with everything in flight.",
      "Any other folder with .craft files works too, with the folders inside it.",
      "Your browser may ask whether to upload the files. That is only how it asks to let the game read them: they stay on this computer.",
    ]);
    const row = el("div", "info-row");
    row.append(
      el("span", "wd-text", "Ship files, or the folder of a KSP saved game."),
      i.button,
    );
    const acts = el("div", "wd-acts");
    const one = button("Files", () => go(file), "primary");
    acts.append(
      button("Cancel", close),
      button(
        "KSP folder",
        () => void pickFolder().then((all) => all && go(() => fromFolder(all))),
      ),
      one,
    );
    box.append(row, i.box, acts);
    one.focus();
  });
}

/** A folder of a saved game: its ships, or a world made of what is in flight. */
async function fromFolder(all: Picked[]) {
  const saves = all.filter((f) => /(^|\/)persistent\.sfs$/i.test(f.path));
  if (saves.length !== 1) return chooseShips(all);
  const what = await askSave(gameOf(saves[0].path));
  if (what === 1) await makeWorldFromSave(saves[0].file, saves[0].path);
  return what === 0 ? chooseShips(all) : null;
}
const breath = () => new Promise((ok) => setTimeout(ok));
/** Every ship in these files, as ours. at: says how far it is, and whether to go on. */
async function find(
  all: Picked[],
  at: (done: number, of: number) => boolean,
): Promise<Haul> {
  const got: Haul = { rows: [], bad: [], big: [] };
  const { rows, bad, big } = got;
  const same = new Set<string>();
  /** False: there is no more room. */
  const add = (shelf: string, name: string, text: string) => {
    try {
      const ours = text.trimStart().startsWith("{");
      const ksp = ours ? undefined : fromCraftFile(text);
      const craft = ksp?.craft ?? fromShipFile(text);
      // The same satellite may fly a dozen times.
      const key = markOf([shelf, craft.name, craft.parts]);
      if (same.has(key)) return true;
      if (rows.length >= MOST_SHIPS) {
        got.stopped = "ships";
        return false;
      }
      same.add(key);
      rows.push({ shelf, craft, ksp, text: ksp?.missing ? text : undefined });
    } catch (e) {
      bad.push(`${name}: ${(e as Error).message}`);
    }
    return true;
  };
  let read = 0;
  look: for (const [i, f] of all.entries()) {
    if (!at(i, all.length)) break;
    await breath();
    const name = f.path.split("/").at(-1)!;
    const save = /\.sfs$/i.test(name);
    const { size } = f.file;
    if (size > (save ? MOST_SAVE : MOST_CRAFT)) {
      if (save) big.push(`${gameOf(f.path)} (${Math.ceil(size / MB)} MB)`);
      else bad.push(`${name}: It is too big`);
      continue;
    }
    read += size;
    if (read > MOST_READ) {
      got.stopped = "read";
      break;
    }
    const text = await f.file.text().catch(() => null);
    if (text === null) bad.push(`${name}: It can't be read`);
    else if (!save) {
      const { game, kind } = shelfOf(f.path);
      if (!add([game, kind].filter(Boolean).join(" · "), name, text)) break;
    } else
      for (const v of flightsIn(text)) {
        if (!add(`${gameOf(f.path)} · In flight`, v.name, v.craft)) break look;
        await breath();
        if (!at(i, all.length)) break look;
      }
  }
  rows.sort((a, b) => a.shelf.localeCompare(b.shelf));
  return got;
}
/** What the player can do about what was too big to read. */
const advice = ({ rows, big, stopped }: Haul) => [
  ...(big.length
    ? [
        `Flights left out, as that file is over ${MOST_SAVE / MB} MB: ${big.join(", ")}.${rows.length ? "" : " Open that game's Ships folder yourself, and choose its .craft files with Files."}`,
      ]
    : []),
  ...(stopped === "read"
    ? [
        "There is too much here to read at once. Put the ships you want in a folder of their own, and choose that.",
      ]
    : []),
];

/** Tick the ships to have, of all there are in these files. each: they were chosen one by one, so all of them are looked at. */
export async function chooseShips(
  all: Picked[],
  each = false,
): Promise<Opened[] | null> {
  let open = true;
  let settle: (got: Opened[] | null) => void = () => {};
  const { box, close } = dialog("Choose ships", () => {
    open = false;
    settle(null);
  });
  const files = each ? all : shipFilesIn(all);
  const say = el("span", "wd-text", "Looking for ships…");
  const bar = el("progress", "") as HTMLProgressElement;
  const stop = el("div", "wd-acts");
  say.setAttribute("role", "status");
  bar.setAttribute("aria-label", "Progress");
  stop.append(button("Stop", close));
  box.append(say, bar, stop);
  const haul = await find(files, (done, of) => {
    bar.max = of;
    bar.value = done;
    return open;
  });
  if (!open) return null;
  const { rows, bad } = haul;
  const head = el("div", "info-row");
  const i = info("ksp-bad", "the ones left out", bad);
  const tips = advice(haul).map((t) => el("span", "wd-text", t));
  const left = bad.length ? `${bad.length} couldn't be read` : "";
  say.textContent = rows.length
    ? [`${rows.length} ship${rows.length === 1 ? "" : "s"}`, left]
        .filter(Boolean)
        .join(", ")
    : left || tips.length
      ? "None of these ships can be read."
      : "There are no ships here. Choose the folder of a saved game, or one with .craft files.";
  bar.remove();
  stop.remove();
  head.append(say, ...(bad.length ? [i.button] : []));
  if (!rows.length) {
    const acts = el("div", "wd-acts");
    acts.append(button("OK", close, "primary"));
    box.append(head, i.box, ...tips, acts);
    return null;
  }
  return new Promise((ok) => {
    settle = ok;
    box.append(
      head,
      i.box,
      ...tips,
      ...pickList(haul, close, (got) => {
        settle = () => {};
        close();
        ok(got.map(({ craft, ksp, text }) => ({ craft, ksp, text })));
      }),
    );
  });
}

/** The ships found, a page at a time, each with its tick. */
function pickList(
  { rows, stopped }: Haul,
  close: () => void,
  take: (got: Row[]) => void,
): HTMLElement[] {
  const on = new Set<Row>();
  let page = 0;
  const seek = el("input", "ksp-find") as HTMLInputElement;
  const list = el("div", "ksp-list ksp-ships");
  const turn = el("div", "ksp-pages");
  const acts = el("div", "wd-acts");
  Object.assign(seek, { type: "search", placeholder: "Search ships" });
  seek.setAttribute("aria-label", "Search ships");
  const found = () => {
    const w = seek.value.trim().toLowerCase();
    return rows.filter((r) =>
      `${r.craft.name} ${r.shelf}`.toLowerCase().includes(w),
    );
  };
  const shown = () => found().slice(page * PAGE, (page + 1) * PAGE);
  const every = button("", () => {
    const some = shown();
    const off = some.every((r) => on.has(r));
    for (const r of some) {
      if (off) on.delete(r);
      else on.add(r);
    }
    draw();
  });
  const add = button("", () => take(rows.filter((r) => on.has(r))), "primary");
  const count = () => {
    const some = shown();
    add.textContent =
      on.size > MOST_ADD
        ? `${on.size} ticked, ${MOST_ADD} at a time`
        : `Add ${on.size} ship${on.size === 1 ? "" : "s"}`;
    add.disabled = !on.size || on.size > MOST_ADD;
    every.textContent =
      some.length && some.every((r) => on.has(r)) ? "Untick all" : "Tick all";
    every.disabled = !some.length;
  };
  const row = (r: Row) => {
    const label = el("label", "ksp-part");
    const tick = el("input", "") as HTMLInputElement;
    Object.assign(tick, { type: "checkbox", checked: on.has(r) });
    tick.onchange = () => {
      if (tick.checked) on.add(r);
      else on.delete(r);
      count();
    };
    const total = r.ksp?.total ?? r.craft.parts.length;
    const missing = r.ksp?.missing;
    label.append(
      tick,
      el("span", "", r.craft.name),
      el(
        "span",
        "mod-by",
        missing
          ? `${missing} of ${total} parts missing`
          : `${total} part${total === 1 ? "" : "s"}`,
      ),
    );
    return label;
  };
  const draw = () => {
    const of = pagesOf(found().length);
    const last = page === of - 1;
    let shelf = "";
    list.replaceChildren(
      ...shown().flatMap((r) =>
        r.shelf === shelf
          ? [row(r)]
          : [el("div", "ksp-cat", (shelf = r.shelf)), row(r)],
      ),
      ...(last && stopped === "ships"
        ? [
            el(
              "div",
              "ksp-cat",
              `Showing the first ${MOST_SHIPS} ships. For others, choose a smaller folder.`,
            ),
          ]
        : []),
    );
    turn.replaceChildren(...pager(page, of, turnTo));
    count();
  };
  const turnTo = (to: number) => {
    page = to;
    draw();
    list.scrollTop = 0;
  };
  seek.oninput = () => turnTo(0);
  acts.append(button("Cancel", close), every, add);
  draw();
  return [seek, list, turn, acts];
}
