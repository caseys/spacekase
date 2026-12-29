/**
 * missingParts.ts: a ship or a design with parts that aren't in this game is not flown or opened as it is. First its mods are
 * asked for (switched on, or fetched); then, for what is still missing, one screen for the ship: another part for each kind,
 * or the ship without them. Nothing of it changes until the player has answered, and each answer is saved at once.
 */
import { saveCraft } from "../editor/designs";
import { installed } from "../plugins/manifests";
import { modsScreen } from "../ui/mods";
import { getLacks } from "../ui/shipMods";
import { ask, button, dialog, el } from "../ui/worlds";
import type { FlightSave } from "../sim/protocol";
import type { PartDef } from "../vessel/catalog";
import type { Craft } from "../vessel/craft";
import {
  byLoss,
  cutDown,
  goneIn,
  likely,
  nameOf,
  replaced,
  sideOf,
  suggest,
  swapped,
  without,
  type Gone,
  type Left,
} from "../vessel/replace";
import { fmtKg } from "../vessel/resources";
import type { Vessel } from "../world/store";
import { earning, live } from "./ctx";
import { showMsg } from "./simLink";
import { lacksFor } from "./worldMods";

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
/** What went, in words: "2 Fuel tanks, 1 Engine. 120 kg of Methane, 3 things that were packed". */
function said(l: Left): string {
  const parts = l.parts.map(([name, n]) => (n > 1 ? `${n} × ${name}` : name));
  const load = [
    ...l.load.map(([name, kg]) => `${fmtKg(kg)} of ${name}`),
    ...(l.items ? [count(l.items, "thing") + " that were packed"] : []),
  ];
  return [parts.join(", "), load.join(", ")].filter(Boolean).join(". ");
}

/** Mods the player was asked for and didn't want, until the page loads again: not asked for with every ship. */
const passed = new Set<string>();
/** The mods of the missing parts, if the player wants them. false: the box was closed, and nothing is to be done now. */
async function askMods(name: string, gone: Gone[]): Promise<boolean> {
  const lacks = lacksFor(gone.map((g) => g.id)).filter(
    (l) => !passed.has(l.id),
  );
  if (!lacks.length) return true;
  const got = await getLacks(
    `${name} has parts of ${lacks.length > 1 ? "mods that aren't" : "a mod that isn't"} on`,
    "With the mod it is as it was built. Without it, you choose other parts for it next.",
    lacks,
    { close: "Not now", skip: "Choose other parts", go: "Put them in" },
  );
  if (!got) return false;
  if (got === "skip") {
    for (const l of lacks) passed.add(l.id);
    return true;
  }
  if (!(await modsScreen.live(got))) {
    modsScreen.reload();
    return new Promise(() => {}); // (the page loads again, and has them)
  }
  return true;
}

type Answer = { as: Record<string, string> } | "without" | null;
/**
 * The screen: a row for each kind of part that isn't here, with the part offered in its place and the others that fit.
 * cost: what of the ship's load would have no room with these (a ship that is somewhere). order: which of those that fit come first.
 */
function choose(
  name: string,
  craft: Craft,
  gone: Gone[],
  s: FlightSave | undefined,
  cost: (as: Record<string, string>) => Left | null,
  order: (g: Gone, fit: PartDef[]) => PartDef[] = (_, fit) => fit,
): Promise<Answer> {
  return new Promise((ok) => {
    let done = false;
    const { box, close } = dialog(`${name}: parts that aren't here`, () => {
      if (!done) ok(null);
    });
    const answer = (a: Answer) => {
      done = true;
      ok(a);
      close();
    };
    box.append(
      el(
        "div",
        "wd-text",
        "Choose a part for each, or open it without them. Until you do, the ship stays as it was saved.",
      ),
    );
    const list = el("div", "ship-mods");
    const picks = new Map<string, HTMLSelectElement>();
    const kept = live?.world.swaps ?? {};
    let mod: string | undefined = "";
    for (const g of [...gone].sort((a, b) =>
      (a.mod ?? "").localeCompare(b.mod ?? ""),
    )) {
      if (g.mod !== mod) {
        mod = g.mod;
        const of = gone.filter((x) => x.mod === mod);
        list.append(
          el(
            "div",
            "wd-text",
            mod
              ? `${installed.get(mod)?.name ?? mod}: ${count(of.length, "kind")} of part`
              : "Parts the game no longer has",
          ),
        );
      }
      const row = el("div", "info-row");
      const fit: PartDef[] = order(g, suggest(craft, g, s));
      const pick = el("select", "") as HTMLSelectElement;
      pick.setAttribute("aria-label", `In place of ${nameOf(g.id)}`);
      // (nothing is known of it but where it sat: the player says what it was)
      if (fit.length && !likely(g, fit[0]))
        pick.add(new Option("Choose a part", ""));
      for (const d of fit) pick.add(new Option(d.name, d.id));
      if (!fit.length) {
        pick.add(new Option("Nothing fits there", ""));
        pick.disabled = true;
      } else if (fit.some((d) => d.id === kept[g.id])) pick.value = kept[g.id];
      pick.onchange = tell;
      picks.set(g.id, pick);
      row.append(
        el("span", "wd-text", `${nameOf(g.id)}${g.n > 1 ? ` × ${g.n}` : ""}`),
        el("span", "mod-by", "becomes"),
        pick,
      );
      list.append(row);
    }
    const as = () =>
      Object.fromEntries(
        [...picks].flatMap(([id, p]) => (p.value ? [[id, p.value]] : [])),
      );
    const says = el("div", "wd-text");
    says.setAttribute("role", "status");
    const go = button("Replace", () => answer({ as: as() }), "primary");
    function tell() {
      const left = cost(as());
      const lines = [
        ...(left && said(left) ? [`No room for: ${said(left)}.`] : []),
        ...([...picks.values()].some((p) => !p.value)
          ? ["A part with nothing chosen for it stays missing."]
          : []),
      ];
      says.textContent = lines.join(" ");
      go.disabled = !Object.keys(as()).length;
    }
    tell();
    const acts = el("div", "wd-acts");
    acts.append(
      button("Not now", close),
      button("Open without them", () => answer("without")),
      go,
    );
    box.append(list, says, acts);
  });
}

