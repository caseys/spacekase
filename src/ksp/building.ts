import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import type { Launch, ModBuilding, Solid } from "../terrain/base.ts";
import { CELL, RUNWAYS as OURS } from "../terrain/ground.ts";
import { val, type Node } from "./cfg.ts";
import { convertPart, type Source } from "./convert.ts";
import { FIT } from "./fit.ts";
import { readMu, type MuObject } from "./mu.ts";
import { roofsFor, solidsOf } from "./solids.ts";
import { readable, sayIn } from "./words.ts";

/**
 * A building for Kerbal Konstructs (its STATIC), as one for our bases. Its model is converted as a part's is. What it
 * does there (hangar, fuel, launch pad) stays behind: here it is something that stands.
 */
/**
 * How much bigger than in KSP. As ships are, a door made for a kerbal is just big enough for one of ours; but our own
 * buildings have doors a good deal bigger than that, and beside them it looked like a toy.
 */
const SCALE = FIT * 1.5;
/** As far from the middle of its plot as a building can go, m. */
const WIDE = 100;
/** The most lamps of one that shine. */
const LAMPS = 16;
/** The most of it that may be under the ground, unless it is flat: then it is a pad on its foundation. */
const SUNK = 0.25;
const FLAT = 4;

/** Everything of it that is drawn, in our axes; and where its lamps are, and the place a ship is put, called one of `starts`. */
function trianglesOf(root: MuObject, starts: Set<string>) {
  const out: number[] = [];
  const lamps: number[] = [];
  const start: number[] = [];
  const go = (o: MuObject, up: Matrix4) => {
    const [x, y, z, w] = o.rot;
    const m = up
      .clone()
      .multiply(
        new Matrix4().compose(
          new Vector3(-o.pos[0], o.pos[1], o.pos[2]),
          new Quaternion(x, -y, -z, w).normalize(),
          new Vector3(...o.scale),
        ),
      );
    const here = () => new Vector3().applyMatrix4(m).toArray();
    if (o.lamp) lamps.push(...here());
    if (!start.length && starts.has(o.name)) start.push(...here());
    const { mesh } = o;
    if (mesh && o.materials) {
      const p = new Vector3();
      for (const i of mesh.tris.flatMap((t) => [...t])) {
        p.fromArray(mesh.verts, i * 3).setX(-mesh.verts[i * 3]);
        out.push(...p.applyMatrix4(m));
      }
    }
    for (const c of o.children) go(c, m);
  };
  // (where the model itself says it is counts for nothing: the placement does)
  go(
    { ...root, pos: [0, 0, 0], rot: [0, 0, 0, 1], scale: [1, 1, 1] },
    new Matrix4().makeScale(SCALE, SCALE, SCALE),
  );
  return {
    tris: Float32Array.from(out),
    lamps: Float32Array.from(lamps),
    start: Float32Array.from(start),
  };
}
const round = (v: number) => Math.round(v * 1000) / 1000;

/** How it is turned over for each side to be its floor: about which axis, in degrees as KSP has them. */
const TIPS = [
  [0, 0, 90], // +x
  [0, 0, -90],
  [180, 0, 0], // +y
  [0, 0, 0],
  [90, 0, 0], // +z
  [-90, 0, 0],
];
/**
 * Some models lie on their side, for the player to turn. What nobody is to see has no surface: so if one side is open,
 * the one across from it is closed, and so is what is down now, the open one is its floor.
 */
