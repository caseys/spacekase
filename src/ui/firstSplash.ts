/**
 * The title before there is a world: the worlds kept in this browser and the ways to start. It is the page's own, shown before
 * the game has loaded (title/front.ts): nothing of the game is imported here. Nothing of a world is loaded
 * until a start is pressed, so choosing another takes no loading; the press goes to main.ts as which world and which start, and
 * that opens it. The online part has a title of its own (its title.ts), made of the same parts.
 */
import { online } from "../app/online";
import { VR } from "../render/vrLog";
import { game as theGame, gameComes } from "../title/front";
import type { Shelf } from "../world/shelf";
import type { World } from "../world/store";
import { shelfRows } from "./shelfRows";
import {
  addContinue,
  enterFullscreen,
  fullscreenChoice,
  nameStart,
  titleGear,
  titleShare,
  openTitle,
  splashReady,
  startFull,
  titleLines,
  titlePanel,
  type TitleMods,
  type TitleReady,
} from "./splash";
import { el, inlineList, type Row } from "./worlds";

/** What was pressed to start: the launch pad, on from where one was, or the builder. */
export type FirstGo = "pad" | "back" | "hangar";

/**
 * Each world's lines about what was left there, as the game last had them. It words them best (where the ship was left,
 * what becomes of it), so they are used while nothing has been saved since; else they are read from what is saved.
 */
const SAID = "spacerace.said";
/** pad: it is what Launch pad goes to. later: the lines once the flight can't be gone on with any more. left: when the world was last being flown in. */
interface Lines {
  t: number;
  say: string[];
  pad?: boolean;
  later?: string[];
  left?: number;
}
type Said = Record<string, Lines | undefined>;
function allSaid(): Said {
  try {
    return JSON.parse(localStorage.getItem(SAID) ?? "{}") as Said;
  } catch {
    return {};
  }
}
export function keepSaid(
  id: string,
  { say, later, pad }: Pick<Lines, "say" | "later" | "pad">,
  flying: boolean,
) {
  if (online?.visiting()) return; // (that world isn't opened again)
  const all = allSaid();
  const t = Date.now();
  const left = flying ? t : all[id]?.left;
  try {
    localStorage.setItem(
      SAID,
      JSON.stringify({ ...all, [id]: { t, say, pad, later, left } }),
    );
  } catch {
    /* private mode */
  }
}
/** When this world was last being flown in, in this browser (0: not known). */
export const lastFlown = (id: string) => allSaid()[id]?.left ?? 0;
/** How long the page can be gone in the middle of a flight, and the flight still go on where it was, ms: loaded again, or a moment without a network. */
const GRACE = 90_000;
/** left: when the page was last in flight (Date.now()). */
export const inTime = (left = 0) => Date.now() - left < GRACE;
/**
 * What there is to go on with there: never nothing. pad: it is what Launch pad goes to. Read from the world itself where the
 * game's own lines are older than it, which takes the game: until that is there, its name.
 */
async function leftThere(
  shelf: Shelf,
  w: { id: string; name?: string },
  /** Said if the world itself isn't in this browser. */
  elsewhere: string,
): Promise<{ say: string[]; pad?: boolean }> {
  const kept = (await shelf.list().catch(() => [])).find((x) => x.id === w.id);
  if (!kept) return { say: [w.name ?? "", elsewhere] };
  const said = allSaid()[w.id];
  // (saved well after the lines were: they may be of a ship that is gone)
  if (said?.say?.length && kept.saved - said.t < 15_000)
    return {
      ...said,
      say: (!inTime(said.left) && said.later) || said.say,
    };
  const read = await theGame?.left(w.id).catch(() => null);
  return read ?? { say: [kept.name] };
}

/** A world that can be chosen there. */
export interface Choice {
  id: string;
  name?: string;
  saved?: number;
  created?: number;
}
/** The mods on a title before the game is there: "Loading…" in their pane, and then the game's own list in its place. */
function lateMods(): TitleMods {
  const root = el("div");
  root.style.display = "contents";
  const wait = el("div", "sp-loading", "Loading…");
  root.append(wait);
  let real: TitleMods | null = null;
  let tab: HTMLElement | null = null;
  let lost: (() => void) | null = null;
  void gameComes.then((g) => {
    if (!g) return void (wait.textContent = "The game didn't load");
    real = g.mods;
    root.replaceChildren(real.root);
    if (tab) real.mark(tab);
    real.chosen();
    if (root.parentElement && !root.parentElement.hidden) real.show();
    if (lost) void real.askLost(lost);
  });
  return {
    root,
    show: () => real?.show(),
    mark: (b) => (real ? real.mark(b) : ((tab = b), b)),
    chosen: () => real?.chosen(),
    askLost: async (open) => {
      if (real) return real.askLost(open);
      lost = open;
    },
  };
}
/**
 * The title before a world, as far as every title has it: offer() what there is to choose, then start().
 * press: called in the press of a start, with which one.
 */
