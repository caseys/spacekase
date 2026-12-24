import { verdicts } from "../sim/bodies";
import {
  added,
  choose,
  chosen,
  hosted,
  isOn,
  isOnline,
  modsOff,
  onSwitches,
  sharedFrom,
  type Choices,
} from "../plugins/choices";
import { askedFor } from "../plugins/manifestCheck";
import { addMod, askCode, removeMod, versionAt } from "../plugins/install";
import { findGone, keptOpen, lostMods } from "../plugins/kept";
import { saveZip } from "../plugins/kspPack";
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
import { REGISTRY } from "../plugins/modRegistry";
import { onTrouble } from "../gate/limits";
import { byMod, countsOf, lastBy, type Line } from "../gate/log";
import {
  hasWall,
  stoppedWhy,
  switchOn as startAgain,
  turnOff,
} from "../gate/walled";
import { holdMenu } from "./holdMenu";
import { info, titled } from "./info";
import { reasons } from "./modTrouble";
import { PartMenu } from "./partMenu";
import { ask, button, el } from "./worlds";
import { online, type KspMod } from "../app/online";
import { getLacks } from "./shipMods";
import { kspMods } from "../ksp/ckan";
import type { Lack } from "../vessel/shipFile";
import { addPanel, fetched } from "./kspPack";
import { initials, supportBlock, supportHead } from "./modSupport";
import { modSet } from "../app/worldMods";

/** The mods there will be after a reload: those built in, and those kept from a web address or a KSP pack. */
function coming(kept = added()) {
  const next = new Map<string, Manifest>(
    [...installed].filter(([id]) => !isHosted(id)),
  );
  for (const [id, h] of Object.entries(kept))
    if (!next.has(id)) next.set(id, h.manifest);
  return next;
}
askCode(
  async (m) =>
    (await ask(
      `Run the code in ${m.name}?`,
      `This mod has code, which runs walled off from the game and can only ask it for things. ${askedFor(m)} It can't use the network${online ? ", reach your login or the online world" : ""}. Add it only if you trust who made it.`,
      ["Add it", "Cancel"],
      true,
    )) === 0,
);

/** Versions newer than those the player has: of KSP mods from the catalog, and of those from a web address what is there now. */
let newer = new Map<string, KspMod>();
const there = new Map<string, string>();
const isNew = (id: string) => {
  const has = added()[id];
  if (!has) return null;
  if (!has.url) return newer.get(id)?.version ?? null;
  const v = there.get(id);
  return v && v !== has.manifest.version ? v : null;
};
/** Ask the catalog, and where the player looks at the list, once a visit, the addresses their mods came from. */
async function lookForNew(addresses: boolean) {
  const far = Object.entries(added()).filter(
    ([id, h]) => addresses && h.url && !there.has(id),
  );
  for (const [id] of far) there.set(id, "");
  const [ksp] = await Promise.all([
    kspMods().newer(),
    ...far.map(async ([id, h]) =>
      there.set(id, (await versionAt(h.url, id)) ?? ""),
    ),
  ]);
  newer = ksp ?? new Map();
  count();
}
let looked = false;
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
/** What a mod did last, or null. */
function lastThing(id: string) {
  const l = lastBy(id);
  if (l) return `${told(l)} · ${ago(l.at)}`;
  const n = countsOf(id).values;
  return n ? `Set readouts ×${n}` : null;
}

/** On every button that opens the list. */
const badges: HTMLElement[] = [];
const count = () => {
  const n = Object.keys(added()).length; // (not those that come with the game)
  const late = Object.keys(added()).filter(isNew).length;
  for (const b of badges) {
    b.textContent = n ? String(n) : "";
    b.classList.toggle("late", !!late);
    b.setAttribute(
      "aria-label",
      `${n} added${late ? `, ${late} with a newer version` : ""}`,
    );
  }
};

/** Opens the list of mods over whatever there is (set by the game). zip: one to fetch and look into, as if it had been picked there. */
export const modsScreen = {
  open: (_zip?: { url: URL; name: string }) => {},
  /** Load the page again with the mods there are now. */ reload: () =>
    location.reload(),
  /** Have these newly added mods in the game at once. False: they wait for a reload. */
  live: (_ids: string[]): Promise<boolean> => Promise.resolve(false),
  /** The open world, when there is one (set by the game): its name, and where its own choice of mods is kept. */
  /** The tab to show next: set by whoever opens the list for one of them. */ want: "" as
    "" | "world" | "installed" | "add",
  world: null as null | {
    readonly name: string;
    /** The mods its ships or places need, had or not. */ needed(): {
      id: string;
      name?: string;
    }[];
    /** Of those, what isn't here. */ lacks(): Lack[];
    keep(mods: Record<string, boolean>): void;
  },
};

