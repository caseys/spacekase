import game from "../../game.json";
import { verdicts } from "../sim/bodies";
import {
  added,
  changed,
  choose,
  chosen,
  isOn,
  isOnline,
  modsOff,
  onSwitches,
  sharedFrom,
  type Choices,
} from "../plugins/choices";
import { hasCode } from "../plugins/code";
import { doesWhat, standsFor } from "../plugins/manifestCheck";
import {
  addMod,
  askCode,
  askOff,
  removeMod,
  versionAt,
} from "../plugins/install";
import {
  findGone,
  keptOpen,
  lostMods,
  markOff,
  offWhy,
  takesCode,
} from "../plugins/kept";
import { saveZip } from "../plugins/kspPack";
import { onPacking, packing } from "../plugins/packer";
import {
  onWatch,
  setWatch,
  staleMod,
  startWatching,
  watchState,
} from "../plugins/watch";
import {
  broke,
  notes,
  hasLooks,
  installed,
  isHosted,
  isLooks,
  forOnline,
  onByDefault,
  optionDefault,
  resolve,
  syncs,
  type Manifest,
} from "../plugins/manifests";
import {
  REGISTRY,
  barred,
  isHidden,
  type OurList,
  type OurMod,
} from "../plugins/modRegistry";
import { onTrouble } from "../gate/limits";
import { byMod, type Line } from "../gate/log";
import {
  hasWall,
  replacedBy,
  stopWall,
  stoppedWhy,
  switchOn as startAgain,
  turnOff,
} from "../gate/walled";
import { holdMenu } from "./holdMenu";
import { reasons } from "./modTrouble";
import { PartMenu, type MenuRow } from "./partMenu";
import { ask, button, el } from "./worlds";
import { online, type KspMod } from "../app/online";
import { getLacks, needsOf } from "./shipMods";
import { kspMods } from "../ksp/ckan";
import type { Lack } from "../vessel/shipFile";
import { addPanel, fetched } from "./kspPack";
import { ckanOffers } from "./ckanBrowse";
import { choice, findMods, icon, inShort, type OnOffer } from "./findMods";
import { initials, supportDetail } from "./modSupport";
import { modsIn, modSet, stale } from "../app/worldMods";
import { mayNeed } from "../app/applying";
import { settingsChanged } from "./quickSettings";
import type { BrowserStore, World } from "../world/store";

/** The mods there will be after a reload: those built in, and those kept from a web address or a KSP pack. */
function coming(kept = added()) {
  const next = new Map<string, Manifest>(
    [...installed].filter(([id]) => !isHosted(id)),
  );
  for (const [id, h] of Object.entries(kept))
    if (!next.has(id)) next.set(id, h.manifest);
  return next;
}
askCode(async (m, changed) => {
  if (changed !== undefined) {
    const at = URL.createObjectURL(
      new Blob([changed], { type: "text/plain;charset=utf-8" }),
    );
    const go = await ask(
      `Update ${m.name}?`,
      "Its code has changed.",
      ["Update", "Cancel"],
      { player: true, over: true, link: ["See the new code ↗", at] },
    );
    URL.revokeObjectURL(at);
    return go === 0;
  }
  return (
    (await ask(
      `Run the code in ${m.name}?`,
      `This mod has code, which runs walled off from the game and can only ask it for things. ${doesWhat(m) || "It only looks, shows things and keeps its own data."} It can't use the network${online ? ", reach your login or the online world" : ""}. Add it only if you trust who made it.`,
      ["Add it", "Cancel"],
      { player: true, over: true },
    )) === 0
  );
});

askOff(async (m) => {
  const l = await online?.ourMods.list().catch(() => null);
  return l ? barred(l, m) : null;
});

/** Versions newer than those the player has: of KSP mods from the catalog, and of those from a web address what is there now. */
let newer = new Map<string, KspMod>();
const there = new Map<string, string>();
/** The registry's, by id: mods made for this game. null: not known (yet). */
let ours: Map<string, OurMod> | null = null;
const isNew = (id: string) => {
  const has = added()[id];
  if (!has || watchState(id)) return null; // (a watched one is as new as its folder)
  if (has.sum || offWhy(id) !== null) {
    const now = ours?.get(id);
    return now && now.sum !== has.sum ? now.version : null;
  }
  if (!has.url) return newer.get(id)?.version ?? null;
  const v = there.get(id);
  return v && v !== has.manifest.version ? v : null;
};
/** Those that were taken off the registry's list go off here, their code at once, and the player is told, once. One that may be here again is free to be switched on. */
function takeOff(l: OurList) {
  const fresh: string[] = [];
  const has = added();
  // (and those the browser has dropped: they aren't to be fetched again)
  const all = [
    ...Object.entries(has).map(([id, h]) => ({
      id,
      url: h.url,
      sum: h.sum,
      name: h.manifest.name,
    })),
    ...lostMods(),
  ];
  for (const { id, url, sum, name } of all) {
    const was = offWhy(id);
    const why = barred(l, { id, url, sum });
    if (why === was) continue;
    markOff(id, why);
    if (why === null || was !== null) continue;
    if (has[id] && hasCode(has[id])) {
      stopWall(id, "It was taken off the list");
      turnOff(id); // (one away, or not started yet, stays off too)
    }
    fresh.push(`${name}: ${why}.`);
  }
  if (fresh.length) changed(); // an open list shows it
  if (fresh.length)
    void ask(
      "Taken off the list of SpaceKase mods",
      `${fresh.join("\n")}\n\nWe switched ${fresh.length > 1 ? "them" : "it"} off here. Parts stay until the game is reloaded, then ships that have them get stand-ins.`,
      ["OK"],
      { player: true, over: true },
    );
}
/** Ask the registry what was taken off. False: it can't be told now. */
async function lookAtList() {
  const l = await online?.ourMods.list().catch(() => null);
  if (l) takeOff(l);
  return !!l;
}
/** Has the player a mod from the registry? */
const anyListed = () =>
  Object.values(added()).some((h) => h.sum) || lostMods().some((m) => m.sum);
