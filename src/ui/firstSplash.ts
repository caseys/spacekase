import type * as THREE from "three/webgpu";
import { online } from "../app/online";
import { builderLines, inTime, leftLines } from "../app/leaving";
import { placeOf } from "../app/screens";
import { audio } from "../audio/engine";
import { BODIES } from "../sim/bodies";
import { VR, type VrView } from "../render/vr";
import type { BrowserStore, World } from "../world/store";
import { resumeWorldFromSave } from "./saveWorld";
import { modsScreen } from "./mods";
import { mayOpen, shelfRows } from "./shelfRows";
import {
  addContinue,
  enterFullscreen,
  fullscreenChoice,
  nameStart,
  titleShare,
  openTitle,
  splashReady,
  startFull,
  titleLines,
  titlePanel,
  type TitleMods,
  type TitleReady,
} from "./splash";
import { inlineList, type Row } from "./worlds";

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
/** What there is to go on with there: never nothing. pad: it is what Launch pad goes to. */
async function leftThere(
  shelf: BrowserStore,
  w: { id: string; name?: string },
  /** Said if the world itself isn't in this browser. */
  elsewhere: string,
): Promise<{ say: string[]; pad?: boolean }> {
  const c = await shelf.load(w.id).catch(() => null);
  if (!c) return { say: [w.name ?? "", elsewhere] };
  const said = allSaid()[w.id];
  // (saved well after the lines were: they may be of a ship that is gone)
  if (said?.say?.length && c.world.saved - said.t < 15_000)
    return {
      ...said,
      say: (!inTime(said.left) && said.later) || said.say,
    };
  const { fallen, active, name } = c.world;
  if (fallen?.safe)
    return {
      say: [fallen.name, `Lost. Continue puts it back: ${fallen.safe.label}`],
    };
  const v =
    c.vessels.find((x) => x.id === active) ?? c.vessels.find((x) => !x.flown);
  if (!v) return { say: builderLines(name, c.vessels.length) };
  const at = BODIES[v.state.body]?.name ?? "a world of a mod that is off";
  const where = !v.flown
    ? "On the pad"
    : v.state.pf
      ? `On ${at}`
      : `In flight at ${at}`;
  return { say: leftLines(v, null, where, false), pad: !v.flown };
}

/** What the title asks of the game, which has these before there is a world. */
export interface TitleAsks {
  settings(): void;
  close(): void;
  mods: TitleMods;
}

/** A world that can be chosen there. */
export interface Choice {
  id: string;
  name?: string;
  saved?: number;
  created?: number;
}
/** The title before a world, as far as every title has it: show() what there is to choose, then wait for a start(). */
export function firstParts(root: HTMLElement, asks: TitleAsks) {
  const loading = root.querySelector<HTMLElement>(".sp-loading")!;
  const box = root.querySelector<HTMLElement>(".sp-btns")!;
  openTitle(root);
  loading.style.display = "none"; // (its own style would show it, hidden or not)
  box.hidden = false;
  const pad = box.querySelector<HTMLElement>("[data-go=pad]")!;
  const builder = box.querySelector<HTMLElement>("[data-go=hangar]")!;
  const back = addContinue(box);
  const panel = titlePanel(box, asks.mods);
  const gear = root.querySelector<HTMLButtonElement>(".sp-gear")!;
  gear.hidden = false;
  gear.onclick = () => asks.settings();
  fullscreenChoice(root);
  /** It is played at another address: the page goes there. */
  let elsewhere = false;
  return {
    panel,
    /** The one way into a world that is none of this browser's. */
    offerFar(shelf: BrowserStore, name: string, lines: string[]) {
      elsewhere = true;
      modsScreen.title = { shelf, id: undefined };
      titleLines(box, lines);
      panel.starts.classList.remove("none");
      pad.hidden = builder.hidden = true;
      back.hidden = false;
      nameStart(back, name, true);
    },
    /** The starts for this world, and above them what was left there. away: as elsewhere in leftThere. */
    async offer(shelf: BrowserStore, chosen: Choice | undefined, away = "") {
      elsewhere = false;
      const { saved, created } = chosen ?? {};
      modsScreen.title = { shelf, id: chosen?.id };
      asks.mods.chosen();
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
    },
    /** Until a start is pressed. press: called in the press itself, for what a browser allows only then. */
    async start(press: (go: FirstGo) => void) {
      void asks.mods.askLost(panel.showMods);
      // The game behind, as far as it is built, is not to hear the keys.
      const key = (e: KeyboardEvent) => {
        // Escape closes the settings, when they are open.
        if (
          e.code === "Escape" &&
          document.getElementById("menu")?.classList.contains("open")
        ) {
          e.preventDefault();
          asks.close();
        }
        e.stopImmediatePropagation();
      };
      window.addEventListener("keydown", key, true);
      await new Promise<void>((pressed) => {
        for (const b of box.querySelectorAll<HTMLButtonElement>("[data-go]"))
          b.onclick = () => {
            const to = b.dataset.go as FirstGo;
            audio.unlock();
            if (startFull() && !VR && !elsewhere) enterFullscreen();
            press(to);
            pressed();
          };
        box
          .querySelector<HTMLButtonElement>(".sp-start:not([hidden])")
          ?.focus();
      });
      window.removeEventListener("keydown", key, true);
      titleLines(box, []);
      loading.style.display = "";
      for (const x of [panel.root, gear]) x.style.display = "none";
    },
  };
}
/** The world played last of those in this browser. */
export const lastPlayed = async (shelf: BrowserStore) =>
  (await shelf.list()).sort((a, b) => b.saved - a.saved)[0] as
    World | undefined;

