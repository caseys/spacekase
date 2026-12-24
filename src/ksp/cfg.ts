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
export const val = (n: Node | undefined, key: string) =>
  n?.values.find(([k]) => k === key)?.[1];
export const vals = (n: Node | undefined, key: string) =>
  (n?.values ?? []).filter(([k]) => k === key).map(([, v]) => v);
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
