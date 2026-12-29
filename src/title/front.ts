/**
 * front.ts: what stands between the title and the game. The title (ui/firstSplash.ts, ui/splash.ts, and the online
 * part's title.ts) is the page's own: boot.ts starts it here before the game itself (src/main.ts: the renderer, the
 * models, the sim) has loaded, and it works whether or not the game ever comes.
 *
 * Here are: the start of the title; what was pressed on it, as a small piece of data that main.ts takes when it is
 * there (nextStart); what the title has of the game once that is there (TitleGame, handed in by main.ts); the loading
 * screen, which is the flight's own and stands from the press on; and a game that fails, said in plain words.
 *
 * Nothing this imports, nor the title, may reach three.js, the renderer, the sim or main.ts (vite.config.ts stops a
 * build where it does). The game imports from here, never the other way round.
 */
import { applied } from "../app/applying";
import { sendReport } from "../app/deviceReport";
import { first } from "../app/first";
import { LS_WORLD } from "../app/online";
import { placeOf } from "../app/screens";
import { VR, vrStep } from "../render/vrLog";
import {
  MULTIPASS,
  VR_SAFE,
  vrFirst,
  vrPrefs,
  wantsWarp,
} from "../render/vrPrefs";
import type { Title, FirstGo } from "../ui/firstSplash";
import type { TitleMods } from "../ui/splash";
import { Shelf } from "../world/shelf";
import type { Contents, World } from "../world/store";

// ---- The game, as the title has it ----
/** What the title needs the game for. main.ts hands it in once (titleGame), when it has got as far as the title. */
export interface TitleGame {
  /** In a press: sound may play from now on. */
  unlock(): void;
  /** In the press of a start: into the headset, if that is how they play. */
  toVr(): void;
  /** The title is up, for mods to dress. closed: it has faded. began: a start was pressed. */
  opened(root: HTMLElement): void;
  closed(): void;
  began(to: FirstGo): void;
  /** A line of the game's own messages. */
  say(text: string): void;
  settings(): void;
  closeSettings(): void;
  mods: TitleMods;
  /** The world chosen on the title before one is open: its mods are the ones shown and counted. */
  chose(id: string | undefined): void;
  /** What there is to go on with in a world kept here, read from it (null: it isn't here). */
  left(id: string): Promise<{ say: string[]; pad?: boolean } | null>;
  /** How many mods are on in a world, and how many of those aren't here, in words. */
  modCount(set: Record<string, boolean> | undefined): {
    on: string;
    gone: string;
  };
  /** The mods of the world that is open, and since when it is. */
  modSet(): Record<string, boolean>;
  openNow(): string;
  /** All of a world kept here (null: it isn't). */
  load(id: string): Promise<Contents | null>;
  /** A new world, kept. */
  makeWorld(n: { name: string; level: World["level"] }): Promise<World>;
  /** Written out as a file. c: as it is now, if it is the one open. */
  exportWorld(id: string, name: string, c?: Contents): Promise<void>;
  /** A world of ours, or a KSP save, brought in as a world. */
  importWorld(f: File): Promise<void>;
}
/** null until it is there. */
export let game: TitleGame | null = null;
let came: (g: TitleGame | null) => void;
/** It is there; null: it failed, and won't be. */
export const gameComes = new Promise<TitleGame | null>((ok) => (came = ok));
export function titleGame(g: TitleGame) {
  game = g;
  came(g);
}
/**
 * For what can't be done without the game: it, as soon as it is there. Meanwhile the loading screen says so, with the
 * way back (null: they went back, or it failed).
 */
export async function needGame(): Promise<TitleGame | null> {
  if (game) return game;
  if (failed) return (void sayFailed(true), null);
  putUp(true);
  const back = new Promise<null>((ok) =>
    say("Loading", "", [["Back", () => ok(null)]]),
  );
  const g = await Promise.race([gameComes, back]);
  if (g || !failed) putUp(false);
  return g;
}

