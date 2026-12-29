// Runs every mod zip in .ksp/inbox through the converter the browser uses (Scanner, src/ksp/pack.ts) and writes
// .ksp/inbox/findings.md and findings.json: what of each mod converts, and what is missing across all of them.
// Run: npm run ksp:survey [folder]. A zip already seen (same SHA-256) is not read again, unless AGAIN=1. Nothing
// converted is kept. npm run ksp:home writes the folder's totals into home.html. Of the big test bed (bed.ts) each mod gets what it takes from others, as a player's browser would.
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  openAsBlob,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import {
  BlobReader,
  Uint8ArrayWriter,
  ZipReader,
  configure,
} from "@zip.js/zip.js";
import { Scanner } from "../../src/ksp/pack.ts";
import { kids, readCfg, val, watch } from "../../src/ksp/cfg.ts";
import { madeKnown, rulesOf } from "../../src/ksp/rules.ts";
import { unitKg } from "../../src/ksp/works.ts";

configure({ useWebWorkers: false });
const dir = process.argv[2] ?? ".ksp/inbox";
/** SHARE=1/3: only every third zip, from the first, with findings of its own: some can go side by side. */
const [share, shares] = (process.env.SHARE ?? "1/1").split("/").map(Number);
mkdirSync(dir, { recursive: true });

/** Mods the home page names when every part of theirs works: by zip. */
const NAMED: Record<string, string> = {
  "AirplanePlus.zip": "Airplane Plus",
  "NearFutureSolar.zip": "Near Future Solar",
  "CryoEngines.zip": "Cryo Engines",
  "Mk2Expansion.zip": "Mk2 Expansion",
  "RLAReborn.zip": "RLA Reborn",
};
/** TALLY=1 (npm run ksp:home): converts nothing; writes what the folder's findings add up to into the home page. Mods fetched only to lend the others their models (bed.json) aren't counted. */
function tally() {
  const lent = new Set(
    (
      JSON.parse(readFileSync("scripts/ksp/bed.json", "utf8")) as {
        id: string;
        lends?: boolean;
      }[]
    )
      .filter((m) => m.lends)
      .map((m) => `${m.id}.zip`),
  );
  const seen = new Map<string, Mod>();
  for (const f of readdirSync(dir).filter((f) => /^findings.*\.json$/.test(f)))
    for (const m of JSON.parse(readFileSync(`${dir}/${f}`, "utf8")).mods)
      if (!lent.has(m.file)) seen.set(m.sha, m);
  const all = [...seen.values()];
  const own = (m: Mod) => m.works + m.partly + m.shape + m.errors;
  const of = (pick: (m: Mod) => number) => all.reduce((n, m) => n + pick(m), 0);
  const whole = all.filter((m) => own(m) > 0 && m.works === own(m));
  const named = Object.entries(NAMED)
    .filter(([f]) => whole.some((m) => m.file === f))
    .map(([, n]) => n);
  if (!of(own) || named.length < 2) throw new Error("no findings to tally");
  const n = (x: number) => x.toLocaleString("en-US");
  const text = `<div class="tally">
            <h3>${whole.length} mods convert in full.</h3>
            <p>We converted ${all.length}, and matched every function in ${Math.floor((100 * of((m) => m.works)) / of(own))}% of their parts: ${n(of((m) => m.works))} of ${n(of(own))}. In full: ${named.slice(0, -1).join(", ")}, ${named.at(-1)} and ${whole.length - named.length} more.</p>`;
  const page = readFileSync("home.html", "utf8");
  const next = page.replace(/<div class="tally">\s*<h3>[^]*?<\/p>/, text);
  if (next === page && !page.includes(text))
    throw new Error("home.html has no tally to fill");
  writeFileSync("home.html", next);
  console.log(text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " "));
}
if (process.env.TALLY) {
  tally();
  process.exit(0);
}