const ships = (n: number) => `${n} ship${n === 1 ? "" : "s"}`;
/** How many ships of the world being played have parts from a mod (set by the game once the world is open). */
export const shipsUsing = { of: (_id: string) => 0 };
/**
 * The list of mods, in the menu and on the title screen: every mod in the registry, added from a web address, or (from source) unregistered, each with its switch.
 * partsInUse: mods the rocket being built has parts from. reload: start again with the new choices.
 */
export function modsPanel(partsInUse: () => Set<string>, reload: () => void) {
  const root = el("div", "menu-mods");
  let flying = false;
  let busy = "";
  let saving = false;
  let said = { id: "", text: "", bad: false }; // busy: what is being fetched. said: how the last one went

  /** The mods of the account that are being brought back, once a visit. */
  const account = el("div", "mod-note");
  const accountText = el("span", "");
  accountText.setAttribute("role", "status");
  const accountInfo = info("mods-account", "the mods of your account", [
    "Mods you add while logged in are kept with your account: one copy of each zip, which only you can get back. On another device they are converted again, with the same parts.",
  ]);
  account.append(accountText, accountInfo.button, accountInfo.box);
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
      accountText.textContent = of ? `${text} ${done}/${of}` : text;
      if (!fetching) {
        fetching = true;
        if (root.isConnected && tab !== "add") draw();
      }
    }, stop.signal);
    fetching = false;
    if (root.isConnected && tab !== "add") draw();
  }

  let stock = false; // those that come with the game are shown
  type Tab = "world" | "installed" | "add";
  let tab: Tab | "" = ""; // (the world's, once there is a world)
  const fresh = addPanel(
    root,
    (id) => {
      if (id) cameIn(id);
      draw();
      void look(false);
    },
    toAdd,
  );
  /** Newer versions show once it is known of them, unless the keyboard is in here: that would lose its place. */
  async function look(addresses: boolean) {
    await lookForNew(addresses);
    if (
      root.isConnected &&
      tab !== "add" &&
      !root.contains(document.activeElement)
    )
      draw();
  }
  /** To the tab where mods are added. */
  function toAdd() {
    if (tab === "add") return;
    tab = "add";
    draw();
    root.closest(".sp-mods, #menu")?.scrollTo(0, 0);
    root.scrollTo(0, 0);
    root.querySelector<HTMLElement>(".mod-tabs .on")?.focus();
  }
  /** A mod that wasn't here before is on: in the open world alone, or in all of them if it was added on the title screen. */
  function cameIn(id: string) {
    choose({
      [id]: true,
      [`only:${id}`]: !!modsScreen.world && !root.closest(".sp-mods"),
    });
    modsScreen.world?.keep(modSet());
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

  /** Fetch a mod the registry offers, or a newer copy of one. */
  async function get(id: string, from: string) {
    if (busy) return;
    busy = id;
    said = { id: "", text: "", bad: false };
    draw();
    try {
      const before = added();
      const m = await addMod(from, id);
      if (!before[m.id]) cameIn(m.id);
      said = { id, bad: false, text: fetched(before, m) };
    } catch (e) {
      said = { id, bad: true, text: `${(e as Error).message}.` };
    }
    busy = "";
    draw();
  }

  /** Writes an added mod out as a zip, in the game's own format. */
  async function save(id: string) {
    if (busy) return;
    busy = id;
    saving = true;
    said = { id: "", text: "", bad: false };
    draw();
    try {
      const { shareable } = await saveZip(id);
      said = {
        id,
        bad: false,
        text: shareable
          ? "Exported."
          : "Exported. Over 64 MB: it can be added from a file, not from a web address.",
      };
    } catch (e) {
      said = { id, bad: true, text: `${(e as Error).message}.` };
    }
    busy = "";
    saving = false;
    draw();
  }

  function draw() {
    if (modsScreen.want) {
      tab = modsScreen.want;
      modsScreen.want = "";
    }
    if (!tab || (tab === "world" && !modsScreen.world))
      tab = modsScreen.world ? "world" : "installed";
    const here = tab;
    const c = chosen();
    const kept = added();
    const next = coming(kept);
    count();
    const fromWeb = (id: string) =>
      kept[id] && next.get(id) === kept[id].manifest ? kept[id] : null;
    const want = (id: string) => {
      const m = next.get(id);
      return !!m && (c[id] ?? onByDefault(m));
    };
    const name = (id: string) =>
      REGISTRY.get(id)?.name ?? (next.get(id) ?? installed.get(id))?.name ?? id;
    const { problems } = resolve((m) => want(m.id), next);
    const outcome = (id: string) =>
      busy === id
        ? [el("span", "", saving ? "Exporting…" : "Fetching…")]
        : said.id === id && said.text
          ? [el("span", said.bad ? "mod-bad" : "", said.text)]
          : [];

    const rows = [...new Set([...REGISTRY.keys(), ...next.keys()])]
      .sort((a, b) => name(a).localeCompare(name(b)))
      .map((id) => {
        const m = next.get(id);
        const r = REGISTRY.get(id);
        const web = fromWeb(id);
        const offered = !m && r?.url;
        const row = el("div", "mod-row");
        if (m) row.dataset.has = "1";
        const text = el("div", "mod-text");
        const b = el(
          "button",
          "tog",
          offered ? "Add" : want(id) ? "On" : "Off",
        ) as HTMLButtonElement;
        const worlds = want(id)
          ? verdicts.filter((v) => v.id.startsWith(`${id}.`))
          : [];
        const by = [
          r?.author ?? m?.author,
          m?.version !== "?" && `v${m?.version ?? r!.version}`,
          web && (web.url ? `from ${new URL(web.url).host}` : "From a file"),
          !r && web?.url !== "" && "Not in the registry",
        ];
        text.append(
          ...titled(
            el("b", "", name(id)),
            `mod ${id}`,
            name(id),
            [
              r?.description ?? m?.description ?? "",
              by.filter(Boolean).join(" · "),
              m?.runs ? `Runs in: ${m.runs.join(", ")}.` : "",
              online && m && !forOnline(m) ? ONLY_OWN : "",
              ...worlds.flatMap((v) => v.notes.map((n) => `${v.name}: ${n}.`)),
              ...(byMod(id).length
                ? [
                    "Last calls:",
                    ...byMod(id).map((l) => `${told(l)} · ${ago(l.at)}`),
                  ]
                : []),
              // What the game refused or the mod failed at, lately, from the gate's log.
              ...(want(id) && reasons(id).length
                ? ["Refused or failed lately:", ...reasons(id)]
                : []),
            ].filter(Boolean),
          ),
        );
        const about = r?.description ?? m?.description;
        if (here === "installed" && about)
          text.append(el("span", "mod-line", about));
        const acts = el("div", "mod-links mod-acts");
        const why = m
          ? problems.get(id)
          : offered
            ? ""
            : "Not in this version of the game";
        const halted = want(id) ? stoppedWhy(id) : null;
        const sup = m?.support;
        if (sup) text.append(supportBlock(sup));
        const used = here === "world" ? shipsUsing.of(id) : 0;
        if (used)
          text.append(el("span", "mod-by", `${ships(used)} here use it`));
        const last = want(id) && lastThing(id);
        if (last) text.append(el("span", "mod-by", last));
        if (halted) text.append(el("span", "mod-bad", `Stopped. ${halted}.`));
        const failed = want(id) && broke.get(id);
        if (failed) text.append(el("span", "mod-bad", `Failed. ${failed}`));
        const [first, ...rest] = (want(id) && notes.get(id)) || [];
        if (first)
          text.append(
            el(
              "span",
              "mod-bad",
              `${first}${/[.?]$/.test(first) ? "" : "."}${rest.length ? ` And ${rest.length} more, in the browser's console.` : ""}`,
            ),
          );
        for (const v of worlds)
          if (v.wrong)
            text.append(
              el("span", "mod-bad", `${v.name} isn't there: ${v.wrong}.`),
            );
        if (m && want(id) && isOnline() && !forOnline(m))
          text.append(el("span", "", "Not in the online world"));
        if (why) text.append(el("span", "mod-bad", `Won't load. ${why}.`));
        if (here === "world" && want(id) && m?.options?.length) {
          // its own switches
          const set = el("div", "mod-links");
          set.append(
            ...m.options.map((o) => {
              // One that only changes looks or sound may be on from a player played with: shown on, and turned off for them only.
              const key = `${id}/${o.id}`;
              const mine = c[key] ?? optionDefault(o);
              const agency =
                !mine && isLooks(id, o.id) ? sharedFrom(key) : null;
              const on = mine || !!agency;
              const t = el(
                "button",
                `opt${on ? " on" : ""}`,
                agency
                  ? `${o.name}, from ${online?.nameOf(agency) ?? "another agency"}`
                  : o.name,
              );
              t.setAttribute("role", "switch");
              t.setAttribute("aria-checked", String(on));
              t.dataset.mod = key;
              t.onclick = () => {
                if (agency) online?.turnOffFrom(agency, key);
                else choose({ [key]: !mine });
                draw();
                root
                  .querySelector<HTMLElement>(`[data-mod="${CSS.escape(key)}"]`)
                  ?.focus();
              };
              return t;
            }),
          );
          text.append(set);
        }
        if (
          here === "world" &&
          online &&
          want(id) &&
          hasLooks(id) &&
          m &&
          forOnline(m)
        ) {
          // whether its switches go to players played with, and theirs come to you
          const on = syncs(id);
          const t = el(
            "button",
            `opt${on ? " on" : ""}`,
            "Sync with players you play with",
          );
          const wrap = el("div", "mod-links");
          t.setAttribute("role", "switch");
          t.setAttribute("aria-checked", String(on));
          t.dataset.mod = `sync:${id}`;
          t.onclick = () => {
            choose({ [`sync:${id}`]: !on });
            draw();
            root
              .querySelector<HTMLElement>(
                `[data-mod="${CSS.escape(`sync:${id}`)}"]`,
              )
              ?.focus();
          };
          wrap.append(t);
          text.append(
            ...titled(wrap, `sync ${id}`, `syncing ${name(id)}`, [
              "Switches of this mod that only change looks or sound, like Christmas or Snow, go to the players you play with, and theirs come to you, at once. Only what each of you chose themselves is sent, never what came from others.",
              "You hear of each one once and can turn it off for that player. Your own settings are never changed, and it all goes when you stop playing together.",
            ]),
          );
        }
        if (web && here === "installed") {
          const again = el("button", "", "Update") as HTMLButtonElement;
          row.classList.add("mod-own");
          holdMenu(row, (x, y) =>
            PartMenu.shared.show(x, y, () => ({
              title: name(id),
              sub: "",
              rows: [
                {
                  kind: "button",
                  label: "Export",
                  act: () => {
                    PartMenu.shared.hide();
                    void save(id);
                  },
                },
              ],
            })),
          );
          const gone = el("button", "", "Remove") as HTMLButtonElement;
          const late = isNew(id);
          const ksp = !web.url && newer.get(id);
          if (late) text.append(el("span", "mod-late", `v${late} is out.`));
          if (late && ksp) {
            acts.append(
              button(
                ksp.url ? "Update" : "Download ↗",
                () => {
                  if (ksp.url) return take({ url: ksp.url, name: ksp.name });
                  window.open(ksp.page, "_blank", "noopener,noreferrer");
                  said = {
                    id,
                    bad: false,
                    text: "Download its zip there, then drop it here.",
                  };
                  draw();
                },
                "primary",
              ),
            );
          }
          again.disabled = gone.disabled = !!busy;
          again.onclick = () => void get(id, web.url);
          gone.onclick = async () => {
            if (!web.url) {
              // from a file: there is nowhere to get it again
              const n = shipsUsing.of(id);
              if (
                (await ask(
                  `Remove ${name(id)}?`,
                  `It came from a file, and can only be added again from that file.${n ? ` ${n === 1 ? "A ship uses" : `${n} ships use`} its parts, and can't be flown until it is back.` : ""}`,
                  ["Remove", "Cancel"],
                )) !== 0
              ) {
                return;
              }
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
          };
          acts.append(...(web.url ? [again] : []), gone);
          const tell = online?.kspMods.ask(id);
          if (tell) acts.prepend(button("Does it work?", tell));
        }
        // The switch alone: a mod in a wall stops or starts now; one on the page when the game starts again.
        const live = !!m && isOn(id, onByDefault(m));
        if (here === "world" && m && live && !want(id) && !stoppedWhy(id))
          text.append(el("span", "", "Stops when the game starts again"));
        text.append(...outcome(id));
        b.dataset.mod = id;
        if (offered) {
          b.setAttribute("aria-label", `Add ${name(id)}`);
          b.disabled = !!busy;
          b.onclick = () => void get(id, r.url!);
        } else {
          const shown = want(id) && !halted;
          b.classList.toggle("on", shown);
          b.disabled = !m;
          b.setAttribute("role", "switch");
          b.setAttribute("aria-checked", String(shown));
          b.setAttribute("aria-label", name(id));
          b.onclick = async () => {
            // Stopped this time round: on starts it again, and nothing else changes.
            if (halted) {
              startAgain(id);
              draw();
              return;
            }
            const set: Choices = {};
            const on = !want(id);
            const n = on ? 0 : shipsUsing.of(id);
            if (
              n &&
              (await ask(
                `Turn off ${name(id)}?`,
                `${ships(n)} in ${modsScreen.world?.name ?? "this world"} ${n === 1 ? "has" : "have"} its parts. ${n === 1 ? "It comes" : "They come"} in with stand-in parts while it is off.`,
                ["Turn off", "Cancel"],
              )) !== 0
            )
              return;
            // Switching one on brings along what it needs.
            const also = (x: string) => {
              if (x in set || !next.has(x)) return;
              set[x] = on;
              if (on) next.get(x)!.needs?.forEach(also);
            };
            also(id);
            choose(set);
            modsScreen.world?.keep(modSet());
            // A mod in a wall stops at once.
            for (const x of Object.keys(set))
              if (!on && hasWall(x)) turnOff(x);
              else if (on && stoppedWhy(x)) startAgain(x);
            draw();
            root
              .querySelector<HTMLElement>(`[data-mod="${CSS.escape(id)}"]`)
              ?.focus();
          };
        }
        if (web) row.dataset.own = "1";
        if (here === "installed") row.append(initials(name(id)), text, acts);
        else row.append(text, b);
        return row;
      });

    // Added once, and dropped by the browser since.
    const dropped = lostMods().map(({ id, name, url }) => {
      const row = el("div", "mod-row");
      const text = el("div", "mod-text");
      const links = el("div", "mod-links");
      const forget = el("button", "", "Remove") as HTMLButtonElement;
      forget.onclick = () =>
        void removeMod(id)
          .then(() => kspMods().removed(id))
          .finally(draw);
      if (url) {
        const again = el("button", "", "Add again") as HTMLButtonElement;
        again.disabled = !!busy;
        again.onclick = () => void get(id, url);
        links.append(again);
      }
      links.append(forget);
      text.append(
        el("b", "", name),
        el(
          "span",
          "mod-bad",
          `This browser has dropped it.${url ? "" : " Add its zip or folder again."}`,
        ),
        links,
        ...outcome(id),
      );
      row.append(text);
      return row;
    });

    // What the open world needs and the player hasn't got, with the way to it.
    const lacking =
      here === "world" && keptOpen()
        ? modsScreen.world!.needed().filter((m) => !next.has(m.id))
        : [];
    const missing = lacking.map(({ id, name: was }) => {
      const row = el("div", "mod-row");
      const text = el("div", "mod-text");
      const used = shipsUsing.of(id);
      const url =
        REGISTRY.get(id)?.url ?? lostMods().find((m) => m.id === id)?.url;
      const label = REGISTRY.get(id)?.name ?? was ?? id;
      const find = !url && id.startsWith("ksp-");
      text.append(
        el("b", "", label),
        el(
          "span",
          "mod-bad",
          `Missing. ${used ? `${ships(used)} here use${used === 1 ? "s" : ""} it` : "Something here is at one of its worlds"}.${url || find ? "" : " Add its zip or folder."}`,
        ),
        ...outcome(id),
      );
      const b = button(
        url ? "Add" : find ? "Get" : "Add mod",
        () => {
          if (url) return void get(id, url);
          if (find) return void getMissing();
          toAdd();
        },
        "tog",
      );
      b.setAttribute("aria-label", `${b.textContent} ${label}`);
      b.disabled = !!busy;
      row.append(text, b);
      return row;
    });

    const runs = (id: string) => {
      const m = installed.get(id);
      return !!m && isOn(id, onByDefault(m));
    };
    const switched = (id: string) =>
      !!next
        .get(id)
        ?.options?.some(
          (o) =>
            !isLooks(id, o.id) &&
            (c[`${id}/${o.id}`] ?? optionDefault(o)) !==
              isOn(`${id}/${o.id}`, optionDefault(o)),
        );
    const changed = [...new Set([...installed.keys(), ...next.keys()])].filter(
      (id) =>
        want(id) !== runs(id) ||
        (want(id) && !modsOff && switched(id)) ||
        (want(id) &&
          fromWeb(id)?.at !== (isHosted(id) ? hosted[id].at : undefined)),
    );
    const foot: HTMLElement[] = [];
    if (modsOff)
      foot.push(el("div", "mod-note", "The game started with every mod off."));
    if (changed.length && !busy) {
      const used = partsInUse();
      const lost = changed.filter((id) => !want(id) && used.has(id)).map(name);
      foot.push(
        el(
          "div",
          "mod-note",
          `Reload to use these changes.${flying ? " This flight will end." : ""}`,
        ),
      );
      if (lost.length) {
        foot.push(
          el(
            "div",
            "mod-note mod-bad",
            `The rocket you're building has parts from ${lost.join(" and ")} and won't open without them. Save it first to keep it.`,
          ),
        );
      }
      const go = el(
        "button",
        "primary",
        "Reload the game",
      ) as HTMLButtonElement;
      go.onclick = () => {
        go.disabled = true;
        void modsScreen.live(changed).then((now) => {
          if (now) draw();
          else reload();
        });
      };
      foot.push(go);
    }
    if (!keptOpen()) {
      const note = el(
        "div",
        "mod-note mod-bad",
        "The mods you added couldn't be opened. Reload to try again.",
      );
      note.dataset.all = "1";
      rows.unshift(note);
    }
    const tabs = el("div", "mod-tabs");
    tabs.setAttribute("role", "tablist");
    const all: [Tab, string][] = [
      ...(modsScreen.world ? [["world", "This world"] as [Tab, string]] : []),
      ["installed", "Installed"],
      ["add", "Add mod"],
    ];
    for (const [id, label] of all) {
      const t = button(label, () => {
        tab = id;
        draw();
      });
      t.classList.toggle("on", tab === id);
      t.setAttribute("role", "tab");
      t.setAttribute("aria-selected", String(tab === id));
      tabs.append(t);
    }
    const shown = rows.filter(
      (r) => r.dataset.all || (here === "add") === !r.dataset.has,
    );
    const shelf = here === "add" ? fresh.shelf() : null;
    // The player's own first, those that come with the game folded away under them.
    const own = shown.filter((r) => r.dataset.own || r.dataset.all);
    const rest = shown.filter((r) => !own.includes(r));
    const fold = el("details", "mod-fold") as HTMLDetailsElement;
    fold.open = stock;
    fold.ontoggle = () => (stock = fold.open);
    fold.append(el("summary", "", `Comes with the game (${rest.length})`));
    fold.append(...rest);
    root.replaceChildren(
      tabs,
      ...(fetching ? [account] : []),
      ...(here === "installed" ? dropped : []),
      ...missing,
      ...(here !== "add" && shown.some((r) => r.querySelector(".sup"))
        ? [supportHead()]
        : []),
      ...(here === "add" ? [fresh.root, ...foot] : []),
      ...(here === "installed"
        ? [
            ...(own.length || dropped.length
              ? own
              : [el("div", "mod-note", "You haven't added any mods.")]),
            ...(rest.length ? [fold] : []),
          ]
        : shown),
      ...(here === "add" ? (shelf ? [shelf] : []) : foot),
    );
  }
  onSwitches(() => {
    if (root.isConnected && !root.contains(document.activeElement)) draw();
  }); // what came from another player
  setInterval(() => {
    if (
      root.isConnected &&
      tab !== "add" &&
      !root.contains(document.activeElement)
    )
      draw();
  }, 5000); // "2 s ago" moves on
  onTrouble(() => {
    if (root.isConnected && !root.contains(document.activeElement)) draw();
  }); // a mod stopped, or was let be
  return {
    root,
    show(inFlight: boolean) {
      flying = inFlight;
      draw();
      void look(true);
      void bringBack();
    },
    take,
    /** Ask for the mods the browser has dropped. open: show this list. */
    async askLost(open: () => void) {
      const LATER = "spacerace.mods.later";
      await findGone();
      const all = lostMods();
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
      );
      if (i === 0) open();
    },
    /** A button that opens the list: its corner says how many mods the player added. */
    mark(b: HTMLElement) {
      const n = el("span", "mod-count");
      n.setAttribute("role", "img");
      b.append(n);
      badges.push(n);
      count();
      if (!looked) setTimeout(() => void lookForNew(false), 5000); // the game itself loads first
      looked = true;
      return b;
    },
  };
}
