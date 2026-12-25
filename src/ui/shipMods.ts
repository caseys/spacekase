import { online, type KspMod } from "../app/online";
import { modSet } from "../app/worldMods";
import { kspMods } from "../ksp/ckan";
import { squash } from "../ksp/stockParts";
import { isBody } from "../ksp/worlds/names";
import { added, choose, chosen } from "../plugins/choices";
import { addMod, getZip } from "../plugins/install";
import { lostMods, offWhy } from "../plugins/kept";
import { KspZip } from "../plugins/kspPack";
import {
  installed,
  isActive,
  isHosted,
  onByDefault,
} from "../plugins/manifests";
import { REGISTRY, barred } from "../plugins/modRegistry";
import { numberOf } from "../sim/worldNumber";
import type { Lack } from "../vessel/shipFile";
import { info } from "./info";
import { isMobile } from "./mobile";
import { modsScreen } from "./mods";
import { button, dialog, el } from "./worlds";

const MB = 1024 * 1024;
/** More than this and a phone may run out of memory. */
const MOST_PHONE = 100 * MB;

interface Row {
  name: string;
  parts: string[];
  /** None: the player has it, switched off, or it is no mod of KSP's. */ mod?: KspMod;
  /** The mod it has to be here, under its own id: that of a world or a ship of ours. */ lack?: Lack;
  /** The address of one made for this game. */ web?: string;
  /** Its fingerprint, if our registry has it. */ sum?: string;
  /** Only wanted for what others take from it. */ lent?: true;
  state: "" | "busy" | "done" | "bad";
  say: HTMLElement;
  act: HTMLElement;
  root: HTMLElement;
}
const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

const NONE = "Not found: add it under Mods";
const UNREACHED =
  "The list of mods can't be reached right now. Try again later";
/** It comes with the game. (One the player has removed is there until a reload.) */
const comesWith = (id: string) =>
  isHosted(id) ? undefined : installed.get(id);
interface Way {
  off?: true;
  web?: string;
  sum?: string;
  name?: string;
  mod?: KspMod;
  none?: string;
}
/**
 * Where a mod is to be had: switched on again, from our registry (as it was approved, whatever version the file knew), from its
 * address, or of KSP's list, by what CKAN calls it or else by what it has.
 */
async function wayTo(l: Lack): Promise<Way> {
  const h = added()[l.id];
  const ksp = l.id.startsWith("ksp-");
  const whole = h && l.parts.every((p) => !ksp || `parts/${p}.json` in h.data);
  const off = h ? offWhy(l.id) : null;
  if ((whole && off === null) || (comesWith(l.id) && !h)) return { off: true };
  // (null: it can't be reached)
  const ours = ksp ? undefined : await online?.ourMods.list().catch(() => null);
  const our = ours?.listed.find((m) => m.id === l.id);
  if (our) return { web: our.url, sum: our.sum, name: our.name };
  const web =
    REGISTRY.get(l.id)?.url ||
    lostMods().find((m) => m.id === l.id)?.url ||
    (l.from?.startsWith("https:") ? l.from : "");
  const no = off ?? (ours && barred(ours, { id: l.id, url: web }));
  if (no) return { none: `Taken off the list of SpaceKase mods. ${no}` };
  if (web) return { web };
  const list = kspMods();
  if (!ksp) return { none: ours === null ? UNREACHED : NONE };
  const ckan = l.from?.startsWith("ckan:") ? l.from.slice(5) : "";
  try {
    const mod =
      (ckan && (await list.find([ckan])).get(ckan)) ||
      (l.parts.length && (await list.who(l.parts.map(squash)))[0]);
    return mod ? { mod } : { none: NONE };
  } catch {
    return { none: UNREACHED };
  }
}
/** What a mod that is here can't work without, and that is missing or off. */
export const needsOf = (id: string): Lack[] => {
  const has = (x: string) => added()[x]?.manifest ?? comesWith(x);
  return (has(id)?.needs ?? []).flatMap((x) => {
    const m = has(x);
    return m && offWhy(x) === null && (chosen()[x] ?? onByDefault(m))
      ? []
      : [{ id: x, name: m?.name ?? x, parts: [] }];
  });
};
/** A mod that was fetched for a world that isn't open: on in that one alone (takeModsOf, app/worldMods.ts). */
export const onlyThere = (id: string, fresh: boolean) => {
  if (fresh) choose({ [id]: false, [`only:${id}`]: true });
};
/**
 * A box of the mods that something made here lacks, and the way to have them. Gives those that came (go was pressed), "skip",
 * or null: closed.
 */