function tipOf(tris: Float32Array, size: number[]): number[] {
  const area = [0, 0, 0, 0, 0, 0];
  for (let t = 0; t < tris.length; t += 9) {
    const side = (o: number) =>
      new Vector3()
        .fromArray(tris, t + o)
        .sub(new Vector3().fromArray(tris, t));
    // (inside out, as x is mirrored)
    side(6)
      .cross(side(3))
      .toArray()
      .forEach((v, k) => (area[2 * k + (v > 0 ? 0 : 1)] += Math.abs(v) / 2));
  }
  const all = size[0] * size[1] * size[2];
  const share = area.map((a, i) => (a * size[i >> 1]) / all);
  const open = share.findIndex((s, i) => s < 0.1 && share[i ^ 1] > 0.5);
  return TIPS[open >= 0 && share[3] > 0.3 ? open : 3];
}
const boundsOf = (tris: Float32Array) => {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  tris.forEach((v, i) => {
    lo[i % 3] = Math.min(lo[i % 3], v);
    hi[i % 3] = Math.max(hi[i % 3], v);
  });
  return { lo, hi, size: hi.map((v, k) => v - lo[k]) };
};
const PADS = /\b(launch|landing|service|rocket)[ _-]?pad|\bhelipad/i;
const RUNWAYS = /\b(runway|airstrip|airfield)\b/i;
/** The shortest that planes use, m, and how much longer than wide it is: else it is a piece of one. */
const SHORTEST = 200;
const LONGEST = 2 * OURS.runway.half;
const SLIM = 4;
/** The highest a runway stands: a thicker one is let into the ground, so that planes can roll onto it. */
const CURB = 0.3;
/** What Kerbal Konstructs is told of where a ship starts on it: here, or where it stands in the author's own base. */
const saysStart = (n: Node): string[] => [
  ...n.values.flatMap(([k, v]) =>
    /^(Default)?LaunchPadTransform$/i.test(k) && v ? [v] : [],
  ),
  ...n.nodes.flatMap(saysStart),
];
/** The highest of them at x, z (undefined: there is none). */
const over = (solids: Solid[], x: number, z: number): Solid | undefined =>
  solids
    .filter((s) => x >= s[0] && x <= s[1] && z >= s[4] && z <= s[5])
    .sort((a, b) => b[3] - a[3])[0];
/**
 * Where a ship starts from it (undefined: it is no pad). start: the place its author gave. Else the middle of the biggest box
 * that has nothing over it.
 */
function launchOf(
  words: string,
  solids: Solid[],
  start: ArrayLike<number>,
): Launch | undefined {
  if (RUNWAYS.test(words) || (!start.length && !PADS.test(words)))
    return undefined;
  const area = ([x0, x1, , , z0, z1]: Solid) => (x1 - x0) * (z1 - z0);
  const mid = (s: Solid) => [(s[0] + s[1]) / 2, (s[4] + s[5]) / 2];
  const top = start.length
    ? over(solids, start[0], start[2])
    : [...solids]
        .sort((a, b) => area(b) - area(a))
        .find((s) => s[2] < 1 && over(solids, mid(s)[0], mid(s)[1]) === s);
  if (!top || Math.min(top[1] - top[0], top[5] - top[4]) < 3) return undefined;
  const [x, z] = start.length ? [start[0], start[2]] : mid(top);
  return { at: [round(x), top[3], round(z)] };
}
/** The height most of what one can stand on of it is at: its paved surface, not its lamps and signs. */
function surfaceOf(tris: Float32Array): number {
  const at = new Map<number, number>();
  for (let t = 0; t < tris.length; t += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = tris.subarray(t, t + 9);
    const flat = Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax));
    const y = Math.round(((ay + by + cy) / 3) * 10);
    at.set(y, (at.get(y) ?? 0) + flat);
  }
  // (its underside is as big: the higher of the two)
  const most = Math.max(...at.values());
  return Math.max(...[...at].flatMap(([y, a]) => (a > most / 2 ? y : []))) / 10;
}
/**
 * How much bigger than in KSP a runway is (0: it isn't one planes use): as planes are, not as buildings are; and no longer than
 * the longest of ours. size: at SCALE.
 */
