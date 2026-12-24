import { ckanIndex, ckanMod, have, type CkanMod } from "../ksp/ckan";
import { modIndex } from "../ksp/modIndex";
import { button, el } from "./worlds";

const MB = 1024 * 1024;
const SHOWN = 20;

/** Opens the author's page for the zip. Not fetched: a web page can't. */
function open(m: CkanMod) {
  window.open(m.urls[0], "_blank", "noopener");
}
/** A button to get a mod by its identifier; its file is read first if it wasn't, and the second press opens it. */
function getButton(id: string, label = id) {
  let m: CkanMod | null = null;
  const b = button(`Get ${label}`, async () => {
    if (m) return open(m);
    b.disabled = true;
    try {
      m = await ckanMod(id);
    } catch {
      m = null;
    }
    b.disabled = false;
    if (!m?.urls.length) return void (b.textContent = `${label}: no link`);
    b.textContent = `Get ${m.name}`;
    open(m); // a browser may refuse that, coming after the wait: pressed again, it is at once
  });
  return b;
}
/** The mods this one needs that no dropped zip has been matched with. */
export function missing(m: CkanMod) {
  return m.deps.filter((d) => !have.has(d));
}
/** What a zip that is a known mod still lacks, as buttons; null: nothing. */
export function needsOf(m: CkanMod) {
  const left = missing(m);
  if (!left.length) return null;
  const r = el("div", "mod-links");
  r.append(...left.map((d) => getButton(d)));
  return r;
}

function row(m: CkanMod) {
  const r = el("div", "mod-row");
  const text = el("div", "mod-text");
  text.append(
    el("b", "", m.name),
    el(
      "span",
      "mod-by",
      [
        m.by,
        m.licence,
        m.size ? `${Math.max(1, Math.round(m.size / MB))} MB` : "",
      ]
        .filter(Boolean)
        .join(" · "),
    ),
  );
  if (m.about)
    text.append(
      el(
        "span",
        "",
        m.about.length > 160 ? `${m.about.slice(0, 157)}…` : m.about,
      ),
    );
  const more = needsOf(m);
  if (more) text.append(more);
  r.append(text);
  if (m.urls.length) {
    const b = button("Download ↗", () => open(m), "tog");
    b.setAttribute("aria-label", `Download ${m.name}`);
    r.append(b);
  }
  return r;
}

/**
 * KSP mods from CKAN's public list, for the open game: Get opens the author's link, and the zip is dropped on the list of mods.
 * Those that have something for here (ksp/modIndex.ts), the most downloaded first; a search finds all the others too, after them.
 */
export function ckanBrowse() {
  const root = el("div", "ckan");
  root.style.display = "grid";
  root.style.gap = "8px";
  const find = document.createElement("input");
  Object.assign(find, {
    type: "search",
    placeholder: "Search KSP mods",
    className: "ksp-find",
  });
  find.setAttribute("aria-label", "Search KSP mods");
  const told = el("span", "mod-by", "Fetching the list…");
  told.setAttribute("role", "status");
  const rows = el("div", "ckan-rows");
  rows.style.display = "grid";
  rows.style.gap = "12px";
  const top = el("div", "mod-find");
  top.append(find);
  root.append(el("div", "mod-head", "KSP mods"), top, told, rows);
  let ids: string[] = [];
  let rest: string[] = [];
  const called = new Map<string, string>();
  const plain = (s: string) => s.replace(/\s/g, "").toLowerCase(); // identifiers have no spaces
  let most = SHOWN;
  let seq = 0;
  const draw = async () => {
    const me = ++seq;
    const w = plain(find.value);
    const fit = [...ids, ...(w ? rest : [])].filter(
      (i) => i.toLowerCase().includes(w) || called.get(i)?.includes(w),
    );
    const some = fit.slice(0, most);
    told.textContent = fit.length
      ? `${fit.length} mod${fit.length === 1 ? "" : "s"}`
      : "None found.";
    const got = await Promise.all(
      some.map((i) => ckanMod(i).catch(() => null)),
    );
    if (me !== seq) return;
    rows.replaceChildren(
      ...some.map((id, i) => {
        const m = got[i];
        if (m) return row(m);
        const r = el("div", "mod-row");
        r.append(el("div", "mod-text", id));
        return r;
      }),
      ...(fit.length > most
        ? [
            button(`Show more (${fit.length - most})`, () => {
              most += SHOWN;
              void draw();
            }),
          ]
        : []),
    );
  };
  find.oninput = () => {
    most = SHOWN;
    void draw();
  };
  const start = () =>
    Promise.all([ckanIndex(), modIndex().catch(() => [])]).then(
      ([{ newest }, known]) => {
        const all = Object.keys(newest).sort((a, b) => a.localeCompare(b));
        for (const m of known) called.set(m.id, plain(m.name));
        ids = known.filter((m) => !m.lent && newest[m.id]).map((m) => m.id);
        rest = all.filter((id) => !called.has(id));
        if (!ids.length) [ids, rest] = [all, []];
        void draw();
      },
      () => {
        told.textContent = "The list can't be reached right now.";
        rows.replaceChildren(button("Try again", start));
      },
    );
  void start();
  return root;
}
