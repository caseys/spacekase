import {
  flamePatches,
  patchFlames,
  lenders,
  type FlamePatch,
} from "./flames.ts";
import { retired } from "./figures.ts";
import { kids, num, readCfg, unasked, val, vals, type Node } from "./cfg.ts";
import { convertBuilding } from "./building.ts";
import { convertPart, withMesh, type Source } from "./convert.ts";
import { follow, madeKnown, rulesOf, withOnly } from "./rules.ts";
import { commentWords, readable, readWords, sayIn } from "./words.ts";
import { patchesIn, titlesIn, type Patch } from "./patches.ts";
import { ours, restyleAll, withJob } from "./restyle.ts";
import { forModels, squash } from "./stockParts.ts";
import { stockFlames, type Given } from "./stockFlames.ts";
import { readDensities } from "./works.ts";
import {
  groupOf,
  standWorth,
  worthOf,
  type Group,
  type Worth,
} from "./worth.ts";
import { Worlds, type FoundWorld } from "./worlds/make.ts";
import { leftOut } from "./worlds/left.ts";

/**
 * Finds the parts in a KSP pack, however it is laid out. KSP itself goes by what is in the files, not where they are:
 * any .cfg with a PART in it is a part. So the zip may have GameData in it, or a folder round that, or none.
 */
export interface PackFile {
  /** As the pack has it. */ path: string;
  size: number;
  /** From another mod's zip, which this one takes models, pictures or props from. */ lent?: boolean;
}
export interface Files {
  list: PackFile[];
  read(path: string): Promise<Uint8Array>;
}
/** A part that was found. why: it can't be converted, and this is the reason. */
export interface Found {
  key: string;
  title: string;
  category: string;
  mass: number;
  why?: string;
  /** From trying it out (`Scanner.trial`). */
  worth?: Worth;
  group?: Group;
  /** KSP modules it is missed for. */ missed?: string[];
  /** Only while the survey watches (cfg.ts): keys of it that nothing read. */ unread?: string[];
  needs?: string[];
  /** Where it doesn't match what its research step says. */ checks?: string[];
  /** It is a building for a base, of this size. */ building?: string;
}
export interface Pack {
  /** Letters, digits and -, for the mod's id. */ id: string;
  name: string;
  version: string;
  parts: Found[];
  /** Planets and moons for Kopernicus. */ worlds: FoundWorld[];
  /** Flames it has for KSP's own engines, for ours that are like them. */ given: Given[];
  /** Mods that have what some of its flames are put together from. */ lacks: string[];
  /** Other things in it that stay behind, as sentences. */ left: string[];
  /** How many models, pictures and props its parts use that aren't there (those of KSP itself not counted). */ gone: number;
}

/** KSP's own order: a few part files give the number. */
const CATEGORIES =
  "Propulsion,Control,Structural,Aero,Utility,Science,Pods,FuelTank,Engine,Communication,Electrical,Ground,Thermal,Payload,Coupling".split(
    ",",
  );
const categoryOf = (c = "Other") =>
  /^\d+$/.test(c) ? (CATEGORIES[+c] ?? "Other") : c;
/** Mods that rules ask for and that aren't needed: what they are for is read here anyway. */
const STANDS_IN =
  /^(squad(\/.*)?|modulemanager|waterfall|stockwaterfalleffects|b9partswitch|communitytechtree)$/;
const MB = 1024 * 1024;
const BIG_CFG = 4 * MB;
const BIG = 96 * MB;
const slug = (s: string) =>
  s
    .replace(/[^\w-]+/g, "-")
    .replace(/^[-_]+|-+$/g, "")
    .toLowerCase();