function runwayScale([x, , z]: number[]): number {
  const long = Math.max(x, z) / SCALE;
  if (long * FIT < SHORTEST || long < (SLIM * Math.min(x, z)) / SCALE) return 0;
  return Math.min(FIT, (LONGEST - 1) / long);
}
/** node: with its MODEL (withMesh). */
export async function convertBuilding(
  node: Node,
  src: Source,
  words?: Map<string, string>,
): Promise<{ data: ModBuilding; model: Uint8Array; notes: string[] }> {
  const path = val(
    node.nodes.find((n) => n.name === "MODEL"),
    "model",
  );
  const file = path && (await src.read(`${path}.mu`));
  if (!file) throw new Error("Its model isn't in this zip");
  const { tris, lamps, start } = trianglesOf(
    readMu(file).root,
    new Set(saysStart(node)),
  );
  if (!tris.length) throw new Error("There is nothing to see of it");
  const tip = tipOf(tris, boundsOf(tris).size);
  if (tip.some(Boolean)) {
    const [a, , c] = tip.map((v) => (v * Math.PI) / 180);
    const m = new Matrix4().makeRotationFromEuler(new Euler(a, 0, -c));
    const p = new Vector3();
    for (const l of [tris, lamps, start])
      for (let i = 0; i < l.length; i += 3)
        p.fromArray(l, i).applyMatrix4(m).toArray(l, i);
  }
  const say = sayIn(words ?? new Map());
  const name =
    say(val(node, "title")) ?? readable(val(node, "name") ?? "building");
  const called = [name, val(node, "name"), val(node, "category")].join(" ");
  const strip = RUNWAYS.test(called) ? runwayScale(boundsOf(tris).size) : 0;
  const scale = strip || SCALE;
  for (const l of [tris, lamps, start])
    for (let i = 0; i < l.length; i++) l[i] *= scale / SCALE;
  const { lo, hi, size } = boundsOf(tris);
  // Its author's ground is y 0. One made round its own middle is put on the ground instead.
  const ground =
    -lo[1] > SUNK * size[1] && Math.max(size[0], size[2]) < FLAT * size[1]
      ? lo[1]
      : Math.min(0, hi[1]);
  for (let i = 1; i < tris.length; i += 3) tris[i] -= ground;
  // Its plot goes by what is over the ground: foundations may reach far out. On a runway nothing is in the way.
  const top = strip && surfaceOf(tris);
  const sunk = Math.max(0, top - CURB);
  const found: Solid[] = strip
    ? [[lo[0], hi[0], 0, top - sunk, lo[2], hi[2]]]
    : solidsOf(tris);
  if (!found.length) throw new Error("All of it is under the ground");
  const [x0, x1, , , z0, z1] = found.reduce(
    (a, b) =>
      a.map((v, k) => (k % 2 ? Math.max(v, b[k]) : Math.min(v, b[k]))) as Solid,
  );
  const [w, d] = [x1 - x0, z1 - z0];
  if (!strip && Math.max(w, d) > 2 * WIDE)
    throw new Error(
      `It is too big for a base: ${Math.round(w)} by ${Math.round(d)} m`,
    );
  const [x, z] = [(x0 + x1) / 2, (z0 + z1) / 2];
  const solids = found.map(
    (s) => s.map((v, k) => round(v - [x, 0, z][k >> 1])) as Solid,
  );
  for (const l of [lamps, start])
    for (let i = 0; i < l.length; i += 3) {
      l[i] -= x;
      l[i + 1] -= ground + sunk;
      l[i + 2] -= z;
    }
  const { part, model, notes } = await convertPart(
    {
      name: "PART",
      values: [
        ["name", val(node, "name") ?? "building"],
        ["title", name],
        ["description", say(val(node, "description")) ?? ""],
        ["author", val(node, "author") ?? ""],
        ["mass", "1"],
        ["rescaleFactor", "1"],
        ["attachRules", "0,0,0,0,0"],
      ],
      nodes: node.nodes
        .filter((n) => n.name === "MODEL")
        .map((n) => ({
          ...n,
          values: [...n.values, ["rotation", tip.join()] as [string, string]],
        })),
    },
    { ...src, fit: scale },
    words,
  );
  const launch = launchOf(called, solids, start);
  const lit = Array.from(
    { length: Math.min(LAMPS, lamps.length / 3) },
    (_, i) => Array.from(lamps.slice(3 * i, 3 * i + 3), round) as Launch["at"],
  );
  // A pad or runway with none has one at each corner: it is to be found at night.
  const deck = strip
    ? solids[0]
    : launch && over(solids, launch.at[0], launch.at[2]);
  if (deck && !lit.length)
    for (const x of [deck[0], deck[1]])
      for (const z of [deck[4], deck[5]]) lit.push([x, deck[3] + 0.4, z]);
  if (strip && d > w) for (const l of lit) [l[0], l[2]] = [l[2], -l[0]]; // (as its model is turned: render/modBuildings.ts)
  const cells = (m: number) => Math.max(1, Math.ceil(m / 2 / CELL)) * CELL;
  return {
    data: {
      name: String(part.name),
      about: String(part.desc),
      half: strip
        ? [cells(Math.max(w, d) + 4), cells(Math.min(w, d) + 12)]
        : [cells(w), cells(d)],
      solids: strip ? [] : solids,
      roofs: strip ? [] : roofsFor(solids),
      ...(strip && {
        runway: {
          long: round(Math.max(w, d)),
          wide: round(Math.min(w, d)),
          thick: round(Math.max(0.05, top - sunk)),
          ...(d > w && { across: true as const }),
        },
      }),
      ...(launch && { launch }),
      ...(lit.length && { lamps: lit }),
      model: "",
      // A part's model has the middle of KSP's own in its middle, and stands on its lowest point.
      at: [round(-x), round(lo[1] - ground - sunk), round(-z)],
      sources: part.sources,
    },
    model,
    notes: notes.filter((n) => !n.includes("attachment points")), // a building has none
  };
}

