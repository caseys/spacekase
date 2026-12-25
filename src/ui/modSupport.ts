import type { Kind, Mark, Support } from "../ksp/support";
import { KINDS } from "../ksp/support";
import { info } from "./info";
import { el } from "./worlds";

/** What each kind is called, drawn as, and says in each state. */
const KIND: Record<
  Kind,
  { icon: string; name: string; say: [string, string, string]; why: string }
> = {
  parts: {
    icon: "▣",
    name: "Parts",
    say: ["all work", "some are shape only", "none work"],
    why: "How many of its parts work here: all of what they do, part of it, or only their shape.",
  },
  looks: {
    icon: "◈",
    name: "Looks",
    say: ["all models found", "some models missing", "models missing"],
    why: "Whether the models of its parts were in the download. A part with no model can't be used.",
  },
  motion: {
    icon: "⟳",
    name: "Moving",
    say: ["hinges, wheels, doors", "some joints left out", "not yet"],
    why: "Parts that open, turn or roll. Moving parts run by the mod's own code are left out.",
  },
  sound: {
    icon: "♪",
    name: "Sound",
    say: ["its sounds play", "some play", "not yet"],
    why: "The sounds the mod brings, such as engines.",
  },
  plume: {
    icon: "♨",
    name: "Plumes",
    say: ["all plumes", "some plumes", "not yet"],
    why: "The flames of its engines. Some need another mod's files to look right.",
  },
  fuel: {
    icon: "◍",
    name: "Fuels",
    say: ["all fuels", "some fuels unknown", "fuels unknown"],
    why: "Whether the fuels its tanks and engines use are known here.",
  },
  cabin: {
    icon: "☺",
    name: "Cockpit",
    say: ["crew and insides", "crew, some insides", "crew, no insides"],
    why: "Seats for crew, and the inside of the cabin when you look from the seat.",
  },
  code: {
    icon: "‹›",
    name: "Code",
    say: ["", "some parts need the mod's own code", "its own code isn't run"],
    why: "KSP mods can bring their own programs. This game doesn't run them, so what depended on them is left out.",
  },
};
const STATE = { f: "works", p: "partly", n: "not yet" } as const;
const cell = (k: Kind, m?: Mark) => {
  const c = el("i", `sup-g ${m ?? "x"}`, KIND[k].icon);
  c.title = m ? `${KIND[k].name}: ${STATE[m]}` : "";
  return c;
};

/** In place of a picture of a mod: its first letters, so that the names stay in line. */
export function initials(name: string): HTMLElement {
  const short = name.match(/[\p{L}\p{N}'’]+/gu)?.slice(0, 2) ?? [];
  const frame = el("div", "mod-pic", short.map((w) => w[0]).join(""));
  frame.setAttribute("aria-hidden", "true");
  return frame;
}

/** One line to each kind the mod has: what works, and an "i" for what the kind is. */
export function supportDetail(s: Support): HTMLElement {
  const box = el("div", "sup-det");
  for (const k of KINDS) {
    const m = s.marks[k];
    if (!m) continue;
    const n = s.parts;
    const say =
      k === "parts"
        ? `${n[0]} of ${n.reduce((a, b) => a + b, 0)} work fully`
        : KIND[k].say[m === "f" ? 0 : m === "p" ? 1 : 2];
    const row = el("div", "sup-row");
    const i = info(`sup-${k}`, KIND[k].name.toLowerCase(), [KIND[k].why]);
    row.append(
      cell(k, m),
      el("span", "sup-n", KIND[k].name),
      el("span", "sup-t", say),
      i.button,
    );
    box.append(row);
  }
  return box;
}

/** The same in a sentence, for where there is no room for dots (the headset's list): "Works: parts, looks. Partly: fuels. Not yet: sound." */
export function supportLine(s: Support): string {
  const of = (m: Mark) =>
    KINDS.filter((k) => s.marks[k] === m).map((k) =>
      KIND[k].name.toLowerCase(),
    );
  const part = (w: string, m: Mark) =>
    of(m).length ? [`${w}: ${of(m).join(", ")}.`] : [];
  return [
    ...part("Works", "f"),
    ...part("Partly", "p"),
    ...part("Not yet", "n"),
  ].join(" ");
}
