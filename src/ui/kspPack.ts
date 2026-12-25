import { KspZip, MOST_PARTS, type Outcome } from "../plugins/kspPack";
import { online, type KspMod } from "../app/online";
import type { Found, Pack } from "../ksp/pack";
import { added } from "../plugins/choices";
import { addFolder, addMod, addZip, getZip, zipAt } from "../plugins/install";
import { folderPicker, watchMod, type Dir } from "../plugins/watch";
import { titled } from "./info";
import { isMobile } from "./mobile";
import { bigPackOk } from "./bigPack";
import { button, el } from "./worlds";
import { partsMyShipsUse } from "./kspUsed";
import { ckanMatch, kspMods } from "../ksp/ckan";

/** More parts than this and none is ticked to begin with. */
const BIG_PACK = 100;
const MB = 1024 * 1024;
type Picked = { path: string; file: File }[];
const KSP = /\.(cfg|mu|dds|png|tga|version)$/i; // KSP's whole folder has tens of thousands of other files
const OURS = /\.([jt]s|json|glb|png|jpe?g|webp|mp3|m4a|wav|ogg)$/i;
/** Engine flames that many mods share, and can do without: not among what they say they need. */
const FLAMES = /^(stock)?waterfall(effects)?(?![a-z]).*\.zip$/i;
const icon = (d: string) =>
  `<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;

/** "3 parts and 1 building" */
const counted = (all: { building?: unknown }[]) => {
  const b = all.filter((p) => p.building).length;
  const say = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;
  return [
    ...(all.length > b || !b ? [say(all.length - b, "part")] : []),
    ...(b ? [say(b, "building")] : []),
  ].join(" and ");
};
/** How fetching a mod went. before: what was added until then. */
export function fetched(
  before: ReturnType<typeof added>,
  m: { id: string; name: string; version: string },
) {
  const old = before[m.id]?.manifest.version;
  return !old
    ? `Added ${m.name}.`
    : old === m.version
      ? `Fetched ${m.name} again (still v${m.version}).`
      : `Updated ${m.name} from v${old} to v${m.version}.`;
}

/** The files of a folder dropped here, as a folder picked has them. */
async function walk(e: FileSystemEntry, out: Picked = []): Promise<Picked> {
  if (e.isFile) {
    if (KSP.test(e.name) || OURS.test(e.name)) {
      const file = await new Promise<File>((ok, no) =>
        (e as FileSystemFileEntry).file(ok, no),
      );
      out.push({ path: e.fullPath.slice(1), file });
    }
    return out;
  }
  const reader = (e as FileSystemDirectoryEntry).createReader();
  for (;;) {
    const some = await new Promise<FileSystemEntry[]>((ok, no) =>
      reader.readEntries(ok, no),
    ); // 100 at a time
    if (!some.length) return out;
    for (const x of some) await walk(x, out);
  }
}

/** The same of a folder picked where the browser gives a hold on it (Chrome, Edge). */
async function walkDir(
  dir: FileSystemDirectoryHandle,
  at = dir.name,
  out: Picked = [],
) {
  for await (const x of dir.values()) {
    const path = `${at}/${x.name}`;
    if (x.kind === "directory") await walkDir(x, path, out);
    else if (KSP.test(x.name) || OURS.test(x.name))
      out.push({ path, file: await x.getFile() });
  }
  return out;
}

/**
 * "Add a mod", in the list of mods: one field for a web address, a zip or a folder, each of which may hold a mod for
 * this game or one for KSP. Ours is added as it is; of a KSP mod, tick the parts, and they are converted here.
 * zone: where a zip or folder may be dropped; used: one was. changed: a mod was added; fresh: its id, if it wasn't here before.
 */
export function addPanel(
  zone: HTMLElement,
  changed: (fresh?: string) => void,
  used: () => void,
) {
  const root = el("div", "mod-new");
  const dock = el("form", "dock") as HTMLFormElement;
  const address = el("input", "") as HTMLInputElement;
  const below = el("div", "ksp");
  const file = el("input", "") as HTMLInputElement;
  Object.assign(file, {
    type: "file",
    accept: ".zip,application/zip",
    hidden: true,
    multiple: true,
  });
  const folder = el("input", "") as HTMLInputElement;
  Object.assign(folder, { type: "file", webkitdirectory: true, hidden: true });
  Object.assign(address, {
    type: "text",
    inputMode: "url",
    placeholder: "Web address",
    autocapitalize: "off",
    autocomplete: "off",
    spellcheck: false,
  });
  address.setAttribute("aria-label", "Web address of a mod");
  const pick = (
    label: string,
    title: string,
    d: string,
    act: () => void | Promise<void>,
  ) => {
    const b = button("", act, "dk-b");
    b.innerHTML = icon(d);
    b.append(label);
    b.title = title;
    return b;
  };
  const link = el("span", "dk-ic");
  link.innerHTML = icon(
    "M6.5 9.5l3-3M7 4.5l1-1a2.8 2.8 0 014 4l-1 1M9 11.5l-1 1a2.8 2.8 0 01-4-4l1-1",
  );
  const go = el("button", "dk-go", "Add") as HTMLButtonElement;
  const folderB = pick(
    "Folder",
    "A mod's folder, or KSP's own GameData/Squad",
    "M2 4.5A1.5 1.5 0 013.5 3h2.6l1.4 1.5h5A1.5 1.5 0 0114 6v5.5a1.5 1.5 0 01-1.5 1.5h-9A1.5 1.5 0 012 11.5z",
    () => pickFolder(),
  );
  folderB.classList.add("dk-folder");
  dock.append(
    link,
    address,
    pick("Zip", "A mod's zip", "M8 11V3M4.8 6.2L8 3l3.2 3.2M3 13h10", () =>
      file.click(),
    ),
    folderB,
    go,
    file,
    folder,
  );
  // A new tab, so the flight or the rocket being built stays as it is.
  const help = el("a", "mod-help", "How to make a mod ↗") as HTMLAnchorElement;
  Object.assign(help, { href: "/modding", target: "_blank", rel: "noopener" });
  const last = el("div", "mod-last");
  last.append(el("span", "", "KSP 1 mods work too"), help);
  root.append(dock, last, below);

  let zip: KspZip | null = null;
  let opened: File | null = null; // what it was opened from
  let helped: File[] = []; // the zips it takes things from
  /** Zips opened since the page loaded: what a mod takes from another may be in one of them. */
  const seen = new Set<File>();
  const lentOnce = new Set<string>();
  /** Those dropped with it. */
  let near: File[] = [];
  /** Waits for a zip with what it takes from another mod. */
  let waits: File | null = null;
  /** The last one whose parts were shown. */
  let read: File | null = null;
  let held = false; // the keyboard was in the field as it went quiet
  /** Show these under the field, and keep the keyboard here if it was. */
  const put = (...kids: (Node | string)[]) => {
    const had = held || below.contains(document.activeElement);
    below.replaceChildren(...kids);
    if (kids.length) root.scrollIntoView({ block: "nearest" });
    if (!had) return;
    const to =
      below.querySelector<HTMLElement>("button, input") ??
      (dock.inert || isMobile() ? null : address);
    held = !to;
    to?.focus();
  };
  const quiet = (on: boolean) => {
    if (on) held ||= dock.contains(document.activeElement);
    dock.inert = on;
  };
  const end = () => {
    zip?.close();
    zip = null;
  };

  file.onchange = () => {
    const all = [...(file.files ?? [])];
    file.value = "";
    if (all.length) void openAll(all);
  };
  folder.onchange = () => {
    const all = [...(folder.files ?? [])].map((f) => ({
      path: f.webkitRelativePath,
      file: f,
    }));
    folder.value = "";
    if (all.length) void openFolder(all);
  };
  /** A hold on the folder, where the browser gives one, so it can be watched. Elsewhere the plain folder field. */
  async function pickFolder() {
    const picker = folderPicker();
    // (On Windows that question refuses Program Files, where Steam puts KSP: there a mod's own menu asks for its folder.)
    if (!picker || navigator.userAgent.includes("Windows"))
      return folder.click();
    let dir: Dir;
    try {
      dir = await picker({ mode: "read" });
    } catch (e) {
      if ((e as Error).name !== "AbortError") folder.click();
      return;
    }
    busy(`Opening ${dir.name}…`);
    walkDir(dir).then(
      (all) => openFolder(all, dir),
      () => start(`${dir.name} couldn't be read.`),
    );
  }
  address.oninput = () => {
    if (below.querySelector(":scope > .mod-bad")) start();
  };
  dock.onsubmit = (e) => {
    e.preventDefault();
    if (address.value.trim()) void fetchFrom(address.value);
  };
  const files = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
  zone.addEventListener("dragover", (e) => {
    if (!files(e)) return;
    e.preventDefault();
    dock.classList.toggle("drop", !dock.inert);
  });
  zone.addEventListener("dragleave", (e) => {
    if (!zone.contains(e.relatedTarget as Node | null)) {
      dock.classList.remove("drop");
    }
  });
  zone.addEventListener("drop", (e) => {
    if (!files(e)) return;
    e.preventDefault();
    dock.classList.remove("drop");
    if (dock.inert) return;
    used();
    const entry = e.dataTransfer!.items[0]?.webkitGetAsEntry();
    const all = [...e.dataTransfer!.files];
    if (entry?.isDirectory) {
      busy(`Opening ${entry.name}…`);
      walk(entry).then(
        (all) => openFolder(all),
        () => start(`${entry.name} couldn't be read.`),
      );
    } else if (all.length) void openAll(all);
  });

  function start(bad = "") {
    end();
    quiet(false);
    root.classList.remove("at-it");
    const say = el("span", "mod-bad", bad);
    say.setAttribute("role", "alert");
    put(...(bad ? [say] : []));
  }
  function busy(text: string, stop?: () => void) {
    const say = el("span", "", text);
    const bar = el("progress", "") as HTMLProgressElement;
    const kids: Node[] = [say, bar];
    say.setAttribute("role", "status");
    bar.setAttribute("aria-label", "Progress");
    if (stop) kids.push(button("Stop", stop));
    quiet(true);
    root.classList.add("at-it");
    put(...kids);
    return (t: string, done: number, of: number) => {
      say.textContent = t;
      if (!of) return;
      bar.max = of;
      bar.value = done;
    };
  }
  const done = (text: string) => {
    quiet(false);
    root.classList.remove("at-it");
    const say = el("span", "", text);
    say.setAttribute("role", "status");
    put(say);
  };

  async function fetchFrom(from: string) {
    const stop = new AbortController();
    try {
      const at = zipAt(from);
      if (at) return await fetchZip(at, undefined, stop);
      busy("Fetching…");
      const before = added();
      const m = await addMod(from);
      watchMod(m.id);
      address.value = "";
      changed(before[m.id] ? undefined : m.id);
      done(fetched(before, m));
    } catch (e) {
      if (!stop.signal.aborted) start(`${(e as Error).message}.`);
    }
  }
  const stopped = new Error("Stopped");
  /** A zip from the web, its progress shown. Throws `stopped` if the player has had enough. */
  async function get(at: URL, name: string | undefined, stop: AbortController) {
    const show = busy(`Fetching ${name ?? ""}…`, () => {
      stop.abort();
      start();
    });
    const f = await getZip(
      at,
      stop.signal,
      (n, of) =>
        show(
          `Fetching ${name ?? ""}: ${(n / MB).toFixed(1)}${of ? ` of ${(of / MB).toFixed(1)}` : ""} MB`,
          n,
          of,
        ),
      name && `${name}.zip`,
    );
    if (stop.signal.aborted) throw stopped;
    return f;
  }
  async function fetchZip(
    at: URL,
    name?: string,
    stop = new AbortController(),
  ) {
    try {
      const f = await get(at, name, stop);
      address.value = "";
      void open(f);
    } catch (e) {
      if (!stop.signal.aborted) start(`${(e as Error).message}.`);
    }
  }
  /** Several at once: the first that has parts is the mod, the others are what it takes things from. */
  async function openAll(all: File[]) {
    for (const f of all) seen.add(f);
    near = all;
    const asks = await Promise.all(
      all.map(async (f) => (await kspMods().needs(f)).length),
    );
    const most = all.length > 1 ? Math.max(...asks) : 0;
    void open(most ? all[asks.indexOf(most)] : all[0]);
  }
  function openFolder(all: Picked, dir?: Dir) {
    // plugin.json right in it: one of ours
    if (all.some((f) => /^[^/]+\/plugin\.json$/.test(f.path))) {
      return void ours(all[0].path.split("/")[0], async () => {
        const m = await addFolder(all, dir && crypto.randomUUID());
        if (dir) watchMod(m.id, dir);
        return m;
      });
    }
    const ksp = all.filter((f) => KSP.test(f.path));
    if (ksp.length) void open(ksp);
    else start("There is no mod in that folder.");
  }
  async function ours(
    name: string,
    add: () => Promise<{ id: string; name: string }>,
  ) {
    busy(`Adding ${name}…`);
    try {
      const before = added();
      const m = await add();
      changed(before[m.id] ? undefined : m.id);
      done(`Added ${m.name}.`);
    } catch (e) {
      start(`${(e as Error).message}.`);
    }
  }
  /** got: what was fetched for it, by address; null: it couldn't be. */
  async function open(
    f: File | Picked,
    got: ReadonlyMap<string, File | null> = new Map(),
  ) {
    const name = Array.isArray(f) ? f[0].path.split("/")[0] : f.name;
    if (!bigPackOk(f)) return start();
    end();
    const mine = (zip = new KspZip());
    if (!Array.isArray(f)) seen.add(f);
    const show = busy(`Opening ${name}…`, () => start());
    try {
      const needs = Array.isArray(f) ? [] : await kspMods().needs(f);
      if (zip !== mine) return;
      // Only what it says it takes from, and what came along with it.
      const lent = Array.isArray(f)
        ? []
        : [
            ...new Set([
              ...(near.includes(f) ? near : []),
              ...[...seen].filter(
                (x) =>
                  FLAMES.test(x.name) || needs.some((n) => n.size === x.size),
              ),
              ...[...got.values()].filter((x) => x !== null),
            ]),
          ].filter((x) => x !== f);
      const pack = await mine.open(
        f,
        (done, of, trying) =>
          show(
            trying
              ? `Trying out its parts: ${done} of ${of}`
              : `Looking for parts: ${done} of ${of} files`,
            done,
            of,
          ),
        lent,
      );
      if (zip !== mine) return;
      // Another was waiting for what this one lends.
      if (
        pack &&
        !pack.parts.length &&
        waits &&
        waits !== f &&
        !Array.isArray(f) &&
        FLAMES.test(f.name) &&
        !lentOnce.has(f.name)
      ) {
        lentOnce.add(f.name); // dropped again, it is wanted for itself
        const back = waits;
        waits = null;
        return void open(back);
      }
      if (!pack) {
        end();
        if (!Array.isArray(f)) await ours(name, () => addZip(f));
        return;
      }
      opened = waits = null;
      if (Array.isArray(f)) return choose(pack, []);
      const left = (pack.gone ? needs : []).filter(
        (n) =>
          !lent.some((x) => x.size === n.size) &&
          !(n.url && got.get(n.url.href)),
      );
      const there = left.filter((n) => n.url && !got.has(n.url.href));
      if (there.length) {
        // What it takes from other mods is fetched, and it is opened again with that. One that can't be had leaves it as it is.
        const now = new Map(got);
        const stop = new AbortController();
        for (const n of there) {
          const x = await get(n.url!, n.name, stop).catch(() => null);
          if (stop.signal.aborted || zip !== mine) return;
          if (x) seen.add(x);
          now.set(n.url!.href, x);
        }
        return void open(f, now);
      }
      opened = read = f;
      helped = lent;
      if (left.length) waits = f;
      else void online?.kspMods.tried(f, pack);
      // Without our cache: a zip CKAN knows is named after its mod, and what it still needs is offered.
      const known = online || Array.isArray(f) ? null : await ckanMatch(f);
      if (zip !== mine) return;
      if (known) pack.name = known.name;
      // What was left out for a limit is said, with the rest of what stays behind.
      const skipped = Array.isArray(f)
        ? []
        : await (kspMods().skipped?.(f) ?? []);
      if (zip !== mine) return;
      pack.left.push(...skipped.filter((x) => !pack.left.includes(x)));
      choose(pack, left);
    } catch (e) {
      const why = (e as Error).message;
      if (why === "Stopped" || (zip !== mine && zip)) return;
      if (why.startsWith("There are no KSP parts") && !Array.isArray(f)) {
        // Dropped with others: the mod may be the next of them, and this its pictures.
        const next = near[near.indexOf(f) + 1];
        if (near.includes(f) && next) return void open(next);
        const back = waits ?? (FLAMES.test(f.name) ? read : null);
        // It was waiting for this one, or for the same pictures in another size.
        if (back && back !== f) return void open(back, new Map([[f.name, f]]));
        void online?.kspMods.tried(f, null);
      }
      start(`${why}.`);
    }
  }
  /** left: mods it takes things from that aren't there yet. */
  function choose(pack: Pack, left: KspMod[]) {
    const mine = zip!;
    const can = pack.parts.filter((p) => !p.why);
    const good = can.filter((p) => p.worth !== "shape");
    const cannot = pack.parts.filter((p) => p.why);
    const had = mine.has();
    const fire = pack.given.length;
    let flames = !!fire;
    const burn = `flames for ${fire} of our engines`;
    const planets = pack.worlds.filter((w) => !w.why);
    const noPlanets = pack.worlds.filter((w) => w.why);
    let worlds = planets.length > 0;
    const globes = `${planets.length} world${planets.length === 1 ? "" : "s"}`;
    const on = new Set(
      had.size
        ? can.filter((p) => had.has(p.key)).map((p) => p.key)
        : can.length > BIG_PACK
          ? [] // so many that choosing is the way in
          : good.map((p) => p.key),
    );
    const usedKeys = partsMyShipsUse(can.map((p) => p.key));
    const find = el("input", "ksp-find") as HTMLInputElement;
    const list = el("div", "ksp-list");
    const convert = button(
      "",
      () => void add([...on], flames, worlds ? planets.map((w) => w.key) : []),
      "primary",
    );
    const all = button("", () => {
      const some = shown();
      const off = some.every((p) => on.has(p.key));
      for (const p of some) {
        if (off) on.delete(p.key);
        else on.add(p.key);
      }
      draw();
    });
    const used = button("Tick what my ships use", () => {
      for (const k of usedKeys) on.add(k);
      draw();
    });
    Object.assign(find, { type: "search", placeholder: "Search its parts" });
    find.setAttribute("aria-label", "Search its parts");
    const shown = () => {
      const w = find.value.trim().toLowerCase();
      return can.filter(
        (p) => !w || `${p.title} ${p.category}`.toLowerCase().includes(w),
      );
    };
    const count = () => {
      const things = [
        ...(on.size || (!flames && !worlds)
          ? [counted(can.filter((p) => on.has(p.key)))]
          : []),
        ...(flames ? ["flames"] : []),
        ...(worlds ? [globes] : []),
      ];
      convert.textContent =
        on.size > MOST_PARTS
          ? `${on.size} chosen, ${MOST_PARTS} at most`
          : `Add ${things.join(", ").replace(/, ([^,]*)$/, " and $1")}`;
      convert.disabled =
        (!on.size && !flames && !worlds) || on.size > MOST_PARTS;
      const some = shown();
      all.textContent =
        some.length && some.every((p) => on.has(p.key))
          ? "Untick all"
          : "Tick all";
      all.disabled = !some.length;
    };
    const draw = () => {
      let cat = "";
      list.replaceChildren(
        ...shown().flatMap((p) => {
          const row = el("label", "ksp-part");
          const box = el("input", "") as HTMLInputElement;
          Object.assign(box, { type: "checkbox", checked: on.has(p.key) });
          box.onchange = () => {
            if (box.checked) on.add(p.key);
            else on.delete(p.key);
            count();
          };
          row.append(
            box,
            el("span", "", p.title),
            ...(p.worth === "shape"
              ? [el("span", "mod-by", "only a shape")]
              : []),
            el(
              "span",
              "mod-by",
              p.building
                ? p.building
                : p.mass >= 1000
                  ? `${(p.mass / 1000).toFixed(1)} t`
                  : `${p.mass} kg`,
            ),
          );
          const head =
            p.category !== cat
              ? [el("div", "ksp-cat", (cat = p.category))]
              : [];
          return [...head, row];
        }),
      );
      count();
    };
    find.oninput = draw;
    const tools = el("div", "mod-links");
    tools.append(
      ...(can.length || fire || planets.length ? [convert] : []),
      ...(can.length ? [all] : []),
      ...(usedKeys.length ? [used] : []),
      button("Cancel", () => start()),
    );
    const kids: Node[] = [
      ...titled(
        el(
          "b",
          "",
          `${pack.name}${pack.version === "?" ? "" : ` v${pack.version}`}`,
        ),
        `pack ${pack.id}`,
        pack.name,
        [
          ...(had.size
            ? ["The parts you have are ticked. Untick one to take it out."]
            : []),
          ...pack.left.map((l) => `${l}.`),
        ],
      ),
      el(
        "span",
        "",
        !pack.parts.length
          ? planets.length
            ? `It has ${globes} for KSP.`
            : fire
              ? `It has ${burn}, made for KSP's that are like them.`
              : `Its flames need ${pack.lacks.join(" and ")}. Drop ${pack.lacks.length > 1 ? "those zips" : "that zip"} here too.`
          : good.length
            ? good.length === pack.parts.length
              ? `All of it works here: ${counted(good)}.`
              : `Working here: ${counted(good)}, of ${counted(pack.parts)}.`
            : "None of its parts work here.",
      ),
    ];
    if (left.length) {
      const say = el(
        "span",
        "",
        pack.parts.length
          ? "Some of it comes from other mods. Get their zips too, and drop them here: "
          : "The pictures of its worlds are a download of their own, and without them they are plain. Get that zip too, and drop it here: ",
      );
      for (const [i, n] of left.entries()) {
        const over = online && n.size > online.kspMods.limit;
        const a = el(
          "a",
          "",
          `${n.name}${over ? ` (${Math.round(n.size / 1e6)} MB, over the ${limit()} we can fetch)` : ""} ↗`,
        ) as HTMLAnchorElement;
        Object.assign(a, {
          href: n.from ?? n.page,
          target: "_blank",
          rel: "noopener noreferrer",
        });
        say.append(...(i ? [", "] : []), a);
      }
      kids.push(say);
    }
    kids.push(tools);
    if (fire && can.length) {
      const row = el("label", "ksp-part");
      const box = el("input", "") as HTMLInputElement;
      Object.assign(box, { type: "checkbox", checked: flames });
      box.onchange = () => {
        flames = box.checked;
        count();
      };
      row.append(box, el("span", "", burn[0].toUpperCase() + burn.slice(1)));
      kids.push(row);
    }
    if (planets.length && (can.length || fire)) {
      const row = el("label", "ksp-part");
      const box = el("input", "") as HTMLInputElement;
      Object.assign(box, { type: "checkbox", checked: worlds });
      box.onchange = () => {
        worlds = box.checked;
        count();
      };
      row.append(box, el("span", "", `Its ${globes}`));
      kids.push(row);
    }
    if (can.length) kids.push(find, list);
    const without = (p: Found) =>
      p.missed?.length ? [`Without ${p.missed.join(", ")}`] : [];
    const some = (w: Found["worth"], title: string) => {
      const l = can.filter((p) => p.worth === w);
      if (l.length)
        kids.push(
          more(
            `${l.length} ${title}`,
            l.map((p) => [p.title, without(p)]),
          ),
        );
    };
    some("partly", "work in part");
    some("shape", "would be only a shape: the mod's own code does the rest");
    const odd = can.filter((p) => p.checks?.length);
    if (odd.length)
      kids.push(
        more(
          `${odd.length} not what ${odd.length === 1 ? "its" : "their"} research step says`,
          odd.map((p) => [p.title, p.checks!]),
        ),
      );
    if (noPlanets.length) {
      kids.push(
        more(
          `${noPlanets.length} world${noPlanets.length === 1 ? "" : "s"} can't be added`,
          noPlanets.map((w) => [w.title, [w.why!]]),
        ),
      );
    }
    if (cannot.length) {
      kids.push(
        more(
          `${cannot.length} can't be converted`,
          cannot.map((p) => [p.title, [p.why!]]),
        ),
      );
    }
    quiet(false);
    put(...kids);
    draw();
  }
  const more = (title: string, rows: [string, string[]][]) => {
    const d = el("details", "ksp-more");
    d.append(
      el("summary", "", title),
      ...rows.map(([t, notes]) => {
        const r = el("div", "mod-text");
        r.append(el("b", "", t), ...notes.map((n) => el("span", "", `${n}.`)));
        return r;
      }),
    );
    return d;
  };
  async function add(keys: string[], flames: boolean, worlds: string[]) {
    const mine = zip!;
    const show = busy("Converting…", () =>
      start("Stopped. Nothing was changed."),
    );
    try {
      const before = added();
      const o = await mine.add(
        keys,
        (done, of, title) => show(`${done} of ${of}: ${title}`, done, of),
        flames,
        worlds,
      );
      const from = opened;
      const id = mine.pack!.id;
      if (zip === mine) told(o, from ? [from, ...helped] : []);
      changed(!before[id] && added()[id] ? id : undefined);
      if ((!o.kept.length && !o.flames && !o.worlds.length) || !from) return;
      await kspMods().added(from, id);
      changed(); // now it is known which version that is
    } catch (e) {
      if (zip === mine) start(`${(e as Error).message}.`);
    }
  }
  const limit = () => `${Math.round(online!.kspMods.limit / 1e6)} MB`;
  function told(o: Outcome, from: File[]) {
    end();
    root.classList.remove("at-it");
    const kids: Node[] = [];
    if (o.flames)
      kids.push(
        el("span", "", `${o.name}: new flames for ${o.flames} of our engines.`),
      );
    if (o.worlds.length)
      kids.push(
        el(
          "span",
          "",
          `${o.name}: ${o.worlds.length} world${o.worlds.length === 1 ? "" : "s"} added.${online ? " They are in worlds in this browser, not online." : ""}`,
        ),
      );
    if (o.kept.length || (!o.flames && !o.worlds.length))
      kids.push(
        o.kept.length
          ? el(
              "span",
              "",
              `${o.name}: ${counted(o.kept)} added, ${Math.max(1, Math.round(o.size / MB))} MB.${online ? " They work in worlds in this browser, not online." : ""}`,
            )
          : el("span", "mod-bad", `Nothing from ${o.name} could be converted.`),
      );
    const big =
      online?.kspMods.keeps() && (o.kept.length || o.worlds.length)
        ? from.filter((f) => f.size > online!.kspMods.limit)
        : [];
    if (big.length)
      kids.push(
        el(
          "span",
          "mod-bad",
          `${big.map((f) => f.name).join(" and ")} ${big.length > 1 ? "are" : "is"} over the ${limit()} your account can keep. What was made of it stays in this browser: on another device, drop it in again.`,
        ),
      );
    const noted = o.kept.filter((k) => k.notes.length);
    if (o.failed.length) {
      kids.push(
        more(
          `${o.failed.length} didn't work`,
          o.failed.map((f) => [f.title, [f.why]]),
        ),
      );
    }
    const leaving = o.worlds.filter((w) => w.notes.length);
    if (leaving.length) {
      kids.push(
        more(
          `What ${leaving.length === 1 ? "one world" : `${leaving.length} worlds`} had to leave behind`,
          leaving.map((w) => [w.title, w.notes]),
        ),
      );
    }
    if (noted.length) {
      kids.push(
        more(
          `What ${noted.length === 1 ? "one part" : `${noted.length} parts`} had to leave behind`,
          noted.map((k) => [k.title, k.notes]),
        ),
      );
    }
    quiet(false);
    put(...kids);
  }
  return {
    root,
    /** Fetch this zip, and show what is in it. */
    take: (z: { url: URL; name: string }) => void fetchZip(z.url, z.name),
    /** Choose a zip on this device. */
    pick: () => file.click(),
    /** The field for an address, a zip or a folder, shown or put away. */
    ask: () => {
      if (root.classList.toggle("asks")) address.focus();
    },
  };
}
