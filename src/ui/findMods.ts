import { GROUPS, type Group } from "../ksp/worth";
import { titled } from "./info";
import { initials } from "./modSupport";
import { button, el } from "./worlds";

/**
 * What there is to be had, in the list of mods: a tab for those made for this game and one for KSP's from CKAN, in the same
 * rows. Where they come from: mods.ts (ours), online/catalog.ts or in the open game ckanBrowse.ts (CKAN's).
 */
export interface OnOffer {
  id: string;
  from: "SpaceKase" | "CKAN";
  name: string;
  about: string;
  /** The same in a few words. */ line?: string;
  by: string;
  version: string;
  license?: string;
  /** Bytes. */ size?: number;
  groups?: Group[];
  downloads?: number;
  /** When this version came out, ms. */ at?: number;
  /** How well it does here: 0 works, 1 mixed, 2 not known, 3 hardly. */ rank?: number;
  /** The same in words. */ says?: { text: string; tone?: "good" | "warn" };
  /** The address of a picture. */ pic?: string;
  /** More to read about it. */ more?: string;
  /** What its button says, and does. */ get?: {
    label: string;
    act: () => void | Promise<void>;
  };
  /** Only shown when it is looked for. */ far?: true;
  /** Little is known of it yet: what there is, once it is to be seen. */
  whole?: () => Promise<OnOffer | null>;
}

const MB = 1024 * 1024;
/** So many at a time. */
const SHOWN = 25;
type Order = (a: OnOffer, b: OnOffer) => number;
const loaded: Order = (a, b) => (b.downloads ?? 0) - (a.downloads ?? 0);
const ORDERS: Record<string, Order> = {
  "Works best": (a, b) => (a.rank ?? 2) - (b.rank ?? 2) || loaded(a, b),
  Popular: loaded,
  Newest: (a, b) => (b.at ?? 0) - (a.at ?? 0),
  Name: (a, b) => a.name.localeCompare(b.name),
};
const EVERY = "Every kind";

/** The first words of a description: what a row has room for. */
export const inShort = (about: string) => about.split(/[.:;]\s|\.$/, 1)[0];

function picture(o: OnOffer) {
  const frame = initials(o.name);
  if (!o.pic) return frame;
  const i = new Image(40, 40);
  Object.assign(i, { alt: "", loading: "lazy", decoding: "async" });
  i.onerror = () => i.remove();
  i.src = o.pic;
  frame.append(i);
  return frame;
}
/** A list to choose from, as wide as what is chosen; where there is little room only its icon (d) shows. */
export function choice(
  label: string,
  all: HTMLOptionElement[],
  changed: (value: string) => void,
  d = "",
) {
  const s = document.createElement("select");
  s.setAttribute("aria-label", label);
  s.append(...all);
  s.onchange = () => changed(s.value);
  const root = el("span", `mod-pick${d ? " mod-pick-i" : ""}`);
  if (d) root.innerHTML = icon(d);
  root.append(s);
  return { root, s };
}
/** A small picture for a button, 24 by 24. */
export const icon = (d: string) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
const texts = (all: string[]) => all.map((k) => new Option(k));