/** A title before there is a world: which was chosen when a start was pressed (null: the page has no title to do it on). */
type FirstTitle = (
  /** The worlds there are, the one played last first. */
  worlds: World[],
  shelf: BrowserStore,
  asks: TitleAsks,
  press: (go: FirstGo) => void,
) => Promise<string | null>;
/**
 * The worlds there are and the ways to start. Nothing of a world is loaded until one of them is pressed, so choosing another
 * takes no loading again. The one first in the list is chosen to begin with.
 */
const firstSplash: FirstTitle = async (worlds, shelf, asks, press) => {
  const root = document.getElementById("splash");
  if (!root) return null;
  const p = firstParts(root, asks);
  titleShare(root);
  let chosen: Choice | undefined = worlds[0];
  const show = async () => {
    const [rows, foot] = await shelfRows(shelf, () => void show(), {
      id: chosen?.id,
      pick: async (w) => {
        if (await mayOpen(w, shelf)) chosen = w;
        await show();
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
  await p.start(press);
  return chosen?.id ?? null;
};

let looping = false;
let headset: { vr: VrView; renderer: THREE.WebGPURenderer } | null = null;
/** Some headsets carry VR over from one page to the next, as when another world is opened: the title is a board in there then, whose buttons are the page's own. */
export function wireTitleVr(vr: VrView | null, renderer: THREE.WebGPURenderer) {
  if (!vr) return;
  headset = { vr, renderer };
  navigator.xr?.addEventListener("sessiongranted" as "devicechange", () => {
    const root = document.getElementById("splash");
    if (!root) return;
    const box = root.querySelector<HTMLElement>(".sp-btns")!;
    vr.pages.show(
      root.querySelector(".sp-main")!,
      () =>
        root.isConnected &&
        !root.classList.contains("gone") &&
        box.style.display !== "none",
    );
    void vr.enter();
    waitIn(vr, renderer);
  });
}
/** Into the headset before the game draws, if the player starts in there. Only in a press. */
export function goVr() {
  if (!headset?.vr.wanted) return;
  headset.vr.go();
  waitIn(headset.vr, headset.renderer);
}
/** What is seen in there until the game draws. */
function waitIn(vr: VrView, renderer: THREE.WebGPURenderer) {
  if (looping || each) return;
  each = () => {
    if (vr.on) vr.render(null);
  };
  void renderer.setAnimationLoop(() => each!());
}
/** What is done each frame, once a headset was gone into before the game had its own loop. */
let each: (() => void) | null = null;
/**
 * The game's frame loop from now on. In a headset already it takes the loading view's place inside the loop that is
 * there: setting another on the renderer would take three.js's own out, which works out the eyes.
 */
export function startLoop(renderer: THREE.WebGPURenderer, loop: () => void) {
  looping = true;
  if (each) each = loop;
  else void renderer.setAnimationLoop(loop);
}

/**
 * The title before the world, where there is one to choose on: gives the list again, with the world chosen there first,
 * and what was pressed to start (null: no such title).
 */
export async function titleFirst<W extends { id: string; name: string }>(
  /** The worlds are kept (not so for a shortcut address, or a browser that won't). */
  lasting: boolean,
  order: W[],
  shelf: BrowserStore | null,
  asks: TitleAsks,
  title: FirstTitle = firstSplash,
): Promise<[W[], FirstGo | null]> {
  if (!lasting || !shelf || (!VR && placeOf(location.hash)?.screen))
    return [order, null];
  // A world from a KSP save, begun before the page loaded again with its mods: there to be chosen.
  await resumeWorldFromSave().catch((e: unknown) =>
    console.error("No world made of the save", e),
  );
  let go: FirstGo | null = null;
  const id = await title(order as unknown as World[], shelf, asks, (to) => {
    go = to;
    // A headset is to be asked for in the press: the loading view is shown there till the game is put together.
    goVr();
  });
  // (made or imported there, it isn't among those given)
  const chosen = (await shelf.list()).find((w) => w.id === id);
  const rest = order.filter((w) => w.id !== id);
  const first = order.find((w) => w.id === id) ?? (chosen as W | undefined);
  return [first ? [first, ...rest] : rest, go];
}

/** A title screen, from the page's opening until the player is in the game. Its place in the page is #splash (index.html). */
export interface Title {
  /** Before there is a world, to choose one. */
  first: <W extends { id: string; name: string }>(
    lasting: boolean,
    order: W[],
    shelf: BrowserStore | null,
    asks: TitleAsks,
  ) => Promise<[W[], FirstGo | null]>;
  /** Once the game has loaded. Returns what brings it up to date. */
  ready: (h: TitleReady) => () => void;
  /** The worlds of this browser into their list, also in a headset. again: show them anew. */
  worlds: (
    into: HTMLElement,
    rows: Row[],
    foot: Parameters<typeof inlineList>[2],
    again: () => void,
  ) => void | Promise<void>;
}
/** The game's own. */
export const ownTitle: Title = {
  first: titleFirst,
  ready: splashReady,
  worlds: (into, rows, foot) => inlineList(into, rows, foot),
};