export function getLacks(
  title: string,
  text: string,
  lacks: Lack[],
  o: { close?: string; skip?: string; go: string; came?: Then["came"] },
): Promise<string[] | "skip" | null> {
  return new Promise((ok) => {
    let stop: (() => void) | undefined;
    const { box, close } = dialog(title, () => {
      stop?.();
      ok(null);
    });
    const answer = (x: string[] | "skip") => {
      ok(x);
      close();
    };
    const acts = el("div", "wd-acts");
    acts.append(
      button(o.close ?? "Cancel", close),
      ...(o.skip ? [button(o.skip, () => answer("skip"))] : []),
    );
    const from = el("div", "wd-mods");
    box.append(...(text ? [el("div", "wd-text", text)] : []), from, acts);
    void missingMods([], from, acts, close, {
      lacks,
      then: { label: o.go, act: answer, came: o.came },
    }).then((s) => {
      stop = s;
    });
  });
}

/** What to do once the mods are here, where it isn't putting KSP ships together. */
interface Then {
  /** On the button. */ label?: string;
  act?(ids: string[]): void;
  /** One is here. fresh: it wasn't before. (Otherwise it is on from now on, in every world.) */
  came?(id: string, fresh: boolean): void;
}
/**
 * The mods that the missing parts of KSP ships are from, and the way to have them all: those we may hand out are fetched,
 * the others the player downloads from their authors and drops here. Of each only the parts that the ships use are
 * converted. After that the page loads again, and the ships are put together anew (editor/mend.ts).
 * gone: KSP's names of the parts, and of worlds (ksp/worlds/names.ts). lacks: or the very mods, for what was made here.
 */
