import { readCfg, val, vals, type Node } from "./cfg";
import { qmul, qRotate, type Quat, type Vec3 } from "../sim/vec";

/**
 * Ships from a folder of KSP's: one saved game, or any other with ships in it, however deep. A saved game keeps its designs
 * as .craft files (Ships/VAB, Ships/SPH, Subassemblies) and everything in flight in one file, persistent.sfs.
 */
export interface Named {
  /** From the chosen folder down. */ path: string;
}
/** Which saved game it is of, and what kind of thing: what it is listed under. */
export interface Shelf {
  game: string;
  kind: string;
}
const KINDS: Record<string, string> = {
  vab: "Rockets",
  sph: "Planes",
  subassemblies: "Subassemblies",
};
const bare = (s: string) => s.replace(/\.[^.]+$/, "");

/** Where a .craft stands: by the folders it is in, as far as they say. */
export function shelfOf(path: string): Shelf {
  const dirs = path.split("/").slice(0, -1);
  const at = Math.max(
    ...Object.keys(KINDS).map((k) =>
      dirs.map((d) => d.toLowerCase()).lastIndexOf(k),
    ),
  );
  if (at < 0) return { game: dirs.at(-1) ?? "", kind: "Ships" };
  const up = dirs[at - 1]?.toLowerCase() === "ships" ? at - 2 : at - 1;
  return { game: dirs[up] ?? "", kind: KINDS[dirs[at].toLowerCase()] };
}
/** The ship files among these, and the one save of each game that is the latest: not its quicksaves and backups. */
export function shipFilesIn<F extends Named>(all: F[]): F[] {
  const crafts = all.filter((f) => /\.craft$/i.test(f.path));
  const saves = all.filter((f) => /(^|\/)persistent\.sfs$/i.test(f.path));
  return [...crafts, ...saves].sort((a, b) =>
    a.path.localeCompare(b.path, undefined, { numeric: true }),
  );
}

/** What flies and was built: not debris (unless somebody is aboard), asteroids, flags, or anybody on a walk. */
const BUILT = /^(Ship|Plane|Lander|Rover|Probe|Relay|Station|Base)$/;
const typeOf = (vessel: string) =>
  /^[ \t]*type[ \t]*=[ \t]*(\w+)/m.exec(vessel)?.[1] ?? "";
const flies = (vessel: string) => {
  const type = typeOf(vessel);
  return (
    BUILT.test(type) ||
    (!/^(EVA|Flag)$/.test(type) && /^[ \t]*crew[ \t]*=[ \t]*\S/m.test(vessel))
  );
};
/** The save's clock, s. */
const clockOf = (text: string) => {
  const ut = Number(/^[ \t]*UT[ \t]*=[ \t]*(\S+)/m.exec(text)?.[1]);
  return Number.isFinite(ut) ? ut : undefined;
};
/** KSP's hangar builds lying down; in flight a ship is written as if its first part stood upright. */
const LYING: Quat = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];

/** The vessels of a save, cut out as text: the whole file, tens of MB of it, is never taken apart. */
function* vessels(text: string): Generator<string> {
  const starts = /^([ \t]*)VESSEL[ \t]*\r?$/gm;
  for (let m = starts.exec(text); m; m = starts.exec(text)) {
    const end = text.indexOf(`\n${m[1]}}`, m.index);
    if (end < 0) return;
    yield text.slice(m.index, end + m[1].length + 2);
    starts.lastIndex = end;
  }
}
const triple = (s: string | undefined) => (s ?? "").split(",").map(Number);
const write = (n: Node, out: string[]) => {
  out.push(n.name, "{", ...n.values.map(([k, v]) => `${k} = ${v}`));
  for (const c of n.nodes) write(c, out);
  out.push("}");
};

/** The parts of a vessel in the order of its .craft: the root first. */
const orderOf = (parts: Node[], v: Node) => {
  const root = Number(val(v, "root") ?? 0) || 0;
  return [root, ...parts.keys()].filter(
    (i, k, all) => parts[i] && all.indexOf(i) === k,
  );
};

