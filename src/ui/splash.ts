import game from "../../game.json";
import { VR } from "../render/vrLog";
import { chooseVr, vrFirst } from "../render/vrPrefs";
import { STARTS, ask, el } from "./worlds";
import { shareLink } from "./share";
import {
  game as theGame,
  gameComes,
  loadingBehind,
  needGame,
  startDone,
} from "../title/front";
// The title screen, as every title has it. It is the page's own, there before the game (title/front.ts): nothing here may
// import the game. What it needs of that, it asks of theGame, which is null until the game is there.
const appleTouch =
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
/** Launched from the Home Screen: already full screen. */
export const homeScreenApp =
  matchMedia("(display-mode: fullscreen), (display-mode: standalone)")
    .matches || (navigator as { standalone?: boolean }).standalone === true;
/** Page fullscreen: not on iOS/iPadOS, where any downward drag (camera included) exits it;
 *  there the Home Screen app is the way to play full screen. */
export const fullscreenAllowed =
  !!document.fullscreenEnabled && !homeScreenApp && !appleTouch;
/**
 * iPad/iPhone Safari draws its own exit-fullscreen ✕ over the page's top-left corner while
 * fullscreen: mark the body so the HUD can make room for it (see hud.css, body.safari-fs).
 */
if (appleTouch) {
  document.addEventListener("fullscreenchange", () =>
    document.body.classList.toggle("safari-fs", !!document.fullscreenElement),
  );
}
/** Fullscreen on the whole page (needs a user gesture; silently skipped where unsupported or refused). */
export function enterFullscreen() {
  if (!fullscreenAllowed) return;
  const d = document.documentElement;
  if (!document.fullscreenElement && d.requestFullscreen)
    d.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
}
/** The title's choice to start in full screen: yes, unless turned off. */
const LS_FULL = "spacerace.startFull";
export const startFull = () => {
  try {
    return localStorage.getItem(LS_FULL) !== "off";
  } catch {
    return true;
  }
};
/** What a way to start says; none given: what it said before, and whether that is in the headset. leaves: it goes to another page, which would end VR. */
export function nameStart(b: HTMLElement, text?: string, leaves = false) {
  if (text !== undefined) b.toggleAttribute("data-leaves", leaves);
  text ??= b.dataset.text ?? b.textContent;
  b.dataset.text = text;
  b.textContent =
    VR && vrFirst() && !b.hasAttribute("data-leaves") ? `${text} in VR` : text;
}
/** Beside the menu button: that choice, or on an iPhone or iPad, how to get there. Nothing where there is no way, or already there. */
export function fullscreenChoice(root: HTMLElement) {
  const [row, how] = root.querySelectorAll<HTMLElement>(".sp-full");
  const box = row.querySelector("input")!;
  row.hidden = !fullscreenAllowed;
  box.checked = startFull();
  box.onchange = () => {
    try {
      localStorage.setItem(LS_FULL, box.checked ? "on" : "off");
    } catch {
      /* private mode */
    }
  };
  if (VR) {
    // a headset's browser: into the headset instead, and the buttons say so
    row.hidden = false;
    row.lastChild!.textContent = "Start in VR";
    const name = () => {
      for (const b of root.querySelectorAll<HTMLElement>(".sp-start[data-go]"))
        nameStart(b);
    };
    box.checked = vrFirst();
    name();
    box.onchange = () => {
      chooseVr(box.checked);
      name();
    };
  }
  how.hidden = !appleTouch || homeScreenApp;
  how.onclick = () =>
    void ask(
      "Play in full screen",
      "Tap your browser's Share button, then Add to Home Screen. " +
        game.name +
        " opens in full screen from there. Worlds may not carry over: export yours first from the ⋯ beside it, then import it there.",
      ["OK"],
    );
}
/** Small, among the links at the foot: hands a friend the game's address. link: another one, if there is one to give. */
export function titleShare(
  root: HTMLElement,
  link: () => Promise<string | null> = () => Promise.resolve(null),
) {
  const b = root.querySelector<HTMLButtonElement>(".sp-share");
  if (!b) return;
  b.hidden = false;
  b.title = "Send a friend the link";
  b.onclick = () => {
    b.disabled = true;
    void (async () => {
      const url = (await link().catch(() => null)) ?? linkOf();
      if (!(await shareLink(url))) return;
      b.textContent = "Link copied"; // (the game's own messages are behind the title)
      setTimeout(() => (b.textContent = "Share"), 3000);
    })().finally(() => (b.disabled = false));
  };
}
const linkOf = () => `https://${game.share}`;
export function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else enterFullscreen();
}

