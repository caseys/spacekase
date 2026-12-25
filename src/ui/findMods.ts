import { GROUPS, type Group } from "../ksp/worth";
import { titled } from "./info";
import { initials } from "./modSupport";
import { button, el } from "./worlds";

/**
 * "Find mods", in the list of mods: those made for this game first, then KSP's from CKAN, all in the same rows, with one
 * search. Where they come from: mods.ts (ours), online/catalog.ts or in the open game ckanBrowse.ts (CKAN's).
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
  "Most downloaded": loaded,
  Newest: (a, b) => (b.at ?? 0) - (a.at ?? 0),
  Name: (a, b) => a.name.localeCompare(b.name),
};
const SOURCES = ["All", "SpaceKase", "CKAN"] as const;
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
function choice(label: string, all: string[], changed: () => void) {
  const s = document.createElement("select");
  s.className = "mod-pick";
  s.setAttribute("aria-label", label);
  s.append(...all.map((k) => new Option(k)));
  s.onchange = changed;
  return s;
}

/** ksp: fetches the list of CKAN's (null: there is none here). state: of a mod the player has, whether there is a newer version. outcome: what became of the last press, for a row. */
export function findMods(
  ours: () => OnOffer[],
  ksp: (() => Promise<OnOffer[]>) | null,
  state: (o: OnOffer) => "" | "Added" | "Update",
  outcome: (id: string) => HTMLElement[],
  /** What Import means. */ says: () => string,
) {
  const root = el("div", "mod-find");
  const find = document.createElement("input");
  Object.assign(find, { type: "search", className: "ksp-find" });
  const bar = el("div", "mod-seg");
  const rows = el("div", "mod-list");
  const told = el("div", "mod-note");
  told.setAttribute("role", "status");
  const note = el("div", "mod-note mod-kept");
  let source: (typeof SOURCES)[number] = "All";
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
  const kind = choice("Kind", [EVERY], again);
  const order = choice("Order", Object.keys(ORDERS), again);
  const sources = SOURCES.map((s) =>
    button(s, () => {
      source = s;
      again();
    }),
  );
  if (ksp) bar.append(...sources, el("span", "gap"), kind, order);
  find.addEventListener("input", again);
  root.append(find, bar, told, rows);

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
        o.from,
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
    const w = find.value.trim().toLowerCase();
    const close = w.replace(/\s/g, "");
    find.placeholder = `Search ${source === "All" ? "all mods" : source}`;
    find.setAttribute("aria-label", find.placeholder);
    for (const [i, b] of sources.entries())
      b.setAttribute("aria-pressed", String(SOURCES[i] === source));
    const own = source === "CKAN" ? [] : ours();
    const other = source === "SpaceKase" ? [] : (theirs ?? []);
    const there = GROUPS.filter((g) =>
      theirs?.some((o) => o.groups?.includes(g)),
    );
    kind.hidden = !there.length;
    if (kind.options.length !== there.length + 1) {
      const was = kind.value;
      kind.replaceChildren(...[EVERY, ...there].map((g) => new Option(g)));
      kind.value = there.includes(was as Group) ? was : EVERY;
    }
    const fits = (o: OnOffer) =>
      (kind.value === EVERY || !!o.groups?.includes(kind.value as Group)) &&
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
    note.textContent = ksp ? says() : "";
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
    const waits = !!ksp && source !== "SpaceKase" && !theirs;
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
    /** Small, for the foot of the page. */ note,
    /** Shows it as things are now. fresh: whether the player is logged in may have changed, so CKAN's list is made anew. */
    show(fresh = false) {
      if (ksp && (fresh || !theirs)) fetchThem();
      else void draw();
    },
  };
}