type Count = Record<string, number>;
interface Mod {
  sha: string;
  file: string;
  name: string;
  parts: number;
  works: number;
  partly: number;
  shape: number;
  /** Made from patches to KSP's own parts: not tried out here. */ restyled: number;
  /** Kerbal Konstructs buildings. */ buildings: number;
  errors: number;
  errorWhy: Count;
  modules: Count;
  /** What a part that doesn't work fully lacks, all of it together: how many lack just that. */ lacks: Count;
  rules: { total: number; unfollowed: Count };
  resources: Count;
  /** Keys of its parts that the converter never asked for, as `Block.key`: how many parts carry each. */ unread?: Count;
  left: string[];
  failed?: string;
}
const add = (c: Count, k: string, n = 1) => (c[k] = (c[k] ?? 0) + n);

const STANDS_IN =
  /^(squad(\/.*)?|modulemanager|waterfall|stockwaterfalleffects|b9partswitch|communitytechtree)$/;
const HANDLED =
  /^(ElectricCharge|StoredCharge|MonoPropellant|Ore|Ablator|IntakeAir|IntakeAtm)$/;

/**
 * Keys nobody misses when they go unread: who made it and how KSP's hangar lists and draws it, its sounds, smoke and flames,
 * colours and names in KSP's own menus, where things stack (read all at once, not by name), drag, which goes by the shape
 * here, and science and contracts, which wait.
 */
const LOOKS = new RegExp(
  [
    "^PART\\.(author|manufacturer|subcategory|tags|bulkheadProfiles|stagingIcon|module|mesh|iconCenter|scale|vesselType)$",
    "^PART\\.(node_\\w+|fx_\\w+|sound_\\w+|dragModelType|maximum_drag|minimum_drag|angularDrag|buoyancyUseCubeNamed)$",
    "^(ModuleWaterfallFX|ModuleColorChanger|ModuleTestSubject|ModuleScience\\w+|FXModule\\w+|ModuleSurfaceFX)[./]",
    "\\.\\w*(Effect|EffectName|FX|Sound|Particle|Icon|Colou?r)\\w*$",
    "\\.\\w*(GUIName|guiName|DisplayName|displayName|ActionName|EventName|Tooltip|Title|[dD]escription)\\w*$",
    "\\.(gui\\w+|stagingEnabled\\w*|stagingToggle\\w*|stag\\w*Text|showStatus|moduleID|moduleName|isTweakable)$",
    "\\.(DrawGauge|drawStackGauge|affectDragCubes|affectFARVoxels|fxOffset)$",
  ].join("|"),
);

/** Module Manager rules that rules.ts drops, by why: probed by letting each check pass in turn. */
function ruleReasons(
  texts: string[],
  names: string[],
  tanks: (t: string) => boolean,
) {
  const cfgs = texts.map(readCfg);
  const known = new Set(
    [
      ...cfgs.flatMap(madeKnown),
      ...names.filter((n) => n.endsWith(".dll")).map((n) => n.slice(0, -4)),
    ].map((m) => m.trim().toLowerCase()),
  );
  const folders = new Set<string>();
  for (const path of names) {
    const p = path.toLowerCase().split("/");
    for (let i = p.indexOf("gamedata") + 2; i < p.length; i++)
      folders.add(p.slice(p.indexOf("gamedata") + 1, i).join("/"));
  }
  const there = (m: string) => {
    const x = m.trim().toLowerCase();
    return STANDS_IN.test(x) || known.has(x) || folders.has(x);
  };
  let total = 0,
    kept = 0,
    keptAnyMod = 0,
    keptAnyTank = 0,
    keptAll = 0;
  for (const c of cfgs) {
    total += c.nodes.filter((n) => /^\s*[@+$!%&-]PART\b/.test(n.name)).length;
    kept += rulesOf(c, there, 0, tanks).length;
    keptAnyMod += rulesOf(c, () => true, 0, tanks).length;
    keptAnyTank += rulesOf(c, there, 0, () => true).length;
    keptAll += rulesOf(
      c,
      () => true,
      0,
      () => true,
    ).length;
  }
  const unfollowed: Count = {};
  const put = (k: string, n: number) => n > 0 && add(unfollowed, k, n);
  put(
    "needs a mod that is not in the zip (NEEDS, BEFORE, AFTER)",
    keptAnyMod - kept,
  );
  put("fills tanks with a tank type that is not known", keptAnyTank - kept);
  put(
    "a kind of rule that is not followed (& or no operation)",
    total - keptAll,
  );
  return { total, unfollowed };
}