/** Above the buttons: what is there to go on with, the first line its name. Takes the place of what stood there. */
export function titleLines(box: HTMLElement, say: string[]) {
  box.parentElement!.querySelector(".sp-from")?.remove();
  const lines = say.filter(Boolean);
  if (!lines.length) return;
  const from = document.createElement("div");
  from.className = "sp-from";
  for (const text of lines) {
    const line = document.createElement(
      text === lines[0] && lines.length > 1 ? "b" : "div",
    );
    line.textContent = text;
    from.append(line);
  }
  box.before(from);
}

/** What a title has of the mods. */
export interface TitleMods {
  root: HTMLElement;
  show(): void;
  mark(b: HTMLElement): HTMLElement;
  /** Another world is chosen: its mods are shown and counted. */ chosen(): void;
  askLost(open: () => void): Promise<void>;
}
/** The panel of a title: the worlds, and the mods. */
export interface TitlePanel {
  root: HTMLElement;
  /** Where the worlds go. */ list: HTMLElement;
  /** The ways to start, and what they go on with. They stand in what they start: in the list, the row of the world that is on. */
  starts: HTMLElement;
  showMods: () => void;
}
/** Puts it where box, the ways to start, stood. */
export function titlePanel(box: HTMLElement, mods: TitleMods): TitlePanel {
  const root = el("div", "sp-panel");
  const tabs = el("div", "sp-tabs");
  const list = el("div", "sp-worlds");
  const modList = el("div", "sp-mods");
  const starts = el("div", STARTS);
  const pages = new Map<HTMLElement, HTMLElement>();
  tabs.setAttribute("role", "tablist");
  modList.dataset.page = "out";
  modList.append(mods.root);
  const show = (page: HTMLElement) => {
    for (const [p, b] of pages) {
      p.hidden = p !== page;
      b.setAttribute("aria-selected", String(p === page));
    }
    if (page === modList) mods.show();
  };
  const tab = (name: string, page: HTMLElement) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = name;
    b.setAttribute("role", "tab");
    b.onclick = () => show(page);
    pages.set(page, b);
    return b;
  };
  const modTab = tab("Mods", modList);
  modTab.dataset.page = "out";
  tabs.append(tab("Worlds", list), mods.mark(modTab));
  box.before(root);
  starts.append(box);
  list.append(starts);
  root.append(tabs, list, modList);
  show(list);
  return {
    root,
    list,
    starts,
    showMods: () => show(modList),
  };
}

/** The title is there for mods to dress, from now until it has faded. */
export function openTitle(root: HTMLElement) {
  void gameComes.then((g) => {
    if (root.isConnected && !root.classList.contains("gone")) g?.opened(root);
  });
}
/** The menu button of a title: the settings are the game's, which is loaded for them if it isn't there. */
export function titleGear(root: HTMLElement) {
  const gear = root.querySelector<HTMLButtonElement>(".sp-gear")!;
  gear.hidden = false;
  gear.onclick = () => void needGame().then((g) => g?.settings());
  return gear;
}

/** What the game gives a title once it has loaded. */
export interface TitleReady {
  /** There is nothing to choose: straight into the game. */
  skip: boolean;
  /** To the launch pad. */
  toPad: () => void;
  closeSettings: () => void;
  /** Whichever start is pressed, first and in the press itself: into the headset, if that is how they play. The builder needs no more, it is behind the title already. */
  press: () => void;
  /** No launch site yet. */
  fresh?: boolean;
  /** Set if the start was already pressed, on the title before the world (ui/firstSplash.ts). */
  picked?: "pad" | "back" | "hangar" | null;
  /** Lines above the starts, the first one the name of what is there. */
  say: string[];
  /** To where the player left off, offered first (null: a new world). */
  back: (() => void) | null;
  /** Fills the list of worlds. */
  worlds: (into: HTMLElement) => void;
  /** The list of mods, its other tab. */
  mods: TitleMods;
}
const fade = (root: HTMLElement) => {
  root.classList.add("gone");
  setTimeout(() => {
    root.remove();
    theGame?.closed();
    loadingBehind();
  }, 800);
};
function goTo(to: string, h: Pick<TitleReady, "toPad" | "back">) {
  if (to === "pad") h.toPad();
  // (Continue, pressed before it was known that the ship is on the pad: that is where it goes on)
  else if (to === "back") (h.back ?? h.toPad)();
}
/** The start was pressed on the title before the world: what it was for happens now. */
export function goPicked(
  root: HTMLElement,
  picked: "pad" | "back" | "hangar",
  h: TitleReady,
) {
  h.press();
  goTo(picked, h);
  startDone(picked);
  theGame?.began(picked);
  fade(root);
}
/** Puts Continue before the other starts: from then on it is the main one. */
export function addContinue(box: HTMLElement) {
  const b = document.createElement("button");
  b.className = "sp-start";
  b.dataset.go = "back";
  b.textContent = "Continue";
  box.prepend(b);
  return b;
}
/**
 * The starts there are begin the game, by a press or the keys: it goes full screen and the title fades. Enter picks the focused one.
 * began: the player has.
 */