// ---- The loading screen: the flight's own (main.ts takes this very element), up from the press on ----
let screen: HTMLDivElement | null = null;
/** Put up here, and not yet taken by the game. */
let mine = false;
let grace = 0;
/** Black, with its words in the middle and a mark that moves (splash.css); what can be pressed on it stands under them. */
export function loadScreen(): HTMLDivElement {
  if (screen) return screen;
  screen = document.createElement("div");
  Object.assign(screen.style, {
    position: "fixed",
    inset: "0",
    zIndex: "90",
    display: "grid",
    placeItems: "center",
    background: "#000",
    color: "#8a9bb5",
    font: "600 13px/1 ui-monospace, Menlo, monospace",
    letterSpacing: "0.25em",
    textTransform: "uppercase",
    visibility: "hidden",
    opacity: "0",
  });
  const mark = document.createElement("i");
  mark.className = "loading-mark";
  screen.append(document.createElement("span"), mark);
  say("Loading world");
  document.body.appendChild(screen);
  return screen;
}
/** Its words, and under them why and what to press, if anything. still: nothing is loading. */
function say(
  text: string,
  why = "",
  ways: [label: string, act: () => void][] = [],
  still = false,
) {
  const s = loadScreen();
  const [line, mark] = s.children as unknown as HTMLElement[];
  line.textContent = text;
  mark.hidden = still;
  while (mark.nextSibling) mark.nextSibling.remove();
  if (!why && !ways.length) return;
  const under = document.createElement("div");
  Object.assign(under.style, {
    position: "absolute",
    left: "0",
    right: "0",
    top: "calc(50% + 48px)",
    display: "grid",
    justifyItems: "center",
    gap: "22px",
    padding: "0 24px",
    textAlign: "center",
  });
  if (why) {
    const small = document.createElement("small");
    Object.assign(small.style, {
      font: "400 12px/1.5 ui-monospace, Menlo, monospace",
      letterSpacing: "0",
      textTransform: "none",
      maxWidth: "60ch",
      overflowWrap: "anywhere",
    });
    small.textContent = why;
    under.append(small);
  }
  const row = document.createElement("div");
  Object.assign(row.style, { display: "flex", gap: "14px" });
  for (const [label, act] of ways) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    Object.assign(b.style, {
      font: "inherit",
      letterSpacing: "inherit",
      textTransform: "inherit",
      color: "inherit",
      background: "none",
      border: "1px solid currentColor",
      borderRadius: "6px",
      padding: "12px 18px",
      cursor: "pointer",
    });
    b.onclick = act;
    row.append(b);
  }
  if (ways.length) under.append(row);
  s.append(under);
  row.querySelector("button")?.focus();
}
function putUp(on: boolean) {
  const s = loadScreen();
  mine = on;
  clearTimeout(grace);
  s.style.transition = "none";
  s.style.opacity = on ? "1" : "0";
  s.style.pointerEvents = on ? "" : "none";
  s.style.visibility = on ? "visible" : "hidden";
  s.style.zIndex = on ? "101" : "90"; // (over the title, which is at 100, while it is this file's)
  if (!on) say("Loading world");
}
/** Under its words as they are: why, and what to press. "" and none: nothing under them (app/inOut.ts clears it as the game hides the screen). */
export function sayUnder(why: string, ways: [string, () => void][] = []) {
  const s = loadScreen();
  const [line, mark] = s.children as unknown as HTMLElement[];
  say(line.textContent ?? "", why, ways, mark.hidden === true);
}
/** It is up for a press on the title that the game hasn't taken yet: not the game's to take down. */
export const loadingHeld = () => mine;
/** The game shows it itself from now on (app/inOut.ts): as it always did. */
export function loadingTaken() {
  if (!mine) return;
  mine = false;
  clearTimeout(grace);
  say("Loading world");
}
/** In the middle of a flight (app/worldReady.ts): what is waited for, and how much of it is there, 0 to 1. null: no more. */
export function sayShaders(share: number | null) {
  const s = loadScreen();
  let bar = s.querySelector<HTMLElement>(".loading-bar");
  if (share === null) return say("Loading world");
  if (!bar) {
    say("Loading shaders");
    bar = document.createElement("b");
    bar.className = "loading-bar";
    Object.assign(bar.style, {
      position: "absolute",
      left: "calc(50% - 130px)",
      top: "calc(50% + 48px)",
      width: "260px",
      height: "4px",
      borderRadius: "2px",
    });
    s.append(bar);
  }
  const at = `${Math.round(100 * share)}%`;
  bar.style.background = `linear-gradient(90deg, #ffc56b ${at}, #27507e ${at})`;
}
/** The title is gone: the screen is under everything else again. */
export function loadingBehind() {
  if (screen) screen.style.zIndex = "90";
}

