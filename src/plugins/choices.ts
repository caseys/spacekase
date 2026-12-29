import { hasCode } from "./code";
import { keptMods, offWhy, opensShared, takesCode } from "./kept";
import { added as addedWorlds } from "../sim/added";
import type { Manifest } from "./manifests";
import { isHidden } from "./modRegistry";

/**
 * What the player has chosen: mods switched on or off, and mods added from a web address (install.ts). Read once,
 * as the game loads: a change waits for a reload, so every thread agrees on the parts there are. Workers can't
 * read localStorage, so they get it as their name.
 */
export type Choices = Record<string, boolean>;
/** A mod added from a web address or a file. What is in its JSON files is kept in the browser's database (kept.ts), its models, images and sounds in its cache. */
export interface HostedMod {
  url: string; // its folder, ending in /; '': converted here from a KSP pack, so there is nowhere to get it again
  at: number; // when it was fetched (ms): tells one copy from the next
  manifest: Manifest;
  files: string[]; // every file it has: 'models/panel.glb'
  data: Record<string, unknown>; // the JSON ones, by the same names, and the code (code.ts), as text
  folder?: string; // from a folder that is watched (watch.ts): tells it from any other
  sum?: string; // from the registry: the fingerprint of its files as they were approved
  prints?: Record<string, string>; // and of each of them
  left?: string[]; // files it goes without, each with why (measure.ts)
}
export type Hosted = Record<string, HostedMod>;
const LS_MODS = "spacerace.mods.v1";
const onPage = typeof window !== "undefined";

/** ?mods=off in the address starts with none, whatever was chosen: the way out when a mod stops the game loading. */
export const modsOff =
  onPage && new URLSearchParams(location.search).get("mods") === "off";

const object = (v: unknown): Record<string, any> =>
  v && typeof v === "object" ? v : {};
function read(key: string) {
  try {
    return object(JSON.parse(localStorage.getItem(key) || "{}"));
  } catch {
    return {};
  }
} // private mode, or not JSON
const flags = (o: unknown): Choices =>
  Object.fromEntries(
    Object.entries(object(o)).filter(
      (e): e is [string, boolean] =>
        typeof e[1] === "boolean" && !isHidden(e[0]),
    ),
  );

/** What's chosen, and added, for the next load. */
export const chosen = () => flags(read(LS_MODS));
export const added = (): Hosted => ({ ...keptMods() });
export function choose(changes: Choices) {
  try {
    localStorage.setItem(LS_MODS, JSON.stringify({ ...chosen(), ...changes }));
  } catch {
    /* private mode: nothing to keep it in */
  }
  own = { ...own, ...flags(changes) };
  changed();
}

// ---- Switches that change at once ---------------------------
let own: Choices = onPage ? chosen() : {};
/** Switches that are on because others have them on (src/online/looks.ts; without the online part there are none). */
interface Shared {
  /** Who has it on, where that counts here (null: nobody). */
  from(key: string): string | null;
  /** The player's own have changed. */
  again(): void;
}
let shared: Shared | null = null;
export const shareSwitches = (x: Shared) => {
  shared = x;
};
const listeners = new Set<() => void>();
export function changed() {
  shared?.again();
  for (const f of [...listeners]) f();
}
/** Run when any switch may have changed: the player's own, or what came from others. */
export const onSwitches = (f: () => void) => {
  listeners.add(f);
};
if (onPage) {
  window.addEventListener("storage", (e) => {
    if (e.key !== LS_MODS) return;
    own = chosen();
    changed();
  });
} // another tab
/** What the player chose themselves for one key, as it is now (undefined: nothing yet). */
export const choice = (key: string) => own[key];
/** Is this one on right now, by the player's own choice or by itself (byDefault)? Not counting other players. */
export const ownSwitch = (key: string, byDefault: boolean) =>
  onPage ? !modsOff && (own[key] ?? byDefault) : isOn(key, byDefault);
/** The same, or on because it is shared by somebody who has. Asked at the moment of use, never kept. */
export const switchOn = (key: string, byDefault: boolean) =>
  ownSwitch(key, byDefault) || sharedFrom(key) !== null;
/** Who has this one on, for the player: null if nobody (or the game started with every mod off). */
export const sharedFrom = (key: string) =>
  onPage && !modsOff ? (shared?.from(key) ?? null) : null;
/** What this page is running with. */
interface Running {
  off: boolean;
  choices: Choices;
  hosted: Hosted;
  /** The world being played is the shared one. */ online?: boolean;
  /** It is the one this page opens, as was known before the parts were read. */ shared?: boolean;
}
const running: Running = onPage
  ? {
      off: modsOff,
      shared: opensShared(),
      choices: chosen(),
      hosted: Object.fromEntries(
        // one with code is as good as not there where code may not run, and so is one that was taken off the registry's list
        Object.entries(added()).filter(
          ([id, h]) => (takesCode() || !hasCode(h)) && offWhy(id) === null,
        ),
      ),
    }
  : typeof self !== "undefined" && self.name
    ? JSON.parse(self.name)
    : { off: false, choices: {}, hosted: {} };
export const hosted = running.hosted;
/** The shared world is being played, from here on: another world takes a reload. Said on the page as it opens, and to the sim. */
export const playOnline = (sim?: (m: { type: "online" }) => void) => {
  running.online = true;
  sim?.({ type: "online" });
};
/** Are the parts read for the shared world? */
export const partsShared = () => !!running.shared;
export const isOnline = () => !!running.online;
/** For a worker that loads parts or plugins: new Worker(url, { type: 'module', name: workerName() }). Paints stay behind: only the page draws. So do the parts of mods that are off. */
export const workerName = (what = /^(parts|changes|buildings|items)\//) =>
  JSON.stringify({
    ...running,
    worlds: addedWorlds(),
    hosted: Object.fromEntries(
      Object.keys(hosted).map((id) => [id, forWorker(id, what)]),
    ),
  });
/** For a worker that needs the ground, and what mods build on it, but no parts. */
export const groundName = () => workerName(/^buildings\//);
/** An added mod as a worker gets it: what it needs to know of its parts and buildings. */
export const forWorker = (
  id: string,
  what = /^(parts|changes|buildings|items)\//,
): HostedMod => {
  const h = hosted[id];
  return {
    ...h,
    files: [],
    data:
      running.choices[id] === false
        ? {}
        : Object.fromEntries(
            Object.entries(h.data).filter(([f]) => what.test(f)),
          ),
  };
};
/** It is on from now on (manifests.ts, takeIn). */
export const nowOn = (id: string) => {
  running.choices[id] = true;
};
/** Is this mod switched on in this page? byDefault: what its plugin.json says. */
export const isOn = (id: string, byDefault: boolean) =>
  !running.off && (running.choices[id] ?? byDefault);