/** For the game, once it is up: what was taken off goes off without the list of mods being opened, then and about hourly after. */
export function watchList() {
  let looked = 0;
  const look = async () => {
    if (document.hidden || Date.now() - looked < 3_600_000 || !anyListed())
      return;
    if (await lookAtList()) looked = Date.now();
  };
  void look();
  setInterval(() => void look(), 300_000);
}
/** Ask the registry for its list, the catalog, and once a visit the addresses their mods came from. Only when the player looks at their mods. */
async function lookForNew(addresses: boolean) {
  const far = Object.entries(added()).filter(
    ([id, h]) => addresses && h.url && !h.sum && !there.has(id),
  );
  for (const [id] of far) there.set(id, "");
  const [ksp] = await Promise.all([
    kspMods().newer(),
    online?.ourMods.list().then(
      (l) => {
        ours = new Map(l.listed.map((m) => [m.id, m]));
        takeOff(l);
      },
      () => {
        /* asked again the next time */
      },
    ),
    ...far.map(async ([id, h]) =>
      there.set(id, (await versionAt(h.url, id)) ?? ""),
    ),
  ]);
  newer = ksp ?? new Map();
  count();
}
const ONLY_OWN =
  "It works in worlds of your own and on the title screen, not in the online world.";

const ago = (at: number) => {
  const s = Math.max(0, Math.round((performance.now() - at) / 1000));
  return s < 60
    ? `${s} s ago`
    : s < 3600
      ? `${Math.round(s / 60)} min ago`
      : `${Math.round(s / 3600)} h ago`;
};
/** One call of a mod, in few words: "Asked throttle", "Refused: Over 120 a second". */
const told = (l: Line) =>
  l.result === "done"
    ? `${l.kind === "news" ? "Heard" : "Asked"} ${l.what}`
    : `${l.result === "refused" ? "Refused" : "Failed"}: ${l.why ?? l.what}`;
/** On every button that opens the list. */
const badges: HTMLElement[] = [];
/** How many of the player's own are on in the world they are shown for. */
let areOn = 0;
const count = () => {
  const late = Object.keys(added()).filter(isNew).length;
  const news = late ? `${late} update${late === 1 ? "" : "s"}` : "";
  for (const b of badges)
    b.textContent = [areOn || "", news].filter(Boolean).join(" · ");
};

/** Opens the list of mods over whatever there is (set by the game). zip: one to fetch and look into, as if it had been picked there. */
export const modsScreen = {
  open: (_zip?: { url: URL; name: string }) => {},
  /** Load the page again with the mods there are now. */ reload: () =>
    location.reload(),
  /** Have these newly added mods in the game at once. False: they wait for a reload. */
  live: (_ids: string[]): Promise<boolean> => Promise.resolve(false),
  /** The open world, when there is one (set by the game): its name, and where its own choice of mods is kept. */
  /** The title before a world is open (set by it): where the worlds are, and the one that is to be opened. */
  title: null as null | { readonly shelf: BrowserStore; readonly id?: string },
  world: null as null | {
    readonly name: string;
    /** The mods its ships or places need, had or not. */ needed(): {
      id: string;
      name?: string;
      from?: string;
    }[];
    /** Of those, what isn't here. */ lacks(): Lack[];
    keep(mods: Record<string, boolean>): void;
  },
};

/** One that is off, and all there was of it was code in a wall: that has stopped. */
const quiet = (id: string) => {
  const files = isHosted(id) && added()[id]?.files;
  return (
    !!stoppedWhy(id) &&
    (isHosted(id)
      ? !!files && files.every((f) => f === "ui.js")
      : ONLY_CODE.has(id))
  );
};
/** Those of the open world that are not in the game yet as they were chosen. */
const waiting = () => {
  const on = modSet();
  return stale(null).filter((x) => (on[x] && offWhy(x) === null) || !quiet(x));
};
/** Cancelled, and there is no putting it back (another copy, one removed or taken off the list): it comes with the next load. */
const passed = new Set<string>();
const mark = (id: string) =>
  JSON.stringify([id, added()[id]?.at, offWhy(id), modSet()[id]]);
const pending = () =>
  modsScreen.world ? waiting().filter((x) => !passed.has(mark(x))) : [];
/** The switches that wait, as they are running. */
function putBack() {
  const on = modSet();
  const c = chosen();
  const set: Choices = {};
  for (const id of pending()) {
    const h = added()[id];
    // (code that may not run here is out of the page whatever its switch says)
    if (h && hasCode(h) && !takesCode()) continue;
    const m = installed.get(id);
    const runs = !!m && isOn(id, onByDefault(m));
    if (on[id] !== runs && offWhy(id) === null) set[id] = runs;
    if (!runs) continue;
    for (const o of m.options ?? []) {
      const key = `${id}/${o.id}`;
      const is = isOn(key, optionDefault(o));
      if (!isLooks(id, o.id) && (c[key] ?? optionDefault(o)) !== is)
        set[key] = is;
    }
  }
  if (Object.keys(set).length) {
    choose(set);
    modsScreen.world!.keep(modSet());
    // (one in a wall stopped at once, as it was switched off)
    for (const id of Object.keys(set))
      if (set[id] && hasWall(id) && stoppedWhy(id)) startAgain(id);
  }
  for (const id of pending()) passed.add(mark(id));
  settingsChanged();
}
mayNeed(() => pending().length > 0 && "reload", putBack);
/** What loading the game again with them costs, for beside Apply. */
let cost = "";
export const modsCost = () => (pending().length ? cost : "");

