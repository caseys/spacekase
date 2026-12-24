// Runs every mod zip in .ksp/inbox through the converter the browser uses (Scanner, src/ksp/pack.ts) and writes
// .ksp/inbox/findings.md and findings.json: what of each mod converts, and what is missing across all of them.
// Run: npm run ksp:survey [folder]. A zip already seen (same SHA-256) is not read again. Nothing converted is kept.
import { createHash } from "node:crypto";
import {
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
import { kids, readCfg, val } from "../../src/ksp/cfg.ts";
import { madeKnown, rulesOf } from "../../src/ksp/rules.ts";
import { unitKg } from "../../src/ksp/works.ts";

configure({ useWebWorkers: false });
const dir = process.argv[2] ?? ".ksp/inbox";
mkdirSync(dir, { recursive: true });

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
  rules: { total: number; unfollowed: Count };
  resources: Count;
  left: string[];
  failed?: string;
}
const add = (c: Count, k: string, n = 1) => (c[k] = (c[k] ?? 0) + n);

const STANDS_IN =
  /^(squad(\/.*)?|modulemanager|waterfall|stockwaterfalleffects|b9partswitch|communitytechtree)$/;
const HANDLED =
  /^(ElectricCharge|StoredCharge|MonoPropellant|Ore|Ablator|IntakeAir|IntakeAtm)$/;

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
    rules: { total: 0, unfollowed: {} },
    resources: {},
    left: [],
  };
  const zip = new ZipReader(new BlobReader(await openAsBlob(path)));
  try {
    const by = new Map(
      (await zip.getEntries())
        .filter((e) => !e.directory && "getData" in e)
        .map((e) => [
          e.filename.replace(/\\/g, "/"),
          e as typeof e & {
            getData: (w: Uint8ArrayWriter) => Promise<Uint8Array>;
          },
        ]),
    );
    if ([...by.values()].some((e) => e.encrypted))
      throw new Error("The zip has a password");
    const s = new Scanner(
      {
        list: [...by].map(([p, e]) => ({ path: p, size: e.uncompressedSize })),
        read: (p) => by.get(p)!.getData(new Uint8ArrayWriter()),
      },
      file,
    );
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
    await zip.close();
  }
  return mod;
}

/** Every .zip under the folder (and what is found in it before). */
const zips = readdirSync(dir, { recursive: true })
  .map(String)
  .filter((f) => /\.zip$/i.test(f))
  .sort();
const jsonPath = `${dir}/findings.json`;
let before: Mod[] = [];
try {
  before = JSON.parse(readFileSync(jsonPath, "utf8")).mods ?? [];
} catch {
  // none yet, or unreadable: all are read again
}
const known = new Map(before.map((m) => [m.sha, m]));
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
writeFileSync(
  jsonPath,
  JSON.stringify({ mods: all, modules, unfollowed, resources }, null, 1),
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
writeFileSync(`${dir}/findings.md`, `${md}\n`);
console.log(`wrote ${dir}/findings.md`);