// ---- A start, pressed on the title ----
/** early: pressed before the game was there, so what a browser allows only in a press (sound, a headset) is still to do. */
export interface Start {
  id: string | null;
  go: FirstGo;
  early: boolean;
}
/** Pressed, and not taken yet. */
let pressed: Start | null = null;
let wanted: ((s: Start) => void) | null = null;
/** A start was pressed on this page, or came with it from the one before: a reload nobody asked for would lose it. */
let begun = false;
export const startBegun = () => begun;
export const noteStart = () => void (begun = true);
const wordsFor = (go: FirstGo) =>
  go === "hangar" ? "Loading" : "Loading world";
/** In the press itself. The loading screen stands from now until they play, or are back at the title. */
export function pressStart(id: string | null, go: FirstGo) {
  if (mine) return;
  if (failed) return sayFailed(true);
  noteStart();
  game?.unlock();
  game?.toVr();
  if (!game) holdVr();
  const s = { id, go, early: !game };
  putUp(true);
  if (wanted) {
    say(wordsFor(go));
    const take = wanted;
    wanted = null;
    return take(s);
  }
  pressed = s;
  say(wordsFor(go), "", [
    [
      "Back",
      () => {
        pressed = null;
        dropVr();
        putUp(false);
      },
    ],
  ]);
}
/** The next start pressed on the title, for main.ts, which opens that world. From then on there is no way back but its own. */
export function nextStart(): Promise<Start> {
  const s = pressed;
  pressed = null;
  if (!s) return new Promise((ok) => (wanted = ok));
  say(wordsFor(s.go));
  return Promise.resolve(s);
}
/** There is nobody to take a start from this title (main.ts found no world to choose on): one pressed already is dropped, with its screen. */
export function dropStart() {
  if (far) return; // (the title of the shared world's address: its own ready() takes the start, startPressed)
  if (pressed) putUp(false);
  pressed = null;
  dropVr();
}
/** The start pressed before the game was there, where there is no world to choose and the game didn't wait for one: taken now (null: none was). */
export function startPressed(): Start | null {
  const s = pressed;
  pressed = null;
  if (s) say(wordsFor(s.go));
  return s;
}
/** It isn't done after all (the world wasn't to be opened): the title is there again. */
export function titleBack() {
  dropVr();
  putUp(false);
}
/** One more press, where a browser wants one that the game can use: label says what for. */
function onePress(label: string, inPress: () => void): Promise<void> {
  const words = loadScreen().firstElementChild!.textContent ?? "";
  return new Promise((ok) =>
    say(
      "Ready",
      "",
      [
        [
          label,
          () => {
            inPress();
            say(words);
            ok();
          },
        ],
      ],
      true,
    ),
  );
}
// ---- A headset, asked for in a press before the game was there ----
/**
 * A browser lets a page into a headset only in a press, so a start pressed before the game came asks for the session then,
 * and the game takes it (render/vr.ts, takeVr) once it can draw: one press is enough. What is asked for has to be what the
 * game asks for (vr.ts, enter): a session that isn't is ended there, and asked for anew.
 */