const put = <V>(into: Map<string, V>, key: string, v: V, lent?: boolean) => {
  if (!lent || !into.has(key)) into.set(key, v);
};
/** Files by the paths part files use: from GameData down, whatever their case, and wherever the pack keeps that folder. */
export class Paths implements Source {
  private by = new Map<string, PackFile[]>(); // by name alone
  densities = new Map<string, number>();
  rooms = new Map<string, Node>();
  tankTypes = new Map<string, Node>();
  finishes = new Map<string, Node[]>();
  flames = new Map<string, Node>();
  props = new Map<string, Node>();
  rpm: Node[] = [];
  constructor(private files: Files) {
    for (const f of files.list) {
      const k = f.path.split("/").pop()!.toLowerCase();
      this.by.set(k, [...(this.by.get(k) ?? []), f]);
    }
  }
  /** Kinds of tank and finishes of models, which parts go by the names of. lent: from another mod, which changes nothing this one says itself. */
  learn(cfg: Node, lent = false) {
    const own = new Set(lent ? this.finishes.keys() : []);
    for (const n of cfg.nodes) {
      if (n.name === "B9_TANK_TYPE")
        put(this.tankTypes, val(n, "name") ?? "", n, lent);
      if (n.name === "EFFECTTEMPLATE")
        put(this.flames, val(n, "templateName") ?? "", n, lent);
      if (n.name === "KSP_MODEL_SHADER")
        for (const m of vals(n, "model").map((x) => x.toLowerCase()))
          if (!own.has(m))
            this.finishes.set(m, [
              ...(this.finishes.get(m) ?? []),
              ...kids(n, "MATERIAL"),
            ]);
    }
  }
  find(path: string): PackFile | undefined {
    const want = path.replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
    const named = this.by.get(want.split("/").pop()!) ?? [];
    return (
      this.among(
        named.filter((f) => !f.lent),
        want,
      ) ??
      this.among(
        named.filter((f) => f.lent),
        want,
      )
    );
  }
  private among(all: PackFile[], want: string): PackFile | undefined {
    const ends = (w: string) =>
      all.filter((f) => {
        const p = f.path.toLowerCase();
        return p === w || p.endsWith(`/${w}`);
      });
    const exact = ends(want);
    if (exact.length)
      return exact.reduce((a, b) => (b.path.length < a.path.length ? b : a));
    // Zipped from inside the mod's own folder: its name is missing at the front.
    const rest = want.split("/").slice(1).join("/");
    const inside = rest.includes("/") ? ends(rest) : [];
    return inside.length === 1 ? inside[0] : undefined;
  }
  async read(path: string) {
    const f = this.find(path);
    if (!f) return undefined;
    if (f.size > BIG) throw new Error(`${f.path} is too big`);
    return this.files.read(f.path);
  }
}

/** Says what was looked for in it and isn't there. */
class Asked<V> extends Map<string, V> {
  constructor(
    all: ReadonlyMap<string, V>,
    private miss: (key: string) => void,
  ) {
    super(all);
  }
  override get(key: string) {
    const v = super.get(key);
    if (v === undefined) this.miss(key);
    return v;
  }
}

export class Scanner {
  readonly paths: Paths;
  readonly worlds: Worlds;
  words = new Map<string, string>();
  /** Those that come in the mod's own zip. */ private own: PackFile[];
  private nodes = new Map<string, Node>();
  /** The modules each part has from its own file and its own mod's rules: only of these is any missed. */
  private had = new Map<string, Set<string>>();
  /** Keys of parts made from patches to KSP's own (restyle.ts): their numbers come from ours. */
  readonly styled = new Map<string, string>();
  /** Keys of parts whose models are KSP's own: the part of ours that stands in for each (no model of theirs is made). */
  readonly stands = new Map<string, string>();
  /** called: the zip's own name, for a pack that doesn't say what it is. */
  constructor(
    private files: Files,
    private called = "",
  ) {
    this.paths = new Paths(files);
    this.own = files.list.filter((f) => !f.lent);
    this.worlds = new Worlds({
      list: files.list,
      find: (path) => this.paths.find(path)?.path,
      read: (path) => files.read(path),
    });
  }
  node(key: string) {
    return this.nodes.get(key);
  }