interface Entry {
  filename: string;
  uncompressedSize: number;
  encrypted: boolean;
  getData: (w: Uint8ArrayWriter) => Promise<Uint8Array>;
}
/** The files in a zip by their paths, and how to be done with it. */
async function opened(path: string) {
  const zip = new ZipReader(new BlobReader(await openAsBlob(path)));
  const by = new Map(
    (await zip.getEntries())
      .filter((e) => !e.directory && "getData" in e)
      .map((e) => [e.filename.replace(/\\/g, "/"), e as unknown as Entry]),
  );
  return { by, close: () => zip.close() };
}
/** What the mods of the big test bed take from others, by id. */
const needs = new Map<string, string[]>(
  existsSync("scripts/ksp/bed.json")
    ? (
        JSON.parse(readFileSync("scripts/ksp/bed.json", "utf8")) as {
          id: string;
          needs?: string[];
        }[]
      ).map((w) => [w.id, w.needs ?? []])
    : [],
);

async function survey(path: string, sha: string): Promise<Mod> {
  const file = path.split("/").pop()!;
  const mod: Mod = {
    sha,
    file,
    name: file,
    parts: 0,
    works: 0,
    partly: 0,
    shape: 0,
    restyled: 0,
    buildings: 0,
    errors: 0,
    errorWhy: {},
    modules: {},
    lacks: {},
    rules: { total: 0, unfollowed: {} },
    resources: {},
    unread: {},
    left: [],
  };
  const open = [await opened(path)];
  try {
    const { by } = open[0];
    const others = new Map<string, Entry>();
    for (const id of needs.get(file.replace(/\.zip$/i, "")) ?? []) {
      const lender = path.replace(/[^/]*$/, `${id}.zip`);
      if (!existsSync(lender)) continue;
      open.push(await opened(lender));
      for (const [p, e] of open.at(-1)!.by) if (!by.has(p)) others.set(p, e);
    }
    if ([...by.values()].some((e) => e.encrypted))
      throw new Error("The zip has a password");
    const s = new Scanner(
      {
        list: [...by, ...others].map(([p, e]) => ({
          path: p,
          size: e.uncompressedSize,
          lent: others.has(p),
        })),
        read: (p) =>
          (by.get(p) ?? others.get(p))!.getData(new Uint8ArrayWriter()),
      },
      file,
    );
    watch(true);
    const pack = await s.scan();
    await s.trial(pack, () => {});
    mod.name = pack.name;
    mod.left = pack.left;
    for (const p of pack.parts) {
      mod.parts++;
      if (p.why) {
        mod.errors++;
        add(mod.errorWhy, p.why.replace(/\(.*?\)/, "(…)"));
        continue;
      }
      if (p.building || s.styled.has(p.key)) {
        mod[p.building ? "buildings" : "restyled"]++;
        continue;
      }
      mod[p.worth ?? "shape"]++;
      for (const m of p.missed ?? []) add(mod.modules, m);
      for (const k of p.unread ?? []) if (!LOOKS.test(k)) add(mod.unread!, k);
      if (p.worth !== "works")
        add(mod.lacks, `${p.worth}: ${[...(p.missed ?? [])].sort().join(" ")}`);
      const node = s.node(p.key);
      for (const r of kids(node, "RESOURCE")) {
        const n = val(r, "name") ?? "";
        if (n && !HANDLED.test(n) && !unitKg(n, s.paths.densities))
          add(mod.resources, n);
      }
    }
    const texts: string[] = [];
    for (const [p, e] of by)
      if (/\.cfg$/i.test(p) && e.uncompressedSize < 4e6) {
        const t = new TextDecoder().decode(
          await e.getData(new Uint8ArrayWriter()),
        );
        if (/^\s*[@+$!%&-]PART\b/m.test(t)) texts.push(t);
      }
    mod.rules = ruleReasons(texts, [...by.keys()], (t) =>
      s.paths.tankTypes.has(t),
    );
  } catch (e) {
    mod.failed = (e as Error).message;
  } finally {
    for (const z of open) await z.close();
  }
  return mod;
}

