/**
 * The device report: how a level of the graphics ran in play, sent to SpaceKase Online once for each level, if the player ticked the box. The
 * same from every copy of the game, so this is in the open game too. No account, cookie or id goes along, and nothing is
 * kept back to be sent later. server/device.ts takes it; privacy.html says what is in it.
 */
import game from "../../game.json";
import { atSchool } from "./school";

/** The commit it was built from (vite.config.ts). "": built without git. */
declare const __BUILD__: string;
export const BUILD = (typeof __BUILD__ === "string" && __BUILD__) || "unknown";

export interface DeviceReport {
  kind: "headset" | "screen";
  chip: string;
  screen: string;
  rate: number;
  suits: string;
  chose: string;
  found: [string, string][];
}

// (a name of its own: a yes to sharing the test there was before is no yes to this)
const KEY = "spacerace.shareFit";
/** The most the server takes (server/device.ts): more is cut off here, so that a long name doesn't lose the report. */
const MOST = {
  body: 8192,
  chip: 200,
  screen: 100,
  suits: 200,
  chose: 200,
  steps: 60,
  step: 100,
  words: 300,
};

/** The tick. Off until the player sets it. */
export const sharing = {
  on: (): boolean => {
    try {
      return localStorage.getItem(KEY) === "on";
    } catch {
      return false; // private mode
    }
  },
  set: (yes: boolean): void => {
    try {
      if (yes) localStorage.setItem(KEY, "on");
      else localStorage.removeItem(KEY);
    } catch {
      /* private mode */
    }
  },
};

/** (a copy's game.json may lack some of these) */
const names: Record<string, unknown> = game;
/** Where it goes. A copy of the game switches it off with "reports": "" in game.json. */
export const SHARE_TO = typeof names.reports === "string" ? names.reports : "";
export const canShare: boolean = SHARE_TO !== "";

export const SHARED: [string, string][] = [
  ["Your device", "the graphics chip, and the browser with its main version"],
  ["Your screen", "its size, and how many pictures a second it shows"],
  [
    "How it ran",
    "each level you played: how sharp and for how many minutes, how many pictures a second it held, the share on time and late, and whether the page stopped while it was tried",
  ],
  [
    "In a headset",
    "how long a picture took the graphics chip and the processor in the check before play, from each view and at two sharpnesses, and whether that level held",
  ],
  ["Your graphics", "which settings suit, and which you chose"],
  [
    "The game",
    "its version, and whether online, your own worlds, flight school or another copy",
  ],
  ["When", "the day, not the time"],
];

/** Which kind of page this is. own: the desktop app's own game, or somebody's own copy. */
function way() {
  if (atSchool()) return "school";
  if (location.hostname === names.online) return "online";
  return location.hostname === names.sandbox ? "sandbox" : "own";
}
/** The browser's family and main version, and no more of what it says of itself. */
function browser() {
  const ua = navigator.userAgent;
  // (most also name those they take after: the first that fits is it)
  for (const [name, is] of [
    ["Quest", /OculusBrowser\/(\d+)/],
    ["Edge", /Edg(?:e|A|iOS)?\/(\d+)/],
    ["Opera", /OPR\/(\d+)/],
    ["Samsung", /SamsungBrowser\/(\d+)/],
    ["Firefox", /(?:Firefox|FxiOS)\/(\d+)/],
    ["Chrome", /(?:Chrome|CriOS)\/(\d+)/],
    ["Safari", /Version\/(\d+).*Safari/],
  ] as const) {
    const v = is.exec(ua)?.[1];
    if (v) return `${name} ${v.slice(0, 4)}`;
  }
  return ua.includes("AppleWebKit") ? "WebKit" : "other";
}
const cut = (s: string, most: number) =>
  s.replace(/\p{Cc}+/gu, " ").slice(0, most);

/** Sends it, once. false: not ticked, switched off, or it didn't get there, and then it is dropped. */
export async function sendReport(r: DeviceReport): Promise<boolean> {
  try {
    if (!canShare || !sharing.on()) return false;
    // (field by field: whatever else the caller's object holds stays here)
    const it = {
      kind: r.kind,
      way: way(),
      build: BUILD,
      browser: browser(),
      chip: cut(r.chip, MOST.chip),
      screen: cut(r.screen, MOST.screen),
      rate: Math.min(1000, Math.max(0, Math.round(r.rate) || 0)),
      suits: cut(r.suits, MOST.suits),
      chose: cut(r.chose, MOST.chose),
      found: r.found
        .slice(0, MOST.steps)
        .map(([n, w]) => [cut(n, MOST.step), cut(w, MOST.words)]),
    };
    let body = JSON.stringify(it);
    while (new TextEncoder().encode(body).length > MOST.body && it.found.pop())
      body = JSON.stringify(it);
    // (sent as plain text, so that no browser has to ask first; on a developer's computer to its own server, not to ours)
    const at = import.meta.env.DEV
      ? "/api/device"
      : `https://${SHARE_TO}/api/device`;
    const res = await fetch(at, {
      method: "POST",
      body,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      keepalive: true, // (the page may be left next)
    });
    return res.ok;
  } catch {
    return false; // offline
  }
}
