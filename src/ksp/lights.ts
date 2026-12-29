import { kids, num, nums, val, vals, type Node } from "./cfg.ts";
import type { Mu, MuClip, MuKey, MuMaterial, MuObject } from "./mu.ts";
import type { Glow } from "../vessel/glow.ts";
import { MOST_GLOW, MOST_KEYS } from "../vessel/glow.ts";

/**
 * KSP's animated colors, as the "glow" of a part file (src/vessel/glow.ts): windows and lamps that come on (ModuleColorChanger,
 * and clips on ModuleAnimateGeneric), indicators that follow how far a part is open, engine glow by throttle (FXModuleAnimateThrottle)
 * and by heat (ModuleAnimateHeat). Only what shines by itself or its main color is carried over.
 */
export interface Piece {
  o: MuObject;
  mu: Mu;
  path: string;
  hidden: boolean;
  never: boolean;
  kids: Piece[];
}
interface Want extends Glow {
  /** The first color as the model has it, 0..1 each. */ from: number[];
  worked: boolean;
}
export interface Lamps<P> {
  /** For the part file, once the model is drawn: those that found something to change. */
  glow(): Glow[];
  /** The part's "lights" module, if something is on its switch. */
  modules(): Record<string, Record<string, any>>;
  /** The glow that changes this material of this piece, if any: its material is given its name. ok: it has been made so. */
  claim(
    o: P,
    material: number,
  ): { name: string; as: Glow["as"]; from: number[]; ok(): void } | undefined;
}
/** A soft glow shell or card of a model: its shader only adds light. */
export const isShell = (shader: string) => /Additive|Particle/i.test(shader);
const EMISSIVE = /^_Emiss(ive|ion)Color$/;
const round = (v: number, d = 3) => +v.toFixed(d);
const clamp = (v: number) => Math.max(0, Math.min(1, v));
/** What shines: KSP's emissive shaders take the color's alpha as how bright it is. */
const lit = (c: number[], alpha: boolean) =>
  alpha ? c.slice(0, 3).map((v) => v * clamp(c[3])) : c.slice(0, 3);
