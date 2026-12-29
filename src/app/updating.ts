/**
 * updating.ts: the game played is the newest. The site says what is out (deploy/deploy.sh): /build.txt, the commit, and
 * /wire.txt, the WIRE its page speaks (src/online/speaks.ts); neither is kept by sw.js or any cache. They are looked at every
 * few minutes and when the page is seen again, in the game and not inside the app, which updates as apps do.
 *
 * A newer build is offered on a card: Reload, or Later (quiet until another is out). One that speaks a newer WIRE, or a
 * server that answers that this page is too old (426) once the site's page speaks a newer one, has to be taken: a card
 * that stays, and a countdown. Either way it goes as Apply does (applying.ts): saved, then back where they were.
 */
import { hasCard, showCard } from "../ui/cards";
import { update } from "./applying";
import { online } from "./online";

/** The commit it was built from (vite.config.ts). */
declare const __BUILD__: string;
const BUILD = typeof __BUILD__ === "string" ? __BUILD__ : "";
const EVERY = 5 * 60_000;
const PATIENCE = 10_000;
/** s before a required update goes by itself. */
const COUNT = 60;
const CARD = "update";

let watching = false;
/** The title is up (watchVersions). */
let covered = () => false;
/** The build that was put off. */
let later = "";
/** A required update is under way. */
let must = false;

/** One of the site's two files, if it says what it should. A miss says nothing. */
async function look(path: string, is: RegExp) {
  try {
    const r = await fetch(path, {
      cache: "no-store",
      signal: AbortSignal.timeout(PATIENCE),
    });
    const said = r.ok ? (await r.text()).trim() : "";
    return is.test(said) ? said : null;
  } catch {
    return null;
  }
}
async function check() {
  if (must || document.hidden || covered()) return;
  const [build, wire] = await Promise.all([
    look("/build.txt", /^[0-9a-f]{4,40}$/),
    look("/wire.txt", /^\d+$/),
  ]);
  const speaks = online?.speaks.wire;
  if (wire && speaks !== undefined && Number(wire) > speaks) return countDown();
  if (must || !build || !BUILD || build === BUILD || build === later) return;
  if (hasCard(CARD)) return;
  showCard(CARD, {
    player: true,
    title: "New version out",
    buttons: [
      { label: "Reload", act: () => void update() },
      { label: "Later", act: () => (later = build) },
    ],
  });
}

/** From main.ts, once the game is there. away: the title is up, where nothing is offered. */
export function watchVersions(away: () => boolean) {
  if (watching || !import.meta.env.PROD || !online || online.speaks.app) return;
  watching = true;
  covered = away;
  const now = () => void check();
  setInterval(now, EVERY);
  document.addEventListener("visibilitychange", now);
}

/**
 * The server answered that this page is too old: it has to update, within COUNT s, if the site has a newer page to go to
 * (the server is deployed first, and a reload before the site is would only come back here). False: not here (before the
 * game, on the title, in the app, a dev server, or the new page isn't out), and the caller says what it would.
 */
export async function mustUpdate(): Promise<boolean> {
  if (!watching || covered()) return false;
  if (must) return true;
  const wire = await look("/wire.txt", /^\d+$/);
  if (!wire || !(Number(wire) > online!.speaks.wire) || covered()) return must;
  countDown();
  return true;
}
function countDown() {
  if (must) return;
  must = true;
  const end = performance.now() + COUNT * 1000;
  let timer = 0;
  let gone = false;
  const go = () => {
    if (gone) return;
    gone = true;
    clearTimeout(timer);
    void update(end);
  };
  const tick = () => {
    const left = Math.ceil((end - performance.now()) / 1000);
    if (left <= 0) return go();
    // (the same card each second: a headset changes the number in its log, as the page does)
    showCard(CARD, {
      player: true,
      title: "The server was updated: the game must update",
      text: `${left} s`,
      buttons: [{ label: "Update now", act: go }],
    });
    timer = window.setTimeout(tick, 1000);
  };
  tick();
}