  /** The file of a sound that a part names without its ending. */
  sound(clip: string): string | undefined {
    return ["ogg", "mp3", "wav"]
      .map((x) => `${clip}.${x}`)
      .find((f) => this.paths.find(f));
  }
  /** Which mods its rules may count on: this one, those that came along, and what is read here without them. */
  private there(cfgs: Node[]) {
    const known = new Set(
      cfgs.flatMap(madeKnown).map((m) => m.trim().toLowerCase()),
    );
    const folders = new Set<string>();
    for (const { path } of this.files.list) {
      const p = path.toLowerCase().split("/");
      const g = p.indexOf("gamedata");
      // (zipped without GameData: its folders are the mods)
      for (let i = g + 2; i < p.length; i++)
        folders.add(p.slice(g + 1, i).join("/"));
      const dll = /([^/]+)\.dll$/.exec(p.at(-1)!);
      if (dll) known.add(dll[1]);
    }
    return (mod: string) => {
      const m = mod.trim().toLowerCase();
      return STANDS_IN.test(m) || known.has(m) || folders.has(m);
    };
  }
  /** The files in one folder. */
  private beside(dir: string) {
    if (!this.folders) {
      this.folders = new Map();
      for (const { path } of this.files.list) {
        const d = path.replace(/[^/]*$/, "");
        this.folders.set(d, [...(this.folders.get(d) ?? []), path]);
      }
    }
    return this.folders.get(dir) ?? [];
  }
  private folders?: Map<string, string[]>;

