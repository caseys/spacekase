import { Euler, Matrix4, Quaternion, Vector3 } from "three/webgpu";
import {
  DIALS,
  MOST_PLACES,
  type Dial,
  type Drive,
  type Flame,
} from "../vessel/flames.ts";
import { at as curveAt } from "../vessel/curve.ts";
import { kids, num, nums, val, vals, type Node } from "./cfg.ts";

/**
 * Engine flames as mods describe them for Waterfall (ModuleWaterfallFX), as ours (vessel/flames.ts). Only its settings are
 * read: nothing of its code, shaders, meshes or pictures is used, and ours are drawn our own way.
 *
 * A pack keeps them in patches to its own parts, and most in templates that several engines share, its own or Waterfall's.
 */
const MODULE = "ModuleWaterfallFX";
const TUBES = /fx-(cylinder|volumetric-simple)$/i;
const GLOWS = /fx-billboard/i;
/** What a float of theirs is here. */
const FLOATS: Record<string, Dial> = {
  _Brightness: "bright",
  _Falloff: "fade",
  _FalloffStart: "hold",
  _FadeIn: "easeIn",
  _FadeOut: "easeOut",
  _ExpandOffset: "flare",
  _ExpandLinear: "spread",
  _ExpandSquare: "burst",
  _ExpandBounded: "bell",
  _Fresnel: "rim",
  _FresnelInvert: "hollow",
  _TintFalloff: "tint",
  _Noise: "rough",
  _TileX: "tileX",
  _TileY: "tileY",
  _SpeedX: "runX",
  _SpeedY: "runY",
  _Symmetry: "lobes",
  _SymmetryStrength: "gaps",
  _DirectionScale: "aim",
};
const PATTERN: [RegExp, string][] = [
  [/fx-noise-1$/i, "clouds"],
  [/fx-noise-4$|blurred$/i, "mist"],
  [/fx-noise-2$/i, "blobs"],
  [/fx-noise-3$/i, "specks"],
  [/fx-noise-5$|ion-noise$/i, "grain"],
  [/fx-noise-6$/i, "cells"],
];
const HOW: Record<string, Drive["how"]> = {
  REPLACE: "set",
  MULTIPLY: "times",
  ADD: "plus",
  SUBTRACT: "minus",
};
/** Mods that a patch may ask for and that this stands in for. */
const STANDS_IN =
  /^(Waterfall|StockWaterfallEffects|SmokeScreen|B9PartSwitch)$/i;

