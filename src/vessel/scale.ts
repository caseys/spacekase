import type { PartDef } from "./catalog";
import { scaleId } from "./scaleName";

/** A part at another size: its values by their laws (src/vessel/scaleName.ts has the names). */
// Law by the name of the field. A number, or a list of numbers, under one of these goes by it; every other field is as it was
// (angles, unit directions, Isp, temperatures, curves, grip).
const LENGTH = new Set([
  "h",
  "rTop",
  "rBot",
  "srfR",
  "srfY",
  "front",
  "at",
  "size",
  "hatch",
  "len",
  "r",
  "low",
  "high",
  "travel",
  "hub",
  "span",
  "tip",
  "sweep",
  "radius",
  "x",
  "z",
  "box",
  "modelAt",
  "width",
  "base",
]);
const AREA = new Set([
  "area",
  "cdA",
  "F",
  "thrustVac",
  "watts",
  "makes",
  "flow",
  "rate",
  "motor",
  "brake",
]);
const VOLUME = new Set(["mass", "prop", "mono", "store", "volume", "torque"]);
// Parts of a part that are not in its own size: its model's pieces, curves, and what a module keeps.
const LEAVE = new Set([
  "lie",
  "inside",
  "looks",
  "point",
  "versions",
  "modules",
  "origin",
  "isp",
  "burn",
  "pull",
  "turns",
  "mach",
  "density",
]);
// Records whose values are all of one kind.
const RECORD: Record<string, number> = { hatches: 1, holds: 3, carries: 3 };

const num = (v: unknown): v is number => typeof v === "number";
const by = (v: any, k: number): any =>
  num(v) ? v * k : Array.isArray(v) && v.every(num) ? v.map((x) => x * k) : v;

function walk(v: any, s: number, key = ""): any {
  if (Array.isArray(v) && !v.every(num)) return v.map((x) => walk(x, s, key));
  if (!v || typeof v !== "object") {
    const k = LENGTH.has(key)
      ? s
      : AREA.has(key)
        ? s * s
        : VOLUME.has(key)
          ? s ** 3
          : 1;
    return by(v, k);
  }
  if (Array.isArray(v)) return by(v, LENGTH.has(key) ? s : 1);
  const rec = RECORD[key];
  return Object.fromEntries(
    Object.entries(v).map(([k, x]) => [
      k,
      LEAVE.has(k) ? x : rec ? by(x, s ** rec) : walk(x, s, k),
    ]),
  );
}

/** A part as it is s times as big. */
export function scaledDef(d: PartDef, s: number): PartDef {
  if (s === 1) return d;
  const out: PartDef = walk(d, s);
  // the few that do not go by their name's law
  const sun = d.power?.source === "sun";
  if (d.power) {
    out.power = {
      ...out.power,
      ...(d.power.make !== undefined
        ? { make: d.power.make * s ** (sun ? 2 : 3) }
        : {}),
      ...(d.power.use !== undefined ? { use: d.power.use * s * s } : {}),
    };
  }
  if (d.wheel?.power)
    out.wheel = { ...out.wheel!, power: d.wheel.power * s * s };
  if (d.crew) {
    const k = Math.round(d.crew.seats * s ** 3);
    out.crew = { ...out.crew!, seats: Math.max(1, Math.min(d.crew.seats, k)) };
  }
  if (d.locker)
    out.locker = {
      ...out.locker!,
      slots: Math.max(1, Math.round(d.locker.slots * s ** 3)),
    };
  const base = d.base ?? d.id;
  const k = s * (d.scale ?? 1);
  return {
    ...out,
    id: scaleId(d.id, s),
    base,
    scale: k,
    name: `${d.name} ×${+k.toFixed(2)}`,
  };
}
