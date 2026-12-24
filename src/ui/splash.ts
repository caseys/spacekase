import game from "../../game.json";
import { audio } from "../audio/engine";
import { titleScreen } from "../plugins/title";
import { uiHooks } from "../plugins/ui";
import { VR, chooseVr, vrFirst } from "../render/vr";
import { ask } from "./worlds";
import { shareLink } from "./share";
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
/** Beside the gear: that choice, or on an iPhone or iPad, how to get there. Nothing where there is no way, or already there. */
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
      for (const [go, text] of [
        ["back", "Continue"],
        ["pad", "Launch pad"],
        ["hangar", "Builder"],
      ]) {
        const b = root.querySelector(`.sp-start[data-go=${go}]`);
        const t = (b as HTMLElement | null)?.dataset.text ?? text;
        if (b) b.textContent = box.checked ? `${t} in VR` : t;
      }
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
  show(inFlight: boolean): void;
  mark(b: HTMLElement): HTMLElement;
  askLost(open: () => void): Promise<void>;
}
/** Under the buttons: the worlds, and on their other tab the mods. */
export function titleLists(box: HTMLElement, mods: TitleMods) {
  const list = document.createElement("div");
  list.className = "sp-worlds";
  const tabs = document.createElement("div");
  const modList = document.createElement("div");
  tabs.className = "sp-tabs";
  tabs.setAttribute("role", "tablist");
  modList.className = "sp-mods";
  modList.hidden = true;
  modList.append(mods.root);
  tabs.dataset.page = modList.dataset.page = "out";
  const tab = (name: string, page: HTMLElement) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = name;
    b.setAttribute("role", "tab");
    b.setAttribute("aria-selected", String(!page.hidden));
    b.onclick = () => {
      list.hidden = page !== list;
      modList.hidden = page !== modList;
      for (const o of tabs.children)
        o.setAttribute("aria-selected", String(o === b));
      if (page === modList) mods.show(false);
    };
    return b;
  };
  const modTab = tab("Mods", modList);
  tabs.append(tab("Worlds", list), mods.mark(modTab));
  box.after(tabs, list, modList);
  return { list, modTab };
}

/** The title is there for mods to dress, from now until it has faded. */
export function openTitle(root: HTMLElement) {
  titleScreen.open(root);
  uiHooks.emit("title", {});
}

/** What the game gives a title once it has loaded. */
export interface TitleReady {
  /** There is nothing to choose: straight into the game. */
  skip: boolean;
  /** To the launch pad. */
  toPad: () => void;
  openSettings: () => void;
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
    titleScreen.close();
  }, 800);
};
/** The start was pressed on the title before the world: what it was for happens now. */
export function goPicked(
  root: HTMLElement,
  picked: "pad" | "back" | "hangar",
  h: TitleReady,
) {
  h.press();
  if (picked === "pad") h.toPad();
  else if (picked === "back") h.back?.();
  uiHooks.emit("begin", { to: picked });
  fade(root);
}
/** Puts Continue before the other starts. */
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
    if (dest === "pad") h.toPad();
    else if (dest === "back") h.back!();
    audio.unlock(); // the Start click / Enter / Space is the user gesture that lets audio play
    began();
    uiHooks.emit("begin", { to: dest as "pad" | "hangar" | "back" });
    if (startFull() && !VR) enterFullscreen();
    window.removeEventListener("keydown", key, true);
    fade(root);
  };
  const gear = root.querySelector<HTMLButtonElement>(".sp-gear")!;
  gear.hidden = false;
  fullscreenChoice(root);
  gear.onclick = () => h.openSettings();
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
 * "Builder", and under them the worlds and mods. Returns what shows the worlds anew.
 */
export function splashReady(h: TitleReady): () => void {
  const root = document.getElementById("splash");
  if (!root) return () => {};
  if (h.skip) {
    root.remove();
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
  const { list, modTab } = titleLists(box, h.mods);
  h.worlds(list);
  titleShare(root);
  wireStarts(root, h);
  void h.mods.askLost(() => modTab.click());
  return () => h.worlds(list);
}
