/**
 * shape.ts: the plain shapes of what goes in and out of the gate, and the check of data against one.
 *
 * What it is for: the table's `in` and `out` are these, never the game's own types. Fields are written as
 * a command's input is today (src/plugins/api.ts CommandField), so a command's `input` is a shape as it is.
 * What it owns: the check, and the TypeScript types of a shape (`Fits`), so that an entry's shape is the one place a value's
 * fields are written: the game's reads of a value and a mod's `set` are typed from it. The little helpers below make fields
 * that a shape can't say fully (a canvas, a list of the game's own things): the check of such a field is the entry's own.
 */
export interface Field {
  /** array: of strings, or of what `items` says. */
  type: "number" | "string" | "boolean" | "array" | "object";
  description?: string;
  /** array: of strings (not empty), of numbers (empty is fine), of lists of numbers, or of objects, of `shape` where it says (told, not checked). */
  items?: {
    type: "string" | "number" | "object" | "array";
    shape?: Shape;
    items?: { type: "number" };
  };
  /** object: the fields it has. */
  shape?: Shape;
  optional?: boolean;
  /** string: a number is taken too. */
  or?: "number";
  enum?: readonly string[];
  min?: number;
  max?: number;
}
/** What an entry takes: a record of named fields. */
export type Shape = Record<string, Field>;

/** A field with its TypeScript type told: the shape alone can't say it. Never there at run time. */
export interface Told<T> {
  readonly told: T;
}
/** An object of the game's own kind that the entry checks itself, typed as T. */
export const typed = <T>(description: string) =>
  ({ type: "object", description }) as const as {
    readonly type: "object";
    readonly description: string;
  } & Told<T>;
/** A list of such objects, typed as T[]. */
export const typedList = <T>(description: string) =>
  ({ type: "array", items: { type: "object" }, description }) as const as {
    readonly type: "array";
    readonly items: { readonly type: "object" };
    readonly description: string;
  } & Told<T[]>;
/** A list of numbers (empty is fine). */
export const numbers = (description: string) =>
  ({ type: "array", items: { type: "number" }, description }) as const;
/** A list of strings (not empty). */
export const strings = (description: string) =>
  ({ type: "array", items: { type: "string" }, description }) as const;
/** The field, left out when not needed. */
export const maybe = <const F extends Field>(f: F) =>
  ({ ...f, optional: true }) as F & { readonly optional: true };

type Flat<T> = { [K in keyof T]: T[K] } & {};
type Left<F> = F extends { optional: true } ? true : false;
/** What a field is in TypeScript. */
type Is<F> =
  F extends Told<infer T>
    ? T
    : F extends { enum: readonly (infer E)[] }
      ? E
      : F extends { type: "number" }
        ? number
        : F extends { type: "string"; or: "number" }
          ? string | number
          : F extends { type: "string" }
            ? string
            : F extends { type: "boolean" }
              ? boolean
              : F extends { type: "array" }
                ? F extends { items: { type: "number" } }
                  ? number[]
                  : F extends {
                        items: { type: "object"; shape: infer S extends Shape };
                      }
                    ? Fits<S>[]
                    : F extends { items: { type: "object" } }
                      ? unknown[]
                      : string[]
                : F extends { type: "object"; shape: infer S extends Shape }
                  ? Fits<S>
                  : unknown;
/** What data that fits a shape is, in TypeScript: a field left out where it is optional. */
export type Fits<S extends Shape> = Flat<
  { [K in keyof S as Left<S[K]> extends true ? never : K]: Is<S[K]> } & {
    [K in keyof S as Left<S[K]> extends true ? K : never]?: Is<S[K]>;
  }
>;
/** What a value entry is, for the types: its name and shape. */
export interface Held {
  readonly name: string;
  readonly in: Shape;
}
/** The values of these entries, by name, as a mod sets them. */
export type ValuesOf<D extends Held> = {
  [E in D as E["name"]]: Fits<E["in"]>;
};
/** A news written as a row: its name, what it is, and its shape if it has one. */
export type Row = readonly [name: string, about: string, shape?: Shape];
/** What a news entry is, for the types: its name, and its shape if it has one. */
export interface Heard {
  readonly name: string;
  readonly in?: Shape;
}
type Info<S> = S extends Shape ? Fits<S> : Record<never, never>;
/** The info of these news entries, by name, as a mod is told it: `{}` for one with no shape. */
export type NewsOf<D extends Heard> = {
  [E in D as E["name"]]: Info<E["in"]>;
};
/** The info of these news rows, by name. */
export type RowsOf<R extends Row> = {
  [E in R as E[0]]: Info<E[2]>;
};

const isType = (v: unknown, f: Field) =>
  f.type === "array"
    ? Array.isArray(v) &&
      (f.items?.type === "object"
        ? true
        : f.items?.type === "array"
          ? v.every(Array.isArray) // (the entry checks what is in them)
          : f.items?.type === "number"
            ? v.every((x) => Number.isFinite(x))
            : v.length > 0 && v.every((x) => typeof x === "string"))
    : f.type === "number"
      ? Number.isFinite(v)
      : typeof v === f.type && v !== null;

/** What is wrong with `data` for this shape, in a few words, or null if it fits. */
export function misfit(shape: Shape | undefined, data: unknown): string | null {
  if (!shape) return null;
  if (typeof data !== "object" || data === null || Array.isArray(data))
    return "It must be given as an object";
  const rec = data as Record<string, unknown>;
  for (const [key, f] of Object.entries(shape)) {
    const v = rec[key];
    if (v === undefined && f.optional) continue;
    if (f.or === "number" && Number.isFinite(v)) continue;
    if (!isType(v, f)) return `"${key}" must be of type ${f.type}`;
    if (f.shape) {
      const no = misfit(f.shape, v);
      if (no) return `"${key}": ${no}`;
    }
    if (f.enum && !f.enum.includes(v as string))
      return `"${key}" must be one of: ${f.enum.join(", ")}`;
    if (
      (v as number) < (f.min ?? -Infinity) ||
      (v as number) > (f.max ?? Infinity)
    )
      return `"${key}" must be from ${f.min} to ${f.max}`;
  }
  return null;
}