/** As wide as this, m, a part goes on no rocket of ours: wider than the widest stack. */
const TOO_WIDE = 6.2;
/** kg of material from each kg of ore, as our own processor's (SMELTS in plugins/isru/parts.ts): the rest is slag. */
const SMELTS = 0.25;
/** The most kg an hour for each tonne of the part, so none beats ours: the Mine's 100 kg for 6 t, the Fuel plant's 200 for 8 t. */
const MOST_PER_T = { material: 17, propellant: 25 };
/** W for each kg an hour, as ours take: the Mine 30 kW for 100, the Fuel plant 40 kW for 200. */
const W_PER_KG = { material: 300, propellant: 200 };
/** W for each home: our Habitat takes 5 kW for 6. */
const W_PER_HOME = 800;
/** What a tank holds that a ship's engines burn. */
const PROPELLANTS = [
  "propellant",
  "kerolox",
  "methalox",
  "hydrolox",
  "storable",
  "kerosene",
  "hydrogen",
];
const inTanks = (kg: Record<string, number> = {}) =>
  PROPELLANTS.reduce((s, id) => s + Math.max(0, kg[id] ?? 0), 0);

/**
 * What a part makes as a building, if anything: one thing, material before propellant. A drill with nothing to make
 * propellant of its ore melts it into material there.
 */
function worksAt(p: Record<string, any>): ModBuilding["works"] {
  const m = p.modules ?? {};
  // A converter's recipes are choices, so the best one counts, and only those that take ore.
  const fromOre = (m.converter?.recipes ?? [])
    .map((r: any) => r.rates)
    .filter(
      (r: any) => r["isru.fuel-ore"] < 0 || r["isru.oxidizer-ore"] < 0,
    ) as Record<string, number>[];
  const material = Math.max(0, ...fromOre.map((r) => r.material ?? 0));
  const propellant = Math.max(
    m["isru.processor"]?.rate ?? 0,
    ...fromOre.map(inTanks),
  );
  const [makes, said] = material
    ? (["material", material] as const)
    : propellant
      ? (["propellant", propellant] as const)
      : (["material", (m["isru.drill"]?.rate ?? 0) * SMELTS] as const);
  const most = (MOST_PER_T[makes] * p.mass) / 1000;
  const rate = +Math.min(said, most).toPrecision(2);
  return rate >= 1 ? { makes, rate } : undefined;
}

