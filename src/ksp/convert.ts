import { fairingOf, isWork, unitKg, worksOf } from "./works.ts";
import {
  FIT,
  SMALL_FIT,
  dryShare,
  fitFor,
  grown,
  crated,
  realSolid,
  retold,
} from "./fit.ts";
import { asHolds, kindOf, madeBy, ofStage, ours, tankOf } from "./fuelSets.ts";
import { MOST_POINTS, badCurve, highest, type Curve } from "../vessel/curve.ts";
import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import {
  animationOf,
  kids,
  num,
  nums,
  readCfg,
  val,
  vals,
  type Node,
} from "./cfg.ts";
import { Glb } from "./glb.ts";
import { LOOPS, MOVES } from "../modules/moves.ts";
import {
  byWork,
  clipsOf,
  gateOf,
  isLightClip,
  keyOf,
  lastsOf,
  moveOf,
  movers,
} from "./moves.ts";
import { techOf } from "./techCheck.ts";
import { readDds, readTga, smaller, type Image } from "./image.ts";
import {
  AIR,
  airOf,
  apart,
  alternator,
  brakeOf,
  finOf,
  flameOf,
  flat,
  isWing,
  liftOf,
  mixOf,
  wattsOf,
  hung,
} from "./planes.ts";
import { isScience, scienceOf } from "./science.ts";
import { storageOf } from "./storage.ts";
import { shiftsOf, wearing, type Surface } from "./looks.ts";
import {
  changes,
  several,
  type Dressed,
  type Lie,
  type Made,
} from "./changes.ts";
import { hear, soundOf, type Bring } from "./sounds.ts";
import { pictures, type Packing } from "./pictures.ts";
import { flamesOf, unlike } from "./flames.ts";
import { jetsOf } from "./thrusters.ts";
import { modesOf, plainer } from "./dialects.ts";
import { fitted } from "./perMod/interstellar.ts";
import { rotorsOf } from "./rotors.ts";
import { finishesOf, metalOf } from "./finish.ts";
import { actuators, actuatorsOf, tiltsOf } from "./swivels.ts";
import { QUIET, converts } from "./worth.ts";
import { LEG_MODULES, legsOf } from "./legs.ts";
import { camerasOf, isCamera } from "./cameras.ts";
import { pointsOf, portsFor, settle, wheelRadius } from "./points.ts";
import { bringInside } from "./interior.ts";
import { readable, sayIn } from "./words.ts";
import { cabin, openSeat, seatsOf } from "./cabin.ts";
import { slug, switchesOf, type Switch } from "./switches.ts";
import { bent, held, moved3 } from "./skin.ts";
import { isShell, lampsOf, sample } from "./lights.ts";
import { readMu, touched, type Mu, type MuClip, type MuObject } from "./mu.ts";
import { asCharge, WATTS, WH } from "./energy.ts";

/**
 * Turns one KSP part into one of ours: a part file and a .glb. It reads data only, never a mod's code, and runs in
 * the browser as well as in Node. Variants: the part's usual one. What it can't carry over goes in `notes`.
 */
export interface Source extends Packing {
  /** How much bigger than in KSP to make it, if not as usual (fit.ts). */ fit?: number;
  /** What is left of its dry mass, if not by what this version is (fit.ts). */ dry?: number;
  /** A file of GameData by its path, whatever its case; undefined if it isn't there. */ read(
    path: string,
  ): Uint8Array | undefined | Promise<Uint8Array | undefined>;
  /** Opens a .png, where something can (a browser). */ picture?(
    b: Uint8Array,
  ): Promise<Image>;
  /** Packs its shapes, where something can. */
  /** Brings a sound over. */ bring?: Bring;
  squeeze?: ConstructorParameters<typeof Glb>[0];
  /** What a unit of the pack's own resources weighs, kg. */ densities?: Map<
    string,
    number
  >;
  /** What cabins are like inside, and what is put about in them, by name in small letters. */
  rooms?: ReadonlyMap<string, Node>;
  props?: ReadonlyMap<string, Node>;
  /** The numbers and colors RasterPropMonitor's instruments share. */
  rpm?: readonly Node[];
  /** What B9PartSwitch's kinds of tank hold, by name. */
  tankTypes?: ReadonlyMap<string, Node>;
  /** Textures Unlimited's finishes, by the model they are for. */
  finishes?: ReadonlyMap<string, Node[]>;
  /** Flames that several engines share, by name (ksp/flames.ts). */
  flames?: ReadonlyMap<string, Node>;
}
export interface Converted {
  id: string;
  part: Record<string, any>;
  model: Uint8Array;
  notes: string[];
  /** KSP modules of it that do nothing here. */ lost: string[];
  /** Our mods its part needs. */ needs: string[];
  /** Where what we made doesn't match its research step (techCheck.ts). */ checks?: string[];
  /** The least and the most of it along each axis. */ span: [Vector3, Vector3];
  /** How a piece of it stands. */ where: (name: string) => Matrix4 | undefined;
  /** Its inside's own .glb. */ inside?: Uint8Array;
}

/** What engines burn, kg a unit: all of it is one kind here. */
const KG: Record<string, number> = Object.fromEntries(
  [
    "LiquidFuel",
    "Oxidizer",
    "SolidFuel",
    "XenonGas",
    "ArgonGas",
    "Lithium",
    "LqdHydrogen",
    "LqdMethane",
    "LqdOxygen",
  ].map((n) => [n, unitKg(n)]),
);
const OXI = /^(Oxidizer|LqdOxygen)$/;
const MONO = 4;
/** KSP's antennas give a strength, and reach √(theirs × the other end's): with its biggest ground stations, and ten times that, as our planets are farther apart. */
const reach = (power: number) => 10 * Math.sqrt(power * 250e9);
const FRAMES = 40;
const round = (v: number, d = 4) => {
  const r = Number(v.toFixed(d));
  return r === 0 ? 0 : r;
};
const bare = (p: string) =>
  p
    .split("/")
    .pop()!
    .replace(/\.[^.]+$/, "");

interface Obj {
  o: MuObject;
  mu: Mu;
  dir: string;
  /** The prop of a cabin it is of. */ prop?: string;
  /** Textures the part file puts in place of the model's own: by name, the path of the other. */ swaps: Map<
    string,
    string
  >;
  pos: Vector3;
  rot: Quaternion;
  scale: Vector3;
  world: Matrix4;
  kids: Obj[];
  path: string;
  /** Not in this version, or in a piece that isn't. */ hidden: boolean;
  /** In no version. */ never: boolean;
  frames?: { pos: Vector3; rot: Quaternion; scale: Vector3 }[];
  /** The clip of the part that moves it (its frames are that clip's); "deploy" when not said. */
  clip?: string;
}

/** Older part files name no MODEL, only a mesh: it is the .mu beside them, whatever that is called. beside: the files in its folder; dir: the folder, ending in /. */
export function withMesh(
  part: Node,
  dir: string,
  beside: string[],
  any = false,
): Node {
  if (kids(part, "MODEL").length || (!any && !val(part, "mesh"))) return part;
  const mus = beside.filter((f) => /\.mu$/i.test(f));
  const want = bare(val(part, "mesh") ?? "model.mu").toLowerCase();
  const mu = mus.find((f) => bare(f).toLowerCase() === want) ?? mus.sort()[0];
  return mu
    ? {
        ...part,
        nodes: [
          ...part.nodes,
          {
            name: "MODEL",
            values: [["model", `${dir}${bare(mu)}`]],
            nodes: [],
          },
        ],
      }
    : part;
}

/** cfg: a part file, or the PART out of one. With its inside, if it seats anybody and the pack has one. */
export async function convertPart(
  cfg: string | Node,
  src: Source,
  words = new Map<string, string>(),
): Promise<Converted> {
  const said = typeof cfg === "string" ? kids(readCfg(cfg), "PART")[0] : cfg;
  const node = said && plainer(asCharge(said), src);
  const it = await convertOne(node, src, words);
  it.checks = techOf(node, it.part, it.part.name ?? it.id);
  const e = it.part.engine;
  if (e) await hear([e, ...(e.modes ?? [])], src.bring);
  if (it.part.crew) {
    // (its inside at the same size as its outside)
    const same = { ...src, fit: it.part.origin.fit ?? src.fit };
    await bringInside(it, node, same, (n) => convertOne(n, same, words));
  }
  return it;
}

async function convertOne(
  part: Node | undefined,
  src: Source,
  words: Map<string, string>,
): Promise<Converted> {
  if (!part) throw new Error("there is no PART in it");
  const say = sayIn(words);
  const switches = switchesOf(part, say);
  const models = new Map<string, Promise<Mu | undefined>>();
  const open = async (path: string) => {
    const f = await src.read(`${path}.mu`);
    if (!f) return undefined;
    try {
      return readMu(f);
    } catch (e) {
      throw new Error(`${path}.mu: ${(e as Error).message}`, { cause: e });
    }
  };
  const model = (path: string) => {
    const m = models.get(path) ?? open(path);
    models.set(path, m);
    return m;
  };
  const usual = switches.map((x) => x.first);
  let it = await make(part, src, model, words, switches, usual);
  // A part that stacks and is as wide as one of KSP's sizes is made again, as big as ours of that size (fit.ts).
  if (src.fit === undefined && (it.part.top || it.part.bottom)) {
    const fit = fitFor((2 * Math.max(it.part.rTop, it.part.rBot)) / FIT);
    if (fit !== FIT) {
      src = { ...src, fit };
      it = await make(part, src, model, words, switches, usual);
    }
  }
  const versions: Record<string, any> = {};
  const { part: base, notes } = it;
  src = { ...src, dry: dryShare(base) }; // (all its versions alike: an emptied tank is no heavier)
  // Each option by itself: the whole part is worked out again with it, and what comes out different is what it changes.
  const keep = new Set<string>();
  const dressed: Dressed[] = [];
  const note = (t: string) => {
    if (!notes.includes(t)) notes.push(t);
  };
  for (const [k, x] of switches.entries()) {
    const mine = x.options[x.first];
    const pieces = (o: { show: string[] }) =>
      [...new Set(o.show)].filter((n) => it.pieces.has(n)).sort();
    const seen = new Set([JSON.stringify([pieces(mine), {}, {}, mine.skins])]);
    const options: Record<string, any> = {};
    const put = (o: typeof mine, more: object) => {
      const show = pieces(o);
      options[o.id] = {
        name: o.name,
        ...(show.length ? { show } : {}),
        ...more,
      };
    };
    put(mine, {});
    let looks = 0;
    for (const [i, o] of x.options.entries()) {
      if (i === x.first) continue;
      let other: Made;
      try {
        other = await make(
          part,
          src,
          model,
          words,
          switches,
          usual.map((u, n) => (n === k ? i : u)),
        );
      } catch (e) {
        note(`${x.name} "${o.name}" is left out: ${(e as Error).message}`);
        continue;
      }
      const { set, add, why } = changes(it, other);
      if (why) {
        note(`${x.name} "${o.name}" is left out: ${why}`);
        continue;
      }
      const key = JSON.stringify([pieces(o), set, add, o.skins]);
      if (seen.has(key)) {
        looks++;
        continue;
      }
      seen.add(key);
      if (o.skins.length || mine.skins.length)
        dressed.push({
          name: `${x.id}=${o.id}`,
          skins: switches.flatMap(
            (w, n) => w.options[n === k ? i : usual[n]].skins,
          ),
          put: (looks) => {
            const at = options[o.id];
            at.set = { ...at.set, looks };
          },
        });
      put(o, {
        ...(Object.keys(set).length ? { set } : {}),
        ...(Object.keys(add).length ? { add } : {}),
      });
    }
    if (looks) {
      note(
        `${x.name}: ${looks} of its options only change${looks === 1 ? "s" : ""} something there isn't here, and ${looks === 1 ? "is" : "are"} left out`,
      );
    }
    if (Object.keys(options).length < 2) continue;
    if (Object.keys(versions).length === 8) {
      note(`${x.name}: it has too many choices, so this one is left out`);
      continue;
    }
    versions[x.id] = { name: x.name, options };
    for (const o of Object.values(options))
      for (const n of o.show ?? []) keep.add(n);
  }
  const dropped = asHolds(versions, base.fuel); // a switch of what the tank holds is our Holds
  if (dropped)
    note(
      `${dropped} of the kinds its tank can hold are left out: another way to hold one that is there already`,
    );
  if (Object.keys(versions).length) base.versions = versions;
  const drawn = await it.draw(keep, dressed);
  // An option whose other colors weren't found may have nothing left that it changes.
  for (const [c, x] of Object.entries(versions)) {
    const [[, usually], ...others] = Object.entries<any>(x.options);
    for (const [o, y] of others)
      if (
        !y.set &&
        !y.add &&
        JSON.stringify(y.show) === JSON.stringify(usually.show)
      )
        delete x.options[o];
    if (Object.keys(x.options).length < 2) delete versions[c];
  }
  if (!Object.keys(versions).length) delete base.versions;
  return {
    id: it.id,
    part: base,
    model: drawn,
    span: it.span,
    where: it.where,
    notes,
    lost: it.lost,
    needs: it.needs,
  };
}

