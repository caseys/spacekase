/**
 * Flight help: Mission Control coaching you to orbit. The player's choice, kept in this browser and the same in every world.
 * Until they have made one, easy worlds have it, hard ones and online play don't, and a standard world asks: once.
 * `audio.settings.voice` is the live flag, set from here. The story's narration doesn't depend on it.
 */
import { audio } from "../audio/engine";
import { voice } from "../audio/voice";
import { hasCard, hideCard, showCard } from "../ui/cards";
import { live } from "./ctx";
import { online } from "./online";

const KEY = "spacecase.help";
/** Where the choice was kept before: online play's here, the others with each world (`help`). */
const OLD = "spacecase.help.online";
const CARD = "flightHelp";

const onlineNow = () => !!online?.playing();
/** Made since the page opened: a browser that keeps nothing isn't asked again and again. */
let chosen: boolean | undefined;
function choice(): boolean | undefined {
  if (chosen !== undefined) return chosen;
  const kept = localStorage.getItem(KEY) ?? localStorage.getItem(OLD);
  return kept !== null ? kept === "1" : live?.world?.help;
}

/** Has the question been answered (or doesn't it come up)? */
const decided = () =>
  !live?.world ||
  onlineNow() ||
  choice() !== undefined ||
  live.world.level !== "standard";

export function flightHelp(): boolean {
  const made = choice();
  if (made !== undefined) return made;
  if (onlineNow()) return false;
  const w = live?.world;
  return w ? w.level === "easy" : audio.settings.voice;
}

export function setFlightHelp(on: boolean) {
  chosen = on;
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
  hideCard(CARD);
  audio.setVoice(on);
}

function answer(on: boolean) {
  setFlightHelp(on);
  voice.say(on ? "help_yes" : "help_no");
}

/** Each frame in flight: the flag follows the choice, and the player is asked once. */
export function flightHelpTick(loading: boolean) {
  if (loading) return;
  const on = flightHelp();
  if (audio.settings.voice !== on) audio.setVoice(on);
  if (decided() || hasCard(CARD)) return;
  showCard(CARD, {
    title: "Want Mission Control to talk you through getting to orbit?",
    extra: hint(),
    buttons: [
      { label: "Yes, help me", act: () => answer(true) },
      { label: "No, I'm a pro", act: () => answer(false) },
    ],
  });
  voice.say("help_ask");
  // Not answered, and something else clicked (or the menu opened): the default, and the question is gone.
  const away = (e: Event) => {
    if (!hasCard(CARD)) return stop();
    if (
      e instanceof KeyboardEvent
        ? e.key !== "Escape"
        : (e.target as Element)?.closest?.("#cards")
    )
      return;
    stop();
    setFlightHelp(flightHelp());
  };
  const stop = () => {
    document.removeEventListener("pointerdown", away, true);
    document.removeEventListener("keydown", away, true);
  };
  document.addEventListener("pointerdown", away, true);
  document.addEventListener("keydown", away, true);
}
/** Where it is turned on or off later: the headphones on the left. */
function hint() {
  const e = document.createElement("span");
  e.className = "fh-hint";
  e.innerHTML =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 14v-2a8 8 0 0 1 16 0v2"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/></svg>';
  e.append("on the left: on or off any time");
  return e;
}