/** One vessel as KSP would have written it as a .craft: there parts go by name and number, here by their place in the list. */
function asCraft(v: Node, name: string): string {
  const parts = v.nodes.filter((n) => n.name === "PART");
  const lying = val(v, "type") === "Plane";
  const token = (i: number) =>
    parts[i] ? `${val(parts[i], "name")}_${4e9 + i}` : "";
  const order = orderOf(parts, v); // a .craft begins with the first part
  const out = [`ship = ${name}`, `type = ${lying ? "SPH" : "VAB"}`];
  for (const i of order) {
    const p = parts[i];
    const at = triple(val(p, "position")) as Vec3;
    const q = triple(val(p, "rotation")) as unknown as Quat;
    const to = (s: string) => {
      const [point, who] = s.split(",").map((x) => x.trim());
      const other = token(parseInt(who));
      return other && `${point},${other}`;
    };
    const values: [string, string][] = [
      ["part", token(i)],
      ["pos", (lying ? qRotate(LYING, at) : at).join(",")],
      ["rot", (lying ? qmul(LYING, q) : q).join(",")],
      ...["istg", "symMethod"].map((k): [string, string] => [
        k,
        val(p, k) ?? "",
      ]),
      ...vals(p, "sym").map((s): [string, string] => ["sym", token(Number(s))]),
      ...order
        .filter((j) => j !== i && Number(val(parts[j], "parent")) === i)
        .map((j): [string, string] => ["link", token(j)]),
      ...vals(p, "srfN").map((s): [string, string] => ["srfN", to(s)]),
      ...vals(p, "attN").map((s): [string, string] => ["attN", to(s)]),
    ];
    write(
      { name: "PART", values: values.filter(([, x]) => x), nodes: p.nodes },
      out,
    );
  }
  return out.join("\n");
}

/** Where a ship was in the save: KSP's own words and numbers (angles in degrees, except MNA). */
export interface Where {
  sit?: string;
  orbit?: {
    sma: number;
    ecc: number;
    inc: number;
    lpe: number;
    lan: number;
    mna: number;
    eph: number;
    ref: number;
  };
  lat?: number;
  lon?: number;
  alt?: number;
  /** The save's clock, s. */
  ut?: number;
}
const num = (n: Node | undefined, k: string) => {
  const x = Number(val(n, k));
  return val(n, k) !== undefined && Number.isFinite(x) ? x : undefined;
};
function whereOf(v: Node, ut: number | undefined): Where {
  const o = v.nodes.find((n) => n.name === "ORBIT");
  const g = (k: string) => num(o, k) ?? NaN;
  const orbit = o && {
    sma: g("SMA"),
    ecc: g("ECC"),
    inc: g("INC"),
    lpe: g("LPE"),
    lan: g("LAN"),
    mna: g("MNA"),
    eph: g("EPH"),
    ref: g("REF"),
  };
  return {
    sit: val(v, "sit"),
    ...(orbit && Object.values(orbit).every(Number.isFinite) && { orbit }),
    lat: num(v, "lat"),
    lon: num(v, "lon"),
    alt: num(v, "alt"),
    ut,
  };
}

/**
 * What a part of a vessel held and did: its resources (name, amount, most) and who sat in it, in KSP's words; the rest only for
 * a part that has such a thing.
 */
