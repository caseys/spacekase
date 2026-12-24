/**
 * Small formulas over what a ship's instruments read: `min(climb, 0) / -30`, `in(fuel, 0, 0.1) && !kept.quiet`. True is 1 and
 * false 0; 'text' stands in single quotes. Names are looked up as it is worked out. Nothing in one can run code.
 */
export type Value = number | string;
export type Look = (name: string) => Value;
export type Formula = (look: Look) => Value;

export const num = (v: Value) =>
  typeof v === "number" ? v : Number(v) || (v && v !== "0" ? 1 : 0);
const yes = (b: boolean) => (b ? 1 : 0);
const FUNCTIONS: Record<string, (...x: number[]) => number> = {
  min: Math.min,
  max: Math.max,
  abs: Math.abs,
  floor: Math.floor,
  round: Math.round,
  sqrt: Math.sqrt,
  sin: Math.sin,
  cos: Math.cos,
  log: (x) => Math.log10(Math.max(1e-9, x)),
  /** Within these two, either way round. */
  in: (x, a, b) => yes(x >= Math.min(a, b) && x <= Math.max(a, b)),
  /** From one span to another, not beyond its ends. */
  map: (x, a, b, c, d) =>
    c + (d - c) * Math.max(0, Math.min(1, b === a ? 0 : (x - a) / (b - a))),
};
const LEVELS: Record<string, (a: number, b: number) => number>[] = [
  { "||": (a, b) => yes(!!a || !!b) },
  { "&&": (a, b) => yes(!!a && !!b) },
  { "==": (a, b) => yes(a === b), "!=": (a, b) => yes(a !== b) },
  {
    "<=": (a, b) => yes(a <= b),
    ">=": (a, b) => yes(a >= b),
    "<": (a, b) => yes(a < b),
    ">": (a, b) => yes(a > b),
  },
  { "+": (a, b) => a + b, "-": (a, b) => a - b },
  {
    "*": (a, b) => a * b,
    "/": (a, b) => (b ? a / b : 0),
    "%": (a, b) => (b ? a % b : 0),
  },
];
const TOKEN =
  /\s*(?:(\d+\.?\d*(?:e[+-]?\d+)?|\.\d+)|([A-Za-z_][\w.:]*)|'([^']*)'|(\|\||&&|[=!<>]=|[-+*/%<>!(),]))/iy;

/** named: hears each name in it, as it is read. */
export function formula(text: string, named?: (name: string) => void): Formula {
  const tokens: { n?: number; name?: string; text?: string; op?: string }[] =
    [];
  TOKEN.lastIndex = 0;
  const end = text.trimEnd().length;
  while (TOKEN.lastIndex < end) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(text);
    if (!m) throw new Error(`"${text}" can't be read from place ${at}`);
    tokens.push(
      m[1] !== undefined
        ? { n: Number(m[1]) }
        : m[2] !== undefined
          ? { name: m[2] }
          : m[3] !== undefined
            ? { text: m[3] }
            : { op: m[4] },
    );
  }
  let i = 0;
  const eat = (op: string) => tokens[i]?.op === op && !!++i;
  const need = (op: string) => {
    if (!eat(op)) throw new Error(`"${text}": a ${op} is missing`);
  };
  const level = (k: number): Formula => {
    if (k === LEVELS.length) return single();
    let a = level(k + 1);
    for (;;) {
      const f = LEVELS[k][tokens[i]?.op ?? ""];
      if (!f) return a;
      i++;
      const [x, y] = [a, level(k + 1)];
      a = (l) => f(num(x(l)), num(y(l)));
    }
  };
  const single = (): Formula => {
    if (eat("-")) {
      const x = single();
      return (l) => -num(x(l));
    }
    if (eat("!")) {
      const x = single();
      return (l) => yes(!num(x(l)));
    }
    if (eat("(")) {
      const x = level(0);
      need(")");
      return x;
    }
    const t = tokens[i++];
    if (t?.n !== undefined) return () => t.n!;
    if (t?.text !== undefined) return () => t.text!;
    if (t?.name === undefined) throw new Error(`"${text}" isn't complete`);
    const name = t.name;
    if (!eat("(")) {
      named?.(name);
      return (l) => l(name);
    }
    const args: Formula[] = [];
    if (!eat(")")) {
      do args.push(level(0));
      while (eat(","));
      need(")");
    }
    if (name === "if")
      return (l) => (num(args[0](l)) ? args[1](l) : (args[2]?.(l) ?? 0));
    const f = FUNCTIONS[name];
    if (!f) throw new Error(`"${text}": there is no ${name}()`);
    return (l) => f(...args.map((a) => num(a(l))));
  };
  const all = level(0);
  if (i < tokens.length) throw new Error(`"${text}" has something too much`);
  return all;
}
