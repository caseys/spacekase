/**
 * The words on the screen: the line that answers the player and tells what happens, the caption of what somebody says
 * aloud, and looking back through both.
 *
 * On the line, a warning and the answer to the player's own press show at once. Anything else waits its turn: the one on
 * the line stays 2 s at least, three wait at most, and one that has waited 10 s is left to be looked back at.
 */
interface Said {
  text: string;
  who?: string;
  at: number;
  mod?: boolean;
}
export interface MessageHost {
  line: HTMLElement;
  /** The headset's note (nothing outside it): the line, and what is being said above it. */
  tell(text: string, ms: number, said: string): void;
  /** The narrator is at it: what can wait, waits. */
  busy(): boolean;
}

const KEPT = 30;
const WAIT = 3;
const STALE = 10_000;
const SHORTEST = 2000;
/** How soon one held back for the narrator is looked at again. */
const HELD = 500;
/** This soon after a key or a click, a message is the answer to it. */
const REPLY = 600;
/** What can't wait, however it came. */
const URGENT =
  /^(Warning|Debris|Hit |Came down on|Rolled over|Launch sequence|T−)|is lost|was lost|torn|of (oxygen|air) left|overheat/i;
const STORE = "spacecase.captions";

let host: MessageHost;
let pressed = -Infinity;
let now: { said: Said; n: number; since: number } | null = null;
let waiting: Said[] = [];
const history: Said[] = [];
/** Which of the history is being looked at (null: none). */
let back: number | null = null;
let timer = 0;

const long = (text: string) => Math.max(3500, text.length * 55);
/** A blow that goes on is told again with more to it: the same up to its speed. */
const blowOf = (text = "") => /^.* at [\d.]+ m\/s/.exec(text)?.[0];
function remember(said: Said) {
  const last = history.at(-1)?.text;
  if (last === said.text) return;
  if (last && blowOf(last) && blowOf(last) === blowOf(said.text)) history.pop();
  history.push(said);
  if (history.length > KEPT) history.shift();
}

export function initMessages(h: MessageHost) {
  host = h;
  const press = () => (pressed = performance.now());
  addEventListener("keydown", press, true);
  addEventListener("pointerup", press, true);
  h.line.addEventListener("click", (e) => {
    const way = (e.target as HTMLElement).dataset.way;
    browse(way === "on" ? 1 : -1);
  });
}

function visible(on: boolean) {
  host.line.style.opacity = on ? "1" : "0";
  host.line.classList.toggle("on", on);
  place();
}
const words = () =>
  now ? now.said.text + (now.n > 1 ? ` ×${now.n}` : "") : "";
function paint() {
  host.line.textContent = words();
  visible(true);
  if (!/\bSpace\b/.test(words()))
    host.tell(words(), long(words()), captionText); // (there are no keys in there)
}
function put(said: Said) {
  now = { said, n: 1, since: performance.now() };
  paint();
}
function schedule() {
  if (back !== null) return;
  clearTimeout(timer);
  if (!now) {
    if (waiting.length) timer = window.setTimeout(next, HELD);
    return;
  }
  const stays = waiting.length ? SHORTEST : long(now.said.text);
  timer = window.setTimeout(
    next,
    Math.max(0, now.since + stays - performance.now()),
  );
}
function next() {
  const t = performance.now();
  const held = waiting.length > 0 && host.busy();
  // (held back, it gets no staler)
  if (held) for (const s of waiting) s.at = t;
  waiting = waiting.filter((s) => t - s.at < STALE);
  const said = held ? undefined : waiting.shift();
  if (said) put(said);
  else {
    now = null;
    visible(false);
  }
  schedule();
}

let hushed = false;
/** While a scene plays only a warning is shown, and what was there goes. It is all left to be looked back at. */
export function hush(on: boolean) {
  hushed = on;
  if (!on || (now && URGENT.test(now.said.text))) return;
  waiting = [];
  now = null;
  visible(false);
}

