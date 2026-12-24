import { kindOf, ofStage, tankOf } from "./fuelSets";
import type { PartFacts, SaveFacts } from "./savedGame";
import { placeOf } from "./places";
import { settle, type Spot } from "./settle";
import { unitKg } from "./works";
import type { ModuleStates } from "../modules/types";
import type { CrewMember, Role } from "../crew/roster";
import type { Flag } from "../render/crewView";
import type { Body } from "../sim/bodies";
import { partDef } from "../vessel/catalog";
import { settle as settleTanks } from "../vessel/tanks";
import type { CCrew, Compiled, Craft } from "../vessel/craft";
import { add, cross, norm, scale, type Vec3 } from "../sim/vec";
import { groundHeight } from "../terrain/height";

/**
 * What a KSP save says beyond where a ship was: how much fuel it had, which parts stood open, who
 * sat where, and the flags. A part of the save is found in ours through `from` (craftFile.ts: file part → craft part id).
 */
export interface Link {
  craft: Craft;
  def: Compiled;
  from: (number | undefined)[];
  parts: PartFacts[];
}
/** The part of the compiled ship that KSP's part k became (-1: none). */
const spot = (l: Link, k: number) => {
  const id = l.from[k];
  const i = id === undefined ? -1 : l.craft.parts.findIndex((p) => p.id === id);
  return i < l.def.parts.length ? i : -1;
};

/** Each pool's propellant as the save had it (kg), the way the tanks were: by the fraction of KSP's full; and each tank's own level. */
export function propOf(l: Link): { prop: number[]; tank: number[] } {
  const { pools } = l.def;
  const cur = pools.map(() => 0);
  const top = pools.map(() => 0);
  // Each tank by its own fraction of full (a part the save says nothing of: full), then made to add up to the pools.
  const frac = l.def.parts.map(() => 1);
  const ship = new Map<string, [number, number]>();
  l.parts.forEach((pf, k) => {
    const i = spot(l, k);
    const res = pf.res.filter(([, , m]) => m > 0);
    if (i < 0 || !res.length) return;
    const kg = (n: string) => unitKg(n);
    const now = tankOf(
      res.map(([n, a]) => [n, a] as const),
      kg,
    );
    const all = tankOf(
      res.map(([n, , m]) => [n, m] as const),
      kg,
    );
    const j = l.def.parts[i].pool;
    if (all.prop > 0 && pools[j]) {
      cur[j] += now.prop;
      top[j] += all.prop;
      frac[i] = Math.min(1, Math.max(0, now.prop / all.prop));
    }
    for (const [n, a, m] of res) {
      if (all.used.has(n)) continue;
      const kind = kindOf([n]);
      if (!kind || ofStage(kind.fuel)) continue;
      const [x, y] = ship.get(kind.fuel) ?? [0, 0];
      ship.set(kind.fuel, [x + a, y + m]);
    }
  });
  const prop = pools.map((p, j) => {
    const s = !ofStage(p.fuel) ? ship.get(p.fuel) : undefined;
    const [x, y] = s ?? [cur[j], top[j]];
    return y > 0 ? p.cap * Math.min(1, Math.max(0, x / y)) : p.cap;
  });
  const rough = l.def.parts.map((p, i) => partDef(p.def).prop * frac[i]);
  return { prop, tank: settleTanks(l.def, prop, rough) };
}

/** The parts that stood open or shut in the save, as the modules keep it. */
export function deployOf(l: Link): Record<number, ModuleStates> | undefined {
  const out: Record<number, ModuleStates> = {};
  l.parts.forEach((pf, k) => {
    const i = spot(l, k);
    if (pf.open === undefined || i < 0) return;
    if (!partDef(l.def.parts[i].def).modules?.deploy) return;
    out[i] = { deploy: { open: pf.open, at: pf.open ? 1 : 0 } };
  });
  return Object.keys(out).length ? out : undefined;
}

const ROLE: Record<string, Role> = {
  Pilot: "pilot",
  Engineer: "engineer",
  Scientist: "scientist",
};
const hash = (s: string) => {
  let h = 5381;
  for (const c of s) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0;
  return h;
};
const GREENS = ["#7fbf5a", "#8ccb62", "#74b552", "#93cf6e"];
/** A kerbal of the save as one of the world's crew: the same looks each time. */
export function memberOf(name: string, trait: string | undefined): CrewMember {
  const h = hash(name);
  const first = name.replace(/ Kerman$/, "");
  return {
    id:
      `ksp-${first.toLowerCase().replace(/[^\w]+/g, "-")}`.slice(0, 20) +
      `-${h.toString(36)}`,
    name: first.slice(0, 40),
    role: ROLE[trait ?? ""] ?? "cadet",
    bio: "From a Kerbal Space Program saved game.",
    skin: GREENS[h % GREENS.length],
    eyes: "#2b2b2b",
    antenna: (["curl", "bulb", "tall", "droop"] as const)[(h >> 3) % 4],
    freckles: h % 3 === 0,
    size: 0.95 + ((h >> 5) % 10) / 100,
  };
}

