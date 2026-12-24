import { safeText } from "../vessel/partFile";

/** Small cards at the top of the screen that wait for an answer while the game goes on: a call, an offer. One of each id. */
export interface Card {
  title: string;
  text?: string;
  /** Shown under the text. */ extra?: HTMLElement;
  /** The first is the one to press. */ buttons: {
    label: string;
    act(): void;
  }[];
}
let host: HTMLElement | null = null;
let news: HTMLElement | null = null;
/**
 * The one column at the top of the screen for whatever has something to say there (these cards, a mod in trouble), one under
 * the other. How high it is goes in --news-h, for what else stands at the top to keep below it.
 */
export function topNews() {
  if (news) return news;
  const at = (news = document.createElement("div"));
  at.id = "topNews";
  document.body.append(at);
  new ResizeObserver(() => {
    const h = at.offsetHeight;
    document.body.style.setProperty("--news-h", `${h && h + 8}px`);
  }).observe(at);
  return at;
}
const shown = new Map<string, { el: HTMLElement; timer: number }>();
/** secs: it goes by itself after that. */
export function showCard(id: string, c: Card, secs = 0) {
  hideCard(id);
  if (!host) {
    host = document.createElement("div");
    host.id = "cards";
    host.setAttribute("aria-live", "polite");
    topNews().append(host);
    for (const e of ["pointerdown", "wheel"])
      host.addEventListener(e, (x) => x.stopPropagation());
  }
  const el = document.createElement("div");
  const words = document.createElement("div");
  const acts = document.createElement("div");
  const b = document.createElement("b");
  b.textContent = safeText(c.title);
  words.append(b);
  if (c.text) {
    const t = document.createElement("span");
    t.textContent = safeText(c.text);
    words.append(t);
  }
  if (c.extra) words.append(c.extra);
  c.buttons.forEach((x, i) => {
    const e = document.createElement("button");
    e.textContent = x.label;
    if (!i) e.className = "primary";
    e.onclick = () => {
      e.blur();
      hideCard(id);
      x.act();
    };
    acts.prepend(e);
  });
  el.className = "card";
  el.append(words, acts);
  host.append(el);
  shown.set(id, {
    el,
    timer: secs ? window.setTimeout(() => hideCard(id), secs * 1000) : 0,
  });
}
export function hideCard(id: string) {
  const c = shown.get(id);
  if (!c) return;
  clearTimeout(c.timer);
  c.el.remove();
  shown.delete(id);
}
export const hasCard = (id: string) => shown.has(id);
/** Is any card up? */
export const anyCard = () => shown.size > 0;
