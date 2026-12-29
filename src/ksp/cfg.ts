/** KSP's ConfigNode files: named blocks of `key = value` lines and more blocks. Keys may repeat. */
export interface Node {
  name: string;
  values: [string, string][];
  nodes: Node[];
}

export function readCfg(text: string): Node {
  const root: Node = { name: "", values: [], nodes: [] };
  const stack = [root];
  let last = "";
  // Braces may share a line with other things, except inside a value, where they are text (localized strings have them).
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    let line = raw.replace(/\/\/.*$/, "").trim();
    let opened = false; // a whole block on this line: NAME { key = value }
    while (line) {
      const top = stack[stack.length - 1];
      const brace = line.search(/[{}]/);
      const eq = line.indexOf("=");
      if (eq >= 0 && (brace < 0 || eq < brace)) {
        const value = line.slice(eq + 1).trim();
        const whole = opened && /^[^{}]*\}$/.test(value);
        top.values.push([
          line.slice(0, eq).trim(),
          whole ? value.slice(0, -1).trim() : value,
        ]);
        if (whole && stack.length > 1) stack.pop();
        break;
      }
      if (brace < 0) {
        last = line;
        break;
      }
      const before = line.slice(0, brace).trim();
      if (line[brace] === "{") {
        const n: Node = { name: before || last, values: [], nodes: [] };
        top.nodes.push(n);
        stack.push(n);
        last = "";
        opened = true;
      } else {
        opened = false;
        if (stack.length > 1) stack.pop();
      }
      line = line.slice(brace + 1).trim();
    }
  }
  return root;
}

// ModuleManager conditions (key:NEEDS[...]) stay part of the key, so a conditional value is not mistaken for a plain one.
export const val = (n: Node | undefined, key: string) => {
  if (asked && n) asked.add(`${calledOf(n)}.${key}`);
  return n?.values.find(([k]) => k === key)?.[1];
};
export const vals = (n: Node | undefined, key: string) => {
  if (asked && n) asked.add(`${calledOf(n)}.${key}`);
  return (n?.values ?? []).filter(([k]) => k === key).map(([, v]) => v);
};
/**
 * For the survey (scripts/ksp/survey.ts): the keys asked for since `watch(true)` or the last `unasked`, each as `Block.key`,
 * a module by its own name. By name and not by block, since a mod's module is often read as a copy of itself.
 */
let asked: Set<string> | undefined;
export const watch = (on: boolean) => void (asked = on ? new Set() : undefined);
const calledOf = (n: Node) =>
  n.name === "MODULE"
    ? (n.values.find(([k]) => k === "name")?.[1] ?? "MODULE")
    : n.name;
/**
 * What of a part nothing asked for, as `Block.key` and `Module/Block.key`, and then the list starts anew. Only of blocks
 * some other key of was asked for: a module nothing reads is counted as a module (worth.ts). undefined: nobody watches.
 */
export function unasked(part: Node): string[] | undefined {
  if (!asked) return undefined;
  const seen = asked;
  const read = [...seen].map((k) => k.slice(0, k.lastIndexOf(".")));
  const out = new Set<string>();
  const walk = (n: Node, at: string) => {
    const me = calledOf(n);
    const any = seen.has(`${me}.name`) ? 2 : 1;
    if (n !== part && read.filter((b) => b === me).length < any) return;
    for (const [k] of n.values)
      if (/^\w+$/.test(k) && !seen.has(`${me}.${k}`))
        out.add(`${at}${me}.${k}`);
    for (const c of n.nodes) walk(c, n === part ? "" : `${at}${me}/`);
  };
  walk(part, "");
  asked = new Set();
  return [...out];
}
export const nums = (s: string | undefined) =>
  (s ?? "")
    .split(/[,\s]+/)
    .filter(Boolean)
    .map(Number);
export const num = (n: Node | undefined, key: string, otherwise: number) => {
  const v = nums(val(n, key))[0];
  return Number.isFinite(v) ? v : otherwise;
};
export const kids = (n: Node | undefined, name: string) =>
  (n?.nodes ?? []).filter((c) => c.name === name);
/** The animation a KSP module plays when it opens, by name. */
export const animationOf = (m: Node) =>
  val(m, "animationName") ??
  val(m, "deployAnimationName") ??
  val(m, "DeployAnimationName") ??
  val(m, "EngineAnimationName");

/** Making nodes, for what says a mod's module another way. */
export type Values = Record<string, string | number | undefined>;
export const node = (
  name: string,
  values: Values,
  nodes: Node[] = [],
): Node => ({
  name,
  values: Object.entries(values).flatMap(([k, v]): [string, string][] =>
    v === undefined ? [] : [[k, String(v)]],
  ),
  nodes,
});
export const mod = (name: string, values: Values, nodes: Node[] = []) =>
  node("MODULE", { name, ...values }, nodes);
export const list = (s: string | undefined, by: string | RegExp = ";") =>
  (s ?? "")
    .split(by)
    .map((x) => x.trim())
    .filter(Boolean);
const path = (s: string) =>
  s
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .replace(/\.(dds|png|tga|mbm)$/i, "");