/** Who sat where: in the part they were in, by seat; else any free seat; else left out, and said so. */
export function crewOf(
  l: Link,
  roster: SaveFacts["roster"],
  people: Map<string, CrewMember>,
  notes: string[],
): CCrew[] {
  const seats = l.def.parts.map((p) => partDef(p.def).crew?.seats ?? 0);
  const taken = seats.map(() => new Set<number>());
  const free = (i: number) =>
    [...Array(seats[i]).keys()].find((s) => !taken[i].has(s));
  const out: CCrew[] = [];
  let lost = 0;
  l.parts.forEach((pf, k) => {
    const home = spot(l, k);
    pf.crew.forEach((who, j) => {
      let at = -1;
      let s: number | undefined;
      if (home >= 0 && j < seats[home] && !taken[home].has(j))
        [at, s] = [home, j];
      else
        for (const i of home >= 0 ? [home, ...seats.keys()] : seats.keys()) {
          s = free(i);
          if (s !== undefined) {
            at = i;
            break;
          }
        }
      if (s === undefined) return void lost++;
      taken[at].add(s);
      const m = people.get(who) ?? memberOf(who, roster[who]);
      people.set(who, m);
      out.push({ id: m.id, name: m.name, role: m.role, part: at, seat: s });
    });
  });
  if (lost) notes.push(`${lost} crew had no seat in the stand-in parts`);
  return out;
}

const EAST_UP: Vec3 = [0, 1, 0];
const unit = (lat: number, lon: number): Vec3 => {
  const [a, o] = [(lat * Math.PI) / 180, (lon * Math.PI) / 180];
  return [Math.cos(a) * Math.cos(o), Math.sin(a), -Math.cos(a) * Math.sin(o)];
};
const tangents = (d: Vec3): [Vec3, Vec3] => {
  const e = norm(cross(Math.abs(d[1]) > 0.999 ? [1, 0, 0] : EAST_UP, d));
  return [e, cross(d, e)];
};
/** A ship that was landed: where it was (KSP) and where it went (ours). */
export interface Down {
  ref: number;
  lat: number;
  lon: number;
  spot: Spot;
}
const NEAR = 1_500;
/** The flags of the save: beside the ship they stood by (the same way off, as that ship moved), else on flat ground nearest. */
export function flagsOf(flags: SaveFacts["flags"], down: Down[]): Flag[] {
  const out: Flag[] = [];
  const alone: { f: SaveFacts["flags"][number]; B: Body; icy?: boolean }[] = [];
  const make = (f: SaveFacts["flags"][number], B: Body, d: Vec3) => {
    const [e] = tangents(d);
    out.push({
      body: B.id,
      at: scale(
        d,
        B.radius +
          (B.ocean
            ? Math.max(0, groundHeight(B.id, d, B.radius))
            : groundHeight(B.id, d, B.radius)),
      ),
      face: e,
      by: "",
      name: f.name,
      color: "#e8e8e8",
      ...(f.text && { plaque: { site: "", t: 0, text: f.text } }),
    });
  };
  for (const f of flags) {
    const p = placeOf(f.ref);
    if (!p) continue;
    const R = p.ksp.radius;
    const [fu] = [unit(f.lat, f.lon)];
    let best: Down | undefined;
    let far = NEAR;
    for (const s of down) {
      if (s.ref !== f.ref) continue;
      const u = unit(s.lat, s.lon);
      const m =
        R * Math.acos(Math.min(1, fu[0] * u[0] + fu[1] * u[1] + fu[2] * u[2]));
      if (m < far) [best, far] = [s, m];
    }
    if (!best) {
      alone.push({ f, B: p.body, icy: p.ksp.icy });
      continue;
    }
    // metres east and north of the ship, on KSP's body
    const [e0, n0] = tangents(unit(best.lat, best.lon));
    const dv = fu.map((x, i) => x - unit(best.lat, best.lon)[i]) as Vec3;
    const [E, N] = [e0, n0].map(
      (t) => R * (dv[0] * t[0] + dv[1] * t[1] + dv[2] * t[2]),
    );
    const [e, n] = tangents(best.spot.d);
    make(
      f,
      p.body,
      norm(
        add(
          best.spot.d,
          add(scale(e, E / p.body.radius), scale(n, N / p.body.radius)),
        ),
      ),
    );
  }
  const spots = settle(
    alone.map(({ f, icy }) => ({
      lat: f.lat,
      lon: f.lon,
      radius: placeOf(f.ref)!.ksp.radius,
      wet: false,
      icy,
    })),
    (i) => alone[i].B,
  );
  alone.forEach(({ f, B }, i) => {
    const sp = spots[i];
    if (sp) make(f, B, sp.d);
  });
  return out;
}