export function firstParts(root: HTMLElement, press: (go: FirstGo) => void) {
  const loading = root.querySelector<HTMLElement>(".sp-loading")!;
  const box = root.querySelector<HTMLElement>(".sp-btns")!;
  openTitle(root);
  loading.style.display = "none"; // (its own style would show it, hidden or not)
  const pad = box.querySelector<HTMLElement>("[data-go=pad]")!;
  const builder = box.querySelector<HTMLElement>("[data-go=hangar]")!;
  const back = addContinue(box);
  const mods = lateMods();
  const panel = titlePanel(box, mods);
  titleGear(root);
  fullscreenChoice(root);
  /** It is played at another address: the page goes there. */
  let elsewhere = false;
  /** The world whose mods the game shows and counts, told as soon as it is there. */
  let forMods: string | undefined;
  void gameComes.then((g) => g?.chose(forMods));
  const chose = (id: string | undefined) => {
    forMods = id;
    theGame?.chose(id);
    mods.chosen();
  };
  for (const b of box.querySelectorAll<HTMLButtonElement>("[data-go]"))
    b.onclick = () => {
      if (startFull() && !VR && !elsewhere) enterFullscreen();
      press(b.dataset.go as FirstGo);
    };
  return {
    panel,
    /** The one way into a world that is none of this browser's. */
    offerFar(name: string, lines: string[]) {
      elsewhere = true;
      chose(undefined);
      titleLines(box, lines);
      panel.starts.classList.remove("none");
      pad.hidden = builder.hidden = true;
      back.hidden = false;
      nameStart(back, name, true);
      box.hidden = false;
    },
    /** The starts for this world, and above them what was left there. away: as elsewhere in leftThere. */
    async offer(shelf: Shelf, chosen: Choice | undefined, away = "") {
      elsewhere = false;
      const { saved, created } = chosen ?? {};
      chose(chosen?.id);
      const left = chosen
        ? await leftThere(shelf, chosen, away)
        : { say: ["Build a rocket and fly it"] };
      titleLines(box, left.say);
      // With no world yet there is one way on: the game makes one.
      panel.starts.classList.toggle("none", !chosen);
      pad.hidden = !chosen;
      builder.hidden = false;
      nameStart(back, "Continue");
      nameStart(builder, chosen ? "Builder" : "Start building");
      builder.classList.toggle("sp-alt", !!chosen);
      // Nothing to go on with in a world just made.
      back.hidden =
        !chosen ||
        !!left.pad ||
        (!!created && !!saved && saved - created <= 1000);
      pad.classList.toggle("sp-alt", !back.hidden);
      box.hidden = false;
    },
    /** The title is whole: it has the keys from now on, until it has gone. */
    start() {
      void mods.askLost(panel.showMods);
      // The game behind, as far as it is built, is not to hear the keys.
      const key = (e: KeyboardEvent) => {
        if (!root.isConnected || root.classList.contains("gone"))
          return window.removeEventListener("keydown", key, true);
        // Escape closes the settings, when they are open.
        if (
          e.code === "Escape" &&
          document.getElementById("menu")?.classList.contains("open")
        ) {
          e.preventDefault();
          theGame?.closeSettings();
        }
        e.stopImmediatePropagation();
      };
      window.addEventListener("keydown", key, true);
      box.querySelector<HTMLButtonElement>(".sp-start:not([hidden])")?.focus();
    },
  };
}
/** The world played last of those in this browser. */
export const lastPlayed = async (shelf: Shelf) =>
  (await shelf.list()).sort((a, b) => b.saved - a.saved)[0] as
    World | undefined;

/** A title screen, from the page's opening until the player is in the game. Its place in the page is #splash (index.html). */
export interface Title {
  /**
   * Before there is a world, to choose one: the page's own, with or without the game (title/front.ts starts it). worlds: those
   * kept here, the one to begin with first. pick: called in the press of a start, with the world chosen (null: none yet).
   */
  first: (
    worlds: World[],
    shelf: Shelf,
    pick: (id: string | null, go: FirstGo) => void,
  ) => Promise<void>;
  /**
   * At an address with one world only, which the game opens at once: what the page can do and show of it before the game is
   * there. press: called in the press of its start; ready() takes it (front.ts, startPressed).
   */
  far?: (press: () => void) => Promise<void>;
  /** Once the game has loaded, where there was no title before it. Returns what brings it up to date. */
  ready: (h: TitleReady) => () => void;
  /** The worlds of this browser into their list, also in a headset. again: show them anew. */
  worlds: (
    into: HTMLElement,
    rows: Row[],
    foot: Parameters<typeof inlineList>[2],
    again: () => void,
  ) => void | Promise<void>;
}
/**
 * The worlds there are and the ways to start. The one first in the list is chosen to begin with. Shown anew when the game is
 * there, which has more to say of them (their mods, what was left in them, those kept with an account).
 */
const firstSplash: Title["first"] = async (worlds, shelf, pick) => {
  const root = document.getElementById("splash");
  if (!root) return;
  let chosen: Choice | undefined = worlds[0];
  const p = firstParts(root, (go) => pick(chosen?.id ?? null, go));
  titleShare(root);
  const show = async () => {
    const [rows, foot] = await shelfRows(shelf, () => void show(), {
      id: chosen?.id,
      pick: (w) => {
        chosen = w;
        return show();
      },
    });
    // (the one chosen may be gone)
    if (!rows.some((r) => r.on)) {
      chosen = await lastPlayed(shelf);
      if (chosen) return void (await show());
    }
    await p.offer(shelf, chosen);
    inlineList(p.panel.list, rows, foot);
  };
  await show();
  p.start();
  void gameComes.then((g) => g && show());
};

/** The game's own. */
export const ownTitle: Title = {
  first: firstSplash,
  ready: splashReady,
  worlds: (into, rows, foot) => inlineList(into, rows, foot),
};
