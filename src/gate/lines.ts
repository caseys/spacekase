/**
 * lines.ts: lines in the map, by what they join, and orbits by their elements (the plan's 2.2 and 8, item 2).
 *
 * What it is for: a mod says what a line joins, not where it is. "From this ship to that site" is said once, and the
 * game puts the two ends where they are every frame, so nothing is sent a frame. An orbit is said by its elements
 * round a body and drawn by the game.
 * What it owns: the check of both values (`areLines` is the check of the entry `map_lines`, which is in page.ts), the
 * entry `map_orbits`, and `placedLines`, the one function the map's draw loop calls for all the mods' lines.
 *
 * An end is a fixed place `[x, y, z]` (root frame, m), or `{ ship: id }`, `{ body: id }` or `{ site: id }`. A ship or
 * site that is not in the world, or a body that is not, leaves its line out until it is.
 */
import { isNum } from "../plugins/registry";
import { inWorld } from "../plugins/manifests";
import type { MapLine } from "../render/mapLines";
import { BODIES, bodyPos } from "../sim/bodies";
import { add, rotY, type Vec3 } from "../sim/vec";
import { add as addEntry, valuesOf } from "./door";
import { typedList, type Fits, type ValuesOf } from "./shape";
import type { Entry } from "./table";

/** Where a line's end is. */
export type End = Vec3 | { ship: string } | { body: number } | { site: string };
/** A line in the map that joins two things. color: 0xRRGGBB. opacity: 0 to 1 (0.8). dashed: drawn in dashes. */
export interface JoinedLine {
  from: End;
  to: End;
  color: number;
  opacity?: number;
  dashed?: boolean;
}
/** An orbit round a body, drawn whole: a in m, e below 1, the angles in radians (i from its equator's plane, node and arg as in the game's own orbits). */
export interface OrbitLine {
  body: number;
  a: number;
  e?: number;
  i?: number;
  node?: number;
  arg?: number;
  color: number;
  opacity?: number;
}

/** What the game can say of where things are at a time: the same as what `ahead()` gives a mod. */
export type World = (t: number) => {
  ships: { id: string; position: Vec3 }[];
  sites: { id: string; position: Vec3 }[];
};

const MOST_LINES = 2000;
const MOST_ORBITS = 32;
/** Points to an orbit's whole way round. */
const ROUND = 96;

const bad = (why: string): never => {
  throw new Error(why);
};
const must = (ok: boolean, why: string) => void (ok || bad(why));
const rec = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function checkEnd(e: unknown, what: string) {
  if (Array.isArray(e))
    return must(e.length === 3 && e.every(isNum), `${what} must be 3 numbers`);
  must(
    rec(e),
    `${what} must be a place [x, y, z] or { ship }, { body }, { site }`,
  );
  const o = e as Record<string, unknown>;
  const keys = Object.keys(o);
  must(keys.length === 1, `${what} names one of ship, body, site`);
  if (keys[0] === "body")
    must(
      Number.isInteger(o.body) && !!BODIES[o.body as number],
      `${what}: no such body`,
    );
  else
    must(
      (keys[0] === "ship" || keys[0] === "site") &&
        typeof o[keys[0]] === "string" &&
        (o[keys[0]] as string).length <= 80,
      `${what} names one of ship, body, site`,
    );
}
const opacity = (v: unknown) =>
  must(
    v === undefined || (isNum(v) && (v as number) >= 0 && (v as number) <= 1),
    "opacity is 0 to 1",
  );

/** Refused unless every line is well made (the check of the entry `map_lines`). */
export function areLines(lines: unknown) {
  must(
    Array.isArray(lines) && lines.length <= MOST_LINES,
    `lines must be a list of up to ${MOST_LINES}`,
  );
  for (const l of lines as JoinedLine[]) {
    must(isNum(l?.color), "A line needs a color");
    checkEnd(l.from, "from");
    checkEnd(l.to, "to");
    opacity(l.opacity);
    must(
      l.dashed === undefined || typeof l.dashed === "boolean",
      "dashed is true or false",
    );
  }
}