export interface PartFacts {
  res: [string, number, number][];
  crew: string[];
  open?: boolean;
  /** The stage it goes in (KSP counts down), -1: none. */ istg?: number;
  /** An engine: its stage has been fired; and it runs, or would if it had fuel. */ engine?: {
    fired: boolean;
    lit: boolean;
  };
  /** A decoupler: it has let go. */ loosed?: boolean;
  /** A fairing: it has been thrown off. */ bare?: boolean;
  chute?: "packed" | "armed" | "open" | "cut";
  light?: boolean;
  /** What opens out: bent for good. */ broken?: true;
  /** A wheel or leg: damaged. */ flat?: true;
  /** A port joined to another after launch, and the name its ship had. */ docked?: string;
  /** Results of experiments in it. */ science?: number;
  /** Drills and converters that were at work. */ running?: number;
}
/** Of a whole vessel: the stage it was at (KSP counts down: what is in that one and above has been fired), and what was switched on. */
export interface Controls {
  stg?: number;
  rcs: boolean;
  sas: boolean;
  target: boolean;
}
/** Somebody in the save. log: what they did and where, in KSP's words ("Orbit", "Mun"). */
export interface Person {
  trait: string;
  tourist: boolean;
  /** Dead, or missing. */ dead: boolean;
  log: [string, string][];
  /** Experience they were given besides. */ extra: number;
}
/** Of the whole save: the kerbals by name, who is out on a walk and where, and the flags planted, where and what they say. */
export interface SaveFacts {
  roster: Record<string, Person>;
  walkers?: { name: string; at: Where }[];
  /** Everybody on a ship, brought or not. */ aboard?: string[];
  /** Pieces of debris, and things put down on the ground, that aren't brought. */ left?: {
    debris: number;
    things: number;
  };
  flags: {
    name: string;
    ref: number;
    lat: number;
    lon: number;
    text?: string;
  }[];
  /** What the save's body numbers are called, as far as the crew's logs say (a planet pack's bodies: the save has no list). */
  bodies?: Record<number, string>;
}
const OPEN = /^(EXTENDED|Deployed|Extended|True)$/;
const SHUT = /^(RETRACTED|Retracted|False)$/;
const yes = (n: Node | undefined, k: string) => /^true$/i.test(val(n, k) ?? "");
/** Did its doors, shield or walls stand open? (A cargo bay's file says only which way its clip was played, not which end is shut.) */
function openOf(mods: Node[]): boolean | undefined {
  let open: boolean | undefined;
  for (const m of mods)
    for (const k of ["deployState", "stateString", "isDeployed", "StateName"]) {
      const x = val(m, k);
      if (x && OPEN.test(x)) open = true;
      else if (x && SHUT.test(x)) open ??= false;
    }
  return open;
}
function partFacts(p: Node): PartFacts {
  const mods = p.nodes.filter((n) => n.name === "MODULE");
  const named = (re: RegExp) =>
    mods.filter((m) => re.test(val(m, "name") ?? ""));
  const open = openOf(mods);
  const engines = named(/^ModuleEngines/);
  const lit = engines.some((m) => yes(m, "EngineIgnited"));
  const loose = named(/^Module(Anchored)?Decouple(r)?$/);
  const shell = named(/^ModuleProceduralFairing$/)[0];
  const canopy = val(named(/^ModuleParachute$/)[0], "persistentState");
  const lamps = named(/^Module(Light|ColorChanger|StockLight)$/);
  const port = named(/^ModuleDockingNode/).find((m) =>
    (val(m, "state") ?? "").startsWith("Docked"),
  );
  const science = mods.reduce(
    (n, m) => n + m.nodes.filter((x) => x.name === "ScienceData").length,
    0,
  );
  const running = named(/Converter$|Harvester$|Drill$/).filter((m) =>
    yes(m, "IsActivated"),
  ).length;
  return {
    res: p.nodes
      .filter((n) => n.name === "RESOURCE")
      .map((r): [string, number, number] => {
        const max = num(r, "maxAmount") ?? 0;
        return [val(r, "name") ?? "", num(r, "amount") ?? max, max];
      }),
    crew: vals(p, "crew"),
    istg: num(p, "istg") ?? -1,
    ...(open !== undefined && { open }),
    ...(engines.length && {
      engine: { fired: lit || engines.some((m) => yes(m, "staged")), lit },
    }),
    ...(loose.length && { loosed: loose.some((m) => yes(m, "isDecoupled")) }),
    ...(shell && { bare: /deployed/i.test(val(shell, "fsm") ?? "") }),
    ...(canopy && {
      chute: canopy.includes("DEPLOYED")
        ? "open"
        : canopy === "CUT"
          ? "cut"
          : canopy === "ACTIVE"
            ? "armed"
            : "packed",
    }),
    ...(lamps.length && {
      light: lamps.some((m) => yes(m, "isOn") || yes(m, "animState")),
    }),
    ...(mods.some((m) => val(m, "deployState") === "BROKEN") && {
      broken: true,
    }),
    ...(mods.some((m) => yes(m, "isDamaged")) && { flat: true }),
    ...(port && {
      docked: val(kid(port, "DOCKEDVESSEL"), "vesselName") ?? "",
    }),
    ...(science && { science }),
    ...(running && { running }),
  };
}
const kid = (n: Node, name: string) => n.nodes.find((x) => x.name === name);
const controlsOf = (v: Node): Controls => {
  const on = kid(v, "ACTIONGROUPS");
  // ("RCS = True, 1292.7": since when)
  const is = (k: string) => /^true/i.test((on && val(on, k)) ?? "");
  const stg = num(v, "stg");
  return {
    ...(stg !== undefined && { stg }),
    rcs: is("RCS"),
    sas: is("SAS"),
    target: !!kid(v, "TARGET"),
  };
};
const personOf = (k: Node): Person => ({
  trait: val(k, "trait") ?? "",
  tourist: val(k, "type") === "Tourist",
  dead: /^(Dead|Missing)$/.test(val(k, "state") ?? ""),
  log: k.nodes
    .filter((n) => /^(CAREER|FLIGHT)_LOG$/.test(n.name))
    .flatMap((n) => n.values.filter(([key]) => /^\d+$/.test(key)))
    .map(([, x]): [string, string] => {
      const [what, where] = x.split(",").map((y) => y.trim());
      return [what, where ?? ""];
    }),
  extra: num(k, "extraXP") ?? 0,
});
function factsOf(text: string): SaveFacts {
  const roster: SaveFacts["roster"] = {};
  const flags: SaveFacts["flags"] = [];
  const walkers: { name: string; at: Where }[] = [];
  const aboard: string[] = [];
  const left = { debris: 0, things: 0 };
  const ut = clockOf(text);
  const went = new Map<string, string>();
  const at = text.indexOf("\n\tROSTER");
  if (at >= 0) {
    const end = text.indexOf("\n\t}", at);
    for (const k of readCfg(text.slice(at, end < 0 ? undefined : end + 4))
      .nodes[0]?.nodes ?? []) {
      // (those who asked to be hired never were)
      if (/^(Crew|Tourist|Unowned)$/.test(val(k, "type") ?? "Crew"))
        roster[val(k, "name") ?? ""] = personOf(k);
      // Where this flight of theirs went last: the body the ship they sit in is about now.
      const log = k.nodes.find((n) => n.name === "FLIGHT_LOG");
      const now = log && val(log, "flight");
      const last = log?.values.filter(([n]) => n === now).at(-1)?.[1];
      const body = last?.split(",")[1]?.trim();
      if (body) went.set(val(k, "name") ?? "", body);
    }
  }
  const votes = new Map<number, Map<string, number>>();
  for (const t of vessels(text)) {
    const ref = Number(/^[ \t]*REF[ \t]*=[ \t]*(\d+)/m.exec(t)?.[1]);
    for (const m of t.matchAll(/^[ \t]*crew[ \t]*=[ \t]*(.+?)[ \t]*\r?$/gm)) {
      if (typeOf(t) !== "EVA") aboard.push(m[1]);
      const b = went.get(m[1]);
      if (!b || !Number.isInteger(ref)) continue;
      const v = votes.get(ref) ?? new Map<string, number>();
      votes.set(ref, v.set(b, (v.get(b) ?? 0) + 1));
    }
    const type = typeOf(t);
    if (type === "Debris" && !flies(t)) left.debris++;
    if (/^(Dropped|Deployed)/.test(type)) left.things++;
    if (type !== "Flag" && type !== "EVA") continue;
    try {
      const v = readCfg(t).nodes[0];
      const w = whereOf(v, ut);
      if (type === "EVA") {
        const who = v.nodes.flatMap((p) => vals(p, "crew"))[0];
        const name = who ?? val(v, "name") ?? "";
        if (name) walkers.push({ name, at: w });
        continue;
      }
      const ref = num(
        v.nodes.find((n) => n.name === "ORBIT"),
        "REF",
      ); // (a flag's orbit has no size: only its body counts)
      const text = v.nodes
        .filter((n) => n.name === "PART")
        .flatMap((p) => p.nodes.filter((m) => m.name === "MODULE"))
        .find((m) => val(m, "name") === "FlagSite");
      const plaque = val(text, "PlaqueText")?.trim();
      if (ref !== undefined && w.lat !== undefined && w.lon !== undefined)
        flags.push({
          name: val(v, "name") ?? "Flag",
          ref,
          lat: w.lat,
          lon: w.lon,
          ...(plaque && { text: plaque }),
        });
    } catch {
      /* the rest may be fine */
    }
  }
  const bodies: Record<number, string> = {};
  for (const [ref, v] of votes)
    bodies[ref] = [...v].sort((a, b) => b[1] - a[1])[0][0];
  return { roster, walkers, aboard, left, flags, bodies };
}

/** The ships in flight in a saved game, each as the text of a .craft (empty: it can't be read), and where it was. */
export function* flightsIn(text: string): Generator<{
  name: string;
  craft: string;
  at?: Where;
  parts?: PartFacts[];
  controls?: Controls;
  facts?: SaveFacts;
}> {
  const facts = factsOf(text);
  const ut = clockOf(text);
  for (const t of vessels(text)) {
    const type = typeOf(t);
    if (!flies(t)) continue;
    let name = type;
    let craft = "";
    let at: Where | undefined;
    let parts: PartFacts[] | undefined;
    let controls: Controls | undefined;
    try {
      const v = readCfg(t).nodes[0];
      name = val(v, "name") || type;
      craft = asCraft(v, name);
      at = whereOf(v, ut);
      controls = controlsOf(v);
      const ps = v.nodes.filter((n) => n.name === "PART");
      parts = orderOf(ps, v).map((i) => partFacts(ps[i]));
    } catch {
      /* the others may be fine */
    }
    yield { name, craft, at, parts, controls, facts };
  }
}
/** Which game a save is of: the folder it is in, or its own name if it was picked by itself. */
export const gameOf = (path: string) =>
  path.split("/").at(-2) ?? bare(path.split("/").at(-1)!);