/** A message for the line. mod: a mod's, which is never urgent. */
export function sayLine(text: string, mod = false) {
  const t = performance.now();
  if (now?.said.text === text && back === null) {
    // (said over and over in one moment is once)
    if (t - now.said.at > 1000) now.n++;
    now.said.at = t;
    now.since = t;
    paint();
    return schedule();
  }
  const said: Said = { text, at: t, mod };
  remember(said);
  if (hushed && (mod || !URGENT.test(text))) return;
  const urgent = !mod && (URGENT.test(text) || t - pressed < REPLY);
  if (urgent || (!now && !host.busy())) {
    // A mod's that was hardly seen comes again after.
    if (now?.said.mod && t - now.since < 1000)
      waiting.unshift({ ...now.said, at: t });
    if (back !== null) back = null;
    put(said);
  } else if (waiting.at(-1)?.text !== text) {
    waiting.push(said);
    if (waiting.length > WAIT) waiting.shift();
  }
  schedule();
}

/** Earlier (-1) or later (1), on the line. */
export function browse(way: -1 | 1) {
  if (!history.length) return;
  const last = history.length - 1;
  // From a line that is up, earlier is the one before it.
  const from = back ?? (now ? last : last + 1);
  const to = Math.max(0, from + way);
  clearTimeout(timer);
  if (to > last) return done();
  back = to;
  const s = history[to];
  const part = (text: string, w?: "back" | "on") => {
    const e = document.createElement("span");
    e.textContent = text;
    if (w) {
      e.dataset.way = w;
      e.className = "msg-way";
    }
    return e;
  };
  const of = part(`${to + 1}/${history.length}`);
  of.className = "msg-of";
  host.line.replaceChildren(
    part("‹", "back"),
    part(s.who ? `${s.who}: ${s.text}` : s.text),
    of,
    part("›", "on"),
  );
  visible(true);
  host.tell(`${s.text}  ${to + 1}/${history.length}`, 6000, "");
  timer = window.setTimeout(done, 6000);
}
function done() {
  back = null;
  now = null;
  next();
}

// ---- The caption ----

let cap: HTMLElement | null = null;
let captionText = "";
let capTimer = 0;
let on: boolean | null = null;
export function captionsOn() {
  if (on === null)
    try {
      on = localStorage.getItem(STORE) !== "0";
    } catch {
      on = true;
    }
  return on;
}
export function setCaptions(to: boolean) {
  on = to;
  try {
    localStorage.setItem(STORE, to ? "1" : "0");
  } catch {
    /* private mode */
  }
  if (!to) hideCaption();
}
export const captionShown = () => !!cap && !cap.hidden;
function hideCaption() {
  clearTimeout(capTimer);
  captionText = "";
  if (cap) cap.hidden = true;
}
/** Above the line, or in its place while there is none. */
function place() {
  if (!cap || cap.hidden) return;
  const base = parseFloat(getComputedStyle(host.line).bottom) || 20;
  const taken =
    host.line.style.opacity === "1" ? host.line.offsetHeight + 8 : 0;
  cap.style.bottom = `${base + taken}px`;
}
/** Somebody says this aloud, for so long. always: there is no sound of it, so it shows with captions off too. */
export function caption(text: string, who = "", secs = 0, always = false) {
  if (!host) return;
  remember({ text, who, at: performance.now() });
  if (!always && !captionsOn()) return;
  if (!cap) {
    cap = document.createElement("div");
    cap.id = "caption";
    cap.setAttribute("aria-live", "polite");
    document.body.append(cap);
  }
  const name = document.createElement("small");
  name.textContent = who;
  cap.replaceChildren(...(who ? [name] : []), text);
  cap.hidden = false;
  captionText = who ? `${who}: ${text}` : text;
  place();
  const ms = secs ? Math.max(2500, secs * 1000) : long(text);
  host.tell(words(), ms, captionText);
  clearTimeout(capTimer);
  capTimer = window.setTimeout(hideCaption, ms);
}
