import { Matrix4, Quaternion, Vector3 } from "three/webgpu";
import type { Skin } from "./looks.ts";

const round = (v: number, d = 4) => Number(v.toFixed(d)) || 0;

/** An option that colors the part another way. put: told which surfaces are swapped for which. */
export interface Dressed {
  name: string;
  skins: Skin[];
  put(looks: Record<string, string>): void;
}
/** What one version changes of the usual one, as a part file's "versions" say it. why: it can't be said that way. */
export function changes(
  a: Made,
  b: Made,
): { set: Record<string, any>; add: Record<string, number>; why?: string } {
  const set: Record<string, any> = {};
  const add: Record<string, number> = {};
  const same = (x: unknown, y: unknown) =>
    JSON.stringify(x) === JSON.stringify(y);
  const no = (why: string) => ({ set: {}, add: {}, why });
  const block = (v: unknown): v is Record<string, any> =>
    !!v && typeof v === "object" && !Array.isArray(v);
  const diff = (x: any, y: any): any => {
    if (!block(x) || !block(y)) return y === undefined ? null : y;
    const out: Record<string, any> = {};
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)]))
      if (!same(x[k], y[k])) out[k] = diff(x[k], y[k]);
    return out;
  };
  for (const k of new Set([...Object.keys(a.part), ...Object.keys(b.part)])) {
    const x = a.part[k];
    const y = b.part[k];
    if (
      same(x, y) ||
      [
        "name",
        "short",
        "desc",
        "model",
        "sources",
        "category",
        "glow",
      ].includes(k)
    )
      continue;
    if (k === "kind") {
      if (x === "tank" && y === "structure" && !b.part.mono) continue; // the same tank, empty
      return no("it would be another kind of part");
    }
    if (["top", "bottom", "srf"].includes(k))
      return no("it attaches in another way");
    if (
      k === "modules" &&
      !same(Object.keys(x ?? {}).sort(), Object.keys(y ?? {}).sort())
    ) {
      return no("it does other things");
    }
    if (k === "point") return no("another piece of it turns");
    if (k === "mass" || k === "prop" || k === "mono")
      add[k] = round((y ?? 0) - (x ?? 0), 2);
    else set[k] = diff(x, y);
  }
  const by = b.turn.clone().multiply(a.turn.clone().invert());
  const at = new Vector3();
  const q = new Quaternion();
  const size = new Vector3();
  by.decompose(at, q, size);
  if (Math.abs(q.w) < 0.99999) return no("it stands another way");
  if (at.length() > 5e-4) set.modelAt = at.toArray().map((v) => round(v));
  const lie: Record<string, unknown> = {};
  for (const [n, x] of b.lies) if (!same(x, a.lies.get(n))) lie[n] = x;
  for (const [n, x] of a.asDrawn)
    if (!b.lies.has(n) && a.lies.has(n)) lie[n] = x;
  if (Object.keys(lie).length) set.lie = lie;
  return { set, add };
}

export interface Made {
  id: string;
  part: Record<string, any>;
  notes: string[];
  lost: string[];
  /** The share of its dry mass that was left (fit.ts). */ dry: number;
  needs: string[];
  turn: Matrix4;
  span: [Vector3, Vector3];
  /** How a piece stands in our axes, by its name. */
  where: (name: string) => Matrix4 | undefined;
  /** Names in its models. */ pieces: Set<string>;
  /** Where pieces stand that an option moved, and where the others have the same ones. */
  lies: Map<string, Lie>;
  asDrawn: Map<string, Lie>;
  draw(keep: Set<string>, dressed: Dressed[]): Promise<Uint8Array>;
}
/** Do pieces of this name stand in different places? Then none can be moved by its name. */
export function several<O extends { o: { name: string }; path: string }>(
  every: (f: (o: O) => void) => void,
  name: string,
  lieOf: (o: O) => Lie,
): boolean {
  const places = new Set<string>();
  every((o) => {
    if (o.o.name === name && o.path !== "")
      places.add(JSON.stringify(lieOf(o)));
  });
  return places.size > 1;
}
/** A piece of a model in what it hangs on: m, a quaternion, and how many times its size. */
export interface Lie {
  at: number[];
  turn: number[];
  size: number[];
}
