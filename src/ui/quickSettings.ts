import { captionsOn, setCaptions } from "./messages";
import { flightHelp, helpOffered, setFlightHelp } from "../app/flightHelp";
import { audio } from "../audio/engine";
import {
  setWatchSpeaks,
  watchSpeaks,
  watchVoiceThere,
} from "../audio/watchVoice";

/**
 * Every setting, once: the menu on the page (ui/settingRows.ts), the one in a headset (render/vrMenu.ts) and a cockpit's
 * screens all draw this list. Each is a name, what it is now, and a step up or down. The page can offer more about one
 * (all its choices, a slider, an explanation).
 */
export interface Setting {
  id: string;
  group: string;
  name: string;
  /** In a few letters. */
  value(): string;
  /** One step up or down; what only goes on and off, or round, takes either. */
  step(way: 1 | -1): void;
  /** 0..1, for what is drawn as a bar. */
  level?(): number;
  /** Put the bar there. */
  slide?(to: number): void;
  /** What the bar's two ends are, on the page. */
  ends?: [string, string];
  /** Too many choices to show side by side: the page drops them down. */
  long?: true;
  /** All there is to choose from. */
  options?(): Option[];
  /** A warning or a word to show by it, when there is one. */
  note?(): string;
  /** The note is shown in the headset too: under what it is now, or beside a button. */
  told?: true;
  /** Not there just now. */
  shown?(): boolean;
  /** A button: step() presses it. */
  button?: true;
  /** In the menu, a button of the row under its tab, where Apply goes, not in the tab's list. */
  row?: true;
  /** Opens and closes the ones under it, those marked `more`. */
  fold?: true;
  more?: true;
  /** A row drawn its own way on the page (a field to type in), and how to bring it up to date. */
  draw?(): { el: HTMLElement; sync(): void };
  /** Only on the page. */
  page?: true;
  /** Not in the page's list: the page draws it its own way. */
  own?: true;
  /** A heading over it, on the page. */
  head?: string;
  /** Said behind an "i", on the page. */
  about?: string[];
}
export interface Option {
  label: string;
  tip?: string;
  on: boolean;
  pick(): void;
}
export const onOff = (
  id: string,
  group: string,
  name: string,
  now: () => boolean,
  set: (on: boolean) => void,
): Setting => ({
  id,
  group,
  name,
  value: () => (now() ? "ON" : "OFF"),
  step: () => set(!now()),
});
/** One of several. of: each with what it is, what it is called and a word about it. */
export function choice<T>(
  id: string,
  group: string,
  name: string,
  of: () => [T, string, string?][],
  now: () => T,
  set: (v: T) => void,
): Setting {
  const at = () => of().findIndex(([v]) => v === now());
  return {
    id,
    group,
    name,
    value: () => of()[at()]?.[1].toUpperCase() ?? "",
    step: (way) => {
      const all = of();
      set(all[(at() + way + all.length) % all.length][0]);
    },
    options: () =>
      of().map(([v, label, tip]) => ({
        label,
        tip,
        on: v === now(),
        pick: () => set(v),
      })),
  };
}
type Volume = "master" | "effects" | "ambience" | "music" | "voiceVol";
const volume = (id: Volume, name: string): Setting => ({
  id,
  group: "Sound",
  name,
  value: () => `${Math.round(audio.settings[id] * 100)}%`,
  level: () => audio.settings[id],
  slide: (to) => audio.setVolume(id, to),
  step: (way) =>
    audio.setVolume(id, Math.round((audio.settings[id] + way * 0.1) * 10) / 10),
});
const SOUND: Setting[] = [
  onOff(
    "sound",
    "Sound",
    "All sound",
    () => !audio.settings.muted,
    (on) => audio.setMuted(!on),
  ),
  volume("master", "Master"),
  volume("effects", "Effects"),
  volume("ambience", "Ambience"),
  volume("music", "Music"),
  volume("voiceVol", "Voice"),
  {
    ...onOff(
      "hints",
      "Sound",
      "Flight help",
      () => flightHelp(),
      (on) => setFlightHelp(on),
    ),
    shown: helpOffered,
  },
  onOff("captions", "Sound", "Captions", captionsOn, setCaptions),
  {
    ...onOff(
      "watch-speaks",
      "Sound",
      "Watch speaks",
      watchSpeaks,
      setWatchSpeaks,
    ),
    shown: watchVoiceThere,
  },
];

/** What else there is: added by whoever knows it. */
const more: (() => Setting[])[] = [];
export const addSettings = (f: () => Setting[]) => {
  more.push(f);
};
/** The page shows them, and is told when some have come, gone or changed by themselves. */
let shows = () => {};
export const showsSettings = (f: () => void) => {
  shows = f;
};
export const settingsChanged = () => shows();
/** The tabs, in this order, in the menu on the page and in a headset. */
export const GROUPS = [
  "Comfort",
  "Sound",
  "Graphics",
  "Game",
  "Development",
] as const;
/** (What the online part adds of its own comes last.) */
const order = (s: Setting) =>
  (GROUPS as readonly string[]).indexOf(s.group) + 1 || GROUPS.length + 1;
/** All of them, the page's own too. */
export const allSettings = (): Setting[] =>
  [...more.flatMap((f) => f()), ...SOUND]
    .filter((s) => s.shown?.() !== false)
    .sort((a, b) => order(a) - order(b));
/** Where there is no page: from the booth at the pad in VR, and from a cockpit's screens. */
export const quickSettings = () => allSettings().filter((s) => !s.page);