/** KSP writes "_" in a part's name as "." in places. */
const same = (name: string) => name.toLowerCase().replace(/_/g, ".");
/** Would ModuleManager use a patch with these conditions, with nothing there but this pack and Waterfall? */
function holds(key: string, own: (mod: string) => boolean): boolean {
  const there = (s: string): boolean =>
    s.startsWith("!")
      ? !there(s.slice(1))
      : STANDS_IN.test(s.trim()) || own(s.trim());
  return [...key.matchAll(/:NEEDS\[([^\]]*)\]/gi)].every(([, all]) =>
    all
      .split(/[,&]/)
      .filter(Boolean)
      .every((any) => any.split("|").some(there)),
  );
}
/** Whom a patch is for, if that is said by name. */
function aims(key: string): ((name: string) => boolean) | null {
  const m = /^@PART\s*\[([^\]]+)\]/i.exec(key);
  if (!m || /:HAS\[/i.test(key)) return null;
  const all = m[1].split(/[|,]/).map((s) => same(s.trim()));
  if (all.includes("*")) return null;
  if (all.some((s) => s.split(/\*+/).length > 5)) return null; // none asks for that much, and it could take for ever
  const tests = all.map(
    (s) =>
      new RegExp(
        `^${s
          .replace(/[.+^${}()|\\]/g, "\\$&")
          .replace(/\*+/g, ".*")
          .replace(/\?/g, ".")}$`,
      ),
  );
  return (name) => tests.some((t) => t.test(same(name)));
}
/** What a pack's patch does for the flames of the parts it is for. */
export interface FlamePatch {
  is: (name: string) => boolean;
  give: Node[];
  /** Its EFFECTS, in place of those there. */ effects?: Node;
  /** It takes away what was there first. */ clears: boolean;
  /** ModuleManager's order: the later ones say what stands. */ turn: number;
}
/** With a choice of flames instead (B9PartSwitch): the first that isn't what was there already. */
function chosen(patch: Node): Node[] {
  const sets = kids(patch, "MODULE")
    .filter((m) => val(m, "name") === "ModuleB9PartSwitch")
    .flatMap((m) => kids(m, "SUBTYPE"))
    .flatMap((t) => kids(t, "MODULE"))
    .filter((m) => val(kids(m, "IDENTIFIER")[0], "name") === MODULE)
    .map((m) => kids(kids(m, "DATA")[0], "TEMPLATE"));
  const nodes = sets.find((t) => t.length);
  if (!nodes) return [];
  // What turns them is in the module they go into, which isn't here: by the names everybody uses.
  const turns = ["atmosphereDepth", "throttle", "mach", "random"].map(
    (name) => ({ name: "CONTROLLER", values: [["name", name]], nodes: [] }),
  ) as Node[];
  return [
    { name: "MODULE", values: [["name", MODULE]], nodes: [...turns, ...nodes] },
  ];
}
/** The patches in this file that give parts flames, the pack's own parts or others'. */
export function flamePatches(
  cfg: Node,
  own: (mod: string) => boolean,
): FlamePatch[] {
  return cfg.nodes.flatMap((n) => {
    const is = aims(n.name);
    if (!is || !holds(n.name, own)) return [];
    const plain = n.nodes
      .filter(
        (m) =>
          /^[%&]?MODULE(:|$)/.test(m.name) &&
          val(m, "name") === MODULE &&
          holds(m.name, own),
      )
      .map((m) => ({ ...m, name: "MODULE" }));
    const give = plain.length ? plain : chosen(n);
    const clears =
      (!plain.length && !!give.length) ||
      n.nodes.some(
        (m) => /^[!-]MODULE\b/.test(m.name) && m.name.includes(MODULE),
      );
    const turn = /:FINAL/i.test(n.name)
      ? 3
      : /:LAST\[/i.test(n.name)
        ? 2
        : /:(FOR|AFTER|BEFORE)\[/i.test(n.name)
          ? 1
          : 0;
    const effects = kids(n, "EFFECTS").at(-1);
    return give.length || clears || effects
      ? [{ is, give, clears, turn, ...(effects ? { effects } : {}) }]
      : [];
  });
}
/** Puts them into a part's own file. */
export function patchFlames(part: Node, name: string, all: FlamePatch[]) {
  if (all.some((x) => x.clears && x.is(name)))
    part.nodes = part.nodes.filter((m) => val(m, "name") !== MODULE);
  part.nodes.push(...givenTo(name, all));
  const effects = effectsFor(name, all);
  if (effects) part.nodes.push(effects);
}
/** The effects, sounds among them, that these give a part. */
export const effectsFor = (name: string, all: readonly FlamePatch[]) =>
  all
    .filter((x) => x.effects && x.is(name))
    .sort((a, b) => a.turn - b.turn)
    .at(-1)?.effects;
/** What these leave a part with. */
export const givenTo = (name: string, all: readonly FlamePatch[]): Node[] =>
  all
    .filter((x) => x.is(name))
    .sort((a, b) => a.turn - b.turn)
    .reduce<Node[]>((had, x) => [...(x.clears ? [] : had), ...x.give], []);

const round = (x: number) =>
  +Math.max(-1e5, Math.min(1e5, x)).toPrecision(5) || 0;
const curve = (c: Node | undefined, by = 1): Drive["curve"] | undefined => {
  const keys = vals(c, "key")
    .map((k) => nums(k).filter(Number.isFinite))
    .filter((k) => k.length >= 2)
    .sort((a, b) => a[0] - b[0])
    .filter((k, i, all) => !i || round(k[0]) > round(all[i - 1][0]))
    .slice(0, 32)
    .map((k) => [
      round(k[0]),
      ...(k.length >= 4 ? k.slice(1, 4) : [k[1]]).map((y) => round(y * by)),
    ]);
  return keys.length ? (keys as Drive["curve"]) : undefined;
};

/** What a controller is here. A number: it always says that. undefined: what it follows isn't here, and neither is what it changes. */
function driverOf(c: Node): Drive["by"] | number | undefined {
  const s =
    `${val(c, "linkedTo") ?? val(c, "name") ?? ""} ${c.name}`.toLowerCase();
  if (s.includes("atmosphere")) return "air";
  if (/throttle|thrust|rcs/.test(s)) return "throttle";
  if (s.includes("mach")) return "mach";
  if (s.includes("engineonoff")) return 1;
  return undefined;
}
/** Where the points of a name are, part axes. */
export type Places = (name: string) => Matrix4[];
/** What hangs there: turned as the point is, but as big as if the point were of no size of its own, which some models' aren't. */
function hung(m: Matrix4, { at, turn, size }: Hangs, big: number): Matrix4 {
  const axes = [0, 1, 2].map((i) =>
    new Vector3().setFromMatrixColumn(m, i).normalize().multiplyScalar(big),
  );
  return new Matrix4()
    .makeBasis(axes[0], axes[1], axes[2])
    .setPosition(at.clone().applyMatrix4(m))
    .multiply(new Matrix4().compose(new Vector3(), turn, size));
}

interface Hangs {
  on: string;
  at: Vector3;
  turn: Quaternion;
  size: Vector3;
  /** How big a metre of KSP's is here. */ big: number;
}
const turnOf = (s: string | undefined) => {
  const [x = 0, y = 0, z = 0] = nums(s).map((d) => (d * Math.PI) / 180);
  const q = new Quaternion().setFromEuler(new Euler(x, y, z, "YXZ"));
  return new Quaternion(q.x, -q.y, -q.z, q.w); // their x goes the other way (convert.ts)
};
const vecOf = (s: string | undefined, otherwise: number) => {
  const v = nums(s);
  return new Vector3(...[0, 1, 2].map((i) => v[i] ?? otherwise));
};

const placeOf = (s: string | undefined) =>
  vecOf(s, 0).multiply(new Vector3(-1, 1, 1));

function flameOf(
  e: Node,
  hang: Hangs,
  controllers: Map<string, Drive["by"] | number | undefined>,
  swings: Map<string, number>,
  places: Places,
): Flame[] {
  const model = kids(e, "MODEL")[0];
  const material = kids(model, "MATERIAL")[0];
  const path = val(model, "path") ?? "";
  const shader = val(material, "shader") ?? "";
  const glow = GLOWS.test(path);
  if (!material || (!glow && !TUBES.test(path))) return [];
  if (/Distortion|Alpha/i.test(shader)) return []; // the air shimmering, and smoke: not light
  const scale = vecOf(val(model, "scaleOffset"), 1);
  const off = placeOf(val(model, "positionOffset"));
  // The mesh of a tube goes along its own -Y.
  const way = new Vector3(0, -1, 0).applyQuaternion(
    turnOf(val(model, "rotationOffset")),
  );
  const straight = !glow && way.z > 0.99;
  const points = places(hang.on).map((m) => hung(m, hang, hang.big));
  if (!points.length) return [];
  /** How much longer a step of 1 there is here. */
  const by = (m: Matrix4, v: Vector3) =>
    v
      .clone()
      .applyMatrix4(m)
      .sub(new Vector3().setFromMatrixPosition(m))
      .length() / v.length();
  const across = by(points[0], new Vector3(1, 0, 0));
  const down = by(points[0], glow ? new Vector3(0, 0, 1) : way);
  const set: Partial<Record<Dial, number>> = {
    wide: ((scale.x + (glow ? scale.y : scale.z)) / 2) * across,
    long: scale.y * down,
    lift: straight ? off.z * down : 0,
    tileX: 1,
    runY: 1 / 20,
  };
  for (const f of kids(material, "FLOAT")) {
    const d = FLOATS[val(f, "floatName") ?? ""];
    // (The one for what is inside a bell widens evenly, whatever its file says of more.)
    if (d && !(d === "burst" && shader.includes("Volumetric")))
      set[d] = num(f, "value", DIALS[d]);
  }
  const t = kids(material, "TEXTURE").find(
    (x) => val(x, "textureSlotName") === "_MainTex",
  );
  const times = nums(val(t, "textureScale"));
  set.tileX = (set.tileX ?? 1) * (times[0] || 1);
  set.tileY = (set.tileY ?? 1) * (times[1] || 1);
  // Theirs run by Unity's slow clock, a twentieth of a second's pace.
  const runs = kids(material, "FLOAT").some(
    (f) => val(f, "floatName") === "_SpeedY",
  );
  if (runs) set.runY = (set.runY ?? 0) / 20;
  if (set.runX) set.runX /= 20;
  for (const c of kids(material, "COLOR")) {
    const end = { _StartTint: "0", _EndTint: "1" }[val(c, "colorName") ?? ""];
    if (!end) continue;
    const rgb = nums(val(c, "colorValue"));
    ["r", "g", "b"].forEach(
      (k, i) => (set[`${k}${end}` as Dial] = rgb[i] || 0),
    );
  }
  const drives: Drive[] = [];
  for (const m of e.nodes) {
    const what = /^(FLOAT|COLOR|POSITION|SCALE)MODIFIER$/.exec(m.name)?.[1];
    if (!what) continue;
    const name = val(m, "controllerName") ?? "";
    const c = controllers.get(name);
    // It shines only at a moment that isn't known here, as engines light.
    if (
      what === "FLOAT" &&
      c === undefined &&
      controllers.has(name) &&
      FLOATS[val(m, "floatName") ?? ""] === "bright"
    )
      return [];
    const how = HOW[val(m, "combinationType") ?? "REPLACE"] ?? "set";
    const inner = !(val(m, "transformName") ?? "").endsWith("(Clone)");
    const swing = /true/i.test(val(m, "useRandomness") ?? "")
      ? (swings.get(val(m, "randomnessController") ?? "") ?? 1) *
        num(m, "randomnessScale", 1)
      : 0;
    const turn = (dial: Dial, from: string, unit = 1) => {
      let line = curve(kids(m, from)[0], how === "times" ? 1 : unit);
      if (!line || c === undefined) return;
      if (typeof c === "number") line = [[0, round(curveAt(line, c))]];
      drives.push({
        dial,
        by: typeof c === "number" ? "throttle" : c,
        how,
        curve: line,
        ...(swing ? { jitter: round(Math.abs(swing * unit)) } : {}),
      });
    };
    if (what === "FLOAT") {
      const d = FLOATS[val(m, "floatName") ?? ""];
      if (d) turn(d, "floatCurve", d === "runX" || d === "runY" ? 1 / 20 : 1);
    } else if (what === "COLOR") {
      const end = { _StartTint: "0", _EndTint: "1" }[val(m, "colorName") ?? ""];
      if (end)
        for (const k of ["r", "g", "b"])
          turn(`${k}${end}` as Dial, `${k}Curve`);
    } else if (what === "SCALE") {
      turn(inner ? "fat" : "wide", "xCurve", inner ? 1 : across);
      turn(inner ? "tall" : "long", "yCurve", inner ? 1 : down);
    } else if (!glow && inner) turn("slip", "yCurve", -1);
    else if (straight) turn("lift", "zCurve", down);
  }
  const start = new Vector3(off.x, off.y, straight ? 0 : off.z);
  const tex = val(t, "texturePath") ?? "";
  const rest = {
    ...(tex && !glow
      ? { pattern: PATTERN.find(([re]) => re.test(tex))?.[1] ?? "clouds" }
      : {}),
    set: Object.fromEntries(
      Object.entries(set)
        .map(([k, v]) => [k, round(v)] as const)
        .filter(([k, v]) => v !== DIALS[k as Dial]),
    ),
    ...(drives.length ? { drives: drives.slice(0, 40) } : {}),
  };
  // Nozzles that point elsewhere have one of their own.
  const ways = new Map<string, Flame>();
  for (const m of points) {
    const to = way.clone().transformDirection(m);
    const key = glow
      ? ""
      : to
          .toArray()
          .map((x) => x.toFixed(2))
          .join();
    const at = start
      .clone()
      .applyMatrix4(m)
      .toArray()
      .map(round) as Flame["at"][0];
    const had = ways.get(key);
    if (had) had.at.push(at);
    else
      ways.set(key, {
        shape: glow ? "glow" : "tube",
        at: [at],
        ...(!glow && to.y > -0.9999
          ? { way: to.toArray().map(round) as Flame["way"] }
          : {}),
        ...rest,
      });
  }
  return [...ways.values()];
}

/** The flames it shares with others that aren't there, by name. */
const missing = (m: Node, there: ReadonlyMap<string, Node>) =>
  kids(m, "TEMPLATE")
    .map((t) => val(t, "templateName") ?? "")
    .filter((name) => !there.has(name));
export const needsTemplate = (m: Node, there: ReadonlyMap<string, Node>) =>
  missing(m, there).length > 0;
/** Which mods have those that are missing, as far as their names say. */
export const lenders = (all: Node[], there: ReadonlyMap<string, Node>) => [
  ...new Set(
    all
      .flatMap((m) => missing(m, there))
      .map((name) =>
        /^stock-|-SWE$/i.test(name) ? "StockWaterfallEffects" : "Waterfall",
      ),
  ),
];

/** Which of our ordinary flames is the nearest to a template that isn't there, by its name. */
const LIKE: [RegExp, string][] = [
  [/jet|turbofan|afterburner|kerozine/i, "jet"],
  [/methalox/i, "methalox"],
  [/hydrolox|lh2|hydrogen/i, "hydrolox"],
  [/hypergolic|aerozine|udmh|hydrazine|nitric/i, "hypergolic"],
  [/solid|srb|srm/i, "solid"],
  [/kero|alcolox|ethalox|hydyne/i, "kerolox"],
];
/**
 * The flames of one engine module, where some are described for it. Those whose template isn't there are left out; with none
 * left, "exhaust" names the ordinary flame that is the nearest. (With others it is for the smoke and the sound.)
 */
export function flamesOf(
  engine: Node,
  engines: Node[],
  modules: Node[],
  templates: ReadonlyMap<string, Node> | undefined,
  places: Places,
  big: number,
  /** Those of its thrusters, not of an engine. */ small = false,
): { flames?: Flame[]; exhaust?: string } {
  // (One that goes from much thrust to much Isp is several here, with a number after its id: dialects.ts.)
  const idsOf = (q: Node) => {
    const id = val(q, "engineID") ?? "";
    return [id, id.replace(/\d$/, "")];
  };
  const ids = idsOf(engine);
  const known = new Set(engines.flatMap(idsOf));
  const mine = modules.filter((m) => {
    if (val(m, "name") !== MODULE) return false;
    const own = [m, ...m.nodes]
      .filter((n) => n === m || n.name.endsWith("CONTROLLER"))
      .flatMap((n) => vals(n, "engineID"))
      .filter(Boolean);
    const rcs = m.nodes.some((n) =>
      /rcs/i.test(`${n.name} ${val(n, "linkedTo") ?? ""}`),
    );
    if (small) return rcs;
    if (own.some((x) => known.has(x))) return own.some((x) => ids.includes(x));
    return !rcs && (!own.length || engines.length === 1);
  });
  if (!mine.length) return {};
  const flames: Flame[] = [];
  let used = 0;
  let like: string | undefined;
  for (const m of mine) {
    const controllers = new Map<string, Drive["by"] | number | undefined>();
    const swings = new Map<string, number>();
    for (const c of m.nodes.filter((n) => n.name.endsWith("CONTROLLER"))) {
      const name = val(c, "name") ?? "";
      const [a = -1, b = 1] = nums(val(c, "range"));
      if (/random/i.test(`${c.name} ${name} ${val(c, "linkedTo") ?? ""}`))
        swings.set(name, Math.max(Math.abs(a), Math.abs(b)));
      else controllers.set(name, driverOf(c));
    }
    const read = (from: Node, t?: Node) => {
      const on = val(t, "overrideParentTransform");
      for (const e of kids(from, "EFFECT")) {
        const f = flameOf(
          e,
          {
            on: on?.trim() || (val(e, "parentName") ?? "thrustTransform"),
            at: placeOf(val(t, "position")),
            turn: turnOf(val(t, "rotation")),
            size: vecOf(val(t, "scale"), 1),
            big,
          },
          controllers,
          swings,
          places,
        );
        for (const x of f) {
          x.at.length = Math.min(x.at.length, 60);
          if (flames.length >= 40 || used + x.at.length > MOST_PLACES) break;
          used += x.at.length;
          flames.push(x);
        }
      }
    };
    read(m);
    for (const t of kids(m, "TEMPLATE")) {
      const name = val(t, "templateName") ?? "";
      const it = templates?.get(name);
      like ??= LIKE.find(([re]) => re.test(name))?.[1];
      if (it) read(it, t);
    }
  }
  return {
    ...(flames.length ? { flames } : {}),
    ...(like ? { exhaust: like } : {}),
  };
}
/** What a mode of an engine has that the first hasn't. Its flames are always said: without, it would have the first one's. */
export const unlike = (
  mode: Record<string, unknown>,
  first: Record<string, unknown>,
) =>
  Object.fromEntries(
    Object.entries(mode).filter(
      ([k, v]) =>
        /^(exhaust|flames|sound)$/.test(k) ||
        JSON.stringify(v) !== JSON.stringify(first[k]),
    ),
  );
