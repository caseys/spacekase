/** A point read from a file: its size is a guess when the file gave none, or said so. */
export const guessed = (x: { size?: number; sized?: false }) =>
  x.sized === false || x.size === undefined ? { sized: false as const } : {};

/** A field a point may not have: only at, dir, size, and sized as false. */
export const oddField = (f: string, v: unknown) =>
  !["at", "dir", "size"].includes(f) && !(f === "sized" && v === false);
/** What is wrong with a part file's "ports", said in bad: they must be the names of points it has. */
export function portsBad(
  raw: {
    ports?: unknown;
    portSize?: unknown;
    top?: unknown;
    bottom?: unknown;
    nodes?: unknown;
  },
  bad: string[],
) {
  const s = raw.portSize;
  if (s !== undefined && !(typeof s === "number" && s > 0 && s <= 60))
    bad.push('"portSize" must be more than 0, at most 60');
  const has = (n: unknown) =>
    n === "top"
      ? raw.top === true
      : n === "bottom"
        ? raw.bottom === true
        : typeof n === "string" &&
          !!raw.nodes &&
          typeof raw.nodes === "object" &&
          Object.hasOwn(raw.nodes, n);
  const ok =
    raw.ports === undefined ||
    (Array.isArray(raw.ports) &&
      raw.ports.length <= 33 &&
      raw.ports.every(has));
  if (!ok)
    bad.push('"ports" must name points the part has, like ["top", "port1"]');
}
/** Can another ship dock to it: a docking port, or a part with ports of its own (a station hub). */
export const docks = (d: { kind?: string; ports?: string[] }) =>
  d.kind === "dock" || !!d.ports?.length;
/** A grabber (vessel/dock.ts): it takes hold by its palm, needs no port on the other side. */
export const claws = (d: { modules?: Record<string, object> }) =>
  !!(d.modules?.deploy as { grabs?: boolean } | undefined)?.grabs;
/** Where a grabber's palm is, part axes, which way it looks, and how wide it is. */
export function palmOf(d: { rTop: number; modules?: Record<string, object> }): {
  at: V3;
  dir: V3;
  r: number;
} {
  const own = (d.modules?.deploy as { palm?: Partial<Palm> } | undefined)?.palm;
  return own?.at && own.dir && own.r
    ? { at: own.at, dir: own.dir, r: own.r }
    : { at: [0, PALM * d.rTop, 0], dir: [0, 1, 0], r: 0.38 * d.rTop };
}
export interface Palm {
  at: V3;
  dir: V3;
  r: number;
}
/** How high a grabber's palm is, in parts of its radius. */
export const PALM = 0.65;
type V3 = [number, number, number];
/**
 * The docking faces of a part: its points that are ports (a station hub), or a docking port's two ends (both, whatever ends it
 * has to stand on: a shielded port has one), or a side port's face. turn: part axes to craft axes.
 */
export function facesOf(
  d: {
    kind?: string;
    ports?: string[];
    portSize?: number;
    top?: boolean;
    bottom?: boolean;
    rTop: number;
    h: number;
  },
  of: (n: string) => { at: V3; dir: V3; size: number } | null,
  turn: (v: V3) => V3,
  side: { at: V3; dir: V3 },
) {
  const end = (up: boolean) => ({
    at: [0, up ? d.h : 0, 0] as V3,
    dir: [0, up ? 1 : -1, 0] as V3,
    size: d.rTop,
  });
  const own = !!d.ports?.length;
  const ends = own
    ? d.ports!
    : d.kind !== "dock"
      ? []
      : d.top || d.bottom
        ? ["top", "bottom"]
        : ["surface"];
  return ends.flatMap((n) => {
    const x =
      n === "surface"
        ? { ...side, size: d.rTop }
        : own
          ? of(n)
          : end(n === "top");
    return x
      ? [
          {
            end: n,
            at: turn(x.at),
            axis: turn(x.dir),
            size: d.portSize ?? x.size,
          },
        ]
      : [];
  });
}
/** What is wrong with a part file's "hatches", said in bad: m across by attach point. */
export function hatchesBad(
  h: unknown,
  wide: (v: unknown) => boolean,
  bad: string[],
) {
  const ok =
    h === undefined ||
    (!!h &&
      typeof h === "object" &&
      !Array.isArray(h) &&
      Object.entries(h).every(
        ([k, v]) => /^(?!__proto__$)[\w-]{1,40}$/.test(k) && wide(v),
      ));
  if (!ok)
    bad.push(
      '"hatches" must give m across by attach point, like { "top": 0.72 }',
    );
}
