import { baseId, type Option, type Picks } from "./versions";

/**
 * Engine plates: one part per stack size, with a choice of how many engines (1 to 8) and the size of their mounts.
 * 1 is a centre mount, 2 a pair, 3, 4 and 6 a ring, 5, 7 and 8 a centre and a ring. Mounts may touch each other and the
 * rim, never overlap. The points are engine1…n, centre first. The ids and option names are for good: designs name them.
 */
const PLATES: Record<string, number> = {
  "plate.XS": 0.6,
  "plate.XM": 1.2,
  "plate.S": 1.8,
  "plate.M": 2.4,
  "plate.L": 3.7,
  "plate.H": 4.85,
  "plate.XL": 6,
};
const MOUNTS = [0.3, 0.6, 1.2, 1.8, 2.4, 3.7, 4.85];
/** For each count: a centre mount or not, and how many round it. */
const LAYOUT: Record<number, [number, number]> = {
  1: [1, 0],
  2: [0, 2],
  3: [0, 3],
  4: [0, 4],
  5: [1, 4],
  6: [0, 6],
  7: [1, 6],
  8: [1, 7],
};
const WORDS = [
  "",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
];
export const COUNT = "count";
export const MOUNT = "mount";
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** The widest mount n of them can have under a plate D across. */
function widest(D: number, n: number) {
  const R = D / 2;
  const [c, k] = LAYOUT[n];
  if (!k) return D;
  const s = Math.sin(Math.PI / k);
  const r = (R * s) / (1 + s);
  return 2 * (c ? Math.min(r, R / 3) : r);
}
/** The mount sizes that fit n engines under a plate D across, smallest first. */
const fitting = (D: number, n: number) =>
  MOUNTS.filter((d) => d < D - 1e-6 && d <= widest(D, n) + 0.005);

/** How far down from its top the deck is, and how deep the thrust beams under it are, for a plate D across. */
export const plateDepths = (D: number) => ({
  deck: 0.2 + 0.04 * D,
  beams: 0.04 + 0.03 * D,
});

/** Where n mounts go, [x, z], centre first. The ring is placed for the widest mount, so a smaller one fits there too. */
function layout(D: number, n: number): [number, number][] {
  const R = D / 2;
  const r = fitting(D, n).at(-1)! / 2;
  const [c, k] = LAYOUT[n];
  const out: [number, number][] = c ? [[0, 0]] : [];
  if (!k) return out;
  const s = Math.sin(Math.PI / k);
  const lo = c ? Math.max(r / s, 2 * r) : r / s;
  const hi = R - r;
  const rho = lo >= hi ? hi : lerp(lo, hi, 0.7);
  const off =
    k === 4 ? Math.PI / 4 : k === 2 ? 0 : k === 6 ? Math.PI / 6 : Math.PI / 2;
  for (let i = 0; i < k; i++) {
    const a = off + (i / k) * Math.PI * 2;
    out.push([
      +(Math.cos(a) * rho).toFixed(4),
      +(Math.sin(a) * rho).toFixed(4),
    ]);
  }
  return out;
}

/** n engine points, at y, sized for mounts d across; the rest of the eight taken away. */
function points(D: number, n: number, y: number, d: number) {
  const out: Record<string, any> = {};
  layout(D, n).forEach(([x, z], i) => {
    out[`engine${i + 1}`] = { at: [x, y, z], dir: [0, -1, 0], size: d / 2 };
  });
  for (let i = n + 1; i <= 8; i++) out[`engine${i}`] = null;
  return out;
}

/**
 * An engine plate's file with its choices: the count it has first, then the others; its mount size first, then the
 * others. A count's option places its points, a mount's sizes all eight (versionOf drops those a count took away).
 */
export function withPlate(raw: any): any {
  const D = PLATES[raw?.id];
  if (!D || !raw.nodes?.engine1) return raw;
  const own = Object.keys(raw.nodes).length;
  const mount = 2 * raw.nodes.engine1.size;
  const y = raw.nodes.engine1.at[1];
  const counts: Record<string, Option> = {
    [`x${own}`]: { name: `${own}` },
  };
  for (let n = 1; n <= 8; n++) {
    if (n === own || !fitting(D, n).length) continue;
    counts[`x${n}`] = {
      name: `${n}`,
      set: { nodes: points(D, n, y, fitting(D, n).at(-1)!) },
    };
  }
  const sized = (d: number) =>
    Object.fromEntries(
      Array.from({ length: 8 }, (_, i) => [`engine${i + 1}`, { size: d / 2 }]),
    );
  const mounts: Record<string, Option> = {
    [`w${mount}`]: { name: `${mount} m`, set: { nodes: sized(mount) } },
  };
  for (const d of fitting(D, 1))
    mounts[`w${d}`] ??= { name: `${d} m`, set: { nodes: sized(d) } };
  const versions: Record<string, any> = {
    [COUNT]: { name: "Engines", options: counts },
  };
  if (Object.keys(mounts).length > 1)
    versions[MOUNT] = { name: "Mount size", options: mounts };
  return {
    ...raw,
    nodes: Object.fromEntries(
      Object.entries(points(D, own, y, mount)).filter(([, v]) => v),
    ),
    versions,
  };
}

/** A plate's picks with a new count: the widest mount that fits it, as a plate starts with. Others are left alone. */
export function platePicks(base: string, picks: Picks, choice: string): Picks {
  const D = PLATES[base];
  if (!D || choice !== COUNT || !picks[COUNT]) return picks;
  const n = +picks[COUNT].slice(1);
  return { ...picks, [MOUNT]: `w${fitting(D, n).at(-1)}` };
}
/** Whether a version of a plate has mounts that fit (any other part does). */
export function plateFits(d: {
  id: string;
  nodes?: Record<string, { size: number }>;
}) {
  const D = PLATES[baseId(d.id)];
  const e = Object.keys(d.nodes ?? {}).filter((k) => k.startsWith("engine"));
  if (!D || !e.length) return true;
  return fitting(D, e.length).includes(2 * d.nodes![e[0]].size);
}
/** A plate version's name: its stack size, how many engines and how big their mounts. */
export function plateNames(
  raw: any,
  picks: Picks,
): { name?: string; short?: string } {
  const D = PLATES[raw.id];
  if (!D || (!picks[COUNT] && !picks[MOUNT])) return {};
  const n = picks[COUNT]
    ? +picks[COUNT].slice(1)
    : Object.keys(raw.nodes).length;
  const d = picks[MOUNT] ? +picks[MOUNT].slice(1) : 2 * raw.nodes.engine1.size;
  return { name: `Engine plate ${D} m, ${WORDS[n]} ${d} m` };
}