function checkOrbits(orbits: unknown) {
  must(
    Array.isArray(orbits) && orbits.length <= MOST_ORBITS,
    `orbits must be a list of up to ${MOST_ORBITS}`,
  );
  for (const o of orbits as OrbitLine[]) {
    must(
      Number.isInteger(o?.body) && !!BODIES[o.body],
      "An orbit needs a body",
    );
    must(isNum(o.a) && o.a > 0, "An orbit needs a, above 0");
    must(
      o.e === undefined || (isNum(o.e) && o.e >= 0 && o.e < 1),
      "e is from 0 to below 1",
    );
    for (const k of ["i", "node", "arg"] as const)
      must(o[k] === undefined || isNum(o[k]), `${k} must be a number`);
    must(isNum(o.color), "An orbit needs a color");
    opacity(o.opacity);
  }
}

/** The entry's own shape is the one place its fields are written: the types of `orbits` come from it (`Values`). */
const mapOrbits = {
  name: "map_orbits",
  kind: "value",
  group: "show",
  rate: "change",
  in: {
    orbits: typedList<OrbitLine>(
      "A list of orbits: { body, a, e?, i?, node?, arg?, color, opacity? } (m; radians). The game draws each whole, round its body.",
    ),
  },
  about:
    "Orbits drawn in the map by their elements round a body. Said once; they follow the body as it moves.",
} as const satisfies Entry;
declare module "./types" {
  interface Values extends ValuesOf<typeof mapOrbits> {}
}
addEntry(mapOrbits, (is: Fits<typeof mapOrbits.in> | null) => {
  if (is) checkOrbits(is.orbits);
});

/** The points of an orbit round its body, as lines. */
function ring(o: OrbitLine, at: Vec3): MapLine[] {
  const e = o.e ?? 0;
  const [si, ci] = [Math.sin(o.i ?? 0), Math.cos(o.i ?? 0)];
  const [sw, cw] = [Math.sin(o.arg ?? 0), Math.cos(o.arg ?? 0)];
  // As the game's own orbits stand (sim/bodies.ts orbitAt): P toward the ascending node, Q 90 degrees ahead, tilted up by i.
  const P: Vec3 = [cw, sw * si, -sw * ci];
  const Q: Vec3 = [-sw, cw * si, -cw * ci];
  const p = o.a * (1 - e * e);
  const at_ = (k: number): Vec3 => {
    const nu = (k / ROUND) * 2 * Math.PI;
    const r = p / (1 + e * Math.cos(nu));
    const [c, s] = [Math.cos(nu) * r, Math.sin(nu) * r];
    return add(
      at,
      rotY(
        [c * P[0] + s * Q[0], c * P[1] + s * Q[1], c * P[2] + s * Q[2]],
        o.node ?? 0,
      ),
    );
  };
  return Array.from({ length: ROUND }, (_, k) => ({
    from: at_(k),
    to: at_(k + 1),
    color: o.color,
    opacity: o.opacity,
  }));
}

/**
 * Every mod's lines in the map, at time t, as lines between places (root frame, m): the lines of `map_lines` with their
 * ends found, and the orbits of `map_orbits` drawn. The map's draw loop calls this each frame it is shown, and gives
 * the result to `MapLines.update`. world: the game's view of ships and sites; asked only if a line names one.
 */
export function placedLines(t: number, world: World): MapLine[] {
  const out: MapLine[] = [];
  let seen: ReturnType<World> | undefined;
  // By id, made once a frame: 2000 lines would else look through every ship for each end.
  const byId: { ships?: Map<string, Vec3>; sites?: Map<string, Vec3> } = {};
  const find = (list: "ships" | "sites", id: string) =>
    (byId[list] ??= new Map(
      (seen ??= world(t))[list].map((x) => [x.id, x.position]),
    )).get(id);
  const place = (e: End): Vec3 | undefined => {
    if (Array.isArray(e)) return e;
    if ("body" in e) return bodyPos(BODIES[e.body], t);
    return "ship" in e ? find("ships", e.ship) : find("sites", e.site);
  };
  for (const [mod, v] of valuesOf("map_lines")) {
    if (!inWorld(mod)) continue;
    for (const l of (v as { lines: JoinedLine[] }).lines) {
      const from = place(l.from);
      const to = from && place(l.to);
      if (from && to)
        out.push({
          from,
          to,
          color: l.color,
          opacity: l.opacity,
          dashed: l.dashed,
        });
    }
  }
  for (const [mod, v] of valuesOf("map_orbits")) {
    if (!inWorld(mod)) continue;
    for (const o of (v as { orbits: OrbitLine[] }).orbits)
      out.push(...ring(o, bodyPos(BODIES[o.body], t)));
  }
  return out;
}