/** ksp: fetches the list of CKAN's (null: there is none here). state: of a mod the player has, whether there is a newer version. outcome: what became of the last press, for a row. */
export function findMods(
  ours: () => OnOffer[],
  ksp: (() => Promise<OnOffer[]>) | null,
  state: (o: OnOffer) => "" | "Added" | "Update",
  outcome: (id: string) => HTMLElement[],
) {
  const root = el("div", "mod-find");
  const rows = el("div", "mod-list");
  const told = el("div", "mod-note");
  told.setAttribute("role", "status");
  let source: OnOffer["from"] = "SpaceKase";
  /** What is looked for, in lower case. */
  let w = "";
  let theirs: OnOffer[] | null = null;
  let wrong = "";
  let most = SHOWN;
  /** Goes up with each drawing: one that waited for something may have been overtaken. */
  let turn = 0;
  const again = () => {
    most = SHOWN;
    rows.scrollTop = 0;
    void draw();
  };
  const kindPick = choice(
    "Kind",
    texts([EVERY]),
    again,
    "M3 5h18l-7 8v6l-4-2v-4z",
  );
  const orderPick = choice(
    "Order",
    texts(Object.keys(ORDERS)),
    again,
    "M7 4v16m0 0-3-3m3 3 3-3M14 6h7M14 11h5M14 16h3",
  );
  const kind = kindPick.s;
  const order = orderPick.s;
  root.append(told, rows);

  function row(o: OnOffer) {
    const r = el("div", "mod-row");
    const text = el("div", "mod-text");
    const by = [
      `By ${o.by || "someone unnamed"}`,
      o.version && `v${o.version}`,
      o.at &&
        new Date(o.at).toLocaleDateString(undefined, { dateStyle: "medium" }),
      o.license,
    ];
    const line = el("span", "mod-line");
    line.append(
      [
        o.size ? `${Math.max(1, Math.round(o.size / MB))} MB` : "",
        o.says ? "" : (o.line ?? inShort(o.about)),
      ]
        .filter(Boolean)
        .join(" · "),
      ...(o.says ? [" · ", el("em", o.says.tone, o.says.text)] : []),
    );
    text.append(
      ...titled(
        el("b", "", o.name),
        `find ${o.id}`,
        o.name,
        [o.about, by.filter(Boolean).join(" · "), o.more ?? ""].filter(Boolean),
      ),
      line,
      ...outcome(o.id),
    );
    r.append(picture(o), text);
    const has = state(o);
    if (has === "Added") r.append(el("span", "mod-has", has));
    else if (o.get) {
      const b = button(has || o.get.label, o.get.act, "mod-get");
      b.setAttribute("aria-label", `${b.textContent} ${o.name}`);
      r.append(b);
    }
    return r;
  }

  async function draw() {
    const mine = ++turn;
    const close = w.replace(/\s/g, "");
    const own = source === "CKAN" ? [] : ours();
    const other = source === "SpaceKase" ? [] : (theirs ?? []);
    const there = GROUPS.filter((g) =>
      theirs?.some((o) => o.groups?.includes(g)),
    );
    kindPick.root.hidden = !there.length;
    if (kind.options.length !== there.length + 1) {
      const was = kind.value;
      kind.replaceChildren(...texts([EVERY, ...there]));
      kind.value = there.includes(was as Group) ? was : EVERY;
    }
    const fits = (o: OnOffer) =>
      (o.from === "SpaceKase" ||
        kind.value === EVERY ||
        !!o.groups?.includes(kind.value as Group)) &&
      (w
        ? `${o.name} ${o.about} ${o.by}`.toLowerCase().includes(w) ||
          o.id.toLowerCase().includes(close)
        : !o.far);
    const by = ORDERS[order.value];
    const fit = [
      ...own
        .filter(fits)
        .sort((a, b) => +!!state(a) - +!!state(b) || ORDERS.Name(a, b)),
      ...other.filter(fits).sort(by),
    ];
    const some = await Promise.all(
      fit
        .slice(0, most)
        .map(async (o) => (await o.whole?.().catch(() => null)) ?? o),
    );
    if (mine !== turn) return;
    const at = rows.scrollTop;
    rows.replaceChildren(
      ...some.map(row),
      ...(fit.length > most
        ? [
            button(
              `Show more (${fit.length - most})`,
              () => {
                most += SHOWN * 2;
                void draw();
              },
              "mod-more",
            ),
          ]
        : []),
    );
    rows.scrollTop = at;
    const waits = source === "CKAN" && !theirs;
    told.replaceChildren(
      ...(waits && wrong
        ? [`${wrong}. `, button("Try again", fetchThem)]
        : [waits ? "Fetching the list…" : fit.length ? "" : "None found."]),
    );
  }
  function fetchThem() {
    wrong = "";
    void ksp?.().then(
      (all) => {
        theirs = all;
        void draw();
      },
      (e: Error) => {
        wrong = e.message;
        void draw();
      },
    );
    void draw();
  }
  return {
    root,
    /** Its lists to choose from, for the line of the tabs. */
    tools: () => (source === "CKAN" ? [kindPick.root, orderPick.root] : []),
    /** Shows it as things are now. fresh: whether the player is logged in may have changed, so CKAN's list is made anew. */
    show(from: OnOffer["from"], words: string, fresh = false) {
      if (source !== from || w !== words) {
        most = SHOWN;
        rows.scrollTop = 0;
      }
      source = from;
      w = words;
      if (ksp && from === "CKAN" && (fresh || !theirs)) fetchThem();
      else void draw();
    },
  };
}