const ships = (n: number) => `${n} ship${n === 1 ? "" : "s"}`;
/** How many ships of the world being played have parts from a mod (set by the game once the world is open). */
export const shipsUsing = { of: (_id: string) => 0 };
/** Of ours, those the player took: they stay under Installed, on or off. */
const taken = (id: string) => `has:${id}`;
/** Of ours, those that are nothing but code in a wall: off, they are gone at once. */
const ONLY_CODE = new Set([
  "gremlins",
  "iron",
  "reach",
  "recorder",
  "reminders",
]);
const SEARCH = "M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0ZM21 21l-5-5";
/**
 * The list of mods, in the menu and on the title screen. Installed: those the player has, each with its switch for one world,
 * the open one or on the title any. CKAN and SpaceKase: those to be had there. On the title a switch is only kept: the game takes
 * them in as a world is started (firstSplash.ts). With a world open, what can't change at once asks: load again, or undo.
 * partsInUse: mods the rocket being built has parts from. reload: start again with the new choices.
 */
export function modsPanel(partsInUse: () => Set<string>, reload: () => void) {
  const root = el("div", "menu-mods");
  let busy = "";
  let saving = false;
  let said = { id: "", text: "", bad: false }; // busy: what is being fetched. said: how the last one went

  // ---- The world the switches are for
  /** On the title: the worlds there are, and the one chosen here (none: the one that is to be opened). */
  let worlds: World[] = [];
  let forWorld = "";
  const title = () => (modsScreen.world ? null : modsScreen.title);
  /** The world that isn't open whose mods are shown (null: the one that is open, or there is none). */
  const target = () =>
    (title() &&
      (worlds.find((w) => w.id === forWorld) ??
        worlds.find((w) => w.id === title()!.id))) ??
    null;
  /** What is switched is for the game as it runs, or comes to run. */
  const running = () => {
    const w = target();
    return !w || w.id === title()!.id;
  };
  async function lookAtWorlds() {
    const t = title();
    worlds =
      (await t?.shelf.list().catch(() => []))?.sort(
        (a, b) => b.saved - a.saved,
      ) ?? [];
    if (t && root.isConnected) draw();
  }
  /** Switches mods on or off there. */
  async function put(set: Choices) {
    const w = target();
    // (one without a set of its own goes by what the game has: that is about to change)
    const others = worlds.filter((x) => x !== w && !x.mods);
    for (const x of others) x.mods = modsIn(x);
    if (w) w.mods = { ...modsIn(w), ...set };
    if (running()) choose(set);
    if (!w) return modsScreen.world?.keep(modSet());
    const { shelf } = title()!;
    for (const x of others) await shelf.change(x.id, { mods: x.mods });
    await shelf.change(w.id, { mods: w.mods });
    const c = await shelf.load(w.id);
    if (c) online?.kept.changed(c);
  }
  /** A mod that wasn't here before is on in this world alone; with no world yet, in those to come. */
  function cameIn(id: string) {
    const only = !!modsScreen.world || !!target();
    choose({ [id]: running(), [`only:${id}`]: only });
    void put({ [id]: true });
  }

  /** The mods of the account that are being brought back, once a visit. */
  const account = el("div", "mod-note");
  account.setAttribute("role", "status");
  let fetching = false;
  let fromAccount = false;
  async function bringBack() {
    if (fromAccount || !online) return;
    fromAccount = true;
    const stop = new AbortController();
    addEventListener(
      "pagehide",
      (e: PageTransitionEvent) => e.persisted || stop.abort(),
      {
        once: true,
      },
    );
    await online.kspMods.restore((text, done, of) => {
      account.textContent = of ? `${text} ${done}/${of}` : text;
      if (!fetching) {
        fetching = true;
        if (root.isConnected && tab === "installed") draw();
      }
    }, stop.signal);
    fetching = false;
    if (root.isConnected && tab === "installed") draw();
  }

  type Tab = "installed" | OnOffer["from"];
  let tab: Tab | "" = "";
  const fresh = addPanel(
    root,
    (id) => {
      if (id) cameIn(id);
      draw();
      void look(false);
      if (id) void offerNeeds(id).then(() => settle(id, () => putOff(id)));
    },
    () => root.closest(".sp-mods, #menu")?.scrollTo(0, 0),
  );

  // ---- What there is to be had
  const outcome = (id: string) =>
    busy === id
      ? [el("span", "", saving ? "Exporting…" : "Fetching…")]
      : said.id === id && said.text
        ? [el("span", said.bad ? "mod-bad" : "", said.text)]
        : [];
  /** The registry's: those built into the game, and those to be fetched from their makers. */
  function oursThere(): OnOffer[] {
    const built = [...REGISTRY.values()]
      .filter((r) => !r.hidden && (installed.has(r.id) || r.url))
      .map((r) => ({
        ...r,
        sum: undefined,
        can: installed.get(r.id)?.can,
        replaces: installed.get(r.id)?.replaces,
      }));
    const listed = [...(ours?.values() ?? [])].map((m) => ({
      ...m,
      description: m.about,
    }));
    return [...built, ...listed].map((m) => ({
      id: m.id,
      from: "SpaceKase",
      name: m.name,
      about: m.description,
      line: m.replaces?.length
        ? `Replaces ${standsFor(m)} · ${REGISTRY.get(m.id)?.line ?? inShort(m.description)}`
        : REGISTRY.get(m.id)?.line,
      by: m.author,
      version: m.version,
      more: doesWhat(m),
      get: {
        label: "Add",
        act: () => (m.url ? get(m.id, m.url, m.sum) : takeOurs(m.id)),
      },
    }));
  }
  async function takeOurs(id: string) {
    choose({ [taken(id)]: true, [`only:${id}`]: true });
    await put({ [id]: true });
    draw();
    await settle(id, async () => {
      choose({ [taken(id)]: false });
      await putOff(id);
    });
  }
  function stateOf(o: OnOffer) {
    if (o.from === "SpaceKase") {
      if (!mine(o.id)) return "";
      return isNew(o.id) ? "Update" : "Added";
    }
    const { idOf } = kspMods();
    const id = Object.keys(added()).find((x) => idOf(x) === o.id);
    return !id ? "" : newer.has(id) ? "Update" : "Added";
  }
  const page = (m: { id: string; name: string; page: string }) => {
    window.open(m.page, "_blank", "noopener,noreferrer");
    said = {
      id: m.id,
      bad: false,
      text: "Download its zip there, then drop it here.",
    };
    draw();
  };
  const offers = online
    ? online.kspMods.offers
    : (_take: unknown, open: typeof page) => ckanOffers(open);
  const finder = findMods(
    oursThere,
    offers ? () => offers(take, page) : null,
    stateOf,
    outcome,
  );

  /** Newer versions show once it is known of them, unless the keyboard is in here: that would lose its place. */
  async function look(addresses: boolean) {
    await lookForNew(addresses);
    if (!root.isConnected) return;
    if (tab && tab !== "installed") finder.show(tab, words);
    else if (!root.contains(document.activeElement)) draw();
  }
  /** To the tab where mods like that are to be had. */
  function toAdd(to: Tab = offers ? "CKAN" : "SpaceKase") {
    if (tab === to) return;
    goTo(to);
    root.closest(".sp-mods, #menu")?.scrollTo(0, 0);
    root.scrollTo(0, 0);
    root
      .querySelector<HTMLElement>(".mod-tabs [aria-selected=true]")
      ?.focus({ preventScroll: true });
  }
  function goTo(to: Tab) {
    tab = to;
    words = input.value = "";
    searching = false;
    draw(true);
  }
  /** All that the open world lacks, had in one go: on in it alone. */
  async function getMissing() {
    const w = modsScreen.world!;
    const got = await getLacks(`${w.name} needs more mods`, "", w.lacks(), {
      go: "Put them in",
      came: cameIn,
    });
    if (Array.isArray(got) && !(await modsScreen.live(got)))
      return modsScreen.reload();
    if (root.isConnected) draw();
  }

  /** Fetch a KSP mod's zip, and show its parts to tick. */
  function take(zip: { url: URL; name: string }) {
    toAdd();
    fresh.take(zip);
  }

  /** Something that takes a while with one mod: its row says so, and how it went. */
  async function working(id: string, what: () => Promise<string>) {
    if (busy) return;
    busy = id;
    said = { id: "", text: "", bad: false };
    draw();
    try {
      said = { id, bad: false, text: await what() };
    } catch (e) {
      said = { id, bad: true, text: `${(e as Error).message}.` };
    }
    busy = "";
    saving = false;
    draw();
  }
  /** One was added: the mods it can't work without, if it is on. */
  async function offerNeeds(id: string) {
    readAll();
    const lacks = want(id) ? needsOf(id) : [];
    if (!lacks.length) return;
    await getLacks(
      `${name(id)} needs more mods`,
      "It doesn't work without them.",
      lacks,
      { close: "Not now", go: "Done", came: cameIn },
    );
    if (root.isConnected) draw();
  }
  /** Fetch a mod the registry offers, or a newer copy of one. */
  async function get(id: string, from: string, sum?: string) {
    const had = !!added()[id];
    await working(id, async () => {
      const before = added();
      const m = await addMod(from, id, undefined, sum);
      if (!before[m.id]) cameIn(m.id);
      return fetched(before, m);
    });
    if (said.bad || !added()[id]) return;
    await offerNeeds(id);
    await settle(id, had ? undefined : () => putOff(id));
  }
  /** Writes an added mod out as a zip, in the game's own format. */
  const save = (id: string) =>
    working(id, async () => {
      saving = true;
      const { shareable } = await saveZip(id);
      return shareable
        ? "Exported."
        : "Exported. Over 64 MB: it can be added from a file, not from a web address.";
    });

  // ---- What is known of a mod
  let kept = added();
  let next = coming(kept);
  /** As the switches stand for the world they are for. */
  let on: Record<string, boolean> = {};
  const want = (id: string) => next.has(id) && !!on[id] && offWhy(id) === null;
  const name = (id: string) =>
    REGISTRY.get(id)?.name ?? (next.get(id) ?? installed.get(id))?.name ?? id;
  const about = (id: string) =>
    REGISTRY.get(id)?.description ?? next.get(id)?.description ?? "";
  const fromWeb = (id: string) =>
    kept[id] && next.get(id) === kept[id].manifest ? kept[id] : null;
  /** Is it one of the player's: added, or of ours one that is there from the start or was taken? */
  const mine = (id: string) => {
    const m = next.get(id);
    if (!m || isHidden(id)) return false;
    return !!fromWeb(id) || onByDefault(m) || want(id) || !!chosen()[taken(id)];
  };
  const itsWorlds = (id: string) =>
    want(id) ? verdicts.filter((v) => v.id.startsWith(`${id}.`)) : [];
  function readAll() {
    kept = added();
    next = coming(kept);
    const w = target();
    on = w ? modsIn(w) : modSet();
    areOn = [...next.keys()].filter((id) => mine(id) && want(id)).length;
  }

  /** What stands in the way of it, in full. */
  function troubles(id: string, problem?: string): string[] {
    const halted = want(id) ? stoppedWhy(id) : null;
    const failed = want(id) && broke.get(id);
    const off = fromWeb(id) && offWhy(id);
    const [first, ...rest] = (want(id) && notes.get(id)) || [];
    return [
      off ? `Taken off the list, so it is off. ${off}.` : "",
      problem ? `Won't load. ${problem}.` : "",
      halted ? `Stopped. ${halted}.` : "",
      failed ? `Failed. ${failed}` : "",
      ...(fromWeb(id)?.left ?? []).map((x) => `Left out: ${x}.`),
      first
        ? `${first}${/[.?]$/.test(first) ? "" : "."}${rest.length ? ` And ${rest.length} more, in the browser's console.` : ""}`
        : "",
      ...itsWorlds(id).flatMap((v) =>
        v.wrong ? [`${v.name} isn't there: ${v.wrong}.`] : [],
      ),
    ].filter(Boolean);
  }
  /** The line under its name: the most important there is to say. */
  function line(id: string) {
    const m = next.get(id)!;
    const web = fromWeb(id);
    const runs = installed.has(id) && isOn(id, onByDefault(m));
    if (!title() && runs && !want(id) && !stoppedWhy(id))
      return "Stops when the game starts again";
    const parts = m.support?.parts.reduce((a, b) => a + b, 0);
    const from = !web
      ? ""
      : kspMods().idOf(id)
        ? "from CKAN"
        : web.sum
          ? ""
          : web.url
            ? `from ${new URL(web.url).host}`
            : "from a file";
    const used = modsScreen.world ? shipsUsing.of(id) : 0;
    const by = running() && want(id) ? replacedBy(id) : null;
    if (by) return `${name(by)} does its work`;
    if (staleMod(id)) return `${name(id)} changed. Reload the game to see it`;
    if (watchState(id))
      return `Watching its ${kept[id]?.url ? "address" : "folder"}: changes load as you save`;
    return [
      m.replaces?.length ? `Replaces ${standsFor(m)}` : "",
      used ? `${ships(used)} here use${used === 1 ? "s" : ""} it` : "",
      parts
        ? `${parts} part${parts === 1 ? "" : "s"}`
        : (REGISTRY.get(id)?.line ?? inShort(about(id))),
      from,
    ]
      .filter(Boolean)
      .join(" · ");
  }

  /** A newer version of one the player added: how to have it. */
  function update(id: string) {
    const web = fromWeb(id)!;
    const ksp = !web.url && newer.get(id);
    if (ksp)
      return ksp.url
        ? take({ url: ksp.url, name: ksp.name })
        : page({ id, name: ksp.name, page: ksp.page });
    // (from the registry: only what it lists, and if it no longer does, the same again)
    const now = web.sum || offWhy(id) !== null ? ours?.get(id) : null;
    void get(id, now?.url ?? web.url, now?.sum ?? web.sum);
  }
  async function remove(id: string) {
    const web = fromWeb(id);
    if (!web) {
      const was = want(id);
      choose({ [taken(id)]: false });
      await put({ [id]: false });
      if (running() && hasWall(id)) turnOff(id);
      draw();
      return settle(id, async () => {
        choose({ [taken(id)]: true });
        await put({ [id]: was });
        if (hasWall(id)) startAgain(id);
      });
    }
    if (!web.url) {
      // from a file: there is nowhere to get it again
      const n = shipsUsing.of(id);
      const go = await ask(
        `Remove ${name(id)}?`,
        `It came from a file, and can only be added again from that file.${n ? ` ${n === 1 ? "A ship uses" : `${n} ships use`} its parts, and can't be flown until it is back.` : ""}`,
        ["Remove", "Cancel"],
        { player: true },
      );
      if (go !== 0) return;
    }
    try {
      await removeMod(id);
      kspMods().removed(id);
      said = { id: "", text: "", bad: false };
    } catch {
      said = {
        id,
        text: "This browser didn't let it go. Reload and try again.",
        bad: true,
      };
    }
    draw();
    await settle(id);
  }
  /** A letter to us, for the player to finish: which mod it is, and nothing about them. */
  const report = (id: string, version: string) => {
    const is = `${id} ${version}`;
    const a = document.createElement("a");
    a.href = `mailto:${game.policies.contact}?subject=${encodeURIComponent(`Report a mod: ${is}`)}&body=${encodeURIComponent(`Mod: ${is}\n\nWhat is wrong with it:\n`)}`;
    a.click();
  };
  /** Off again, as if it hadn't been added. */
  const putOff = (id: string) => put({ [id]: false });
  /**
   * A change was made with a world open: in at once if it can be, else the player chooses, to load the game again or to have it as
   * it was. undo: none where there is no way back. On the title there is nothing to do yet.
   */
  async function settle(id: string, undo?: () => unknown) {
    if (title()) return;
    readAll();
    const all = waiting();
    if (!all.length) return settingsChanged();
    if (await modsScreen.live(all)) {
      settingsChanged();
      return draw();
    }
    PartMenu.shared.hide();
    const used = partsInUse();
    const lost = all.filter((x) => !want(x) && used.has(x)).map(name);
    const says = [
      ...all.map((x) => {
        const n = want(x) ? 0 : shipsUsing.of(x);
        return n
          ? `${ships(n)} here ${n === 1 ? "has" : "have"} parts from ${name(x)}, and ${n === 1 ? "gets" : "get"} stand-ins while it is off.`
          : "";
      }),
      lost.length
        ? `The rocket you're building has parts from ${lost.join(" and ")} and won't open without them. Save it first to keep it.`
        : "",
    ];
    cost = says.filter(Boolean).join("\n");
    // (the menu has its Apply; the title of an open world has none)
    if (root.closest("#menu")) return settingsChanged();
    const go = await ask(
      `${name(id)} needs a reload`,
      cost,
      ["Reload", undo ? "Undo" : "Later"],
      { player: true, over: true },
    );
    if (go === 0) return reload();
    await undo?.();
    if (root.isConnected) draw();
  }
  /** Switches one on or off. Switching one on brings along what it needs. */
  async function flip(id: string, to: boolean) {
    const set: Choices = {};
    const also = (x: string) => {
      if (x in set || !next.has(x) || isHidden(x)) return;
      set[x] = to;
      if (to) next.get(x)!.needs?.forEach(also);
    };
    also(id);
    const now = running();
    const was = Object.fromEntries(Object.keys(set).map((x) => [x, !!on[x]]));
    if (!fromWeb(id)) choose({ [taken(id)]: true });
    await put(set);
    // A mod in a wall stops at once.
    if (now)
      for (const x of Object.keys(set))
        if (!to && hasWall(x)) turnOff(x);
        else if (to && stoppedWhy(x)) startAgain(x);
    draw();
    root.querySelector<HTMLElement>(`[data-mod="${CSS.escape(id)}"]`)?.focus();
    await settle(id, async () => {
      await put(was);
      for (const x of Object.keys(was))
        if (was[x] && hasWall(x)) startAgain(x);
        else if (!was[x] && hasWall(x)) turnOff(x);
    });
  }

  /** Its own switches. One that only changes looks or sound may be on from a player played with: shown on, and turned off for them only. */
  function options(id: string): MenuRow[] {
    const m = next.get(id)!;
    if (!want(id) || !running()) return [];
    const c = chosen();
    const rows = (m.options ?? []).map((o): MenuRow => {
      const key = `${id}/${o.id}`;
      const own = c[key] ?? optionDefault(o);
      const agency = !own && isLooks(id, o.id) ? sharedFrom(key) : null;
      return {
        kind: "toggle",
        label: agency
          ? `${o.name}, from ${online?.nameOf(agency) ?? "another agency"}`
          : o.name,
        on: own || !!agency,
        act() {
          if (agency) online?.turnOffFrom(agency, key);
          else choose({ [key]: !own });
          draw();
          if (!agency) void settle(id, () => choose({ [key]: own }));
        },
      };
    });
    if (online && hasLooks(id) && forOnline(m))
      rows.push(
        {
          kind: "toggle",
          label: "Sync with players you play with",
          on: syncs(id),
          act: () => choose({ [`sync:${id}`]: !syncs(id) }),
        },
        {
          kind: "info",
          text: "What only changes looks or sound goes to them, and theirs come to you, until you stop playing together. Your own settings are never changed.",
        },
      );
    return rows;
  }
  /** Everything about it, and what can be done with it. */
  function menuOf(id: string, problem?: string) {
    const m = next.get(id);
    if (!m) return null;
    const r = REGISTRY.get(id);
    const web = fromWeb(id);
    const by = [
      r?.author ?? m.author,
      m.version !== "?" && `v${m.version}`,
      web?.sum
        ? "from the list of SpaceKase mods"
        : web && (web.url ? `from ${new URL(web.url).host}` : "from a file"),
    ];
    const info = (text: string, warn = false): MenuRow => ({
      kind: "node",
      key: text,
      make: () => el("div", `mod-says${warn ? " warn" : ""}`, text),
    });
    const does = (label: string, act: () => unknown): MenuRow => ({
      kind: "button",
      label,
      act() {
        PartMenu.shared.hide();
        void act();
      },
    });
    const calls = byMod(id);
    const { support } = m;
    const tell = web && online?.kspMods.ask(id);
    const watched = web ? watchState(id) : null;
    return {
      title: name(id),
      sub: by.filter(Boolean).join(" · "),
      rows: [
        ...[
          about(id),
          doesWhat(m),
          m.runs ? `Runs in: ${m.runs.join(", ")}.` : "",
          online && !forOnline(m) ? ONLY_OWN : "",
          ...itsWorlds(id).flatMap((v) =>
            v.notes.map((n) => `${v.name}: ${n}.`),
          ),
        ]
          .filter(Boolean)
          .map((x) => info(x)),
        ...troubles(id, problem).map((x) => info(x, true)),
        ...(support
          ? [
              {
                kind: "node",
                key: `support ${id}`,
                make: () => supportDetail(support),
              } as const,
            ]
          : []),
        ...options(id),
        ...(watched === null
          ? []
          : [
              {
                kind: "toggle",
                label: "Watch for changes",
                on: watched,
                act: () => void setWatch(id, !watched).then(() => draw()),
              } as const,
            ]),
        ...(web && isNew(id)
          ? [does(`Update to v${isNew(id)}`, () => update(id))]
          : web?.url && offWhy(id) === null
            ? [does("Fetch it again", () => update(id))]
            : []),
        ...(tell ? [does("Does it work?", tell)] : []),
        ...(web ? [does("Export", () => save(id))] : []),
        ...(web || (!onByDefault(m) && chosen()[taken(id)])
          ? [does("Remove", () => remove(id))]
          : []),
        ...(web && game.policies.contact
          ? [does("Report this mod", () => report(id, m.version))]
          : []),
        // What the game refused or the mod failed at, lately, from the gate's log.
        ...(want(id) && reasons(id).length
          ? [
              { kind: "heading", text: "Refused or failed lately" } as const,
              ...reasons(id).map((x) => info(x)),
            ]
          : []),
        ...(calls.length
          ? [
              { kind: "heading", text: "Last calls" } as const,
              ...calls.map((l) => info(`${told(l)} · ${ago(l.at)}`)),
            ]
          : []),
      ],
    };
  }

  function row(id: string, problem?: string) {
    const m = next.get(id)!;
    const r = el("div", "mod-row mod-own");
    const text = el("div", "mod-text");
    const [bad] = troubles(id, problem);
    const late = fromWeb(id) && isNew(id);
    const how = outcome(id);
    text.append(
      el("b", "", name(id)),
      ...(how.length
        ? how
        : [
            bad
              ? el("span", "mod-bad", bad)
              : late
                ? button(`Update to v${late}`, () => update(id), "mod-late")
                : el("span", "mod-line", line(id)),
          ]),
    );
    const more = button("⋯", () => {}, "mod-more-b");
    more.setAttribute("aria-label", `More about ${name(id)}`);
    more.setAttribute("aria-haspopup", "menu");
    const menu = (x: number, y: number) =>
      PartMenu.shared.show(x, y, () => menuOf(id, problem));
    more.onclick = () => {
      const at = more.getBoundingClientRect();
      menu(at.right - 292, at.bottom - 4);
    };
    holdMenu(r, menu);
    r.append(initials(name(id)), text);
    if (isOnline() && !forOnline(m))
      r.append(el("span", "mod-has", "Own worlds only"));
    else {
      const halted = running() && want(id) ? stoppedWhy(id) : null;
      const shown = want(id) && !halted;
      const b = button(
        shown ? "On" : "Off",
        async () => {
          // Stopped this time round: on starts it again, and nothing else changes.
          if (!halted) return flip(id, !want(id));
          startAgain(id);
          draw();
        },
        `tog${shown ? " on" : ""}`,
      );
      b.dataset.mod = id;
      b.disabled = offWhy(id) !== null;
      b.setAttribute("role", "switch");
      b.setAttribute("aria-checked", String(shown));
      b.setAttribute("aria-label", name(id));
      r.append(b);
    }
    r.append(more);
    return r;
  }
  /** One that isn't here, and the way to have it. */
  function goneRow(
    label: string,
    id: string,
    bad: string,
    acts: HTMLElement[],
  ) {
    const r = el("div", "mod-row");
    const text = el("div", "mod-text");
    text.append(el("b", "", label), el("span", "mod-bad", bad), ...outcome(id));
    r.append(initials(label), text, ...acts);
    return r;
  }
  function again(label: string, what: string, act: () => void | Promise<void>) {
    const b = button(what, act, "mod-get");
    b.setAttribute("aria-label", `${what} ${label}`);
    b.disabled = !!busy;
    return b;
  }
  /** Added once, and dropped by the browser since. */
  const dropped = () =>
    lostMods().map(({ id, name, url }) =>
      goneRow(
        name,
        id,
        `This browser has dropped it.${url ? "" : " Add its zip or folder again."}`,
        [
          ...(url ? [again(name, "Add again", () => get(id, url))] : []),
          again(name, "Remove", () =>
            removeMod(id)
              .then(() => kspMods().removed(id))
              .finally(draw),
          ),
        ],
      ),
    );
  /** What the open world needs and the player hasn't got. */
  const lacking = () =>
    !modsScreen.world || !keptOpen()
      ? []
      : modsScreen.world
          .needed()
          .filter((m) => !next.has(m.id))
          .map(({ id, name: was, from }) => {
            const used = shipsUsing.of(id);
            const lost = lostMods().find((m) => m.id === id);
            const our = ours?.get(id);
            const url =
              our?.url ??
              REGISTRY.get(id)?.url ??
              (lost?.url || (from?.startsWith("https:") ? from : ""));
            const label = our?.name ?? REGISTRY.get(id)?.name ?? was ?? id;
            const ksp = !url && id.startsWith("ksp-");
            return goneRow(
              label,
              id,
              `Missing. ${used ? `${ships(used)} here use${used === 1 ? "s" : ""} it` : "Something here is at one of its worlds"}.${url || ksp ? "" : " Add its zip or folder."}${url && !our ? ` From ${new URL(url, location.href).host}.` : ""}`,
              [
                url
                  ? again(label, "Add", () => get(id, url, our?.sum))
                  : ksp
                    ? again(label, "Get", getMissing)
                    : again(label, "Find", () => toAdd()),
              ],
            );
          });

  // ---- The line on top: the tabs, what the list is chosen by, and the search
  let words = "";
  let searching = false;
  const input = document.createElement("input");
  Object.assign(input, { type: "search", enterKeyHint: "search" });
  const field = el("form", "mod-search");
  field.innerHTML = icon(SEARCH);
  field.append(input);
  const closeSearch = () => {
    if (!searching) return;
    searching = false;
    draw();
    root.querySelector<HTMLElement>(".mod-find-b")?.focus();
  };
  input.oninput = () => {
    words = input.value.trim().toLowerCase();
    draw();
  };
  input.onblur = () => {
    // (not as the line is drawn again with it)
    if (!words)
      setTimeout(() => field.contains(document.activeElement) || closeSearch());
  };
  field.addEventListener("submit", (e) => {
    e.preventDefault();
    closeSearch();
  });
  const pictured = (label: string, d: string, act: () => void, cls: string) => {
    const b = button("", act, cls);
    b.innerHTML = icon(d);
    b.setAttribute("aria-label", label);
    b.title = label;
    return b;
  };
  /** More ways to add one, under the list. */
  const foot = el("div", "mod-foot");
  foot.append(
    button("From a file", fresh.pick),
    button("From an address", fresh.ask),
  );
  if (online)
    foot.append(button("Submit your mod", () => online!.ourMods.submit()));
  /** The world the switches are for, where there is a choice. */
  function forWhich(): HTMLElement[] {
    if (worlds.length < 2 || !target()) return [];
    const label = el("span", "mod-on", "On in");
    const { root: pick, s } = choice(
      "On in",
      worlds.map((w) => new Option(w.name, w.id)),
      (id) => {
        forWorld = id;
        draw();
      },
    );
    s.value = target()!.id;
    return [label, pick];
  }
  function head() {
    const bar = el("div", "mod-seg");
    const tabs = el("div", "mod-tabs");
    tabs.setAttribute("role", "tablist");
    for (const [id, label] of [
      ["installed", "Installed"],
      ...(offers ? [["CKAN", "CKAN"] as const] : []),
      ["SpaceKase", "SpaceKase"],
    ] as const) {
      const t = button(label, () => goTo(id));
      t.setAttribute("role", "tab");
      t.setAttribute("aria-selected", String(tab === id));
      tabs.append(t);
    }
    bar.append(tabs);
    const what = `Search ${tab === "installed" ? "installed mods" : tab}`;
    input.setAttribute("aria-label", what);
    if (searching) bar.append(field);
    else {
      bar.append(
        el("span", "gap"),
        ...(tab === "installed" ? forWhich() : finder.tools()),
      );
      if (words) {
        const b = button(
          "",
          () => {
            words = input.value = "";
            draw();
            root.querySelector<HTMLElement>(".mod-find-b")?.focus();
          },
          "mod-find-b mod-word",
        );
        b.innerHTML = icon("M6 6l12 12M18 6 6 18");
        b.prepend(el("span", "", input.value.trim()));
        b.setAttribute("aria-label", `Stop looking for ${words}`);
        bar.append(b);
      } else if (tab !== "installed" || has())
        bar.append(
          pictured(
            what,
            SEARCH,
            () => {
              searching = true;
              draw();
              input.focus();
            },
            "mod-ic mod-find-b",
          ),
        );
    }
    return bar;
  }
  /** Is there anything under Installed? */
  const has = () =>
    [...next.keys()].some(mine) || !!lostMods().length || !!lacking().length;
  /** Nothing is installed: where to get some. */
  function nothing() {
    const e = el("div", "mod-none");
    const to = (id: OnOffer["from"]) => button(id, () => toAdd(id), "mod-link");
    const how = el("div", "");
    how.append(
      "Install from ",
      to("SpaceKase"),
      ...(offers ? [" or ", to("CKAN"), " registries"] : []),
      ", or use the options below",
    );
    e.append(el("b", "", "No mods installed"), how);
    return e;
  }

  function theirs() {
    if (!has()) return nothing();
    const { problems } = resolve((m) => want(m.id), next);
    const rows = [
      ...lacking(),
      ...dropped(),
      ...[...next.keys()]
        .filter(mine)
        .sort((a, b) => name(a).localeCompare(name(b)))
        .map((id) => row(id, problems.get(id))),
    ];
    const list = el("div", "mod-list");
    const fit = rows.filter((r) =>
      r.querySelector(".mod-text")!.textContent.toLowerCase().includes(words),
    );
    list.append(...(fit.length ? fit : [el("div", "mod-note", "None found.")]));
    return list;
  }
  /** chosenNow: the page was. */
  function draw(chosenNow = false) {
    readAll();
    count();
    tab ||= "installed";
    const top = root.querySelector(".mod-list")?.scrollTop ?? 0;
    const notes = [
      ...(modsOff
        ? [el("div", "mod-note", "The game started with every mod off.")]
        : []),
      ...(keptOpen()
        ? []
        : [
            el(
              "div",
              "mod-note mod-bad",
              "The mods you added couldn't be opened. Reload to try again.",
            ),
          ]),
      ...(packing()
        ? [
            el(
              "div",
              "mod-note",
              `Packing pictures: ${packing()!.done} of ${packing()!.of} models`,
            ),
          ]
        : []),
    ];
    // (what is drawn anew mustn't take the keyboard from who is typing or choosing)
    const held = root.contains(document.activeElement)
      ? (document.activeElement as HTMLElement)
      : null;
    if (tab !== "installed") {
      const first = !root.contains(finder.root);
      finder.show(tab, words, first || chosenNow);
      root.replaceChildren(head(), ...notes, fresh.root, finder.root, foot);
      held?.focus({ preventScroll: true });
      return;
    }
    const list = theirs();
    root.replaceChildren(
      head(),
      ...(fetching ? [account] : []),
      ...notes,
      fresh.root,
      list,
      foot,
    );
    held?.focus({ preventScroll: true });
    list.scrollTop = top;
  }
  const redraw = () => {
    if (
      root.isConnected &&
      tab === "installed" &&
      !root.contains(document.activeElement)
    )
      draw();
  };
  onSwitches(redraw); // what came from another player
  onTrouble(redraw); // a mod stopped, or was let be
  onWatch(redraw); // a mod being worked on was saved
  onPacking(redraw);
  startWatching();
  return {
    root,
    show() {
      forWorld = "";
      draw();
      void lookAtWorlds();
      void look(true);
      void bringBack();
    },
    take,
    /** Another world is chosen on the title: its mods are the ones shown, and counted. */
    chosen() {
      forWorld = "";
      void lookAtWorlds();
    },
    /** Ask for the mods the browser has dropped. open: show this list. */
    async askLost(open: () => void) {
      const LATER = "spacerace.mods.later";
      await findGone();
      if (lostMods().some((m) => m.sum)) await lookAtList();
      const all = lostMods().filter((m) => offWhy(m.id) === null);
      const ids = all.map((m) => m.id).join();
      try {
        if (sessionStorage.getItem(LATER) === ids) return;
        sessionStorage.setItem(LATER, ids); // asked once a visit
      } catch {
        /* private mode */
      }
      if (!all.length) return;
      const names = all.map((m) => m.name).join(", ");
      const it = all.length > 1 ? "them" : "it";
      const i = await ask(
        `${names}: gone from this browser`,
        `The browser has dropped ${it}. Add ${it} again to go on using ${it}.`,
        ["Add again", "Not now"],
        { player: true },
      );
      if (i === 0) open();
    },
    /** A button that opens the list: it says how many are on, and when mods the player added have newer versions. */
    mark(b: HTMLElement) {
      readAll();
      const n = el("span", "mod-count");
      b.append(n);
      badges.push(n);
      count();
      return b;
    },
  };
}