export async function missingMods(
  gone: string[],
  into: HTMLElement,
  acts: HTMLElement,
  close: () => void,
  { lacks = [], then }: { lacks?: Lack[]; then?: Then } = {},
) {
  const wanted = new Set([
    ...gone.map(squash),
    ...lacks.flatMap((l) => l.parts.map(squash)),
  ]);
  const all = wanted.size;
  const left = new Set(gone.map(squash));
  const rows: Row[] = [];
  const list = el("div", "ship-mods");
  const add = (name: string, parts: string[], mod?: KspMod, lent?: true) => {
    const root = el("div", "info-row");
    const say = el("span", "mod-by");
    const act = el("span", "");
    const r: Row = { name, parts, mod, lent, state: "", say, act, root };
    root.append(el("span", "wd-text", name), say, act);
    list.append(root);
    rows.push(r);
    tell(r);
    return r;
  };
  const waits = (r: Row) => r.state !== "busy" && r.state !== "done";
  /** The player is to get it from its author: we can't fetch it, or it didn't come. */
  const byHand = (r: Row) =>
    !!r.mod && waits(r) && (!r.mod.url || r.state === "bad");
  const tell = (r: Row, text?: string) => {
    const worlds = r.lack?.worlds?.length ?? r.parts.filter(isBody).length;
    const parts = r.parts.filter((p) => !isBody(p)).length;
    r.say.textContent =
      text ??
      [
        r.lent && "others need it",
        parts && count(parts, "part"),
        worlds && count(worlds, "world"),
        r.mod && `${Math.max(1, Math.round(r.mod.size / MB))} MB`,
        r.sum
          ? "from the list of SpaceKase mods"
          : r.web && new URL(r.web, location.href).hostname,
      ]
        .filter(Boolean)
        .join(" · ");
    r.root.classList.toggle("done", r.state === "done");
    r.act.replaceChildren();
    if (r.state === "done") r.act.textContent = "✓";
    else if (byHand(r)) {
      const a = el("a", "", "Download ↗") as HTMLAnchorElement;
      Object.assign(a, {
        href: (r.mod!.from ?? r.mod!.page).toString(),
        target: "_blank",
        rel: "noopener noreferrer",
      });
      a.setAttribute("aria-label", `Download ${r.name} from its author`);
      r.act.append(a);
    }
  };

  const came = (id: string, fresh: boolean) => {
    if (then?.came) then.came(id, fresh);
    else {
      choose({ [id]: true });
      modsScreen.world?.keep(modSet());
    }
    ready.add(id);
  };
  // Its parts are here already, only off.
  const switchOn = (r: Row, id: string) =>
    r.act.replaceChildren(
      button("Switch on", () => {
        came(id, false);
        r.state = "done";
        tell(r);
        void alsoFor(id).finally(draw);
      }),
    );
  const addLack = (l: Lack, way: Way, lent?: true) => {
    const r = add(way.name ?? l.name, l.parts.map(squash), way.mod, lent);
    Object.assign(r, { lack: l, web: way.web, sum: way.sum });
    tell(r, way.none);
    return r;
  };
  /** One is here: what it can't work without goes on with it. Gives those that are to be fetched first. */
  async function alsoFor(id: string): Promise<Row[]> {
    const due: Row[] = [];
    for (const l of needsOf(id)) {
      if (rows.some((r) => r.lack?.id === l.id)) continue;
      const way = await wayTo(l);
      const r = addLack(l, way, true);
      if (r.web) due.push(r);
      if (!way.off) continue;
      came(l.id, false);
      r.state = "done";
      tell(r);
      due.push(...(await alsoFor(l.id)));
    }
    return due;
  }
  for (const [id, h] of gone.length ? Object.entries(added()) : []) {
    if (isActive(id) || offWhy(id) !== null) continue;
    // (the smaller parts KSP's were once here fit none of its ships now)
    const parts = Object.entries(h.data).flatMap(([f, d]) => {
      const key = f.startsWith("parts/") ? squash(f.slice(6, -5)) : "";
      const fits =
        !id.startsWith("ksp-") ||
        !!(d as { origin?: { fit?: number } }).origin?.fit;
      return fits && left.has(key) ? [key] : [];
    });
    if (!parts.length) continue;
    for (const p of parts) left.delete(p);
    switchOn(add(h.manifest.name, parts), id);
  }
  const found = left.size
    ? await kspMods()
        .who([...left])
        .catch(() => null)
    : [];
  for (const m of found ?? []) add(m.name, m.parts, m);
  const ways = await Promise.all(lacks.map(wayTo));
  for (const [i, l] of lacks.entries()) {
    const way = ways[i];
    const r = addLack(l, way);
    if (way.off) switchOn(r, l.id);
  }
  if (!into.isConnected) return;
  if (!found) into.append(el("div", "wd-text", `${UNREACHED}.`));
  if (!rows.length) return;

  const has = rows.reduce((n, r) => n + r.parts.length, 0);
  const things = [
    ...(gone.some((g) => !isBody(g)) ? ["kinds of parts"] : []),
    ...(gone.some(isBody) ? ["worlds"] : []),
  ].join(" and ");
  const head = el("div", "info-row");
  const i = info("ship-mods", "the mods of these ships", [
    "Only the parts that the ships use are taken from each KSP mod, and only its latest version works.",
    "Some mods you download from their authors: then drop the zips here, all at once if you like.",
  ]);
  head.append(
    el(
      "span",
      "wd-text",
      lacks.length
        ? `${count(rows.length, "mod")} missing.`
        : `${rows.length === 1 ? "One mod has" : `${rows.length} mods have`} ${has === all ? "all the" : `${has} of the ${all}`} ${things} that are missing.`,
    ),
    i.button,
  );
  const say = el("span", "wd-text");
  say.setAttribute("role", "status");
  const bar = el("progress", "") as HTMLProgressElement;
  bar.setAttribute("aria-label", "Progress");
  bar.hidden = true;
  into.append(head, i.box, list, say, bar);

  const file = el("input", "") as HTMLInputElement;
  Object.assign(file, {
    type: "file",
    accept: ".zip,application/zip",
    multiple: true,
    hidden: true,
  });
  file.onchange = () => {
    const got = [...(file.files ?? [])];
    file.value = "";
    void take(got);
  };
  const ours = () => rows.filter((r) => (r.mod?.url ?? r.web) && waits(r));
  const theirs = () => rows.filter(byHand);
  const get = button("", () => void fetchAll(), "primary");
  const zips = button("Choose zips", () => file.click());
  /** The mods that have new parts now. */
  const ready = new Set<string>();
  let pressed = false;
  const again = button(
    then?.label ?? "Put the ships together",
    () => {
      again.disabled = pressed = true;
      if (then?.act) return then.act([...ready]);
      void modsScreen.live([...ready]).then((now) => {
        if (now) close();
        else modsScreen.reload();
      });
    },
    "primary",
  );
  acts.append(file, zips, get, again);
  let busy = false;
  /** Dropped while others were under way. */
  let later: File[] = [];
  const stop = new AbortController();
  const draw = () => {
    const mine = ours();
    const size = mine.reduce((n, r) => n + (r.mod?.size ?? 0), 0);
    get.textContent = `Get ${mine.length === 1 ? mine[0].name : count(mine.length, "mod")}${size ? ` (${Math.max(1, Math.round(size / MB))} MB)` : ""}`;
    get.hidden = !mine.length;
    zips.hidden = !theirs().length;
    again.hidden = !rows.some((r) => r.state === "done" && !r.lent);
    for (const b of [get, zips]) b.disabled = busy;
    again.disabled = busy || pressed;
    bar.hidden = !busy;
    if (!busy)
      say.textContent = theirs().length
        ? `Download ${rows.some((r) => !byHand(r)) ? "the others" : "them"} from their authors, then drop the zips here.`
        : "";
  };
  const show = (text: string, done: number, of: number) => {
    say.textContent = text;
    if (!of) return bar.removeAttribute("value"); // (it only moves)
    bar.max = of;
    bar.value = done;
  };

  /** What has been fetched or dropped, by its size: hardly two are as long to the byte. */
  const files = new Map<number, File>();
  const zipOf = async (m: KspMod) => {
    const there = files.get(m.size);
    if (there) return there;
    show(`Fetching ${m.name}`, 0, 0);
    const f = await getZip(
      m.url!,
      stop.signal,
      (n, of) =>
        show(
          `Fetching ${m.name}: ${(n / MB).toFixed(1)}${of ? ` of ${(of / MB).toFixed(1)}` : ""} MB`,
          n,
          of,
        ),
      `${m.name}.zip`,
    );
    files.set(m.size, f);
    return f;
  };
  /** Convert what the ships use of one mod. */
  async function convert(r: Row, f: File) {
    const zip = new KspZip();
    const close = () => zip.close();
    stop.signal.addEventListener("abort", close);
    try {
      const needs = await kspMods().needs(f);
      const lent: File[] = [];
      for (const n of needs) {
        const x =
          files.get(n.size) ??
          (n.url ? await zipOf(n).catch(() => null) : null);
        if (x) lent.push(x);
      }
      const pack = await zip.open(
        f,
        (done, of) => show(`Opening ${r.name}: ${done} of ${of}`, done, of),
        lent,
        r.lack?.id,
      );
      if (!pack) throw new Error("There are no KSP parts in it");
      const lacks = pack.gone
        ? needs.filter((n) => !n.url && !files.has(n.size))
        : [];
      const had = Object.assign(zip.has(), {
        worlds: added()[pack.id]?.data ?? {},
      });
      const before = !!added()[pack.id];
      const keys = pack.parts
        .filter((p) => !p.why && (wanted.has(squash(p.key)) || had.has(p.key)))
        .map((p) => p.key);
      // Its worlds go round each other: of a pack KSP ships are in, all of them come.
      const theirs = r.parts.some(isBody);
      const worlds = pack.worlds
        .filter(
          (w) =>
            !w.why &&
            (theirs ||
              `worlds/${w.key}.json` in had.worlds ||
              r.lack?.worlds?.includes(numberOf(`${pack.id}.${w.key}`))),
        )
        .map((w) => w.key);
      const fresh = keys.filter((k) => wanted.has(squash(k))).length;
      void online?.kspMods.tried(f, pack);
      if (!fresh && !worlds.length)
        throw new Error("Nothing of it that is missing works here");
      const o = await zip.add(
        keys,
        (done, of, title) =>
          show(`${r.name}, ${done} of ${of}: ${title}`, done, of),
        // (those that are there already are written anew with the rest)
        !!pack.given.length && zip.flames(),
        // (with the worlds it has, which would go with the rest)
        worlds,
      );
      await kspMods().added(f, pack.id);
      const got = o.kept.length - (keys.length - fresh);
      if (got <= 0 && !o.worlds.length)
        throw new Error("Nothing of it could be converted");
      came(pack.id, !before);
      r.state = "done";
      const asked = r.parts.filter((p) => !isBody(p)).length;
      tell(r, got < asked ? `${got} of ${count(asked, "part")}` : undefined);
      // Pictures or models from another mod: with that one here too, it is converted again.
      for (const n of lacks)
        if (!rows.some((x) => x.mod?.size === n.size)) add(n.name, [], n, true);
    } finally {
      stop.signal.removeEventListener("abort", close);
      zip.close();
    }
  }
  /** One made for this game, from its address: checked as any other (install.ts). Gives those it needs. */
  async function fetchWeb(r: Row) {
    const { id } = r.lack!;
    const before = !!added()[id];
    show(`Fetching ${r.name}`, 0, 0);
    await addMod(r.web!, id, stop.signal, r.sum);
    came(id, !before);
    r.state = "done";
    tell(r);
    return alsoFor(id);
  }
  async function each(some: Row[], zip: (r: Row) => Promise<File>) {
    busy = true;
    draw();
    for (const r of some) {
      if (stop.signal.aborted) return;
      r.state = "busy";
      tell(r);
      try {
        if (r.web) {
          some.push(...(await fetchWeb(r))); // (this loop gets to them)
          continue;
        }
        const f = await zip(r);
        if (r.lent) {
          r.state = "done";
          tell(r);
        } else await convert(r, f);
      } catch (e) {
        r.state = "bad";
        tell(r, `${(e as Error).message}.`);
      }
    }
    busy = false;
    draw();
    const next = later;
    later = [];
    if (next.length) await take(next);
  }
  const small = (m: KspMod) => {
    if (isMobile() && m.size > MOST_PHONE)
      throw new Error("It is too big for a phone. Add it on a computer");
  };
  const fetchAll = () =>
    each(ours(), async (r) => {
      small(r.mod!);
      return zipOf(r.mod!);
    });
  /** Zips the player has downloaded. */
  async function take(got: File[]) {
    if (!got.length) return;
    if (busy) {
      later.push(...got);
      say.textContent = `${got.map((f) => f.name).join(", ")}: next.`;
      return;
    }
    const odd: string[] = [];
    const due = new Set<Row>();
    let lent = false;
    for (const f of got) {
      const r = rows.find((x) => x.mod?.size === f.size);
      if (!r) {
        odd.push(f.name);
        continue;
      }
      files.set(f.size, f);
      due.add(r);
      lent ||= !!r.lent;
    }
    // Those that take things from others once more, now that these are here.
    if (lent)
      for (const r of rows)
        if (r.mod && !r.lent && files.has(r.mod.size)) due.add(r);
    const order = [...due].sort((a, b) => +!!b.lent - +!!a.lent);
    await each(order, async (r) => {
      small(r.mod!);
      return files.get(r.mod!.size)!;
    });
    if (odd.length)
      say.textContent = `${odd.join(", ")}: not one of these mods, or not its latest version.`;
  }
  const zone = into.closest<HTMLElement>(".wd")!;
  zone.addEventListener("dragover", (e) => e.preventDefault());
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    void take([...(e.dataTransfer?.files ?? [])]);
  });
  draw();
  return () => stop.abort();
}
