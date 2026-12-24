/**
 * screens.ts: the address of the screen one is on, so that the browser's Back, Forward and Reload go by
 * screens: the title (no hash), #build, #build/crew, #build/infra, #build/open, #ships, #map, #sites, #fly,
 * #fly/map, and any of them with /settings behind it.
 *
 * Nothing that changes screens calls this. It asks presence.ts a few times a second where the player is, and writes
 * the history from that; so a new way from one screen to another needs nothing here.
 *
 * Who uses it: main.ts hands in what opens and closes each screen (wireScreens), and calls openScreen when the
 * page starts at an address, then trackScreens once the game is up.
 */
import { appMode, browsing, changing, infraOn, mapMode, picker } from "./ctx";
import { online } from "./online";
import { register, where } from "./presence";

const SCREENS = [
  "build",
  "build/crew",
  "build/infra",
  "build/open", // choosing a design to open
  "ships", // choosing one to launch, and the site
  "map", // looked at from the builder
  "sites", // the same, choosing the place of a new launch site
  "fly",
  "fly/map",
] as const;
type Screen = (typeof SCREENS)[number];
/** What an address says. screen null: the title. */
interface Place {
  screen: Screen | null;
  settings: boolean;
}
/** Kept with each entry. from: the address it was opened from, if that is the entry before it. */
interface Entry {
  from: string | null;
}

export interface ScreensHooks {
  titleUp: () => boolean;
  /** The page starts over at the address it has by now, with everything saved. Never returns. */
  restart: () => Promise<void>;
  menuOpen: () => boolean;
  setMenu: (open: boolean) => void;
  tab: () => "parts" | "crew";
  setTab: (tab: "parts" | "crew") => void;
  /** To the builder, from a flight, the map or the launch site. */
  toBuilder: () => Promise<void>;
  openInfra: () => Promise<void>;
  openMap: () => Promise<void>;
  newSite: () => Promise<void>;
  pickShip: (toOpen: boolean) => void;
  flyOn: () => Promise<void>;
  toggleMap: () => void;
}
let host: ScreensHooks;

/** The place an address names; null: none of ours (#login=…). */
export function placeOf(hash: string): Place | null {
  let s = hash.replace(/^#/, "");
  const settings = /(^|\/)settings$/.test(s);
  if (settings) s = s.replace(/\/?settings$/, "");
  if (!s) return { screen: null, settings };
  const screen = SCREENS.find((x) => x === s);
  return screen ? { screen, settings } : null;
}
const hashOf = (p: Place) =>
  [p.screen, p.settings && "settings"].filter(Boolean).join("/");

function screenNow(): Screen | null {
  switch (where()) {
    case "title":
      return null;
    case "infra":
      return "build/infra";
    case "sites":
      return "sites";
    case "map":
      return "map";
    case "flightMap":
      return "fly/map";
    case "ships":
      return picker?.opening ? "build/open" : "ships";
    case "builder":
      return host.tab() === "crew" ? "build/crew" : "build";
    default: // every other state is one of a flight's
      return "fly";
  }
}
const now = () => hashOf({ screen: screenNow(), settings: host.menuOpen() });
const url = (hash: string) =>
  location.pathname + location.search + (hash && `#${hash}`);

/** The address of the entry one is on. */
let at = "";
let going = false;
/** A step back was asked for, and hasn't come yet. */
let backing = false;
/** Opened over another screen, so leaving it for that one is a step back and not a step on. */
const over = (hash: string, under: string) =>
  hash.startsWith(`${under}/`) ||
  hash === "settings" ||
  (["ships", "map", "sites"].includes(hash) && !under.startsWith("fly"));

function look() {
  if (going || backing || changing) return;
  const is = now();
  if (is === at) return;
  const from = (history.state as Entry | null)?.from ?? null;
  if (over(at, is)) {
    if (from === is) {
      backing = true;
      history.back();
      return;
    }
    history.replaceState({ from: null } satisfies Entry, "", url(is));
  } else history.pushState({ from: at } satisfies Entry, "", url(is));
  at = is;
}

const until = async (f: () => boolean) => {
  while (!f()) await new Promise((r) => setTimeout(r, 50));
};
async function go(to: Place) {
  await until(() => !changing); // what is under way, or asked, comes first
  if (hashOf(to) === now()) return;
  if (host.menuOpen()) host.setMenu(false);
  if (to.screen !== screenNow()) {
    if (!to.screen || where() === "title") return host.restart(); // the title is only there at the start of a page
    await show(to.screen);
  }
  if (to.settings) host.setMenu(true);
}
async function show(to: Screen) {
  if (to === "fly" || to === "fly/map") {
    if (appMode !== "flight" || browsing) {
      if (browsing) await host.toBuilder();
      await host.flyOn();
    }
    if (appMode === "flight" && mapMode !== (to === "fly/map"))
      host.toggleMap();
    return;
  }
  if (to === "map" && browsing && !infraOn)
    return host.toBuilder().then(host.openMap);
  if (appMode !== "editor") await host.toBuilder();
  if (appMode !== "editor") return;
  picker?.close();
  if (to === "build/infra") await host.openInfra();
  else if (to === "map") await host.openMap();
  else if (to === "sites") await host.newSite();
  else if (to === "ships" || to === "build/open")
    host.pickShip(to === "build/open");
  else host.setTab(to === "build/crew" ? "crew" : "parts");
}

/** Called once by main.ts. */
export function wireScreens(hooks: ScreensHooks) {
  host = hooks;
  register({ name: "title", is: hooks.titleUp });
}
/** The page starts at an address: true if that screen is now up, behind the title. Otherwise it is the title's turn. */
export async function openScreen(): Promise<boolean> {
  const to = placeOf(location.hash);
  if (!to?.screen || online?.visiting()) return false; // (a visitor goes where the host is)
  try {
    await show(to.screen);
    if (to.settings) host.setMenu(true);
  } catch (e) {
    console.error(`Can't go on at #${hashOf(to)}`, e);
    return false;
  }
  return to.screen.startsWith("fly") === (appMode === "flight" && !browsing);
}
/** From here on the history follows the screens. */
export function trackScreens() {
  at = now();
  const is = placeOf(location.hash);
  if (!is || hashOf(is) !== at)
    history.replaceState({ from: null } satisfies Entry, "", url(at));
  addEventListener("popstate", () => {
    backing = false;
    const to = placeOf(location.hash);
    if (!to) return;
    at = hashOf(to);
    if (going) return; // the one under way looks again when it is done
    going = true;
    void (async () => {
      try {
        for (let p: Place | null = to; p;) {
          await go(p);
          const next = placeOf(location.hash);
          p = next && hashOf(next) !== hashOf(p) ? next : null;
        }
      } catch (e) {
        console.error(e);
      }
      going = false;
      // It couldn't be done, or the player thought better of it: the address says where they are.
      const is = now();
      if (is !== at)
        history.replaceState({ from: null } satisfies Entry, "", url(is));
      at = is;
    })();
  });
  setInterval(look, 200);
}