const hex = (c: number[]) =>
  `#${c
    .slice(0, 3)
    .map((v) =>
      Math.round(clamp(v) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

/** A Unity curve at time t: smooth between keys, by their slopes. */
export function sample(keys: MuKey[], t: number): number {
  if (!keys.length) return 0;
  if (t <= keys[0].t) return keys[0].v;
  const i = keys.findIndex((k) => k.t >= t);
  if (i < 0) return keys[keys.length - 1].v;
  const a = keys[i - 1];
  const b = keys[i];
  const w = b.t - a.t;
  const u = w ? (t - a.t) / w : 1;
  if (!Number.isFinite(a.out) || !Number.isFinite(b.in))
    return u < 1 ? a.v : b.v; // a step
  const u2 = u * u;
  const u3 = u2 * u;
  return (
    (2 * u3 - 3 * u2 + 1) * a.v +
    (u3 - 2 * u2 + u) * w * a.out +
    (3 * u2 - 2 * u3) * b.v +
    (u3 - u2) * w * b.in
  );
}
/** The keys of one of a cfg's curves: `key = time value [in out]`. Keys without slopes are joined by straight lines. */
function cfgKeys(c: Node | undefined): MuKey[] {
  const k = vals(c, "key")
    .map(nums)
    .filter((x) => x.length >= 2 && x.every(Number.isFinite))
    .sort((a, b) => a[0] - b[0])
    .slice(0, 64);
  return k.map((x, i) => {
    const line = (j: number) =>
      k[j] && k[j][0] !== x[0] ? (k[j][1] - x[1]) / (k[j][0] - x[0]) : 0;
    return {
      t: x[0],
      v: x[1],
      in: x.length >= 4 ? x[2] : line(i - 1),
      out: x.length >= 4 ? x[3] : line(i + 1),
    };
  });
}
/** Some times along 0..end to look at: where the curves have keys, or if there are too many (or too few), evenly. */
function timesOf(curves: MuKey[][], end: number): number[] {
  const at = [...new Set(curves.flatMap((c) => c.map((k) => k.t)))].sort(
    (a, b) => a - b,
  );
  if (at.length < 2) return [0, end];
  if (at.length <= MOST_KEYS) return at;
  return Array.from(
    { length: MOST_KEYS },
    (_, i) => at[0] + ((at[at.length - 1] - at[0]) * i) / (MOST_KEYS - 1),
  );
}

export function lampsOf<P extends Piece>(a: {
  modules: Node[];
  /** The module that opens the part, if it does. */ opener?: Node;
  /** Its clip is run from its end. */ back?: boolean;
  every(f: (o: P) => void): void;
  /** W for one unit of KSP's electric charge a second. */ watts: number;
  note(s: string): void;
}): Lamps<P> {
  const wants: Want[] = [];
  const claims = new Map<P, Map<number, Want>>();
  const lights: Record<string, any> = {};
  const ours = new Map<string, P>();
  const all: P[] = [];
  a.every((o) => {
    all.push(o);
    ours.set(o.path, o);
  });
  const drawn = (o: P) =>
    !!o.o.mesh && !!o.o.materials?.length && !o.never && !o.hidden;
  const additive = (m: MuMaterial | undefined) => isShell(m?.shader ?? "");
  /** A soft shell or card of the model (additive: it only adds light) that this color tints, as KSP's _TintColor does. */
  const adds = (prop: string, where: P[]) =>
    prop === "_TintColor" &&
    where.some((o) => o.o.materials?.some((i) => additive(o.mu.materials[i])));
  const shines = (m: MuMaterial, prop: string) =>
    EMISSIVE.test(prop)
      ? (m.textures._Emissive ?? m.textures._EmissionMap) !== undefined &&
        (!!m.colors._EmissiveColor ||
          !!m.colors._EmissionColor ||
          /Emissive/i.test(m.shader))
      : !!m.colors[prop];

  /** Make a want of these colors and give it these pieces' materials. Returns false when nothing could show it. */
  function add(
    drive: Glow["drive"],
    prop: string,
    keys: Glow["keys"],
    from: number[],
    seconds: number | undefined,
    where: P[],
  ): boolean {
    const halo = adds(prop, where);
    const as = halo ? "add" : EMISSIVE.test(prop) ? "glow" : "tint";
    const same = wants.find(
      (x) =>
        x.drive === drive &&
        x.as === as &&
        x.seconds === seconds &&
        JSON.stringify(x.keys) === JSON.stringify(keys),
    ); // lamps that do alike share one
    const w: Want = same ?? {
      material: `glow${wants.length + 1}`,
      drive,
      as,
      keys,
      from,
      worked: false,
      ...(seconds ? { seconds } : {}),
    };
    let n = 0;
    for (const o of where) {
      if (!drawn(o)) continue;
      for (const i of new Set(o.o.materials)) {
        if (halo !== additive(o.mu.materials[i])) continue;
        if (!shines(o.mu.materials[i], prop)) continue;
        const mine = claims.get(o) ?? new Map<number, Want>();
        if (mine.has(i)) {
          if (mine.get(i)!.drive !== drive || mine.get(i)!.as !== as) {
            a.note("It changes one surface in two ways: the first is kept");
          }
          continue;
        }
        mine.set(i, w);
        claims.set(o, mine);
        n++;
      }
    }
    if (!n || (!same && wants.length >= MOST_GLOW)) return false;
    if (!same) wants.push(w);
    return true;
  }
  /** The part's own switch: its first is kept. */
  const lamp = (
    seconds: number,
    group: string | undefined,
    watts = 0,
    startOn = false,
  ) => {
    if (!Object.keys(lights).length) {
      Object.assign(lights, {
        seconds: round(Math.min(10, Math.max(0.1, seconds)), 1),
        ...(startOn ? { startOn } : {}),
        ...(/^light/i.test(group ?? "")
          ? { group: "light" }
          : /^\w+$/.test(group ?? "")
            ? { group: group!.toLowerCase() }
            : {}),
        ...(watts ? { watts } : {}),
      });
    } else if (watts && !lights.watts) lights.watts = watts;
  };

  // Running engines don't heat up here: one that glows when hot does it as it burns, slowly.
  const burns = a.modules.some((m) =>
    (val(m, "name") ?? "").startsWith("ModuleEngines"),
  );
  const hot: Glow["drive"] = burns ? "throttle" : "heat";
  const hotFor = burns ? 8 : undefined;

  // ---- Colors the cfg gives as curves of 0..1 (ModuleColorChanger)
  for (const m of a.modules) {
    const kind = val(m, "name");
    if (kind !== "ModuleColorChanger" && kind !== "ModuleRestockRCSGlow")
      continue;
    const rcs = kind === "ModuleRestockRCSGlow"; // the glow of a thruster while it fires
    const id = rcs ? "rcs" : (val(m, "moduleID") ?? "");
    const prop = rcs
      ? (val(m, "shaderColorParameter") ?? "_TintColor")
      : (val(m, "shaderProperty") ?? "_EmissiveColor");
    const curves = ["red", "green", "blue", "alpha"].map((c) =>
      cfgKeys(kids(m, `${c}Curve`)[0]),
    );
    if (!curves.some((c) => c.length)) continue;
    const drive: Glow["drive"] | undefined = rcs
      ? "rcs"
      : /heat/i.test(id)
        ? hot
        : /throttle/i.test(id)
          ? "throttle"
          : !/^false$/i.test(val(m, "toggleInEditor") ?? "") ||
              !/^false$/i.test(val(m, "toggleInFlight") ?? "")
            ? "switch"
            : undefined;
    if (!drive) {
      a.note(
        `A color change of its (${id || prop}) is left out: nothing here says what moves it`,
      );
      continue;
    }
    const top = Math.max(1, ...curves.flatMap((c) => c.map((k) => k.t)));
    const at = timesOf(curves, 1).map((t) => Math.min(1, Math.max(0, t / top)));
    const times = [...new Set(at)];
    const rgba = (t: number) =>
      curves.map((c, i) => (c.length ? sample(c, t * top) : i === 3 ? 1 : 0));
    const exclude = (val(m, "excludedRenderer") ?? "")
      .split(/[;,]/)
      .map((x) => x.trim())
      .filter(Boolean);
    const include = (val(m, "includedRenderer") ?? "")
      .split(/[;,]/)
      .map((x) => x.trim())
      .filter(Boolean);
    const where = all.filter(
      (o) =>
        (!include.length || include.includes(o.o.name)) &&
        !exclude.includes(o.o.name),
    );
    const glows = EMISSIVE.test(prop) || adds(prop, where);
    const keys = times.map((t) => {
      const c = rgba(t);
      return [
        round(t),
        glows ? hex(lit(c, curves[3].length > 0)) : hex(c),
      ] as Glow["keys"][0];
    });
    if (keys.length < 2) keys.push([1, keys[0][1]]);
    const rate = num(m, "animRate", 1);
    const seconds = /^true$/i.test(val(m, "useRate") ?? "")
      ? 1 / Math.max(0.01, rate)
      : rate;
    if (
      !add(
        drive,
        prop,
        keys,
        lit(rgba(0), glows && curves[3].length > 0),
        drive === hot && /heat/i.test(id)
          ? hotFor
          : drive === "throttle"
            ? Math.min(60, +seconds.toFixed(1)) || undefined
            : undefined,
        where,
      )
    ) {
      a.note(
        `A color change of its (${prop}) is left out: no surface here can show it`,
      );
      continue;
    }
    if (drive === "switch") {
      lamp(
        seconds,
        val(m, "defaultActionGroup"),
        num(m, "resourceAmount", 0) > 0
          ? Math.max(1, Math.round(num(m, "resourceAmount", 0) * a.watts))
          : 0,
        /^true$/i.test(val(m, "animState") ?? ""),
      );
    }
  }

  // ---- Colors in an animation clip of the model: by how far it is played
  const first = (name: string | undefined) => {
    const f: [P, MuClip][] = [];
    for (const o of all) {
      const c = name ? o.o.clips?.find((x) => x.name === name) : undefined;
      if (c?.curves.some((k) => k.type === 1)) f.push([o, c]);
    }
    return f;
  };
  const clipWants = (
    m: Node,
    name: string | undefined,
    drive: Glow["drive"] | undefined,
    seconds: number | undefined,
  ) => {
    for (const [holder, clip] of first(name)) {
      const end = Math.max(
        1e-3,
        ...clip.curves.flatMap((c) => c.keys.map((k) => k.t)),
      );
      const groups = new Map<
        string,
        { path: string; prop: string; ch: Record<string, MuKey[]> }
      >();
      for (const c of clip.curves) {
        const [, prop, ch] = /^(_\w+)\.([rgba])$/.exec(c.prop) ?? [];
        if (c.type !== 1 || !prop) continue;
        const g = groups.get(`${c.path}|${prop}`) ?? {
          path: c.path,
          prop,
          ch: {},
        };
        g.ch[ch] = c.keys;
        groups.set(`${c.path}|${prop}`, g);
      }
      for (const { path, prop, ch } of groups.values()) {
        const piece = ours.get([holder.path, path].filter(Boolean).join("/"));
        if (!piece) continue;
        if (!drive) {
          a.note(
            `Its indicator "${name}" is left out: nothing here says what moves it`,
          );
          return;
        }
        const curves = ["r", "g", "b", "a"].map((c) => ch[c] ?? []);
        const times = timesOf(curves, end);
        const rgba = (t: number) =>
          curves.map((c, i) => (c.length ? sample(c, t) : i === 3 ? 1 : 0));
        const glows = EMISSIVE.test(prop) || adds(prop, [piece]);
        const back = drive === "open" && a.back;
        if (back) times.reverse();
        const keys = times.map((t) => {
          const c = rgba(t);
          const x = round(back ? 1 - t / end : t / end);
          return [x, glows ? hex(lit(c, !!ch.a)) : hex(c)] as Glow["keys"][0];
        });
        if (
          !add(
            drive,
            prop,
            keys,
            lit(rgba(times[0]), glows && !!ch.a),
            seconds,
            [piece],
          )
        )
          continue;
        if (drive === "switch") {
          lamp(
            end / Math.max(0.1, Math.abs(num(m, "animSpeed", 1))),
            val(m, "defaultActionGroup"),
          );
        }
      }
    }
  };
  for (const m of a.modules) {
    const kind = val(m, "name") ?? "";
    const name = val(
      m,
      kind === "ModuleAnimateHeat" ? "ThermalAnim" : "animationName",
    );
    if (!name || !first(name).length) continue;
    if (kind === "ModuleLight") a.note("Its lamp glass does not glow");
    else if (kind === "FXModuleAnimateThrottle") {
      clipWants(
        m,
        name,
        "throttle",
        Math.min(60, 1 / Math.max(0.05, num(m, "responseSpeed", 0.1))),
      );
    } else if (kind === "ModuleAnimateHeat") clipWants(m, name, hot, hotFor);
    else if (m === a.opener) clipWants(m, name, "open", undefined);
    else if (kind === "ModuleAnimateGeneric") {
      clipWants(
        m,
        name,
        /light/i.test(
          `${val(m, "defaultActionGroup")} ${val(m, "startEventGUIName")} ${val(m, "actionGUIName")}`,
        )
          ? "switch"
          : undefined,
        undefined,
      );
    }
  }

  return {
    glow: () =>
      wants.filter((w) => w.worked).map(({ from, worked, ...g }) => g),
    modules: (): Record<string, Record<string, any>> =>
      wants.some((w) => w.worked && w.drive === "switch") ? { lights } : {},
    claim(o, material) {
      const w = claims.get(o)?.get(material);
      return (
        w && {
          name: w.material,
          as: w.as === "add" ? "tint" : w.as, // a shell's color is its main color in the model
          from: w.from,
          ok: () => {
            w.worked = true;
          },
        }
      );
    },
  };
}
