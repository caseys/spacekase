/**
 * Flight help: Mission Control teaching you to fly what you fly, and to orbit. Online and at flight school only, on until the
 * player turns it off; the choice is kept in this browser. In worlds of one's own there is none, whatever was chosen or saved
 * there before.
 * `audio.settings.voice` is the live flag, set from here. The story's narration doesn't depend on it.
 */
import { audio } from "../audio/engine";
import { voice } from "../audio/voice";
import { evaId, live } from "./ctx";
import { online } from "./online";
import { school } from "./school";

const KEY = "spacecase.help";
/** Where the choice was kept before: online play's here, the others with each world (`help`). */
const OLD = "spacecase.help.online";

/** Made since the page opened, for a browser that keeps nothing. */
let chosen: boolean | undefined;
function choice(): boolean | undefined {
  if (chosen !== undefined) return chosen;
  const kept = localStorage.getItem(KEY) ?? localStorage.getItem(OLD);
  return kept !== null ? kept === "1" : live?.world?.help;
}

/** Is there any here, to be turned on or off? */
export const helpOffered = () => !!school || !!online?.playing();
export const flightHelp = () => helpOffered() && (choice() ?? true);

export function setFlightHelp(on: boolean) {
  if (!helpOffered()) return;
  chosen = on;
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch {
    /* ignore */
  }
  audio.setVoice(on);
}

/** Each frame in flight: the flag follows the choice. */
export function flightHelpTick(loading: boolean) {
  const on = flightHelp();
  if (on) voice.expect(); // (while the world loads, so that his first words are there)
  if (on && (loading || evaId)) return; // (nobody flies on foot)
  if (audio.settings.voice !== on) audio.setVoice(on);
}