export function wireStarts(
  root: HTMLElement,
  h: Omit<TitleReady, "worlds">,
  began = () => {},
) {
  const btns = [
    ...root.querySelectorAll<HTMLButtonElement>(".sp-start[data-go]"),
  ];
  btns[0].focus();
  let dest = btns[0].dataset.go!;
  const go = () => {
    h.press();
    goTo(dest, h);
    theGame?.unlock(); // the Start click / Enter / Space is the user gesture that lets audio play
    began();
    theGame?.began(dest as "pad" | "hangar" | "back");
    if (startFull() && !VR) enterFullscreen();
    window.removeEventListener("keydown", key, true);
    fade(root);
  };
  titleGear(root);
  fullscreenChoice(root);
  const settingsOpen = () =>
    !!document.getElementById("menu")?.classList.contains("open");
  const key = (e: KeyboardEvent) => {
    // Settings open over the title: Escape closes it; other keys go to the menu itself.
    if (settingsOpen()) {
      if (e.code === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        h.closeSettings();
      }
      return;
    }
    if (
      e.target instanceof HTMLInputElement &&
      e.target.type !== "checkbox" &&
      e.code !== "Tab"
    ) {
      e.stopImmediatePropagation();
      return;
    } // typing a mod's address
    if (e.code === "Enter" || e.code === "Space") {
      e.stopImmediatePropagation();
      const at = document.activeElement;
      if (at && root.contains(at) && !at.classList.contains("sp-start")) return;
      /* the browser presses it */ e.preventDefault();
      dest =
        (document.activeElement as HTMLElement)?.dataset?.go ??
        btns[0].dataset.go!;
      go();
    } else if (e.code.startsWith("Arrow") || e.code === "Tab") {
      e.preventDefault();
      e.stopImmediatePropagation();
      const all = [
        ...root.querySelectorAll<HTMLElement>(
          "#splash > button:not(.sp-full), .sp-main :is(button:enabled, a, input), .sp-full, .sp-full input",
        ),
      ]
        .filter((b) => b.tabIndex >= 0)
        .filter((b) => b.offsetParent);
      const i = all.indexOf(document.activeElement as HTMLElement);
      const back =
        e.code === "ArrowLeft" ||
        e.code === "ArrowUp" ||
        (e.code === "Tab" && e.shiftKey);
      all[back ? (i <= 0 ? all.length : i) - 1 : (i + 1) % all.length].focus();
    } else e.stopImmediatePropagation(); // the game behind doesn't react while the title is up
  };
  for (const b of btns) {
    b.onclick = () => {
      dest = b.dataset.go ?? "pad";
      go();
    };
  }
  window.addEventListener("keydown", key, true);
}

/**
 * The title once the game has loaded: Continue if there is something to go on with, "Launch pad" (fly the current craft) and
 * "Builder", in the row of the open world. Returns what shows the worlds anew.
 */
export function splashReady(h: TitleReady): () => void {
  const root = document.getElementById("splash");
  if (!root) return () => {};
  if (h.skip) {
    root.remove();
    startDone("hangar"); // (were its loading screen up, there would be nothing left to take it down)
    return () => {};
  }
  if (h.picked) {
    goPicked(root, h.picked, h);
    return () => {};
  }
  openTitle(root);
  // Loaded: the "Loading…" line gives way to the buttons.
  root.querySelector(".sp-loading")?.remove();
  const box = root.querySelector<HTMLElement>(".sp-btns")!;
  box.hidden = false;
  if (h.back) {
    addContinue(box);
    box.querySelector("[data-go=pad]")!.classList.add("sp-alt");
  }
  titleLines(box, h.say);
  const { list, showMods } = titlePanel(box, h.mods);
  h.worlds(list);
  titleShare(root);
  wireStarts(root, h);
  void h.mods.askLost(showMods);
  return () => h.worlds(list);
}