/** One version of a part: picks has the option taken of each choice. */
async function make(
  part: Node,
  src: Source,
  model: (path: string) => Promise<Mu | undefined>,
  words: Map<string, string>,
  switches: Switch[],
  picks: number[],
): Promise<Made> {
  const notes: string[] = [];
  const lost: string[] = [];
  const note = (s: string) => {
    if (!notes.includes(s)) notes.push(s);
  };
  const say = sayIn(words);
  const name = val(part, "name") ?? "part";
  const id = name.replace(/[^\w-]+/g, "-").toLowerCase();

  // ---- The version: which pieces it has, and what it changes
  const hide = new Set<string>();
  const show = new Set<string>();
  const never = new Set<string>();
  let modules = kids(part, "MODULE");
  const named = (n: string) => modules.filter((m) => val(m, "name") === n);
  let extraMass = 0;
  const tanks: [string, number, number?][] = [];
  const moved: [string, number[]][] = [];
  const changed = new Map<Node, Node[]>();
  for (const [k, x] of switches.entries()) {
    const { node: pick, show: its } = x.options[picks[k]];
    for (const o of x.options) for (const t of o.show) hide.add(t);
    for (const t of its) show.add(t);
    if (val(x.of, "name") === "ModulePartVariants") {
      for (const v of kids(x.of, "VARIANT")) {
        for (const [t] of kids(v, "GAMEOBJECTS")[0]?.values ?? [])
          if (!its.includes(t)) hide.add(t);
      }
      extraMass += num(pick, "mass", 0);
      for (const [t, v] of kids(pick, "NODES")[0]?.values ?? []) {
        const m = /^node_stack_(\w+)$/.exec(t);
        if (m) moved.push([m[1], nums(v)]);
      }
      continue;
    }
    extraMass += num(pick, "addedMass", 0);
    const volume = num(x.of, "baseVolume", 0) + num(pick, "volumeAdded", 0);
    for (const t of kids(pick, "RESOURCE"))
      tanks.push([val(t, "name") ?? "", volume * num(t, "unitsPerVolume", 0)]);
    if (val(pick, "tankType") && volume) {
      note(
        `What its tank holds ("${val(pick, "tankType")}") is set in another mod: left empty`,
      );
    }
    for (const n of kids(pick, "NODE")) {
      if (val(n, "position"))
        moved.push([val(n, "name") ?? "", nums(val(n, "position"))]);
    }
    for (const m of kids(pick, "MODULE")) {
      const which = val(kids(m, "IDENTIFIER")[0], "name");
      for (const t of modules) {
        if (val(t, "name") === which)
          changed.set(t, [...(changed.get(t) ?? []), ...kids(m, "DATA")]);
      }
    }
  }
  const skins = switches.flatMap((x, k) => x.options[picks[k]].skins);
  const shifts = switches.flatMap((x, k) => [
    ...shiftsOf(x.options[picks[k]].node),
  ]);
  for (const s of show) hide.delete(s);
  for (const b of named("ModuleB9DisableTransform"))
    for (const t of vals(b, "transform")) never.add(t);
  for (const c of named("ModuleParachute")) {
    for (const k of ["canopyName"]) {
      const n = val(c, k);
      if (n) never.add(n);
    }
  } // our own cloth is drawn
  for (const f of named("FlagDecal")) {
    const q = val(f, "textureQuadName");
    if (q) never.add(q);
  }
  for (const j of named("ModuleJettison")) {
    for (const n of (val(j, "jettisonName") ?? "").split(",")) {
      if (n.trim()) {
        never.add(n.trim());
        note("Its engine shroud is left out");
      }
    }
  }
  for (const w of named("ModuleWheelDamage")) {
    for (const t of (val(w, "damagedTransformName") ?? "").split(","))
      if (t.trim()) never.add(t.trim()); // what it looks like broken
  }
  for (const w of named("ModuleKerbetrotterMeshSwitch")) {
    for (const t of (val(w, "transforms") ?? "").split(",").slice(1))
      never.add(t.trim());
  }
  const claw = named("ModuleGrappleNode")[0];
  // Wheels and KSP's newer legs are one system; older legs only have an animation on the landing gear key.
  const wheel = named("ModuleWheelBase")[0];
  /** A wheel that hangs from a belly, not beside a hull. */
  let hangs = false;
  const rolls = !!wheel && !/LEG/i.test(val(wheel, "wheelType") ?? "");
  const folding = named("ModuleWheelDeployment")[0];
  const isLeg = wheel
    ? !rolls
    : /^Ground$/i.test(val(part, "category") ?? "") &&
      named("ModuleAnimateGeneric").some((m) =>
        /Gear/i.test(val(m, "defaultActionGroup") ?? ""),
      ) &&
      /\bleg|_leg|landing/i.test(
        `${name} ${say(val(part, "title")) ?? ""} ${say(val(part, "tags")) ?? ""}`,
      );
  if (named("ModuleWheelBase").length > 1)
    note("Only the first of its wheels turns and steers");
  /** A module's setting, as the chosen variant has it. */
  const set = (m: Node, key: string) =>
    [...(changed.get(m) ?? [])]
      .reverse()
      .map((d) => val(d, key))
      .find((v) => v !== undefined) ?? val(m, key);
  const setNum = (m: Node, key: string, otherwise: number) => {
    const v = nums(set(m, key))[0];
    return Number.isFinite(v) ? v : otherwise;
  };

  // ---- The model, in KSP's axes turned to ours: x is mirrored, which makes left-handed right-handed
  const fit = src.fit ?? FIT;
  const rescale = num(part, "rescaleFactor", 1.25) * fit;
  const nodeScale = rescale * num(part, "scale", 1);
  const flip = (p: number[]) => new Vector3(-p[0], p[1], p[2]);
  const flipQ = (q: number[]) =>
    new Quaternion(q[0], -q[1], -q[2], q[3]).normalize();
  // Unity turns by z, then x, then y.
  const euler = (e: number[]) => {
    const r = Math.PI / 180;
    const q = new Quaternion().setFromEuler(
      new Euler(e[0] * r, e[1] * r, e[2] * r, "YXZ"),
    );
    return [q.x, q.y, q.z, q.w];
  };
  const tops: Obj[] = [];
  for (const m of kids(part, "MODEL")) {
    const path = val(m, "model") ?? "";
    const mu = await model(path);
    if (!mu) {
      note(
        `${path} isn't in the mod (${path.startsWith("Squad/") ? "it is KSP's own" : "it may be from another one"}): left out`,
      );
      continue;
    }
    const swaps = new Map(
      vals(m, "texture")
        .map((t) => t.split(",").map((x) => x.trim()))
        .filter((t) => t.length > 1)
        .map(([from, to]) => [
          bare(from).toLowerCase(),
          to.replace(/\\/g, "/"),
        ]),
    );
    const build = (
      o: MuObject,
      at: string,
      hidden: boolean,
      never1: boolean,
    ): Obj => {
      const out =
        never1 ||
        /^Icon_Only$/i.test(o.tag ?? "") ||
        (at !== "" && never.has(o.name));
      const gone = hidden || out || (at !== "" && hide.has(o.name)); // never the whole model, which may share a piece's name
      return {
        o,
        mu,
        swaps,
        dir: path.replace(/[^/]*$/, ""),
        pos: flip(o.pos),
        rot: flipQ(o.rot),
        scale: new Vector3(...o.scale),
        world: new Matrix4(),
        path: at,
        hidden: gone,
        never: out,
        kids: o.children.map((c) =>
          build(c, at ? `${at}/${c.name}` : c.name, gone, out),
        ),
      };
    };
    const top = build(mu.root, "", false, false);
    const vec = (k: string, d: number[]) => {
      const v = nums(val(m, k));
      return v.length === 3 ? v : d;
    };
    // Where the part file puts it, in place of where the model itself says.
    top.prop = val(m, "prop");
    top.pos = flip(vec("position", [0, 0, 0]));
    const lie = nums(val(m, "rotation")); // a prop's is a quaternion
    top.rot = flipQ(lie.length === 4 ? lie : euler(vec("rotation", [0, 0, 0])));
    top.scale = new Vector3(...vec("scale", [1, 1, 1]));
    top.pos.multiplyScalar(rescale);
    top.scale.multiplyScalar(rescale);
    tops.push(top);
  }
  if (!tops.length) {
    throw new Error(
      kids(part, "MODEL").length
        ? "none of its models could be found"
        : "it has no MODEL (an older kind of part file)",
    );
  }
  const every = (f: (o: Obj) => void) => {
    const go = (o: Obj) => {
      f(o);
      o.kids.forEach(go);
    };
    tops.forEach(go);
  };

  // ---- Its animation: opening. The part stands as the clip starts
  let seconds = 0;
  let opener: Node | undefined;
  /** The modules whose animation is kept: the first one (the part's "deploy") and up to MOVES more ("move1" ...). */
  const played = new Set<Node>();
  const extras: { m: Node; clip: string; seconds: number }[] = [];
  const loops: typeof extras = [];
  const bell = (m: Node) => val(m, "name") === "ModuleDeployableEngine";
  const unfolds =
    folding ??
    (isLeg
      ? named("ModuleAnimateGeneric").find((m) =>
          /Gear/i.test(val(m, "defaultActionGroup") ?? ""),
        )
      : undefined); // before any other it has
  const ranked = modules.filter((x) => x !== unfolds).sort(byWork);
  /** The clip `name` from the animation `want` of module m: how long it runs, s. undefined: the model has no such animation (or there is no room for it). */
  const play = (
    m: Node,
    want: string,
    name: string,
    back: boolean,
    full: boolean,
  ) => {
    const found = movers(every, want);
    if (!found.length) return undefined;
    if (full) {
      note(`Its animation "${want}" is left out: there are only so many here`);
      return undefined;
    }
    const done = found.map(([holder, clip]) =>
      animate(holder, clip, name, back),
    );
    if (done.some((x) => x.shared))
      note(
        `Its animation "${want}" moves a piece that another one moves: that piece follows the first`,
      );
    played.add(m);
    return Math.max(0, ...done.map((x) => x.end));
  };
  for (const m of unfolds ? [unfolds, ...ranked] : ranked) {
    const want = m === folding ? val(m, "animationStateName") : animationOf(m);
    if (!want || /^FXModule|Heat|Throttle|Light/.test(val(m, "name") ?? ""))
      continue;
    const clip = opener ? `move${extras.length + 1}` : "deploy";
    const back = m === folding && num(m, "deployedPosition", 1) < 0.5;
    const end = play(m, want, clip, back, extras.length >= MOVES);
    if (end === undefined) continue;
    if (opener) extras.push({ m, clip, seconds: end });
    else {
      opener = m;
      seconds = end;
    }
  }
  // What turns while it runs (a radar, a fan): its own switch, round and round
  for (const m of modules) {
    const run = val(m, "activeAnimationName");
    if (!run) continue;
    const clip = `loop${loops.length + 1}`;
    const end = play(m, run, clip, false, loops.length >= LOOPS);
    if (end === undefined) note(`Its running animation "${run}" is left out`);
    else loops.push({ m, clip, seconds: end });
  }
  // A wheel hangs this much lower than it is drawn in the file, which is pressed in all the way.
  const springs = named("ModuleWheelSuspension")[0];
  const slack = springs ? num(springs, "suspensionDistance", 0.2) * rescale : 0;
  const sink = rolls ? round(Math.max(0.05, Math.min(1, slack))) : 0;
  aimAtEachOther();
  /** back: the clip folds it up, so it is run from its end. */
  function animate(
    holder: Obj,
    clip: MuClip,
    name: string,
    back = false,
  ): { end: number; shared: boolean } {
    let end = 0;
    for (const c of clip.curves)
      for (const k of c.keys) end = Math.max(end, k.t);
    let shared = false;
    const byPath = new Map<string, MuClip["curves"]>();
    for (const c of clip.curves)
      if (c.type === 0) byPath.set(c.path, [...(byPath.get(c.path) ?? []), c]);
    for (const [path, curves] of byPath) {
      const full = [holder.path, path].filter(Boolean).join("/");
      let o: Obj | undefined;
      const find = (x: Obj) => {
        if (x.path === full) o ??= x;
        x.kids.forEach(find);
      };
      find(holder);
      if (!o) continue;
      if (o.frames && (o.clip ?? "deploy") !== name) {
        shared = true;
        continue;
      }
      const it = o.o;
      o.clip = name;
      o.frames = Array.from({ length: FRAMES + 1 }, (_, i) => {
        const t = (end * (back ? FRAMES - i : i)) / FRAMES;
        const p = [...it.pos];
        const q = [...it.rot];
        const s = [...it.scale];
        const e: number[] = [];
        for (const c of curves) {
          const [, prop, axis] =
            /^(?:m_)?(?:L|l)ocal(\w+)\.(\w)$/.exec(c.prop) ?? [];
          const k = "xyzw".indexOf(axis);
          if (k < 0) continue;
          const v = sample(c.keys, t);
          if (prop === "Position") p[k] = v;
          else if (prop === "Scale") s[k] = v;
          else if (prop === "Rotation") q[k] = v;
          else if (prop.startsWith("EulerAngles")) e[k] = v;
        }
        return {
          pos: flip(p),
          rot: flipQ(e.length ? euler([e[0] ?? 0, e[1] ?? 0, e[2] ?? 0]) : q),
          scale: new Vector3(...s),
        };
      });
      ({ pos: o.pos, rot: o.rot, scale: o.scale } = o.frames[0]);
    }
    return { end, shared };
  }

  /** KSP turns the two halves of a piston at each other as a leg moves: that becomes part of the animation. A wheel's are aimed as it stands, a little pressed in (contact.ts, SAG). */
  function aimAtEachOther() {
    const up = new Map<Obj, Obj>();
    const all = new Map<string, Obj>();
    every((o) => {
      for (const k of o.kids) up.set(k, o);
      if (!o.hidden && !all.has(o.o.name)) all.set(o.o.name, o);
    });
    const pairs = named("FXModuleLookAtConstraint")
      .flatMap((m) => kids(m, "CONSTRAINLOOKFX"))
      .flatMap((c) =>
        (val(c, "rotatorsName") ?? "")
          .split(",")
          .map(
            (r) =>
              [all.get(r.trim()), all.get(val(c, "targetName") ?? "")] as const,
          ),
      )
      .filter((x): x is readonly [Obj, Obj] => !!x[0] && !!x[1]);
    if (!pairs.length) return;
    const rises =
      rolls && springs
        ? all.get(val(springs, "suspensionTransformName") ?? "")
        : undefined;
    const hang = new Matrix4().makeTranslation(
      0,
      -Math.max(0, sink - 0.075),
      0,
    );
    const pose = (o: Obj, i: number) => o.frames?.[i] ?? o;
    const at = (o: Obj | undefined, i: number): Matrix4 => {
      if (!o) return new Matrix4();
      const p = pose(o, i);
      const m = new Matrix4()
        .compose(p.pos, p.rot, p.scale)
        .premultiply(at(up.get(o), i));
      return o === rises ? m.premultiply(hang) : m;
    };
    const toward = (r: Obj, t: Obj, i: number) =>
      new Vector3()
        .setFromMatrixPosition(at(t, i))
        .applyMatrix4(at(up.get(r), i).invert())
        .sub(pose(r, i).pos);
    if (seconds) {
      for (const [r] of pairs) {
        r.frames ??= Array.from({ length: FRAMES + 1 }, () => ({
          pos: r.pos.clone(),
          rot: r.rot.clone(),
          scale: r.scale.clone(),
        }));
      }
    }
    const steps = seconds ? FRAMES + 1 : 1;
    for (let i = 0; i < steps; i++) {
      for (let k = 0; k < 2; k++) {
        for (const [r, t] of pairs) {
          const d = toward(r, t, i);
          const p = pose(r, i);
          if (d.length() > 1e-5) {
            p.rot
              .premultiply(
                new Quaternion().setFromUnitVectors(
                  new Vector3(0, 0, 1).applyQuaternion(p.rot).normalize(),
                  d.normalize(),
                ),
              )
              .normalize();
          }
        }
      }
    }
    every((o) => {
      if (o.frames) ({ pos: o.pos, rot: o.rot, scale: o.scale } = o.frames[0]);
    });
  }

  // What the chosen options move, turn or resize.
  const lies = new Map<string, Lie>();
  const asDrawn = new Map<string, Lie>();
  const lieOf = (o: Obj): Lie => ({
    at: o.pos.toArray().map((x) => round(x)),
    turn: o.rot.toArray().map((x) => round(x, 6)),
    size: o.scale.toArray().map((x) => round(x)),
  });
  for (const [n, s] of shifts) {
    if (several(every, n, lieOf)) {
      note(`Several pieces are called "${n}": they stay as they are`);
      continue;
    }
    every((o) => {
      if (o.o.name !== n || o.path === "") return;
      if (o.frames)
        return note(`"${n}" moves as it opens, so it keeps its size and place`);
      if (!asDrawn.has(n)) asDrawn.set(n, lieOf(o));
      o.pos.add(flip(s.at));
      o.rot.multiply(flipQ(euler(s.turn)));
      o.scale.multiply(new Vector3(...s.size));
      lies.set(n, lieOf(o));
    });
  }

  const place = (o: Obj, parent: Matrix4) => {
    o.world.compose(o.pos, o.rot, o.scale).premultiply(parent);
    for (const k of o.kids) place(k, o.world);
  };
  for (const t of tops) place(t, new Matrix4());
  // A bending piece is where its bones are, not where it is itself. Each of its triangles goes with the bone that holds it most, so it moves as they do, with a seam where it would have bent.
  for (const t of tops) {
    const all: Obj[] = [];
    const names = new Map<string, Obj>();
    {
      const go = (o: Obj) => {
        all.push(o);
        if (!names.has(o.o.name)) names.set(o.o.name, o);
        o.kids.forEach(go);
      };
      go(t);
    }
    for (const o of all) {
      if (!o.o.skinned || !o.o.mesh) continue;
      const bones = (o.o.bones ?? []).map((n) => names.get(n));
      const mesh = bent(
        o.o.mesh,
        o.world,
        bones.map((b) => b?.world),
      );
      const { mesh: _, ...bare } = o.o;
      const of = held(
        mesh,
        (b) => !!bones[b] && Math.abs(bones[b].world.determinant()) > 1e-12,
      );
      o.o = of.has(-1) ? { ...o.o, mesh: of.get(-1) } : bare;
      for (const [b, m] of of) {
        if (b >= 0) {
          const on = bones[b]!;
          const to = on.world.clone().invert().multiply(o.world);
          on.kids.push({
            ...o,
            o: { ...bare, mesh: moved3(m, to), children: [] },
            pos: new Vector3(),
            rot: new Quaternion(),
            scale: new Vector3(1, 1, 1),
            world: on.world.clone(),
            kids: [],
            path: `${on.path}/${o.o.name}`,
            frames: undefined,
          });
        }
      }
    }
  }
  /** Where each piece is as the part stands open, before it is all turned. */
  const open = new Map<Obj, Matrix4>();
  {
    const go = (o: Obj, parent: Matrix4) => {
      const f = o.frames?.[FRAMES] ?? o;
      const m = new Matrix4()
        .compose(f.pos, f.rot, f.scale)
        .premultiply(parent);
      open.set(o, m);
      o.kids.forEach((k) => go(k, m));
    };
    for (const t of tops) go(t, new Matrix4());
  }
  const find = (name: string | undefined) => {
    let o: Obj | undefined;
    if (name) {
      every((x) => {
        if (!o && !x.hidden && x.o.name === name) o = x;
      });
    }
    return o;
  };
  const shown: Obj[] = [];
  const drawable = new Set<Obj>(); // what can be drawn, in any version
  const halos: Obj[] = []; // soft glow shells and cards (additive)
  every((o) => {
    if (!o.o.mesh || !o.o.materials?.length || o.never) return;
    const shader = o.mu.materials[o.o.materials[0]]?.shader ?? "";
    // Glow shells are drawn only if something moves their color (below), and have no say in the part's size.
    if (isShell(shader)) return void halos.push(o);
    if (/DepthMask/i.test(shader)) return;
    if (o.o.skinned) note("A bending piece moves in stiff pieces");
    drawable.add(o);
    if (!o.hidden) shown.push(o);
  });
  if (!shown.length) throw new Error("its model shows nothing");

  // ---- Where it attaches
  // Each point: where, which way it looks out, and (from KSP's size class: 0.625, 1.25, 2.5, 3.75 and 5 m across) how wide, as the model has it (the part's turn is still to come).
  const rules = nums(val(part, "attachRules"));
  const nodes = new Map<string, Vector3>();
  const looks = new Map<string, { dir: Vector3; size?: number }>();
  const CLASS = [0.3125, 0.625, 1.25, 1.875, 2.5].map((x) => x * fit);
  const look = (v: number[]) =>
    v.length >= 6 && Math.hypot(v[3], v[4], v[5]) > 1e-6
      ? {
          dir: flip(v.slice(3)).normalize(),
          ...(v.length > 6 && CLASS[v[6]] ? { size: CLASS[v[6]] } : {}),
        }
      : undefined;
  const point = (k: string, v: number[]) => {
    nodes.set(k, flip(v).multiplyScalar(nodeScale));
    const l = look(v);
    if (l) looks.set(k, l);
    else looks.delete(k);
  };
  for (const [k, v] of part.values) {
    const m = /^node_stack_(\w+)$/.exec(k);
    if (m) point(m[1], nums(v));
  }
  // One given by a piece of the model looks along that piece's own Z.
  // Of a mount with sets of points to pick from, only the picked set's are there.
  const sets = switches.flatMap((x, k) =>
    x.options.flatMap((o, i) =>
      o.mounts ? [{ at: o.mounts, on: i === picks[k] }] : [],
    ),
  );
  const unpicked = (k: string) =>
    sets.some((x) => !x.on && k.startsWith(x.at)) &&
    !sets.some((x) => x.on && k.startsWith(x.at));
  for (const n of kids(part, "NODE")) {
    if (unpicked(val(n, "name") ?? "")) continue;
    every((o) => {
      if (o.o.name === val(n, "transform") && !o.hidden) {
        const k = val(n, "name") ?? "";
        nodes.set(k, new Vector3().setFromMatrixPosition(o.world));
        looks.set(k, {
          dir: new Vector3(0, 0, 1).transformDirection(o.world),
          size: CLASS[Number(val(n, "size"))],
        });
      }
    });
  }
  for (const [k, v] of moved) {
    if (nodes.has(k) && v.length >= 3) {
      const was = looks.get(k);
      point(k, v);
      if (!looks.has(k) && was) looks.set(k, was);
    }
  }
  const face = val(named("ModuleDockingNode")[0], "referenceAttachNode");
  const renamed = settle(nodes, looks, switches, picks, face);
  let side = rules[1] === 1;
  let attach = nums(val(part, "node_attach"));
  let lone = false;
  if (!side && !nodes.has("top") && !nodes.has("bottom")) {
    // its one point looks sideways: that is the side of something here
    const at = part.values
      .filter(([k]) => /^node_stack(_|$)/.test(k))
      .map(([, v]) => nums(v));
    if (
      at.length === 1 &&
      Math.abs(at[0][4]) < 0.5 &&
      Math.hypot(at[0][3], at[0][5]) > 0.5
    ) {
      side = true;
      lone = true;
      attach = at[0];
    }
  }
  // Its only point looks straight up or down, whatever its name (nose intakes): that is its top or bottom.
  if (!side && nodes.size === 1 && !nodes.has("top") && !nodes.has("bottom")) {
    const [[k, v]] = nodes;
    const l = looks.get(k);
    if (l && Math.abs(l.dir.y) > 0.99 && Math.hypot(v.x, v.z) < 0.01) {
      const to = l.dir.y > 0 ? "top" : "bottom";
      nodes.delete(k);
      looks.delete(k);
      renamed.set(k, to);
      nodes.set(to, v);
      looks.set(to, l);
    }
  }
  let top = rules[0] === 1 ? nodes.get("top") : undefined;
  let bottom = rules[0] === 1 ? nodes.get("bottom") : undefined;

  // A frame with points of its own only: parts here stack on it.
  const frame = !side && !top && !bottom;

  // Turn it all: +Y stays up, and a part for the side of another has its back to -X.
  const turn = new Matrix4();
  const points = () =>
    shown.flatMap((o) => {
      const m = turn.clone().multiply(o.world);
      const v = o.o.mesh!.verts;
      const out: Vector3[] = [];
      for (let i = 0; i < v.length; i += 3)
        out.push(new Vector3(-v[i], v[i + 1], v[i + 2]).applyMatrix4(m));
      return out;
    });
  const span = (p: Vector3[], k: "x" | "y" | "z") =>
    p.reduce(
      ([a, b], v) => [Math.min(a, v[k]), Math.max(b, v[k])],
      [Infinity, -Infinity],
    );
  let pts = points();
  let srfY: number | undefined;
  let srfR: number | undefined;
  const through = !!top && !!bottom;
  const { seats: crew, unfolds: packed } = seatsOf(part, opener);
  const flaps = named("ModuleControlSurface");
  const airfoils = [...named("ModuleLiftingSurface"), ...flaps];
  // Propellers turn their blades further than any flap.
  const blades = flaps.some((m) => num(m, "ctrlSurfaceRange", 15) >= 60);
  const wing =
    isWing(
      airfoils,
      side && !nodes.size,
      through || crew > 0 || !!named("ModuleAblator")[0],
    ) && !blades;
  const hingeOf = (m: Node) => find(val(m, "transformName") ?? "obj_ctrlSrf");
  const command = named("ModuleCommand")[0];
  const shield = named("ModuleAblator").length > 0 && !command;
  if (shield && top && bottom && top.y - bottom.y < 0.05)
    bottom = new Vector3(top.x, span(pts, "y")[0], top.z); // drawn hanging below one point: what is under it goes there all the same
  // A capsule's hatch faces the front here, -Z.
  let hatch: Vector3 | undefined;
  every((o) => {
    if (!hatch && !o.hidden && /^airlock$/i.test(o.o.tag ?? ""))
      hatch = new Vector3().setFromMatrixPosition(o.world);
  });
  if (side && attach.length >= 6 && !through) {
    const at = flip(attach).multiplyScalar(nodeScale);
    const axis = flip(attach.slice(3)).normalize();
    // The direction given is into what it hangs on. Some mods have it the other way: then the whole part would be in there.
    axis.negate();
    if (
      pts.filter((q) => q.clone().sub(at).dot(axis) > 0.005).length <
      pts.length * 0.1
    )
      axis.negate();
    top = bottom = undefined; // they are points of its own then: it stands on its side
    turn.makeRotationFromQuaternion(
      new Quaternion().setFromUnitVectors(axis, new Vector3(1, 0, 0)),
    );
    const stands = wheel && find(val(wheel, "wheelColliderTransformName"));
    if (stands) {
      // a wheel or leg stands the way its collider does
      const u = new Vector3(0, 1, 0).transformDirection(
        turn.clone().multiply(open.get(stands)!),
      );
      if (Math.hypot(u.y, u.z) > 0.3)
        turn.premultiply(new Matrix4().makeRotationX(-Math.atan2(u.z, u.y)));
      else if (rolls && u.x < -0.7) {
        // it hangs from a belly: out from the face is down, and it rolls along Z all the same
        hangs = true;
        const f = new Vector3(0, 0, 1).transformDirection(
          turn.clone().multiply(open.get(stands)!),
        );
        turn.premultiply(
          new Matrix4().makeRotationX(Math.PI / 2 - Math.atan2(f.z, f.y)),
        );
      } else {
        note("It stands the wrong way up");
        if (rolls) lost.push(val(wheel, "was") ?? "ModuleWheelBase"); // it can't drive so
      }
    }
    const way = (o: Obj | undefined, v: Vector3) =>
      o && v.transformDirection(turn.clone().multiply(o.world));
    const mouth = find(
      val(named("ModuleResourceIntake")[0], "intakeTransformName"),
    );
    const ahead = way(mouth, new Vector3(0, 0, 1));
    if (wing) {
      turn.premultiply(flat(airfoils[0], turn));
    } else if (ahead && Math.hypot(ahead.y, ahead.z) > 0.3)
      // an intake's mouth looks where the ship goes
      turn.premultiply(
        new Matrix4().makeRotationX(-Math.atan2(ahead.z, ahead.y)),
      );
    const hinge =
      wing && way(flaps[0] && hingeOf(flaps[0]), new Vector3(1, 0, 0));
    turn.multiply(new Matrix4().makeTranslation(-at.x, -at.y, -at.z));
    if (hinge && Math.abs(hinge.y) > 0.8)
      turn.premultiply(new Matrix4().makeRotationZ(-Math.PI / 2)); // the line it turns about goes out from the hull
    if (wing) {
      // Elevons hang on a wing's back edge in KSP, by their middle. Nothing goes on a wing here, so they go on the hull by their end.
      const [a, b] = span(points(), "x");
      if (flaps.length && -a > (b - a) * 0.15) {
        turn.premultiply(new Matrix4().makeTranslation(-a, 0, 0));
        note(
          "In KSP it goes on the back edge of a wing: here it goes on a hull, as a small wing that turns",
        );
      }
    }
    pts = points();
    const [low] = span(pts, "y");
    turn.premultiply(new Matrix4().makeTranslation(0, -low, 0));
    srfY = Math.max(0, -low);
    srfR = 0;
    // A booster or tank has its own middle as its origin, as parts here do: its face is that far behind.
    const axle = new Vector3(0, 0, 0).applyMatrix4(turn);
    if (
      !wing &&
      axle.x > 0.1 &&
      Math.abs(axle.z) < 0.02 &&
      Math.abs(span(points(), "x")[1] - 2 * axle.x) < axle.x * 0.6
    ) {
      srfR = axle.x;
      turn.premultiply(new Matrix4().makeTranslation(-axle.x, 0, 0));
    }
  } else {
    const low =
      bottom ?? new Vector3(top?.x ?? 0, span(pts, "y")[0], top?.z ?? 0);
    turn.makeTranslation(-low.x, -low.y, -low.z);
    if (crew && hatch) {
      const at = hatch.clone().applyMatrix4(turn);
      turn.premultiply(new Matrix4().makeRotationY(Math.atan2(at.x, -at.z)));
    }
  }
  pts = points();
  const inPart = (v: Vector3) => v.clone().applyMatrix4(turn);
  const names = new Map<string, string>();
  const own = lone
    ? {}
    : pointsOf(
        nodes,
        looks,
        turn,
        // Nothing may stack on it there: then it isn't a point at all.
        { top: !!top || rules[2] === 0, bottom: !!bottom || rules[2] === 0 },
        note,
        names,
      );
  const pretend = frame && !Object.keys(own).length;
  const h = Math.max(0.02, top ? inPart(top).y : span(pts, "y")[1]);
  const radius = (from: number, to: number) =>
    pts.reduce(
      (r, p) =>
        p.y >= from && p.y <= to ? Math.max(r, Math.hypot(p.x, p.z)) : r,
      0,
    );
  const [x0, x1] = span(pts, "x");
  const [z0, z1] = span(pts, "z");
  const around = !!srfR;
  const thin = Math.max(0.03, Math.min(x1 - x0, z1 - z0) / 2);

  // ---- What it is
  const p: Record<string, any> = {
    name:
      say(val(part, "real_title")) ?? say(val(part, "title")) ?? readable(name),
    desc:
      say(val(part, "real_description")) ?? say(val(part, "description")) ?? "",
    mass: round((num(part, "mass", 0.01) + extraMass) * 1000, 2),
    h: round(h),
    rTop: round(
      srfR === undefined || around ? radius(h * 0.8, h * 1.05) || thin : thin,
    ),
    rBot: round(
      srfR === undefined || around ? radius(-h * 0.05, h * 0.2) || thin : thin,
    ),
    ...(top || pretend ? { top: true } : {}),
    ...(bottom || pretend ? { bottom: true } : {}),
    ...(Object.keys(own).length ? { nodes: own } : {}),
    ...(side ? { srf: true } : {}),
    ...(rules[3] === 1 ? { srfTarget: true } : {}),
    ...(srfR !== undefined ? { srfR: round(srfR), srfY: round(srfY!) } : {}),
  };
  modules = fitted(
    modules,
    { r: Math.max(p.rTop, p.rBot), h: p.h, mass: p.mass, fit },
    src.densities,
  );
  Object.assign(p, portsFor(named("ModuleDockingNode"), renamed, names));
  p.name = (/^#\w+$/.test(p.name) ? name : p.name).slice(0, 80);
  const hot = num(part, "skinMaxTemp", num(part, "maxTemp", 0));
  if (hot) p.maxTemp = hot;
  const gees = num(part, "gTolerance", 0);
  if (gees > 0) p.maxG = Math.min(gees, 1000); // (partFile.ts takes no more)
  let mono = 0;
  for (const r of kids(part, "RESOURCE")) {
    tanks.push([
      val(r, "name") ?? "",
      num(r, "maxAmount", 0),
      num(r, "amount", num(r, "maxAmount", 0)),
    ]);
  }
  // What a stage's tanks hold is one kind of propellant (fuelSets.ts); the rest is the ship's own, or a store.
  const filled = tankOf(tanks, (n) => unitKg(n, src.densities));
  for (const [what, n, full = n] of tanks) {
    if (!n || AIR.test(what)) continue; // (a breath of air: a jet here only asks for an intake)
    if (filled.used.has(what)) continue;
    if (what === "MonoPropellant") mono += n * MONO;
    else if (what === "ElectricCharge" || what === "StoredCharge") {
      p.power = { ...p.power, store: round((p.power?.store ?? 0) + n * WH, 1) }; // a capacitor is a battery here
    } else if (what === "Ore") {
      p.holds = {
        ...p.holds,
        ore: round((p.holds?.ore ?? 0) + n * unitKg(what), 1),
      };
      p.category ??= "Mining";
    } else if (what !== "Ablator") {
      const u = unitKg(what, src.densities);
      const id = ours(what);
      if (OXI.test(what))
        note(
          `It holds ${what} alone: no engine burns it here, so it is a store`,
        );
      if (!u) {
        note(`It doesn't hold ${what}: the pack doesn't say what that is`);
        continue;
      }
      // Too little to count: but of antimatter a milligram is a lot.
      const fine = id === "antimatter" ? 9 : 4;
      if (n * u < 10 ** (1 - fine)) continue;
      p.holds = {
        ...p.holds,
        [id]: round((p.holds?.[id] ?? 0) + n * u, fine),
      };
      if (full > 0)
        p.carries = {
          ...p.carries,
          [id]: round(
            Math.min(p.holds[id], (p.carries?.[id] ?? 0) + full * u),
            fine,
          ),
        };
    }
  }
  // Crates of building material leave full, as ours do: KSP's are filled by hand in its editor.
  const crate = p.holds?.material;
  if (crate > p.mass / 2 && !crew && !modules.some(converts)) {
    p.carries = { ...p.carries, material: crate };
    p.category ??= "Cargo";
  }
  if (filled.prop) {
    p.prop = round(filled.prop, 1);
    if (filled.fuel !== "solid") p.fuel = filled.fuel;
    p.kind = "tank";
  }
  if (mono) {
    p.mono = round(mono, 1);
    p.kind ??= "mono";
  }
  const isps: [number, number][] = []; // KSP's, and ours where they differ
  const needs: string[] = [];
  const part2: { pivots: Obj[]; lamp?: Vector3; track?: Obj } = { pivots: [] };
  const ec = (m: Node | undefined, block: string) =>
    kids(m, block)
      .filter((q) => val(q, "name") === "ElectricCharge")
      .reduce((s, q) => s + num(q, "rate", 0), 0);
  /** A piece's own axes in the part's, as it stands open. */
  const openAxes = (wanted: string | undefined) => {
    let o: Obj | undefined;
    let at: Matrix4 | undefined;
    const go = (x: Obj, parent: Matrix4) => {
      const f = x.frames?.[FRAMES] ?? x;
      const m = new Matrix4()
        .compose(f.pos, f.rot, f.scale)
        .premultiply(parent);
      if (!o && wanted && !x.hidden && x.o.name === wanted) {
        o = x;
        at = m;
      }
      x.kids.forEach((k) => go(k, m));
    };
    tops.forEach((t) => go(t, turn));
    return (
      o && {
        o,
        axis: (v: number[]) =>
          new Vector3(...v)
            .transformDirection(at!)
            .toArray()
            .map((x) => round(x)),
      }
    );
  };
  /** KSP's panels and dishes turn one piece about its Y, to bring its Z round to what they follow. */
  const follow = (m: Node) => {
    const on = !/false/i.test(
      val(m, "isTracking") ?? val(m, "sunTracking") ?? "true",
    );
    const mode = (val(m, "trackingMode") ?? "SUN").toUpperCase();
    const at = (
      { SUN: "sun", HOME: "home", CURRENT: "body", VESSEL: "target" } as Record<
        string,
        string
      >
    )[mode];
    if (!on || !at) return;
    const p0 = openAxes(val(m, "pivotName") ?? "sunPivot");
    if (!p0)
      return note(
        `What turns to follow the ${at} wasn't found: it stays still`,
      );
    if (p.point)
      return note("Only one of its pieces that follow something does so here");
    part2.track = p0.o;
    p.point = [
      {
        piece: "point0",
        axis: p0.axis([0, 1, 0]),
        face: p0.axis([0, 0, 1]),
        at,
      },
    ];
  };
  /** One of KSP's curves, as ours (src/vessel/curve.ts): the same, but for what it says twice or out of order. null: it has none, or one that can't be used. */
  const curveOf = (c: Node | undefined, most = 1e6): Curve | undefined => {
    const keys = vals(c, "key")
      .map((k) => nums(k).filter(Number.isFinite))
      .filter((k) => k.length >= 2)
      .sort((a, b) => a[0] - b[0])
      .filter((k, i, all) => !i || k[0] > all[i - 1][0])
      .slice(0, MOST_POINTS);
    const out = keys.map((k) =>
      (k.length >= 4
        ? [k[0], Math.max(0, k[1]), k[2], k[3]]
        : [k[0], Math.max(0, k[1])]
      ).map((x) => +x.toPrecision(6)),
    ) as Curve;
    return badCurve(out, most) ? undefined : out;
  };
  /** With its highest point as 1. */
  const shareOf = (c: Curve | undefined): Curve | undefined => {
    const most = c ? highest(c) : 0;
    return c && most
      ? (c.map((k) => [
          k[0],
          ...k.slice(1).map((y) => +(y / most).toPrecision(6)),
        ]) as Curve)
      : undefined;
  };
  /** The first of these that a part is, it is: one kind each. */
  const be = (kind: string) => {
    const rank = [
      "mono",
      "tank",
      "decoupler",
      "radial",
      "light",
      "fin",
      "rcs",
      "shield",
      "dock",
      "chute",
      "fairing",
      "engine",
      "solid",
      "pod",
    ];
    if (rank.indexOf(kind) >= rank.indexOf(p.kind)) p.kind = kind;
    else note(`It is a ${p.kind} here, and not also a ${kind}`);
  };
  if (
    named("ModuleResourceIntake").some((m) =>
      AIR.test(val(m, "resourceName") ?? ""),
    )
  ) {
    p.intake = true;
    p.category = "Aircraft engines";
  }
  if (blades)
    note("It is a blade for a rotor, which isn't here: it is only a shape");
  else if (wing) {
    be("fin");
    p.category = "Wings";
    p.fin = finOf(airfoils, flaps, pts, h, x1);
    const flap = flaps[0] && hingeOf(flaps[0]);
    if (flap) part2.pivots.push(flap);
    if (flaps.length && !flap)
      note("Its flap wasn't found: it steers, but isn't seen to move");
    if (flaps.length > 1) note("Only the first of its flaps is seen to move");
    if (Math.max(Math.abs(z0), Math.abs(z1)) * 2 > Math.max(x1 - x0, h))
      note("It may stand the wrong way round");
  } else if (!shield) Object.assign(p, liftOf(airfoils, turn));
  const turning = rotorsOf(modules, every, name);
  /** Our name of a point by KSP's, for a servo that carries what hangs on one. */
  const onto = (n: string) => {
    const k = names.get(renamed.get(n) ?? n);
    return k && p.nodes?.[k] ? k : undefined;
  };
  const acts = actuators(modules, find, !!opener, onto);
  acts.forEach((m) => played.add(m));
  const ENGINE = /^ModuleEngines(FX)?$/;
  const engines = modules.filter((q) => ENGINE.test(val(q, "name") ?? ""));
  const modes = new Set<Node>();
  for (const m of modules) {
    const kind = val(m, "name") ?? "";
    if (ENGINE.test(kind)) {
      if (modes.has(m)) continue;
      if (p.engine) {
        note(
          "It has another engine running beside the first, not instead of it: only the first is here",
        );
        continue;
      }
      // Several modes: KSP's MultiModeEngine says which two engine modules are the two (primary, the one it starts in, first). Without it, all run at once.
      const multi = named("MultiModeEngine")[0];
      const found = modesOf(multi, engines, say);
      if (multi && found.length < 2)
        note("Its second engine mode wasn't found: only the first is here");
      const list = found.length > 1 ? found.map((x) => x.q) : [m];
      list.forEach((q) => modes.add(q));
      const turnBy = Math.max(
        0,
        ...named("ModuleGimbal").flatMap((g) =>
          ["gimbalRange", "gimbalRangeXP", "gimbalRangeYP"].map((k) =>
            num(g, k, 0),
          ),
        ),
      );
      const made = madeBy(modules);
      /** One engine module as one of ours. */
      const run = (q: Node) => {
        const curve = kids(
          [...(changed.get(q) ?? [])]
            .reverse()
            .find((d) => kids(d, "atmosphereCurve").length) ?? q,
          "atmosphereCurve",
        )[0];
        const isp = vals(curve, "key").map(nums);
        const props = kids(q, "PROPELLANT").map(
          (x) => [val(x, "name") ?? "", num(x, "ratio", 1)] as const,
        );
        const names = props.map(([n]) => n).filter((n) => !made.has(n));
        // Air from an intake has oxygen in it; some packs also take in any air at all.
        const breathes =
          names.find((n) => AIR.test(n)) ??
          (turning.open
            ? "IntakeAtm" // a propeller needs air, whatever its file says
            : undefined);
        const solid = names.includes("SolidFuel");
        const thrust = val(q, "thrustVectorTransformName") ?? "thrustTransform";
        const nozzles: any[] = [];
        every((o) => {
          if (o.o.name !== thrust || o.hidden) return;
          const at = inPart(new Vector3().setFromMatrixPosition(o.world));
          // The bell's mouth: what is widest round the thrust line, at the very bottom of it.
          const near = pts
            .map((q) => ({ y: q.y, r: Math.hypot(q.x - at.x, q.z - at.z) }))
            .filter((q) => q.r < Math.max(p.rTop, p.rBot));
          const low = near.reduce((y, q) => Math.min(y, q.y), Infinity);
          const r =
            near.reduce(
              (a, q) =>
                q.y < low + h * (breathes ? 0.35 : 0.04) // a jet's cone may stick out of its mouth
                  ? Math.max(a, q.r)
                  : a,
              0,
            ) || p.rBot * 0.5;
          nozzles.push({
            x: round(at.x),
            z: round(at.z),
            r: round(r),
            len: round(Math.min(h * 0.9, r * 2.5)),
          });
        });
        apart(nozzles, h);
        if (!nozzles.length) {
          note(
            `Its thrust point "${thrust}" wasn't found: one in the middle instead`,
          );
          nozzles.push({
            x: 0,
            z: 0,
            r: round(p.rBot * 0.5),
            len: round(h * 0.5),
          });
        }
        if (breathes && turning.open) nozzles.length = 0;
        const heavy = ([n, ratio]: (typeof props)[number]) =>
          ratio * (unitKg(n, src.densities) ?? 0);
        const burns = kindOf(
          [...props]
            .sort((a, b) => heavy(b) - heavy(a))
            .map(([n]) => n)
            .filter((n) => !made.has(n)),
        )?.fuel;
        if (burns && !ofStage(burns) && !["mono", "xenon"].includes(burns))
          note(
            `It burns ${burns.replace(/-/g, " ")}: a propellant of this pack, kept as a store of the whole ship`,
          );
        const atm = isp.length > 2 ? curveOf(curve) : undefined;
        const fire = flamesOf(
          q,
          engines,
          modules,
          src.flames,
          (on) => {
            const all: Matrix4[] = [];
            every((o) => {
              if (o.o.name === on && !o.hidden)
                all.push(new Matrix4().multiplyMatrices(turn, o.world));
            });
            return all;
          },
          turn.getMaxScaleOnAxis(),
        );
        const grain =
          /true/i.test(val(q, "useThrustCurve") ?? "") || solid
            ? curveOf(kids(q, "thrustCurve")[0], 10)
            : undefined;
        const thrustVac = round(setNum(q, "maxThrust", 1) * 1000, 0);
        let ispVac = isp.find((k) => k[0] === 0)?.[1] ?? 300;
        // Electric power: KSP burns charge in the engine's own propellant mix, so how much follows from the thrust, the Isp, and the mix by weight.
        const mix = mixOf(q, src.densities);
        const watts = wattsOf(q, thrustVac, ispVac, mix.weight, WATTS);
        if (watts === undefined)
          note(
            "How much electricity it uses couldn't be worked out: it uses none here",
          );
        const { lean } = mix;
        if (lean > 1) {
          for (const k of isp) isps.push([k[1], round(k[1] * lean, 0)]);
          ispVac = round(ispVac * lean, 0);
          for (const k of atm ?? [])
            for (let i = 1; i < k.length; i++) k[i] *= lean;
        }
        const air = breathes && airOf(q, breathes, names, curveOf);
        return {
          solid,
          spec: {
            thrustVac,
            ispVac,
            ispSL: Math.max(
              1,
              (isp.find((k) => k[0] === 1)?.[1] ??
                (isp.length === 1 ? isp[0][1] : 100)) * lean,
            ),
            throttleable:
              !solid && !/true/i.test(val(q, "throttleLocked") ?? ""),
            gimbal: turnBy,
            ...(burns ? { fuel: burns } : {}),
            exhaust: flameOf(
              solid,
              !!breathes,
              !!watts || names.some((n) => /hydrogen/i.test(n)),
              part,
            ),
            ...fire,
            sound: soundOf(q, part, engines.length === 1),
            nozzles,
            ...(watts || (air && air.fuel === false)
              ? { watts: watts ?? 0 }
              : {}),
            ...alternator(modules, ec, WATTS),
            ...(air ? { air } : {}),
            ...(atm ? { isp: atm } : {}),
            ...(grain ? { burn: grain } : {}),
          } as Record<string, any>,
        };
      };
      const have = list.map((q) => ({ x: run(q), q }));
      be(have[0].x.solid ? "solid" : "engine");
      const first = have[0].x.spec;
      p.engine = first;
      if (turning.rotors.length) p.rotors = turning.rotors;
      if (have.length > 1) {
        const ids = new Set<string>();
        p.engine.modes = have.map(({ x, q }, i) => {
          let id =
            (val(q, "engineID") ?? "").replace(/[^\w-]+/g, "-").slice(0, 30) ||
            `mode${i + 1}`;
          while (ids.has(id)) id += i;
          ids.add(id);
          const out: Record<string, any> = {
            id,
            name: found[i].name
              .replace(
                /([a-z])([A-Z])/g,
                (_, a, b) => `${a} ${b.toLowerCase()}`,
              )
              .slice(0, 40),
          };
          if (i) Object.assign(out, unlike(x.spec, first));
          if (i && first.watts && !x.spec.watts) out.watts = 0;
          if (i && first.air && !x.spec.air) out.air = false;
          return out;
        });
      }
    } else if (kind === "MultiModeEngine") {
      /* its two engines are read above */
    } else if (/^Module(Anchored)?Decouple(r)?$/.test(kind))
      be(top || bottom ? "decoupler" : "radial");
    else if (kind === "ModuleCommand") {
      be("pod");
      p.power = {
        store: 0,
        ...p.power,
        use: round(ec(m, "RESOURCE") * WATTS + 50 * crew + 10, 0),
      };
      if (!p.power.store) delete p.power.store;
      if (crew) p.tough = true;
    } else if (kind === "ModuleReactionWheel") {
      const t = ["PitchTorque", "RollTorque", "YawTorque"].map((k) =>
        Math.max(0, num(m, k, 0)),
      );
      const most = Math.max(...t);
      if (!most) continue;
      p.wheel = {
        torque: round(most * 1000, 0),
        ...(most > Math.min(...t)
          ? { axes: t.map((x) => round(x / most, 3)) }
          : {}),
        power: Math.max(1, round(ec(m, "RESOURCE") * WATTS, 0)),
      };
    } else if (/^ModuleRCS(FX)?$/.test(kind)) {
      if (
        ["enableX", "enableY", "enableZ"].every((k) =>
          /false/i.test(val(m, k) ?? ""),
        )
      ) {
        note("Its thrusters only turn the ship in KSP: left out");
        continue;
      }
      const jets = jetsOf(m, modules, every, turn, src.flames);
      if (!jets) {
        note("Its thrusters weren't found");
        continue;
      }
      p.rcs = { F: round(num(m, "thrusterPower", 0.1) * 1000, 1), ...jets };
      // (heaviest first, as an engine's: the two then burn the same store)
      const weight = (x: Node) =>
        num(x, "ratio", 1) * (unitKg(val(x, "name") ?? "", src.densities) ?? 0);
      const burns = kindOf(
        kids(m, "PROPELLANT")
          .sort((a, b) => weight(b) - weight(a))
          .map((x) => val(x, "name") ?? ""),
      )?.fuel;
      if (burns && burns !== "mono" && !ofStage(burns)) p.rcs.fuel = burns; // (the ship's own: xenon and what a pack brings)
      const vac = vals(kids(m, "atmosphereCurve")[0], "key")
        .map(nums)
        .find((k) => k[0] === 0)?.[1]; // its Isp in space
      if (p.rcs.fuel && vac) p.rcs.isp = round(vac, 0);
      const own = kids(m, "PROPELLANT").some(
        (x) => val(x, "name") === "SolidFuel",
      ); // a little block of fuel of its own: ours all run on the ship's
      if (own) delete p.prop;
      if (own || !p.kind || p.kind === "mono") p.kind = "rcs";
    } else if (kind === "ModuleDockingNode") be("dock");
    else if (m === claw && find(val(m, "nodeTransformName"))) {
      /* it grabs, as it opens: below */
    } else if (kind === "ModuleProceduralFairing" && top) {
      be("fairing");
      Object.assign(p, fairingOf(m, p.rTop, fit));
    } else if (kind === "ModuleParachute") {
      be("chute");
      const cdA = num(m, "fullyDeployedDrag", 500);
      p.chute = {
        cdA,
        maxQ: 1800,
        radius: round(Math.sqrt(cdA / 0.85 / Math.PI), 1),
      };
      p.modules = {
        ...p.modules,
        autoOpen: { below: round(num(m, "deployAltitude", 1000), 0) },
      };
    } else if (kind === "ModuleAblator") {
      if (shield) {
        be("shield");
        p.shieldTemp = Math.max(3000, num(part, "maxTemp", 3000));
        note("It doesn't burn away");
      }
    } else if (kind === "ModuleCargoBay") {
      if (!named("ModuleProceduralFairing").length) p.bay = true;
    } else if (kind === "ModuleAeroSurface") {
      p.airbrake = brakeOf(m, p.airbrake);
      p.category = "Wings";
      const panel = hingeOf(m);
      if (panel) part2.pivots.push(panel);
      else note("Its panel wasn't found: it brakes, but isn't seen to move");
    } else if (kind === "ModuleLight") {
      be("light");
      const c = ["R", "G", "B"]
        .map((k) =>
          Math.round(255 * Math.min(1, num(m, `light${k}`, 1)))
            .toString(16)
            .padStart(2, "0"),
        )
        .join("");
      p.light = { type: "flood", color: `#${c}` };
      p.power = {
        ...p.power,
        use: Math.max(5, round(num(m, "resourceAmount", 0.02) * WATTS, 0)),
      };
      every((o) => {
        if (!o.hidden && o.o.name === val(m, "lightName")) {
          part2.lamp ??= inPart(new Vector3().setFromMatrixPosition(o.world));
        }
      });
      part2.lamp ??= new Vector3(x1, h / 2, 0);
    } else if (isWork(m)) {
      if (kind === "ModuleDeployableRadiator") follow(m);
    } // all together, below
    else if (kind === "ModuleDeployableAntenna") follow(m);
    else if (kind === "ModuleDataTransmitter") {
      if (/INTERNAL/i.test(val(m, "antennaType") ?? "INTERNAL")) continue; // every capsule and probe core here has one
      p.modules = {
        ...p.modules,
        "comms.antenna": {
          range: Number(reach(num(m, "antennaPower", 5e5)).toPrecision(2)),
          ...gateOf(
            [...(opener ? [{ m: opener, clip: "deploy" }] : []), ...extras],
            note,
          ),
        },
      };
      p.power = { use: 40, ...p.power };
      p.category ??= "Communications";
      needs.push("comms");
    } else if (kind === "ModuleDeployableSolarPanel") {
      p.power = {
        ...p.power,
        make: round(setNum(m, "chargeRate", 1) * WATTS, 0),
        source: "sun",
      };
      p.category ??= "Power";
      follow(m);
      // Round ones work from any side.
      if (!/SPHERICAL|CYLINDRICAL/i.test(val(m, "panelType") ?? "")) {
        const cells = openAxes(
          val(m, "raycastTransformName") ??
            val(m, "secondaryTransformName") ??
            val(m, "pivotName") ??
            "sunPivot",
        );
        if (cells) p.power.face = cells.axis([0, 0, 1]);
        else
          note("Which way its cells face wasn't found: it works from any side");
      }
    } else if (
      !QUIET.test(kind) &&
      !LEG_MODULES.test(kind) &&
      !isScience(m) &&
      !isCamera(m) &&
      kind !== "ModuleGimbal" &&
      kind !== "ModuleJettison" &&
      !played.has(m) &&
      !isLightClip(m)
    ) {
      note(`${kind} does nothing here`);
      lost.push(val(m, "was") ?? kind);
    }
  }
  const does = worksOf(modules, {
    WATTS,
    note,
    say,
    densities: src.densities,
    kg: KG,
  });
  if (Object.keys(does.modules).length)
    p.modules = { ...p.modules, ...does.modules };
  if (does.power) p.power = { ...p.power, ...does.power };
  if (does.category) p.category ??= does.category;
  // (what a module says it holds is beside what its own tanks do)
  Object.assign(p, does.flags, {
    ...(does.flags.holds && { holds: { ...p.holds, ...does.flags.holds } }),
    ...(does.flags.carries && {
      carries: { ...p.carries, ...does.flags.carries },
    }),
  });
  needs.push(...does.needs);
  // What moves by itself, not with the animation: each by the name the game knows it by.
  const roles = new Map<Obj, string[]>();
  const asRole = (o: Obj | undefined, n: string) => {
    if (o) roles.set(o, [...(roles.get(o) ?? []), n]);
  };
  const stood = (o: Obj) => turn.clone().multiply(open.get(o)!);
  const placeOf = (o: Obj) => new Vector3().setFromMatrixPosition(stood(o));
  const eyes = camerasOf(modules, {
    turn,
    piece: (n) => {
      const o = find(n);
      return o && stood(o);
    },
    fit,
    side: [round(Math.max(p.rTop, p.rBot) + 0.02), round(p.h / 2), 0],
    say,
  });
  if (eyes) {
    p.modules = { ...p.modules, camera: eyes };
    p.category ??= "Utility";
  }
  const spun = tiltsOf(modules, find, placeOf, stood, onto, p, FRAMES, note);
  const actClips = actuatorsOf(
    modules,
    acts,
    find,
    stood,
    (o, but) => {
      const all: Obj[] = [];
      const go = (x: Obj) => {
        if (x.hidden || but(x)) return;
        if (x.o.mesh) all.push(x);
        x.kids.forEach(go);
      };
      go(o);
      return standing(all);
    },
    p,
    FRAMES,
    WATTS,
    note,
  );
  function standing(of = shown) {
    return of.flatMap((o) => {
      const m = stood(o);
      const v = o.o.mesh!.verts;
      const out: Vector3[] = [];
      for (let i = 0; i < v.length; i += 3)
        out.push(new Vector3(-v[i], v[i + 1], v[i + 2]).applyMatrix4(m));
      return out;
    });
  }
  if (rolls && (p.srf || p.top || p.bottom)) {
    const roll =
      find(val(wheel, "wheelTransformName")) ??
      find(val(wheel, "wheelColliderTransformName"));
    if (!roll) note("Its wheel wasn't found: it doesn't roll");
    else {
      const steering = named("ModuleWheelSteering")[0];
      const motor = named("ModuleWheelMotor")[0];
      const brakes = named("ModuleWheelBrakes")[0];
      const keys = (m: Node | undefined, curve: string) =>
        vals(kids(m, curve)[0], "key").map((k) => nums(k)[1] || 0);
      const caliper = steering && find(val(steering, "caliperTransformName"));
      const under: Obj[] = [];
      const take = (o: Obj) => {
        if (shown.includes(o)) under.push(o);
        o.kids.forEach(take);
      };
      take(roll);
      const at = placeOf(roll);
      const [w0, w1] = under.length
        ? span(standing(under), hangs ? "y" : "x")
        : [0, 0.2];
      // (Firespitter's wheels don't say: it is the collider's, and the mesh is as tall as it is round.)
      const radius = Math.max(
        0.05,
        wheelRadius(nums(set(wheel, "radius"))[0], rescale, standing(under)),
      );
      asRole(caliper, "wheelTurn");
      // What goes up and down has to have the wheel on it: some springs are pieces beside it.
      const bears = (o: Obj | undefined) =>
        o && (o === roll || roll.path.startsWith(`${o.path}/`)) ? o : undefined;
      asRole(
        bears(find(springs && val(springs, "suspensionTransformName"))) ??
          bears(caliper) ??
          roll,
        "wheelRise",
      );
      asRole(roll, "wheelSpin");
      const locks = steering && curveOf(kids(steering, "steeringCurve")[0]);
      const turns = steering
        ? Math.min(
            60,
            (locks ? highest(locks) : keys(steering, "steeringCurve")[0]) ||
              num(steering, "steeringRange", 20),
          )
        : 0;
      // KSP's torques are in kN·m, and its speeds in m/s. Its grip is a player's slider there, so wheels here have the usual one.
      p.tire = {
        radius: round(radius),
        width: round(Math.max(0.02, Math.min(radius * 3, w1 - w0))),
        travel: sink,
        grip: 1,
        motor: motor
          ? round(
              (Math.max(0, ...keys(motor, "torqueCurve")) / radius) * 1000,
              0,
            )
          : 0,
        top: motor ? Math.max(1, num(motor, "wheelSpeedMax", 20)) : 30,
        brake: brakes
          ? Math.max(
              1,
              round((num(brakes, "maxBrakeTorque", 1) / radius) * 1000, 0),
            )
          : 1,
        steer: caliper ? round(turns, 1) : 0,
        hub: hangs
          ? [round(at.x + sink), round(at.y), round(at.z)]
          : [round(at.x), round(at.y - sink), round(at.z)],
        ...(hangs ? { up: [-1, 0, 0] } : {}),
        ...(caliper ? { align: true } : {}),
      };
      const pull = motor && shareOf(curveOf(kids(motor, "torqueCurve")[0]));
      const lock = caliper && shareOf(locks);
      if (pull) p.tire.pull = pull;
      if (lock) p.tire.turns = lock;
      p.category = "Wheels";
      if (named("ModuleWheelMotorSteering").length) {
        note(
          "It steered by turning its sides at different speeds, which wheels here don't",
        );
      }
      const ahead = new Vector3(0, 0, 1).transformDirection(
        stood(find(val(wheel, "wheelColliderTransformName")) ?? roll),
      );
      if (Math.abs(ahead.z) < 0.7) note("It may roll the wrong way");
    }
  } else if (isLeg) {
    if (!p.srf)
      note(
        "It goes on a stack in KSP, and legs here only on the side of a part: it is only for show",
      );
    else {
      const all = standing();
      const [low] = span(all, "y");
      const sole = all.filter((v) => v.y < low + 0.04);
      const mid = (k: "x" | "z") =>
        sole.reduce((s, v) => s + v[k], 0) / sole.length;
      const spring =
        wheel && find(springs && val(springs, "suspensionTransformName"));
      asRole(spring, "legRise");
      p.kind = "leg";
      delete p.category;
      p.foot = {
        at: [round(mid("x")), round(low), round(mid("z"))],
        travel: spring ? round(Math.max(0.05, Math.min(0.6, slack))) : 0.1,
      };
    }
  }
  if (p.kind === "tank" && val(part, "category") === "Structural")
    p.category = "Structural";
  const science = scienceOf(
    modules,
    (m) => ec(m, "RESOURCE") * WATTS,
    seconds > 0,
  );
  science.notes.forEach(note);
  lost.push(...science.lost);
  if (Object.keys(science.modules).length) {
    p.modules = { ...p.modules, ...science.modules };
    p.category ??= "Science";
  }
  Object.assign(
    p,
    storageOf(modules, { r: Math.max(p.rTop, p.rBot), h: p.h }, note),
  );
  if (seconds && !p.modules?.["isru.drill"]) {
    p.modules = {
      ...p.modules,
      deploy: {
        label: opener && bell(opener) ? "Extend" : "Open",
        from: keyOf(modules, opener),
        ...(opener && bell(opener) ? { withEngine: true, sturdy: true } : {}),
        seconds: round(
          Math.max(0.5, seconds / Math.abs(num(opener, "animSpeed", 1) || 1)),
          1,
        ),
      },
    };
  }
  const palm = find(val(claw, "nodeTransformName"));
  if (palm) {
    const list = (v: Vector3) => v.toArray().map((x) => round(x));
    p.modules = {
      ...p.modules,
      deploy: {
        ...(p.modules?.deploy ?? { clip: "", seconds: 0.5 }),
        label: "Claw",
        closedAtLaunch: true,
        sturdy: true,
        grabs: true,
        palm: {
          at: list(placeOf(palm)),
          dir: list(new Vector3(0, 0, 1).transformDirection(stood(palm))),
          r: Math.min(0.5, round(p.rTop) || 0.5),
        },
      },
    };
  }
  for (const { m, clip, seconds: end } of [...extras, ...loops])
    p.modules = {
      ...p.modules,
      [clip]: moveOf(m, end, keyOf(modules, m), clip),
    };
  const legs = legsOf(modules, find, placeOf, standing, asRole, fit, note);
  if (legs.feet) {
    p.feet = legs.feet;
    p.modules = { ...p.modules, ...legs.modules };
  } else
    // (none of its feet was found: it levels nothing)
    lost.push(
      ...modules
        .map((m) => val(m, "name") ?? "")
        .filter((n) => LEG_MODULES.test(n)),
    );
  if (p.kind === "leg" || (p.tire && folding && opener === folding)) {
    p.modules = {
      ...p.modules,
      deploy: {
        seconds: 0.5,
        ...p.modules?.deploy,
        label: p.tire ? "Wheels" : "Landing legs",
        group: "gear",
        startOpen: !seconds && !p.tire, // folded in the builder (one that can't fold stays down); wheels come down for the start, legs stay up
        ...(p.tire ? { openAtLaunch: true } : {}),
      },
    };
  }
  const pivot = find(val(named("KerbalSeat")[0], "seatPivotName"));
  if (pivot) openSeat(p, turn.clone().multiply(pivot.world));
  else if (crew) cabin(p, crew, packed, hatch && inPart(hatch), modules, note);
  if (p.kind === "shield") p.maxTemp = Math.min(p.maxTemp ?? 1300, 1600);
  if (pretend)
    note(
      "None of its attachment points is one parts here have: it stacks by its highest and lowest point",
    );
  const dry = src.dry ?? dryShare(p);
  if (fit !== SMALL_FIT) realSolid(p, isps);
  const tell = retold(
    part,
    modules,
    fit,
    2 * Math.max(p.rTop, p.rBot),
    tanks,
    (what) => (what === "MonoPropellant" ? MONO : unitKg(what, src.densities)),
    isps,
    dry,
  );
  p.name = tell(p.name).slice(0, 80);
  p.desc = tell(p.desc);
  if (p.name.length > 18) p.short = p.name.slice(0, 19).replace(/\s+\S*$/, "");
  p.model = `${id}.glb`;
  {
    const at = new Vector3();
    const q = new Quaternion();
    turn.decompose(at, q, new Vector3());
    p.origin = {
      at: at.toArray().map((x) => round(x)),
      turn: q.toArray().map((x) => round(x, 6)),
    };
  } // for its ships
  grown(p, fit, dry);
  crated(p);
  const lamps = lampsOf<Obj>({ modules, opener, every, watts: WATTS, note });
  halos
    .filter((o) => lamps.claim(o, o.o.materials![0]))
    .forEach((o) => drawable.add(o));
  p.sources = [
    `Converted from the KSP part "${name}"${val(part, "author") ? ` by ${val(part, "author")}` : ""}.`,
  ];

  const pieces = new Set<string>();
  every((o) => {
    if (o.o.name && !o.never) pieces.add(o.o.name);
  });
  const box = (["x", "y", "z"] as const).map((k) => span(pts, k));
  return {
    id,
    part: p,
    notes,
    lost,
    needs,
    turn,
    pieces,
    lies,
    asDrawn,
    where: (n) => {
      const o = find(n);
      return o && turn.clone().multiply(o.world);
    },
    span: [
      new Vector3(...box.map((b) => b[0])),
      new Vector3(...box.map((b) => b[1])),
    ],
    draw,
  };

  // ---- The .glb
  async function draw(
    keep: Set<string>,
    dressed: Dressed[],
  ): Promise<Uint8Array> {
    const g = new Glb(src.squeeze, val(part, "live"));
    const made = new Map<string, number>();
    const images = new Map<string, Image | undefined>();
    const tracks: { node: number; o: Obj }[] = [];
    /** How long each clip runs, s. */
    const lasts = lastsOf(seconds, [...extras, ...loops, ...spun, ...actClips]);
    /** A surface as the model has it, its pictures by the paths of their files. */
    const bareOf = (o: Obj, i: number): Surface => {
      const m = o.mu.materials[i];
      const maps: Record<string, string> = {};
      for (const [k, t] of Object.entries(m.textures)) {
        if (t === undefined || !o.mu.textures[t]) continue;
        const name = bare(o.mu.textures[t].name);
        maps[k] = o.swaps.get(name.toLowerCase()) ?? `${o.dir}${name}`; // the model may say another kind than the file there is
      }
      return {
        name: m.name,
        shader: m.shader,
        colors: m.colors,
        floats: m.floats,
        maps,
      };
    };
    const image = async (path: string | undefined) => {
      if (!path) return undefined;
      if (!images.has(path)) {
        try {
          const dds = await src.read(`${path}.dds`);
          const png =
            dds || !src.picture ? undefined : await src.read(`${path}.png`);
          const tga = dds || png ? undefined : await src.read(`${path}.tga`);
          images.set(
            path,
            dds
              ? smaller(readDds(dds))
              : png
                ? { ...smaller(await src.picture!(png)), plain: true }
                : tga
                  ? { ...smaller(readTga(tga)), plain: true }
                  : undefined,
          );
          if (!dds && !png && !tga) note(`The texture ${path} isn't there`);
        } catch (e) {
          note(`${path}: ${(e as Error).message}`);
          images.set(path, undefined);
        }
      }
      return images.get(path);
    };
    const png = pictures(g, src);
    /** KSP's colors are as a screen has them; a .glb's are in plain light. */
    const plain = (c = [0, 0, 0]) => [
      ...c
        .slice(0, 3)
        .map((x) => round(Math.pow(Math.max(0, Math.min(1, x)), 2.2))),
      1,
    ];
    const pieces = new Set(vals(part, "piece"));
    const finishes = finishesOf(part, src.finishes);
    const names = new Set<string>();
    const looks = dressed.map(() => ({}));
    const material = async (o: Obj, i: number, over: string[]) => {
      const claim = lamps.claim(o, i);
      const own = wearing(bareOf(o, i), finishes, over);
      const usual = wearing(own, skins, over);
      const others = dressed.map((d) => wearing(own, d.skins, over));
      const key = JSON.stringify([
        o.dir,
        o.mu.root.name,
        [...o.swaps],
        i,
        claim?.name,
        usual,
        others,
      ]);
      const had = made.get(key);
      if (had !== undefined) return had;
      const at = await surface(usual, claim);
      made.set(key, at);
      const me = g.json.materials[at];
      for (const [k, x] of others.entries()) {
        if (JSON.stringify(x) === JSON.stringify(usual)) continue;
        if (x.maps._MainTex && !(await image(x.maps._MainTex))) continue; // its picture is missing: it stays as it is
        // Swapped by a name of its own, as others may be called the same and stay as they are.
        me.extras ??= { look: slug(`${me.name || "surface"}-${at}`, names) };
        const look: string = me.extras.look;
        const its = JSON.stringify([key, x]);
        const n = made.get(its) ?? (await surface(x, claim));
        if (!made.has(its)) {
          made.set(its, n);
          g.json.materials[n].name = slug(`${look}.${dressed[k].name}`, names);
        }
        (looks[k] as any)[look] = g.json.materials[n].name;
      }
      return at;
    };
    const surface = async (
      m: Surface,
      claim: ReturnType<typeof lamps.claim>,
    ): Promise<number> => {
      const t = m.maps;
      const main = await image(t._MainTex);
      // The inside of a cabin lights itself: it has no use for the rest.
      const only = (path: string | undefined) =>
        val(part, "inside") ? undefined : path;
      const bump = await image(only(t._BumpMap));
      const mapped = await image(only(t._SpecMap));
      const out: any = {
        name: m.name,
        pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.8 },
      };
      const pbr = out.pbrMetallicRoughness;
      const tint4 = m.colors._Color;
      if (claim) out.name = claim.name; // the part file says which surface changes by this name
      const cut = /Cutoff/i.test(m.shader);
      const clear = /Translucent|Transparent|Alpha Blended/i.test(m.shader);
      if (main)
        pbr.baseColorTexture = await png(
          `${t._MainTex}${cut || clear}`,
          main,
          cut || clear,
        );
      else pbr.baseColorFactor = tint4 ? plain(tint4) : [0.6, 0.6, 0.6, 1];
      if (main && tint4?.slice(0, 3).some((x) => x < 0.99))
        pbr.baseColorFactor = plain(tint4);
      // What glows as the part stands. Most glow only when hot or switched on, and are black till then.
      const lit = m.colors._EmissiveColor ?? m.colors._EmissionColor;
      const glows =
        (lit && Math.max(...lit.slice(0, 3)) > 0.02) ||
        claim?.as === "glow" ||
        val(part, "live"); // (its instruments light it up)
      const glow = glows
        ? await image(t._Emissive ?? t._EmissionMap)
        : undefined;
      if (glow) {
        out.emissiveFactor = plain(claim?.from ?? lit).slice(0, 3);
        out.emissiveTexture = await png(
          `${t._Emissive ?? t._EmissionMap}e`,
          glow,
          false,
        );
      }
      if (claim?.as === "tint") pbr.baseColorFactor = plain(claim.from);
      if (claim && (claim.as === "tint" || glow)) claim.ok();
      else if (claim) out.name = m.name; // a glow with no map to shine has nothing to change
      if (cut) {
        out.alphaMode = "MASK";
        out.alphaCutoff = m.floats._Cutoff ?? 0.5;
        out.doubleSided = true;
      } else if (clear) out.alphaMode = "BLEND";
      // KSP keeps normals as x in alpha, y in green. Our picture's rows run the other way, so green is turned over.
      if (bump) {
        out.normalTexture = await png(
          `${t._BumpMap}n`,
          bump,
          false,
          (px, k) => {
            if (!bump.plain) px[k] = px[k + 3];
            const x = px[k] / 127.5 - 1;
            const y = px[k + 1] / 127.5 - 1;
            px[k + 1] = 255 - px[k + 1];
            px[k + 2] = (Math.sqrt(Math.max(0, 1 - x * x - y * y)) + 1) * 127.5;
          },
        );
      }
      // How shiny: the main texture's alpha, or a map of its own.
      // Shaders of a mod's own can't be run here, but the newer ones name their maps alike: metal in red, polish in alpha.
      const metal = await metalOf(m, (x) => image(only(x)), png);
      if (metal) {
        Object.assign(pbr, metal.pbr);
        Object.assign(out, metal.more);
      }
      if (
        m.shader &&
        !/^(KSP|TU|Legacy Shaders|Standard|Unlit|Mobile|Particles)\b/i.test(
          m.shader,
        )
      ) {
        note(
          `Its shader (${m.shader}) is the mod's own: its textures are shown with the game's`,
        );
      }
      const shine = metal
        ? undefined
        : (mapped ?? (/Specular/i.test(m.shader) && !clear ? main : undefined));
      if (shine) {
        const sharp = Math.pow(
          2 / ((m.floats._Shininess ?? 0.2) * 128 + 2),
          0.25,
        );
        const tint = Math.max(
          ...(m.colors._SpecColor ?? [1, 1, 1]).slice(0, 3),
        );
        pbr.roughnessFactor = 1;
        pbr.metallicRoughnessTexture = await png(
          `${mapped ? t._SpecMap : t._MainTex}${mapped ? "S" : "s"}${round(sharp)}${round(tint)}`,
          shine,
          false,
          (px, k) => {
            const s =
              ((mapped ? Math.max(px[k], px[k + 1], px[k + 2]) : px[k + 3]) /
                255) *
              tint;
            px[k] = 255;
            px[k + 1] = 255 * (0.9 + (sharp - 0.9) * Math.min(1, s));
            px[k + 2] = 0;
          },
        );
      }
      return g.json.materials.push(out) - 1;
    };
    // The whole model gets a name of its own: a version may hide a piece that has the same.
    const trs = (
      n: any,
      q: { pos: Vector3; rot: Quaternion; scale: Vector3 },
    ) =>
      Object.assign(n, {
        translation: q.pos.toArray(),
        rotation: q.rot.toArray(),
        scale: q.scale.toArray(),
      });
    const node = async (
      o: Obj,
      apart = false,
      over: string[] = [],
    ): Promise<number | undefined> => {
      const here = [...over, o.o.name];
      if (
        o.never ||
        (o.path !== "" && hide.has(o.o.name) && !keep.has(o.o.name)) ||
        (part2.pivots.includes(o) && !apart)
      ) {
        return undefined;
      }
      const n: any = trs(
        {
          name:
            o === part2.track
              ? "point0"
              : o.path === ""
                ? (o.prop ?? "whole model")
                : o.o.name || "part",
        },
        o,
      );
      const kept = pieces.has(o.o.name) && touched(o.o, n);
      const at = g.json.nodes.push(n) - 1;
      const under: number[] = [];
      if (drawable.has(o)) {
        const m = o.o.mesh!;
        const mirror = (a: Float32Array) => a.map((v, i) => (i % 3 ? v : -v));
        const attributes: any = {
          POSITION: g.accessor(mirror(m.verts), "VEC3", true, 15),
        };
        if (m.normals)
          attributes.NORMAL = g.accessor(mirror(m.normals), "VEC3", false, 9);
        if (m.uv) attributes.TEXCOORD_0 = g.accessor(m.uv, "VEC2", false, 14);
        const primitives: any[] = [];
        for (const [i, t] of m.tris.entries()) {
          if (!t.length) continue;
          const back = t.slice();
          for (let k = 0; k < back.length; k += 3) {
            back[k + 1] = t[k + 2];
            back[k + 2] = t[k + 1];
          } // mirrored, so wound the other way
          primitives.push({
            attributes,
            indices: g.accessor(back, "SCALAR", false, 32),
            material: await material(
              o,
              o.o.materials![Math.min(i, o.o.materials!.length - 1)],
              here,
            ),
          });
        }
        if (primitives.length) n.mesh = g.json.meshes.push({ primitives }) - 1;
      }
      for (const k of o.kids) {
        const c = await node(k, false, here);
        if (c !== undefined) under.push(c);
      }
      if (o.frames) tracks.push({ node: at, o });
      const does = roles.get(o);
      if (does) {
        // a frame of the part's own axes inside the piece, for the game to move, and back again
        const m = stood(o);
        const spot = new Vector3().setFromMatrixPosition(m);
        const to = new Matrix4().makeTranslation(spot.x, spot.y, spot.z);
        if (hangs) to.multiply(new Matrix4().makeRotationZ(Math.PI / 2)); // its Y is the wheel's up
        const add = (x: any) => g.json.nodes.push(x) - 1;
        const inner: any = {
          name: "in",
          matrix: to.clone().invert().multiply(m).toArray(),
          ...(n.mesh !== undefined ? { mesh: n.mesh } : {}),
          ...(under.length ? { children: [...under] } : {}),
        };
        delete n.mesh;
        let k = add(inner);
        for (const name of [...does].reverse()) {
          k = add({
            name,
            children: [k],
            ...(name === "wheelRise" ? { translation: [0, -sink, 0] } : {}),
          });
        }
        n.children = [
          add({
            name: "hold",
            matrix: m.clone().invert().multiply(to).toArray(),
            children: [k],
          }),
        ];
        return at;
      }
      if (!under.length && n.mesh === undefined && !o.frames && !kept) {
        if (at === g.json.nodes.length - 1) {
          g.json.nodes.pop();
          return undefined;
        }
      }
      if (under.length) n.children = under;
      return at;
    };
    const whole: any = { name: id, children: [1] };
    const root: any = { name: "body", matrix: turn.toArray(), children: [] };
    g.json.nodes.push(whole, root);
    for (const t of tops) {
      const n = await node(t);
      if (n !== undefined) root.children.push(n);
    }
    for (const o of part2.pivots) {
      // what turns, under a piece of the name the game turns
      const n = await node(o, true);
      if (n === undefined) continue;
      const set = g.json.nodes[n];
      delete set.translation;
      delete set.rotation;
      delete set.scale;
      const { frame, matrix } = hung(o, turn, !!p.airbrake && !p.fin);
      set.matrix = matrix;
      const turns = g.json.nodes.push({ name: "finPivot", children: [n] }) - 1;
      whole.children.push(
        g.json.nodes.push({ ...frame, children: [turns] }) - 1,
      );
    }
    if (part2.lamp) {
      // the glass the game lights up: a small pane whose +Z is where it shines, out from the hull
      const e = 0.02;
      const pane =
        g.json.meshes.push({
          primitives: [
            {
              attributes: {
                POSITION: g.accessor(
                  Float32Array.of(-e, -e, 0, e, -e, 0, e, e, 0, -e, e, 0),
                  "VEC3",
                  true,
                ),
                NORMAL: g.accessor(
                  Float32Array.of(0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1),
                  "VEC3",
                ),
              },
              indices: g.accessor(Uint32Array.of(0, 1, 2, 0, 2, 3), "SCALAR"),
              material:
                g.json.materials.push({
                  name: "glass",
                  pbrMetallicRoughness: {
                    metallicFactor: 0,
                    roughnessFactor: 0.2,
                  },
                }) - 1,
            },
          ],
        }) - 1;
      whole.children.push(
        g.json.nodes.push({
          name: "lightLens",
          mesh: pane,
          translation: part2.lamp.toArray(),
          rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2],
        }) - 1,
      );
    }
    if (!root.children.length) root.children = undefined;
    const clips = clipsOf(g, tracks, lasts, FRAMES);
    if (clips.length) g.json.animations = clips;
    for (const [k, x] of looks.entries())
      if (Object.keys(x).length) dressed[k].put(x);
    const glow = lamps
      .glow()
      .filter((x) => x.drive !== "open" || p.modules?.deploy); // the lights come on the part's own lights module
    if (glow.length) {
      p.glow = glow;
      if (glow.some((x) => x.drive === "switch"))
        p.modules = { ...p.modules, ...lamps.modules() };
    }
    return g.pack();
  }
}