  async scan(at: (done: number, of: number) => void = () => {}): Promise<Pack> {
    const text = async (f: PackFile) =>
      new TextDecoder().decode(await this.files.read(f.path));
    const junk = /(^|\/)(__MACOSX|\.git|PluginData)\//i;
    // Its own first: what others lend only fills the gaps.
    const cfgs = this.files.list
      .filter(
        (f) =>
          /\.cfg$/i.test(f.path) &&
          // (KSP's own words are one big file, in all its languages)
          (f.size < BIG_CFG ||
            /Localization\/dictionary\.cfg$/i.test(f.path)) &&
          !junk.test(f.path),
      )
      .sort((a, b) => Number(!!a.lent) - Number(!!b.lent));
    const parts: Found[] = [];
    const folders = new Map<string, number>();
    const english: string[] = [];
    /** English written beside the keys in part files. */
    const beside = new Map<string, string>();
    const raw: { n: Node; path: string; styled?: string }[] = [];
    const stands: Node[] = [];
    /** Flames that the pack gives its parts in files of their own. */
    const fire: FlamePatch[] = [];
    const tops = new Set(
      this.own.flatMap(
        (f) => /(?:^|\/)GameData\/([^/]+)\//i.exec(f.path)?.[1] ?? [],
      ),
    );
    const near = new Set(this.own.map((f) => f.path.split("/")[0])); // zipped without GameData
    const isOwn = (mod: string) => (tops.size ? tops : near).has(mod);
    /** Why a model isn't there, and whose it is if that is known. */
    const absent = (model: string) => {
      const at = model.replace(/\\/g, "/").replace(/^\/+/, "").split("/");
      const file = at.at(-1)!;
      if (/^Squad$/i.test(at[0]))
        return "Its model is one of KSP's own, which isn't in this zip";
      if (/^SquadExpansion$/i.test(at[0])) {
        const dlc = /^MakingHistory$/i.test(at[1])
          ? "Making History"
          : /^Serenity$/i.test(at[1])
            ? "Breaking Ground"
            : "one of KSP's expansions";
        return `Its model is from ${dlc}, which isn't in this zip`;
      }
      const mine = [...(tops.size ? tops : near)].some(
        (t) => t.toLowerCase() === at[0].toLowerCase(),
      );
      return at.length > 1 && !mine
        ? `Its model (${file}) is in the ${at[0]} mod, which isn't in this zip`
        : `Its model (${file}) isn't in this zip`;
    };
    /** Beside GameData: what its author leaves to the player to add. */
    const extra = (path: string) =>
      !!tops.size && !/(^|\/)GameData\//i.test(path);
    /** Files with rules for parts in them (rules.ts): other mods' come first. */
    const ruled: { cfg: Node; lent: boolean }[] = [];
    const patchList: Patch[] = [];
    /** KSP's own parts by the names its patch files' comments give them. */
    const titles = new Map<string, string>();
    let broken = 0;
    let done = 0;
    for (const f of cfgs) {
      at(done++, cfgs.length);
      let t: string;
      try {
        t = await text(f);
      } catch {
        broken++;
        continue;
      }
      if (!f.lent) this.worlds.add(f.path, t);
      if (/^\s*Localization\b/m.test(t) && /en-us/i.test(t))
        english[f.lent ? "unshift" : "push"](t);
      if (/^\s*RESOURCE_DEFINITION\b/m.test(t)) {
        const found = new Map<string, number>();
        readDensities(readCfg(t), found);
        for (const [k, v] of found) put(this.paths.densities, k, v, f.lent);
      }
      if (/^\s*(B9_TANK_TYPE|KSP_MODEL_SHADER|EFFECTTEMPLATE)\b/m.test(t))
        this.paths.learn(readCfg(t), f.lent);
      if (/^\s*RPM_\w+/m.test(t))
        this.paths.rpm.push(
          ...readCfg(t).nodes.filter((n) => n.name.startsWith("RPM_")),
        );
      if (/^\s*[@+$!%-]\s*PART\b/m.test(t) && !extra(f.path)) {
        const cfg = readCfg(t);
        ruled.push({ cfg, lent: !!f.lent });
        if (!f.lent) {
          patchList.push(...patchesIn(cfg, f.path));
          titlesIn(t, titles);
        }
      }
      if (!f.lent && /\bModuleWaterfallFX\b/.test(t) && !extra(f.path))
        fire.push(...flamePatches(readCfg(t), isOwn));
      // Kerbal Konstructs' buildings. A STATIC without a mesh only says where one stands.
      if (!f.lent && /^\s*STATIC\b/m.test(t)) {
        const dir = f.path.replace(/[^/]*$/, "");
        for (const n of kids(readCfg(t), "STATIC"))
          if (val(n, "mesh")) stands.push(withMesh(n, dir, this.beside(dir)));
      }
      if (/^\s*(PART|INTERNAL|PROP)\b/m.test(t)) {
        commentWords(t, beside);
        for (const n of readCfg(t).nodes) {
          const dir = f.path.replace(/[^/]*$/, "");
          const of =
            n.name === "INTERNAL"
              ? this.paths.rooms
              : n.name === "PROP"
                ? this.paths.props
                : undefined;
          if (of)
            put(
              of,
              (val(n, "name") ?? "").toLowerCase(),
              withMesh(n, dir, this.beside(dir), true),
              f.lent,
            );
          if (!f.lent && /^PART(:|$)/.test(n.name)) {
            raw.push({
              // (KSP's own rule: no MODEL and no mesh means the .mu in its folder)
              n: withMesh({ ...n, name: "PART" }, dir, this.beside(dir), true),
              path: f.path,
            });
          }
        }
      }
    }
    at(cfgs.length, cfgs.length);
    this.words = new Map([...beside, ...readWords(english)]);
    this.worlds.settle(this.words);
    const say = sayIn(this.words);
    // What its rules make of its parts, as if there were only this mod and those that came with it.
    const there = this.there(ruled.map((r) => r.cfg));
    const paths = new Map<Node, string>();
    for (const { n, path } of raw) {
      const only = withOnly(n, there);
      if (only) paths.set({ ...only, name: "PART" }, path);
    }
    const rules = ruled
      .sort((a, b) => Number(b.lent) - Number(a.lent))
      .flatMap(({ cfg }, i) =>
        rulesOf(cfg, there, i * 1e5, (type) => this.paths.tankTypes.has(type)),
      );
    const own = new Map(
      [...paths.keys()].map((n) => [
        n,
        new Set(kids(n, "MODULE").map((m) => val(m, "name") ?? "")),
      ]),
    );
    // What its own rules give a part is the part's as much as what its file says; what another mod's rules add is not this one's to miss.
    const lent = ruled.filter((r) => r.lent).length * 1e5;
    const changed = follow(
      [...paths.keys()],
      rules,
      (p, r, modules) => {
        if (r.turn[2] >= lent) for (const m of modules) own.get(p)?.add(m);
      },
      [...this.paths.tankTypes.values()],
    );
    const mine: typeof raw = changed.parts.map((n) => ({
      n,
      path: paths.get(changed.from.get(n) ?? n)!,
    }));
    // Those for KSP's own parts, which aren't here, make parts of ours look like them.
    const made = await restyleAll(patchList, mine, this.paths.rooms, titles);
    const took = new Set<string>();
    for (const { n, path, styled } of mine) {
      const name = val(n, "name") ?? path.split("/").slice(-2)[0];
      patchFlames(n, name, fire);
      const id = slug(name) || "part";
      let key = id;
      for (let i = 2; took.has(key); i++) key = `${id}-${i}`;
      took.add(key);
      this.nodes.set(key, n);
      this.had.set(key, own.get(changed.from.get(n) ?? n) ?? new Set());
      const info = styled ? made.get(styled) : undefined;
      if (styled) this.styled.set(key, styled);
      const models = kids(n, "MODEL").map((m) => val(m, "model") ?? "");
      const there = models.filter((m) => this.paths.find(`${m}.mu`));
      const gone = models.find((m) => !there.includes(m));
      const gist =
        models.length && !there.length ? forModels(models) : undefined;
      const stand =
        gist && /^\/?Squad/i.test(gone!) ? await ours(gist) : undefined;
      if (stand) this.stands.set(key, gist!);
      const job =
        stand && withJob(stand, n, { say, densities: this.paths.densities });
      const why = stand
        ? undefined
        : !models.length
          ? styled
            ? undefined // (an inside for one of ours)
            : val(n, "mesh")
              ? "It is the older kind of part file"
              : "It has no model"
          : there.length
            ? undefined
            : absent(gone!);
      parts.push({
        key,
        title: info?.title ?? say(val(n, "title")) ?? readable(name),
        category:
          info?.category ??
          (retired(n)
            ? "Retired: for the ships that have it"
            : categoryOf(val(n, "category"))),
        mass: info
          ? Math.round(info.mass)
          : Math.round(num(n, "mass", 0) * 1000),
        ...(why ? { why } : {}),
        ...(job
          ? {
              ...standWorth(stand, job),
              group: groupOf(job.part),
              needs: job.needs,
            }
          : {}),
      });
      const under = path.split("/");
      const g = under.findIndex((x) => x.toLowerCase() === "gamedata");
      const top = under[g + 1];
      if (top && under.length > g + 2)
        folders.set(top, (folders.get(top) ?? 0) + 1);
    }
    for (const n of stands) {
      const id = slug(val(n, "name") ?? "building") || "building";
      let key = id;
      for (let i = 2; took.has(key); i++) key = `${id}-${i}`;
      took.add(key);
      this.nodes.set(key, n);
      parts.push({
        key,
        title: say(val(n, "title")) ?? id,
        category: "Buildings",
        mass: 0,
        building: "?",
      });
    }
    parts.sort(
      (a, b) =>
        a.category.localeCompare(b.category) || a.title.localeCompare(b.title),
    );
    // One mod's folder, unless the zip holds several or was made from inside it.
    const [most, n] = [...folders].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
    const called = this.called
      .replace(/\.zip$/i, "")
      .replace(/ ?\(\d+\)$/, "")
      .replace(/[ _.-]*v?\d+(\.\d+)+.*$/i, "")
      .slice(0, 60);
    // A zip named after one of its folders is that mod, however many parts another it brings along has (Kerbal Atomics with CryoTanks).
    const named = [...folders.keys()].find((f) => squash(f) === squash(called));
    const folder = !parts.length
      ? tops.size === 1
        ? [...tops][0]
        : this.worlds.folder()
      : (named ??
        (n > parts.length * 0.6 &&
        !/^(parts?|assets|.*-(master|main))$/i.test(most)
          ? most
          : ""));
    const about = await this.about(folder);
    const left: string[] = [];
    const code = this.own.filter(
      (f) => /\.dll$/i.test(f.path) && !junk.test(f.path),
    ).length;
    const crafts = this.own.filter((f) => /\.craft$/i.test(f.path)).length;
    if (code)
      left.push(
        "Its code stays behind: parts do only what the game can already do",
      );
    const given = stockFlames(fire, this.paths.flames);
    const lacks = lenders(
      fire.flatMap((x) => x.give),
      this.paths.flames,
    );
    if (lacks.length && parts.length)
      left.push(
        `Some engines have our flames. With ${lacks.join(" and ")} dropped here too, they get those their author gave them`,
      );
    left.push(...leftOut(this.worlds));
    if (changed.touched < rules.length && !made.size)
      left.push(
        "Its changes to parts of KSP and other mods (ModuleManager) stay behind",
      );
    if (crafts)
      left.push(
        `Its ${crafts > 1 ? `${crafts} ships` : "ship"} can't be brought over yet`,
      );
    if (broken) left.push(`${broken} of its files can't be read`);
    return {
      id: `ksp-${slug(about.name ?? (folder || called)) || "mod"}`.slice(0, 40),
      name: about.name ?? (folder.replace(/_/g, " ") || called || "KSP mod"),
      version: about.version ?? "?",
      parts,
      worlds: this.worlds.found(),
      given,
      lacks,
      left,
      gone:
        (lacks.length && !parts.length ? 1 : 0) + (await this.worlds.lacks()),
    };
  }
  /**
   * Converts every part with a dot in place of each picture, which takes a moment, to see what there would be of it here.
   * tell: gets each part file, and may throw if it isn't a good one.
   */
  async trial(
    pack: Pack,
    tell: (p: Found, part: Record<string, any>) => void,
    at: (done: number, of: number) => void = () => {},
  ) {
    const dot = { w: 1, h: 1, px: new Uint8Array([128, 128, 128, 255]) };
    const picture = /\.(dds|png|tga)$/i;
    const { paths } = this;
    const gone = new Set(
      pack.parts.flatMap((p) =>
        p.why?.startsWith("Its model (") ? p.why : [],
      ),
    );
    const miss = (p: string) => {
      if (!/^\/?Squad/i.test(p)) gone.add(p);
    };
    const src: Source = {
      read: async (p) => {
        if (!picture.test(p)) {
          if (!paths.find(p)) miss(p);
          return paths.read(p);
        }
        const bare = p.replace(picture, "");
        const there = ["dds", "png", "tga"].some((x) =>
          paths.find(`${bare}.${x}`),
        );
        if (!there) miss(bare);
        return there && /\.png$/i.test(p) ? new Uint8Array(1) : undefined;
      },
      picture: () => Promise.resolve(dot),
      bring: (clip) => Promise.resolve(this.sound(clip) && "sound"),
      densities: paths.densities,
      tankTypes: paths.tankTypes,
      finishes: paths.finishes,
      flames: paths.flames,
      props: new Asked(paths.props, miss),
      rooms: new Asked(paths.rooms, miss),
    };
    const all = pack.parts.filter(
      (p) => !p.why && !this.styled.has(p.key) && !this.stands.has(p.key),
    );
    for (const [i, p] of all.entries()) {
      at(i, all.length);
      try {
        if (p.building) {
          const { data } = await convertBuilding(
            this.node(p.key)!,
            src,
            this.words,
          );
          p.building = `${data.half[0] * 2} × ${data.half[1] * 2} m`;
          continue;
        }
        unasked(this.node(p.key)!);
        const it = await convertPart(this.node(p.key)!, src, this.words);
        const unread = unasked(this.node(p.key)!);
        if (unread) p.unread = unread;
        it.part.model = `${p.key}.glb`;
        if (it.part.inside) it.part.inside.model = `${p.key}.in.glb`;
        const had = this.had.get(p.key)!;
        Object.assign(
          p,
          worthOf(
            it.part,
            it.lost.filter((m) => had.has(m)),
          ),
        );
        p.group = groupOf(it.part);
        p.needs = it.needs;
        if (it.checks?.length) p.checks = it.checks;
        tell(p, it.part);
      } catch (e) {
        p.why = (e as Error).message;
      }
    }
    at(all.length, all.length);
    pack.gone += gone.size;
  }
  /** What the pack calls itself, from the file that tells KSP's version checker. */
  private async about(
    folder: string,
  ): Promise<{ name?: string; version?: string }> {
    const all = this.own.filter(
      (f) => /\.version$/i.test(f.path) && f.size < MB,
    );
    const mine =
      all.find((f) =>
        f.path.toLowerCase().split("/").includes(folder.toLowerCase()),
      ) ?? (!folder && all.length === 1 ? all[0] : undefined); // beside a mod's own folder, it is of something the pack brings along
    if (!mine) return {};
    try {
      const j = JSON.parse(
        new TextDecoder()
          .decode(await this.files.read(mine.path))
          .replace(/^\uFEFF/, ""),
      );
      const v = j.VERSION;
      return {
        name: typeof j.NAME === "string" ? j.NAME.slice(0, 60) : undefined,
        version:
          typeof v === "string"
            ? v
            : v
              ? [v.MAJOR, v.MINOR, v.PATCH]
                  .filter((x) => x !== undefined)
                  .join(".")
              : undefined,
      };
    } catch {
      return {};
    }
  }
}