/** The answer is kept with the world, for the next ship that has the same parts. */
function remember(as: Record<string, string>) {
  if (live) live.world.swaps = { ...live.world.swaps, ...as };
}

/**
 * A ship of the world, before it is flown. True: all its parts are here (now). Otherwise it is as it was saved, and is not
 * to be flown.
 */
export async function resolveShip(v: Vessel): Promise<boolean> {
  const design = () => live.craftOf(v);
  for (;;) {
    const craft = design();
    if (!craft) return false;
    let gone = goneIn(craft);
    if (!gone.length) return true;
    if (!(await askMods(v.name, gone))) return false;
    gone = goneIn(craft);
    if (!gone.length) return true;
    let x;
    try {
      x = sideOf(v.name, craft, v.state);
    } catch (e) {
      console.error(`Ship "${v.name}" can't be built`, e);
      showMsg(`${v.name} can't be put together`);
      return false;
    }
    const a = await choose(
      v.name,
      craft,
      gone,
      v.state,
      (as) => {
        try {
          const r = replaced(x, as);
          return r.whole ? r.left : null;
        } catch {
          return null;
        }
      },
      (g, fit) => byLoss(x, g, fit),
    );
    if (!a) return false;
    if (a === "without") {
      const cut = cutDown(x);
      const what = cut
        ? `These go, with all that hangs on them: ${said(cut.left)}.`
        : `Without them nothing is left of ${v.name} to fly: it is recovered at its base, with its crew.`;
      const n = await ask(
        `Open ${v.name} without them?`,
        what,
        [cut ? "Open without them" : "Recover it", "Back"],
        { player: true },
      );
      if (n !== 0) continue;
      if (!cut) {
        earning.home(v);
        live.tally("recoveries");
        live.drop(v.id);
        await live.save();
        showMsg(`${v.name} is back at its base, with its crew`);
        return false;
      }
      live.refit(v, cut.side);
      await live.save();
      continue;
    }
    const r = replaced(x, a.as);
    remember(a.as);
    live.refit(v, r.side);
    await live.save();
    if (r.whole && said(r.left))
      showMsg(`${v.name}: no room for ${said(r.left)}`);
  }
}

/** A saved design, before it is opened or launched: the one to use, kept in place of the old one. null: it stays as it is. */
export async function resolveDesign(c: Craft): Promise<Craft | null> {
  let craft = c;
  for (;;) {
    let gone = goneIn(craft);
    if (!gone.length) break;
    if (!(await askMods(craft.name, gone))) return null;
    gone = goneIn(craft);
    if (!gone.length) break;
    const a = await choose(craft.name, craft, gone, undefined, () => null);
    if (!a) return null;
    if (a === "without") {
      const cut = without(craft);
      if (!cut) {
        await ask(
          `${craft.name} can't be opened without them`,
          "Its first part is one of them: nothing would be left.",
          ["OK"],
        );
        continue;
      }
      const n = await ask(
        `Open ${craft.name} without them?`,
        `These go, with all that hangs on them: ${said(cut.left)}.`,
        ["Open without them", "Back"],
        { player: true },
      );
      if (n !== 0) continue;
      craft = cut.craft;
    } else {
      remember(a.as);
      craft = swapped(craft, a.as);
    }
    await saveCraft(craft); // (each answer at once: the next may never come)
  }
  return craft;
}

/** As a world has opened: how many of its ships have parts that aren't here, and the way through them, one ship at a time. */
export async function tellMissing() {
  const lacking = () =>
    live.all.filter((v) => {
      const c = live.craftOf(v);
      return !!c && goneIn(c).length > 0;
    });
  const all = lacking();
  if (!all.length) return;
  const n = await ask(
    all.length > 1
      ? `${all.length} ships have parts that aren't here`
      : `${all[0].name} has parts that aren't here`,
    all.length > 1
      ? "They stay as they were saved, and can't be flown, until you have said what to do with each. Each answer is saved at once."
      : "It stays as it was saved, and can't be flown, until you have said what to do with it.",
    [all.length > 1 ? "Go through them" : "See to it", "Later"],
    { player: true },
  );
  if (n !== 0) return;
  // (A mod that came for one may have put others right: only those still lacking are asked about.)
  const seen = new Set<string>();
  for (let v = lacking().find((x) => !seen.has(x.id)); v;) {
    seen.add(v.id);
    const id = v.id;
    // (Not now: the rest wait too)
    if (!(await resolveShip(v)) && lacking().some((x) => x.id === id)) return;
    v = lacking().find((x) => !seen.has(x.id));
  }
}