/** Switches of tanks, pieces and pictures that go by lists, one entry for each option, as one switch of B9's. */
export function choice(own: Node[]): Node | null {
  const of = (re: RegExp) => own.filter((m) => re.test(val(m, "name") ?? ""));
  const fuel = of(/FuelSwitch$/i)[0];
  const mesh = of(/MeshSwitch$/i)[0];
  const skin = of(/TextureSwitch2?$/i)[0];
  // FSfuelSwitch is told which tank it is by the switch of pieces or pictures beside it: by its place in the list, or
  // (Interstellar's) by the name the fuel switch gives it.
  const known = list(val(fuel, "tankSwitchNames")).map((x) => x.toLowerCase());
  const setups = [mesh, skin]
    .filter((m) => /true/i.test(val(m, "useFuelSwitchModule") ?? ""))
    .map((m) =>
      list(val(m, "fuelTankSetups")).map((x) =>
        /^\d+$/.test(x) ? Number(x) : known.indexOf(x.toLowerCase()),
      ),
    )[0];
  const tanks = list(val(fuel, "resourceNames"));
  const amounts = list(val(fuel, "resourceAmounts"));
  const starts = list(val(fuel, "initialResourceAmounts"));
  const weights = list(val(fuel, "tankMass")).map(Number);
  const titles = list(val(fuel, "tankSwitchNames") ?? val(fuel, "resourceGui"));
  const pieces = list(val(mesh, "objects"));
  const called = [
    list(val(mesh, "objectDisplayNames")),
    list(val(skin, "textureDisplayNames")),
  ].find((x) => x.length);
  const root = path(val(skin, "textureRootFolder") ?? "");
  const pictures = [
    ...list(val(skin, "textureNames")),
    ...(kids(skin, "textures")[0]?.values ?? []).map(([, v]) => v),
  ].map(path);
  const bumps = list(val(skin, "mapNames")).map(path);
  const on = [
    ...list(val(skin, "objectNames")),
    ...(kids(skin, "objects")[0]?.values ?? []).map(([, v]) => v),
  ];
  const n = Math.max(
    setups?.length ?? 0,
    pieces.length,
    pictures.length,
    setups ? 0 : tanks.length,
  );
  if (n < 2) return null;
  const at = (p: string) => (p.includes("/") || !root ? p : `${root}/${p}`);
  const names = new Set<string>();
  const options = Array.from({ length: n }, (_, i): Node => {
    const t = setups ? setups[i] : i;
    const held = list(tanks[t], ",");
    const much = list(amounts[t], ",").map(Number);
    const from = list(starts[t], ",").map(Number);
    let name = called?.[i] ?? titles[t] ?? (held.join(" and ") || `${i + 1}`);
    while (names.has(name)) name += " 2";
    names.add(name);
    const show = list(pieces[i], ",");
    return {
      ...node("SUBTYPE", {
        name,
        title: name,
        addedMass: weights[t] || undefined,
      }),
      values: [
        ["name", name],
        ["title", name],
        ...(weights[t] ? ([["addedMass", `${weights[t]}`]] as const) : []),
        ...show.map((p): [string, string] => ["transform", p]),
      ] as [string, string][],
      nodes: [
        ...held.flatMap((r, k) =>
          /^(Structural|None|Empty)$/i.test(r) || !much[k]
            ? []
            : [
                node("RESOURCE", {
                  name: r,
                  unitsPerVolume: much[k],
                  percentFilled:
                    from[k] < much[k] ? (from[k] / much[k]) * 100 : undefined,
                }),
              ],
        ),
        ...[
          [pictures[i], "_MainTex"],
          [bumps[i], "_BumpMap"],
        ].flatMap(([p, property]) =>
          p
            ? [
                {
                  ...node("TEXTURE", {
                    texture: at(p),
                    shaderProperty: property,
                  }),
                  values: [
                    ["texture", at(p)],
                    ["shaderProperty", property],
                    ...on.map((x): [string, string] => ["transform", x]),
                  ] as [string, string][],
                },
              ]
            : [],
        ),
      ],
    };
  });
  return mod(
    "ModuleB9PartSwitch",
    {
      moduleID: "switch",
      switcherDescription: fuel ? "Contents" : "Version",
      baseVolume: 1,
    },
    options,
  );
}
/**
 * What a part with a switch of tanks weighs empty, t, before what the chosen tank adds: such a switch may say so itself, and then
 * the part's own `mass` counts for nothing. alone: there is no choice of tanks, so its one tank's weight is in it. undefined: it
 * goes by the part's (as where the switch works its weight out of what it holds, by a rule of its own).
 */
export function emptyMass(fuel: Node | undefined, alone: boolean) {
  const base = num(fuel, "basePartMass", -1);
  const weights = list(val(fuel, "tankMass")).map((x) => Number(x) || 0);
  if (base < 0 || num(fuel, "baseResourceMassDivider", 0) > 0) return undefined;
  if (!base && !(weights.length && weights.every((x) => x > 0)))
    return undefined; // (nothing would be left of some of its choices)
  return base + (alone ? (weights[0] ?? 0) : 0);
}
/** Pieces of which one lot shows at a time, as B9's switch. shows: each lot's names. */
export const pieces = (called: string, shows: [string, string[]][]) =>
  mod(
    "ModuleB9PartSwitch",
    { moduleID: called, switcherDescription: called },
    shows.map(([title, show], i): Node => ({
      name: "SUBTYPE",
      values: [
        ["name", `${i + 1}`],
        ["title", title],
        ...show.map((x): [string, string] => ["transform", x]),
      ],
      nodes: [],
    })),
  );