let held: {
  ask: string;
  s: Promise<XRSession | null>;
  /** The browser carried it over from the page before (holdGranted), with no press. */
  granted: boolean;
} | null = null;
/** What the game will ask a session for, as it is known before the game is there. */
function vrAsk(): XRSessionInit {
  const gpu =
    vrPrefs.drawing === "webgpu" &&
    !VR_SAFE &&
    "XRGPUBinding" in window &&
    "gpu" in navigator;
  return {
    optionalFeatures: [
      "local-floor",
      "hand-tracking",
      ...(MULTIPASS || gpu ? [] : ["layers"]),
      // (only with both eyes drawn at once, as vrWarp.ts asks: without, the browser refuses the session its picture)
      ...(wantsWarp() && !gpu && !MULTIPASS ? ["space-warp"] : []),
    ],
    ...(gpu ? { requiredFeatures: ["webgpu"] } : {}),
  };
}
/** In the press; granted: where the browser lets it be asked for without one (holdGranted). */
function holdVr(granted = false) {
  if (held || !VR || !navigator.xr || (!granted && !vrFirst())) return;
  const ask = vrAsk();
  const s = navigator.xr.requestSession("immersive-vr", ask).then(
    (x) => {
      if (granted) vrStep("session carried over", "", true);
      x.addEventListener("end", () => {
        if (held?.s === s) held = null;
      });
      return x;
    },
    (e: unknown) => {
      console.error(
        granted ? "No headset carried over" : "No headset in the press",
        e,
      );
      if (granted) vrStep("session not carried over", String(e), true);
      if (held?.s === s) held = null;
      return null;
    },
  );
  held = { ask: JSON.stringify(ask), s, granted };
}
/** What goes into the headset with a session carried over, once the game can draw (app/applying.ts, app/vrTitle.ts). */
const takers: (() => void)[] = [];
/**
 * Some headsets carry VR over from one page of the game to the next (loaded again for a new version or for settings, or
 * for another world): the browser says so early, once, and the session may then be asked for without a press. Asked for
 * at once, as a session that waits is ended, it is held as one asked for in a press, and taken the same way. The one
 * listener for it: boot.ts calls this before anything else.
 */
export function holdGranted() {
  navigator.xr?.addEventListener("sessiongranted" as "devicechange", () => {
    holdVr(true);
    if (held?.granted) for (const take of takers) take();
  });
}
/**
 * take: into the headset with the session carried over, at once if it is held already, else when it comes. It has to take
 * it (vr.ts, enter) before it returns: what is held and not taken may be dropped soon after (dropStart).
 */
export function whenGranted(take: () => void) {
  takers.push(take);
  if (held?.granted) take();
}
/** Nothing will take it (or the game won't go into a headset): out of it, back to the page. */
export function dropVr() {
  const h = held;
  held = null;
  void h?.s.then((x) => x?.end().catch(() => {}));
}
/** For the game's way in (vr.ts): the session asked for in the press, if it is still there and as the game would ask for it. */
export async function takeVr(ask: XRSessionInit): Promise<XRSession | null> {
  const h = held;
  held = null;
  const s = await h?.s;
  if (!s) return null;
  if (h!.ask === JSON.stringify(ask)) return s;
  void s.end().catch(() => {});
  return null;
}
/** Into the headset where a start was pressed before the game came: at once with the session that press asked for, else one more press. */
export async function intoVr(inPress: () => void): Promise<void> {
  if (held && (await held.s)) return inPress();
  return onePress("Enter VR", inPress);
}
/** A session asked for in a press waits for the game. */
export const vrHeld = () => !!held;

/**
 * The start is being done by the game (ui/splash.ts, goPicked). To the builder there is nothing more to load. A flight
 * puts the screen up itself in a moment, and it stays; where the start led to something else (a ship to choose, a site
 * to found), it goes.
 */
export function startDone(to: string) {
  if (!mine) return;
  // (main.ts says so too, where the launch pad has only a ship to choose first)
  if (to === "hangar") return putUp(false);
  clearTimeout(grace);
  grace = window.setTimeout(() => mine && putUp(false), 2500);
}