/** A part's own text, with what it does as a building after it: under 400 letters, the part's own cut to fit. */
function aboutOf(desc: string, does: string[], use: number) {
  if (use) does.push(`takes ${+(use / 1000).toFixed(1)} kW`);
  const last = does.pop();
  const says = last
    ? `As a building it ${does.length ? `${does.join(", ")} and ` : ""}${last}.`
    : "";
  const room = 398 - says.length;
  const own =
    desc.length <= room
      ? desc
      : `${desc.slice(0, room - 3).replace(/\s+\S*$/, "")}...`;
  return [own, says].filter(Boolean).join(" ");
}

/**
 * A converted part that is too big to fly and is of use on the ground (rooms, stores, works, power), as a building too: it
 * is put up at a base from material, as heavy as the part is. Its model is the part's own. There it makes material or
 * propellant, houses people, keeps propellant and adds power, as far as the part does; what else it does stays with the
 * part. undefined: it is no such part.
 */
export function builtOf(p: Record<string, any>): ModBuilding | undefined {
  const r = Math.max(p.rTop, p.rBot);
  if (!(2 * r > TOO_WIDE) || r > WIDE || !p.model) return;
  if (p.engine || p.prop || p.fairing || p.tire || p.lift || p.fin) return;
  // Any converter or drill is enough to stand, also one that makes nothing here: bases already have those.
  const busy = Object.keys(p.modules ?? {}).some((k) =>
    /^(converter|isru\.)/.test(k),
  );
  if (!p.crew && !p.holds && !p.power?.make && !busy) return;
  const cells = Math.max(1, Math.ceil((r + 1) / CELL)) * CELL;
  const solids: Solid[] = [[-r, r, 0, p.h, -r, r].map(round) as Solid];
  // A mod's reactor is a recipe that makes power: day and night, as ours does.
  const reactor = Math.max(
    0,
    ...((p.modules?.converter?.recipes ?? []) as { power?: number }[]).map(
      (x) => -(x.power ?? 0),
    ),
  );
  const made =
    (p.power?.source === "fuel" ? 0 : (p.power?.make ?? 0)) || reactor;
  const power = {
    sun: p.power?.source === "sun" ? made : 0,
    steady: p.power?.source === "sun" ? 0 : made,
    store: p.power?.store ?? 0,
  };
  const works = worksAt(p);
  const homes: number =
    typeof p.crew === "number" ? p.crew : (p.crew?.seats ?? 0);
  const tank = Math.round(inTanks(p.holds));
  const store = Math.round(p.holds?.material ?? 0);
  const use =
    (works ? works.rate * W_PER_KG[works.makes] : 0) + homes * W_PER_HOME;
  const does = [
    works && `makes ${works.rate} kg of ${works.makes} an hour on rich ground`,
    homes && `has homes for ${homes}`,
    tank && `keeps ${+(tank / 1000).toFixed(1)} t of propellant`,
    store && `holds ${+(store / 1000).toFixed(1)} t of material`,
  ].filter(Boolean) as string[];
  return {
    name: String(p.name),
    about: aboutOf(String(p.desc ?? ""), does, use),
    half: [cells, cells],
    solids,
    roofs: roofsFor(solids),
    model: String(p.model),
    at: [0, 0, 0],
    weighs: Math.max(0.5, Math.round(p.mass / 100) / 10),
    ...((power.sun || power.steady || power.store) && { power }),
    ...(works && { works }),
    ...(use && { use }),
    ...(homes && { homes }),
    ...(tank && { tank }),
    ...(store && { store }),
    ...(p.sources && { sources: p.sources }),
  };
}