/** Every .zip under the folder (and what is found in it before). */
const zips = readdirSync(dir, { recursive: true })
  .map(String)
  .filter((f) => /\.zip$/i.test(f))
  .sort()
  .filter((_, i) => i % shares === share - 1);
const found = `${dir}/findings${shares > 1 ? `-${share}` : ""}`;
const jsonPath = `${found}.json`;
let before: Mod[] = [];
try {
  before = JSON.parse(readFileSync(jsonPath, "utf8")).mods ?? [];
} catch {
  // none yet, or unreadable: all are read again
}
const known = new Map(process.env.AGAIN ? [] : before.map((m) => [m.sha, m]));
const mods = new Map<string, Mod>();
for (const f of zips) {
  const path = `${dir}/${f}`;
  const sha = createHash("sha256").update(readFileSync(path)).digest("hex");
  if (mods.has(sha)) continue; // seen: same zip under another name
  const old = known.get(sha);
  if (old) {
    mods.set(sha, { ...old, file: f });
    continue;
  }
  console.log(`reading ${f}`);
  mods.set(sha, await survey(path, sha));
  console.log(`  ${mods.get(sha)!.failed ?? `${mods.get(sha)!.parts} parts`}`);
}
const all = [...mods.values()];
const sum = (pick: (m: Mod) => Count) => {
  const t: Count = {};
  for (const m of all)
    for (const [k, n] of Object.entries(pick(m))) add(t, k, n);
  return Object.entries(t).sort((a, b) => b[1] - a[1]);
};
const modules = sum((m) => m.modules);
const unfollowed = sum((m) => m.rules.unfollowed);
const resources = sum((m) => m.resources);
const unread = sum((m) => m.unread ?? {});
/** How many mods carry each. */
const inMods = (k: string) => all.filter((m) => m.unread?.[k]).length;
writeFileSync(
  jsonPath,
  JSON.stringify(
    { mods: all, modules, unfollowed, resources, unread },
    null,
    1,
  ),
);

const cell = (s: string | number) => String(s).replace(/\|/g, "\\|");
const table = (head: string[], rows: (string | number)[][]) =>
  rows.length
    ? [
        `| ${head.join(" | ")} |`,
        `|${head.map(() => "---").join("|")}|`,
        ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`),
      ].join("\n")
    : "None.";
const md = [
  `# KSP mod coverage (${all.length} zips)`,
  "## Per mod",
  table(
    [
      "Mod",
      "Zip",
      "Parts",
      "Fully",
      "Partly",
      "Shape only",
      "Restyled",
      "Buildings",
      "Errors",
    ],
    all.map((m) => [
      m.name,
      m.file,
      m.failed ? `failed: ${m.failed}` : m.parts,
      m.works,
      m.partly,
      m.shape,
      m.restyled,
      m.buildings,
      m.errors,
    ]),
  ),
  "## KSP modules not converted (parts missing each)",
  table(["Module", "Parts"], modules),
  "## KSP keys never read, of blocks that are (parts carrying each)",
  table(
    ["Key", "Parts", "Mods"],
    unread.slice(0, 400).map(([k, n]) => [k, n, inMods(k)]),
  ),
  "## Module Manager rules left unfollowed",
  table(["Reason", "Rules"], unfollowed),
  "## Resources with no weight or mapping (tank entries)",
  table(["Resource", "Parts"], resources),
  "## Why parts failed",
  table(
    ["Reason", "Parts"],
    sum((m) => m.errorWhy),
  ),
].join("\n\n");
writeFileSync(`${found}.md`, `${md}\n`);
console.log(`wrote ${found}.md`);