// ---- The game doesn't come ----
let failed = "";
const again = () => location.reload();
/** It didn't load, or threw as it started. The title stays as it is and says so; so does the loading screen, if that is up. */
export function gameFailed(e: unknown) {
  console.error("The game didn't start", e);
  document.documentElement.classList.remove("applying"); // (what says that settings are taken up would hide this)
  failed =
    (e instanceof Error ? e.message || e.name : String(e)) || "No reason given";
  came(null);
  dropVr();
  void sendReport({
    kind: VR ? "headset" : "screen",
    chip: "",
    screen: `${innerWidth}x${innerHeight}`,
    rate: 0,
    suits: "",
    chose: "",
    found: [["The game didn't start", failed]],
  });
  const root = document.getElementById("splash");
  const there = !!root && !root.classList.contains("gone");
  if (mine || !there) return sayFailed(there);
  // On the title, where its "Loading…" stands; above the worlds, if those are up.
  const line = root.querySelector<HTMLElement>(".sp-loading");
  if (!line) return;
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = "Try again";
  Object.assign(b.style, {
    font: "inherit",
    letterSpacing: "inherit",
    textTransform: "inherit",
    color: "#fff",
    background: "none",
    border: "0",
    textDecoration: "underline",
    cursor: "pointer",
    marginLeft: "1em",
  });
  b.onclick = again;
  line.replaceChildren("The game didn't load", b);
  line.title = failed;
  line.style.display = "";
  line.style.gridAutoFlow = "column";
}
/** back: there is a title to go back to. */
function sayFailed(back: boolean) {
  dropVr();
  putUp(true);
  pressed = null;
  say(
    "The game didn't load",
    failed,
    [
      ["Try again", again],
      ...(back ? [["Back", () => putUp(false)] as [string, () => void]] : []),
    ],
    true,
  );
}

// ---- The start of the title ----
let up = false;
/** The title of an address that has one world only, the shared one (Title.far): shown here, while the game loads that world. */
let far = false;
/**
 * Is the title what this page shows first, with nobody asked anything? Not where the game goes straight on: a
 * shortcut, a screen of its own in the address, flight school, a page loaded again for the mods of a world that was
 * started. There the page says "Loading…" until the game is there.
 */
function fits() {
  const q = new URLSearchParams(location.search);
  if (q.has("start") || q.has("school")) return false;
  // (In a headset's browser the title comes first, unless it was loaded again for its settings.)
  if ((!VR || applied) && placeOf(location.hash)?.screen) return false;
  try {
    if (sessionStorage.getItem("spacerace.pressed")) return false; // (app/worldMods.ts)
  } catch {
    /* private mode: nothing was kept */
  }
  return first?.frontTitle() ?? true;
}
/**
 * Shows it, if this is a page that begins with it. late: main.ts asks, which knows that it is. False: there is none;
 * it never throws, and without it the page waits for the game.
 */
export async function startTitle(title: Title, late = false): Promise<boolean> {
  if (up) return true;
  try {
    if (!document.getElementById("splash")) return false;
    if (!late && title.far && first?.farTitle()) {
      far = true;
      // (not waited for: it asks who is logged in, and the game is not to start any later for that)
      void title
        .far(() => pressStart(null, "pad"))
        .catch((e: unknown) => console.error("No title before the game", e));
      return false;
    }
    if (!late && !fits()) return false;
    const shelf = await Shelf.open();
    const worlds = (await shelf.list()).sort((a, b) => b.saved - a.saved);
    let want: string | null = null;
    try {
      want = localStorage.getItem(LS_WORLD);
    } catch {
      /* private mode */
    }
    const at = worlds.findIndex((w) => w.id === want);
    if (at > 0) worlds.unshift(...worlds.splice(at, 1));
    up = true;
    await title.first(worlds, shelf, pressStart);
    return true;
  } catch (e) {
    console.error("No title before the game", e);
    return (up = false);
  }
}
