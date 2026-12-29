import { safeText } from "../vessel/partFile";
import { watchSay } from "../audio/watchVoice";

/** Small cards at the top of the screen that wait for an answer while the game goes on: a call, an offer. One of each id. */
export interface Card {
  title: string;
  text?: string;
  /** Shown under the text. */ extra?: HTMLElement;
  /** Another player waits for the answer: its time never waits for a headset that can't show it. */ another?: true;
  /** What is still worth knowing if it is gone before a headset could show it. */ after?: string;
  /** Only the player presses its buttons: set as ask()'s player is (ui/worlds.ts). Else a mod or an agent may too. */ player?: true;
  /** The first is the one to press. */ buttons: {
    label: string;
    act(): void;
    /** Goes with something that only the page shows of the card: a headset leaves it out. */
    page?: true;
  }[];
}
/** What a headset does with them: the words go in its log, the buttons under that (render/vrGadget.ts). */
interface Headset {
  /** card: its id. instead: these words of the same card, which say the same but for a number. */
  tell(words: string, card: string, instead?: string): void;
  /** That card is gone, or says something else: what it said is no news to whoever hasn't been told. */
  gone(card: string, after?: string): void;
  /** That one asks, and they have yet to see it. */
  waits(c: Card): boolean;
}
let headset: Headset | null = null;
export const cardsInHeadset = (h: Headset) => void (headset = h);
export const wordsOf = ({ title, text }: Card) =>
  safeText(
    text ? `${title}${/[.?!…:]$/.test(title) ? "" : "."} ${text}` : title,
  );
const butNumbers = (words: string) => words.replace(/\d+/g, "#");
/** One has just been put on: the cards that are up already. */
export function retellCards() {
  for (const [id, { card }] of shown) headset?.tell(wordsOf(card), id);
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
interface Shown {
  el: HTMLElement;
  timer: number;
  card: Card;
  /** As the card has them. */
  buttons: HTMLButtonElement[];
}
const shown = new Map<string, Shown>();
/** s that a card's own time waits at most for a headset that can't show it yet, and how often that is looked at. */
const HELD = 60;
const LOOKS = 0.5;
/** secs: it goes by itself after that. */
export function showCard(id: string, c: Card, secs = 0) {
  const old = shown.get(id);
  const was = old && wordsOf(old.card);
  const said = wordsOf(c);
  if (!was || butNumbers(was) !== butNumbers(said)) {
    headset?.gone(id);
    headset?.tell(said, id);
    watchSay(said);
  } else if (was !== said) headset?.tell(said, id, was);
  takeOff(id);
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
  const buttons = c.buttons.map((x, i) => {
    const e = document.createElement("button");
    e.textContent = x.label;
    if (!i) e.className = "primary";
    e.onclick = () => {
      e.blur();
      hideCard(id);
      x.act();
    };
    acts.prepend(e);
    return e;
  });
  el.className = "card";
  el.append(words, acts);
  host.append(el);
  const at: Shown = { el, card: c, buttons, timer: 0 };
  shown.set(id, at);
  const goes = (held: number) => {
    const waits = !c.another && held < HELD && !!headset?.waits(c);
    at.timer = window.setTimeout(
      () => (waits ? goes(held + LOOKS) : hideCard(id)),
      (waits ? LOOKS : secs) * 1000,
    );
  };
  if (secs) goes(0);
}
function takeOff(id: string) {
  const c = shown.get(id);
  if (!c) return;
  clearTimeout(c.timer);
  c.el.remove();
  shown.delete(id);
  return c.card;
}
export function hideCard(id: string) {
  const card = takeOff(id);
  if (card) headset?.gone(id, card.after);
}
export const hasCard = (id: string) => shown.has(id);
/** Is any card up? */
export const anyCard = () => shown.size > 0;

const asking = () => [...shown.values()].filter((c) => c.card.buttons.length);
/** A question of the page's that has a headset's watch (render/vrPage.ts), if one does: it goes before the cards. */
let question: () => CardAtHand | null = () => null;
export const questionInHeadset = (q: typeof question) => void (question = q);
/** The newest that asks, for the player's own hand in a headset: what presses a button is the button itself, while the card is up. */
export function cardAtHand(): CardAtHand | null {
  const asked = question();
  if (asked) return asked;
  const at = [...shown]
    .reverse()
    .find(([, { card }]) => card.buttons.some((b) => !b.page));
  if (!at) return null;
  const [id, { card, buttons, el }] = at;
  return {
    id,
    card,
    words: wordsOf(card),
    title: safeText(card.title),
    buttons: card.buttons.flatMap((b, i) =>
      b.page
        ? []
        : [
            {
              label: b.label,
              press: () => {
                if (el.isConnected) buttons[i].click();
              },
            },
          ],
    ),
  };
}
export interface CardAtHand {
  id: string;
  card: Card;
  words: string;
  title: string;
  buttons: { label: string; press(): void }[];
  /** Nothing else is done till it is answered: its buttons stay up. */ stays?: true;
}

/** Open menus: each asks as a card does while it is up, for the same read and press. A menu leaves out what is the player's. */
const menus: (() => Card | null)[] = [];
export const menuAsks = (of: () => Card | null) => void menus.push(of);
const menusUp = () => menus.flatMap((of) => of() ?? []);

/** The cards that ask for a press, and the open menus, for whoever can't see the screen: those they may answer first. */
export const cardsAsking = () =>
  [...asking().map((c) => c.card), ...menusUp()].sort(
    (a, b) => Number(!!a.player) - Number(!!b.player),
  );
/** Presses the button with these words, as a click does. False: no card that isn't the player's alone has one. */
export function pressCard(label: string) {
  for (const { el, card } of asking()) {
    const b = card.player
      ? null
      : [...el.querySelectorAll("button")].find((b) => b.textContent === label);
    if (b) {
      b.click();
      return true;
    }
  }
  const b = menusUp()
    .flatMap((c) => c.buttons)
    .find((b) => b.label === label);
  b?.act();
  return !!b;
}
