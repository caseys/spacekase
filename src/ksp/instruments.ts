import type {
  Clip,
  Color,
  Glass,
  Label,
  Live,
  On,
  Page,
  Press,
  Show,
  Three,
} from "../render/instrumentSpec.ts";
import { kids, nums, val, vals, type Node } from "./cfg.ts";
import type { Source } from "./convert.ts";
import { readDds, writePng } from "./image.ts";
import { sample } from "./lights.ts";
import { readMu, type Mu, type MuObject } from "./mu.ts";
import { ACTIONS, TOLD, nameOf } from "./rpmNames.ts";

/**
 * RasterPropMonitor's instruments as ours (render/instrumentSpec.ts): its config files say what of a prop moves, glows, reads
 * and can be pressed, by which of its numbers. Only that is read, none of its code.
 */
export interface Fitted {
  live: Live;
  /** Pieces that something here goes by, which the model keeps even if they are empty. */
  pieces: Set<string>;
  notes: string[];
}
const FRAMES = 12;
const round = (v: number) => Number(v.toFixed(5)) || 0;
const GLASS = "RasterPropMonitor";
const plainKey = (s: string) => s.replace(/[^\w]/g, "_");

/** Lines that hold only with (or without) another mod: none of them is here. */
function settled(n: Node): Node {
  const values = n.values.flatMap(([k, v]): [string, string][] => {
    const m = /^(\w+):NEEDS\[(.*)\]$/i.exec(k);
    if (!m) return [[k, v]];
    return m[2].split(/[,&]/).every((x) => x.trim().startsWith("!"))
      ? [[m[1], v]]
      : [];
  });
  return { ...n, values, nodes: n.nodes.map(settled) };
}

export async function instrumentsOf(
  things: { node: Node; models: string[] }[],
  rpm: readonly Node[],
  strings: readonly string[],
  src: Source,
): Promise<Fitted | null> {
  const live: Live = {
    defs: {},
    shows: [],
    clips: {},
    labels: [],
    presses: [],
    screens: [],
    pictures: {},
  };
  const pieces = new Set<string>();
  const unknown = new Map<string, number>();
  const colors = new Map<string, Color>();
  const derived = new Map<string, Node>();
  for (const n of rpm) {
    const name = val(n, "name") ?? "";
    if (n.name === "RPM_GLOBALCOLORSETUP")
      for (const c of kids(n, "COLORDEFINITION"))
        colors.set(`COLOR_${val(c, "name")}`, rgb(val(c, "color")));
    else if (n.name === "RPM_MAPPED_VARIABLE")
      derived.set(`MAPPED_${val(n, "mappedVariable")}`, n);
    else {
      const kind = /^RPM_(CUSTOM|MATH|SELECT)_VARIABLE$/.exec(n.name)?.[1];
      if (kind) derived.set(`${kind}_${name}`, n);
    }
  }

  // ---- Numbers
  function rgb(s: string | undefined): Color {
    const known = colors.get((s ?? "").trim());
    if (known) return known;
    const v = nums(s).slice(0, 3);
    return v.length === 3 && v.every(Number.isFinite)
      ? (v.map((x) => round(x / 255)) as Color)
      : [1, 1, 1];
  }
  const said = (raw: string): string => {
    const name = raw.trim();
    if (name.startsWith("$")) return `'${name.slice(1).replaceAll("'", "’")}'`;
    const n = derived.get(name);
    if (n) {
      if (!(name in live.defs)) {
        live.defs[name] = "0"; // one that goes by itself ends here
        live.defs[name] = made(n);
      }
      return name;
    }
    const plugin = /^PLUGIN_\w+:(\w+)$/.exec(name)?.[1];
    if (plugin) {
      const is = TOLD[plugin] ?? ACTIONS[plugin.replace(/State$/, "")]?.is;
      if (is) return is;
    }
    const f = nameOf(name, strings);
    if (f === undefined) unknown.set(name, (unknown.get(name) ?? 0) + 1);
    return f === undefined ? "0" : /^[\w.:]+$/.test(f) ? f : `(${f})`;
  };
  /** Between two numbers, either of which may be a name. */
  const ends = (s: string | undefined, or = ["0", "1"]) => {
    const [a, b] = (s ?? "").split(",").map((x) => x.trim());
    return a && b ? [said(a), said(b)] : or;
  };
  const within = (n: Node, key = "range") => {
    const [a, b] = ends(val(n, key), ["0.5", "1e9"]);
    return `in(${said(val(n, "name") ?? "0")}, ${a}, ${b})`;
  };
  function made(n: Node): string {
    if (n.name === "RPM_MAPPED_VARIABLE") {
      const [a, b] = ends(val(n, "sourceRange"));
      const [c, d] = ends(val(n, "mappedRange"));
      return `map(${said(val(n, "sourceVariable") ?? "0")}, ${a}, ${b}, ${c}, ${d})`;
    }
    const op = (val(n, "operator") ?? "AND").toUpperCase();
    if (n.name === "RPM_CUSTOM_VARIABLE") {
      const all = kids(n, "SOURCE_VARIABLE").map((s) =>
        /true/i.test(val(s, "reverse") ?? "") ? `!${within(s)}` : within(s),
      );
      if (!all.length) return "0";
      if (op === "XOR") return `(${all.join(" + ")}) % 2`;
      const body = all.join(op.endsWith("OR") ? " || " : " && ");
      return op.startsWith("N") ? `!(${body})` : body;
    }
    if (n.name === "RPM_MATH_VARIABLE") {
      const all = vals(n, "sourceVariable").map(said);
      const sign = { ADD: "+", SUBTRACT: "-", MULTIPLY: "*", DIVIDE: "/" }[op];
      return sign
        ? all.join(` ${sign} `) || "0"
        : /^(MIN|MAX)$/.test(op)
          ? `${op.toLowerCase()}(${all.join(", ")})`
          : "0";
    }
    // The first that holds.
    return kids(n, "VARIABLE_DEFINITION").reduceRight(
      (or, d) => `if(${within(d)}, ${said(val(d, "value") ?? "0")}, ${or})`,
      said(val(n, "defaultValue") ?? "0"),
    );
  }

  // ---- Models: only for how they move by themselves
  const mus = new Map<string, Promise<Mu | undefined>>();
  const mu = (path: string) => {
    if (!mus.has(path))
      mus.set(
        path,
        Promise.resolve(src.read(`${path}.mu`)).then((b) => b && readMu(b)),
      );
    return mus.get(path)!;
  };
  const clip = async (models: string[], name: string) => {
    for (const path of models) {
      const id = `${path.split("/").pop()}.${name}`;
      if (live.clips[id]) return id;
      const m = await mu(path);
      const go = (o: MuObject): (typeof live.clips)[string] | undefined => {
        const c = o.clips?.find((x) => x.name === name);
        if (!c) {
          for (const k of o.children) {
            const it = go(k);
            if (it) return it;
          }
          return undefined;
        }
        const end = Math.max(
          0.001,
          ...c.curves.flatMap((x) => x.keys.map((k) => k.t)),
        );
        const out: Clip[] = [];
        for (const path of new Set(c.curves.map((x) => x.path))) {
          const it = path
            .split("/")
            .filter(Boolean)
            .reduce<MuObject | undefined>(
              (a, n) => a?.children.find((k) => k.name === n),
              o,
            );
          if (!it) continue;
          const mine = c.curves.filter((x) => x.path === path);
          const p: Clip = { piece: it.name };
          const curve = (prop: RegExp, axis: string) =>
            mine.find((x) => {
              const w = /^(.*)\.(\w)$/.exec(x.prop);
              return !!w && prop.test(w[1]) && w[2] === axis;
            })?.keys;
          const track = (
            prop: RegExp,
            axes: string,
            rest: number[],
            signs: number[],
          ) =>
            [...axes].some((a) => curve(prop, a))
              ? Array.from({ length: FRAMES + 1 }, (_, i) => {
                  const v = [...axes].map((a, k) => {
                    const keys = curve(prop, a);
                    return keys ? sample(keys, (end * i) / FRAMES) : rest[k];
                  });
                  return v.map((x, k) => round(x * signs[k]));
                }).flat()
              : undefined;
          p.at = track(/LocalPosition$/i, "xyz", it.pos, [-1, 1, 1]);
          p.turn = track(/LocalRotation$/i, "xyzw", it.rot, [1, -1, -1, 1]);
          p.size = track(/LocalScale$/i, "xyz", it.scale, [1, 1, 1]);
          p.glow = track(/_Emissi(ve|on)Color$/, "rgb", [0, 0, 0], [1, 1, 1]);
          if (!(p.at || p.turn || p.size || p.glow)) continue;
          out.push(p);
          pieces.add(it.name);
        }
        return { seconds: round(end), pieces: out };
      };
      const it = m && go(m.root);
      if (it?.pieces.length) {
        live.clips[id] = it;
        return id;
      }
    }
    return undefined;
  };
  const picture = async (path: string | undefined) => {
    if (!path) return undefined;
    if (live.pictures[path]) return path;
    const dds = await src.read(`${path}.dds`);
    let b = dds
      ? await writePng(over(readDds(dds)), true).catch(() => undefined)
      : undefined;
    for (const e of ["png", "truecolor"]) b ??= await src.read(`${path}.${e}`);
    if (!b) return undefined;
    let s = "";
    for (let i = 0; i < b.length; i += 8192)
      s += String.fromCharCode(...b.subarray(i, i + 8192));
    live.pictures[path] = `data:image/png;base64,${btoa(s)}`;
    return path;
  };
  const words = async (path: string) => {
    const b = await src.read(path);
    return b && new TextDecoder().decode(b).replace(/^\uFEFF/, "");
  };

  // ---- Text
  const line = (s: string) => {
    const [text, names] = s.split("$&$");
    const values = names?.trim()
      ? names.trim().split(/\s+/).map(said)
      : undefined;
    return {
      text: text
        .replace(/<=/g, "{")
        .replace(/=>/g, "}")
        .replace(/<color=#(\w{6})(\w\w)?>/gi, (_, c, a = "ff") => `[#${c}${a}]`)
        .replace(/<\/?(color|size)[^>]*>/gi, "")
        .replace(/\bMET(?=[a-z+])/g, "MET"),
      values,
    };
  };

  for (const [i, { node, models }] of things.entries()) {
    const on = (piece: string | undefined): On => {
      pieces.add(piece ?? "");
      return [i, piece ?? ""];
    };
    for (const raw of kids(node, "MODULE")) {
      const m = settled(raw);
      const get = (k: string) => val(m, k);
      const is = (k: string) => /true|yes/i.test(get(k) ?? "");
      switch (get("name")) {
        case "JSICallbackAnimator":
        case "JSIVariableAnimator": {
          const binary = get("name") === "JSICallbackAnimator";
          const sets = kids(m, "VARIABLESET");
          for (const v of sets.length ? sets : [m]) {
            const it = (k: string) => val(v, k);
            const name = it("variableName") ?? get("variableName");
            if (name === undefined) continue;
            const [from, to] = ends(it("scale") ?? get("scale"));
            const back = /true/i.test(it("reverse") ?? "");
            const base = {
              by: said(name),
              from: back ? to : from,
              to: back ? from : to,
              ...(it("threshold")
                ? { step: nums(it("threshold")) as [number, number] }
                : binary
                  ? { step: [0, 1] as [number, number] }
                  : {}),
              ...(/true/i.test(it("flash") ?? "")
                ? { flash: nums(get("flashRate"))[0] || 1.4 }
                : {}),
            };
            const show = (of: string | undefined, what: Partial<Show>) =>
              live.shows.push({ on: on(of), ...base, ...what });
            if (it("coloredObject"))
              show(it("coloredObject"), {
                glow: [rgb(it("passiveColor")), rgb(it("activeColor"))],
              });
            const three = (k: string, or: Three): Three => {
              const x = nums(it(k));
              return x.length === 3 ? (x as Three) : or;
            };
            const moved = it("controlledTransform");
            const pair = (k: string, or: Three): [Three, Three] => [
              three(`${k}Start`, or),
              three(`${k}End`, or),
            ];
            if (it("localRotationEnd"))
              show(moved, { turn: pair("localRotation", [0, 0, 0]) });
            if (it("localTranslationEnd"))
              show(moved, { move: pair("localTranslation", [0, 0, 0]) });
            if (it("localScaleEnd"))
              show(moved, { size: pair("localScale", [1, 1, 1]) });
            if (it("textureShiftEnd"))
              show(moved, {
                slide: [
                  nums(it("textureShiftStart")) as [number, number],
                  nums(it("textureShiftEnd")) as [number, number],
                ],
              });
            const c =
              it("animationName") && (await clip(models, it("animationName")!));
            if (c) show("", { clip: c });
          }
          break;
        }
        case "JSIPropTextureShift": {
          const by = nums(`${get("x") ?? 0},${get("y") ?? 0}`);
          if (by.length !== 2 || by.some(Number.isNaN)) break;
          live.shows.push({
            on: on(get("transformToShift")),
            by: "1",
            from: "0",
            to: "1",
            slide: [[0, 0], by as [number, number]],
          });
          break;
        }
        case "JSILabel":
        case "JSIVariableLabel": {
          const text = get("labelText") ?? get("activeLabel");
          if (!text) break;
          const old = get("name") === "JSIVariableLabel";
          const { text: t, values } = line(text);
          const anchor = get("anchor") ?? "UpperLeft";
          const size = nums(get("fontSize"))[0] || 8;
          const lit = get("variableName");
          const mid = (a: RegExp, b: RegExp) =>
            a.test(anchor) ? 0 : b.test(anchor) ? 1 : 0.5;
          const l: Label = {
            on: on(get("transformName")),
            text: t.replaceAll("$$$", "\n"),
            ...(values ? { values } : {}),
            size: round(old ? size * 1.15 : size * 0.00115),
            anchor: [mid(/Left/, /Right/), mid(/Upper/, /Lower/)],
            align: (get("alignment") ?? "Left").toLowerCase() as Label["align"],
          };
          const wide = nums(get("lineSpacing"))[0];
          if (wide) l.spacing = wide;
          const off = nums(get("transformOffset"));
          if (off.length === 2) l.offset = off as [number, number];
          const zero = rgb(get("zeroColor"));
          if (!old)
            l.colors = lit
              ? [rgb(get("positiveColor")), zero, rgb(get("negativeColor"))]
              : [zero, zero, zero];
          if (lit) l.by = said(lit);
          const f = nums(get("flashRate"))[0];
          if (f) l.flash = f;
          live.labels.push(l);
          break;
        }
        case "JSIActionGroupSwitch": {
          const at = (get("switchTransform") ?? "")
            .split("|")
            .map((x) => x.trim())
            .filter(Boolean);
          const action = get("actionName") ?? "dummy";
          const plugin = kids(m, "PLUGINACTION")[0];
          const does =
            ACTIONS[
              action === "plugin" ? (val(plugin, "actionMethod") ?? "") : action
            ];
          const c =
            get("animationName") && (await clip(models, get("animationName")!));
          // One with nothing to press only shows how something stands.
          if (!at.length && !c) break;
          const keep = get("perPodPersistenceName");
          const p: Press = {
            on: at.map(on),
            ...(does ? { act: does.act } : {}),
            ...(does?.is ? { is: does.is } : {}),
            // Every other has its own place too, or it couldn't be put anywhere.
            ...(does?.is
              ? {}
              : {
                  keep: keep ? plainKey(keep) : `${i}.${get("animationName")}`,
                }),
            ...(keep && does?.is ? { keep: plainKey(keep) } : {}),
            ...(is("momentarySwitch") ||
            (does && !does.is && action !== "dummy")
              ? { springs: true }
              : {}),
            ...(is("initialState") ? { first: true } : {}),
            ...(is("reverse") ? { back: true } : {}),
            ...(c ? { clip: c } : {}),
          };
          const speed = nums(get("customSpeed"))[0];
          if (speed) p.speed = Math.abs(speed);
          const master = get("masterVariableName");
          if (master) {
            const [a, b] = ends(get("masterVariableRange"));
            p.when = `in(${said(master)}, ${a}, ${b})`;
          }
          const group = get("switchGroupIdentifier");
          if (group && group !== "-1") p.group = group;
          live.presses.push(p);
          break;
        }
        case "JSINumericInput": {
          const n = (k: string, or: number) => nums(get(k))[0] ?? or;
          for (const u of kids(m, "USERINPUTSET"))
            live.presses.push({
              on: [on(val(u, "switchTransform"))],
              keep: plainKey(get("perPodPersistenceName") ?? `${i}`),
              step: {
                by: nums(val(u, "increment"))[0] || n("stepSize", 1) || 1,
                min: n("minValue", 0),
                max: n("maxValue", 1),
                round: is("loopInput"),
                first: n("defaultValue", 0),
              },
            });
          break;
        }
        case GLASS: {
          const n = (k: string, or: number) => nums(get(k))[0] || or;
          const fonts: string[] = [];
          for (const f of [get("fontTransform"), ...vals(m, "extraFont")]) {
            const p = await picture(f);
            if (p) fonts.push(p);
          }
          const order = await words(get("fontDefinition") ?? "");
          const pages: Page[] = [];
          for (const p of kids(m, "PAGE")) {
            const it = (k: string) => val(p, k);
            const swap = kids(p, "PAGEHANDLER").find((h) =>
              (val(h, "name") ?? "").includes("TextSwitcher"),
            );
            const file =
              val(swap, "definitionOut") ?? it("text") ?? it("textOverlay");
            const text = file
              ? /\.txt$/i.test(file)
                ? await words(file)
                : file.replaceAll("$$$", "\n")
              : "";
            const lines = (text ?? "").split(/\r?\n/).map(line);
            const back =
              it("textureURL") ??
              it("textureInterlayURL") ??
              it("textureOverlayURL");
            const by = [
              ...kids(p, "BACKGROUNDHANDLER"),
              ...kids(p, "PAGEHANDLER"),
            ].map((h) => val(h, "name") ?? "");
            const ours = by
              .map((b) => OURS.find(([a]) => a.test(b))?.[1])
              .find(Boolean);
            const behind = await picture(back);
            const seen = [
              it("cameraTransform"),
              ...[...kids(p, "BACKGROUNDHANDLER"), ...kids(p, "PAGEHANDLER")]
                .filter((h) => /Camera/i.test(val(h, "name") ?? ""))
                .map((h) => val(h, "cameraTransform") ?? "?"),
            ].find(Boolean);
            const camera = seen
              ? /DockingPort/i.test(seen)
                ? ("dock" as const)
                : ("out" as const)
              : undefined;
            pages.push({
              name: it("name") ?? "",
              ...(it("button") ? { button: it("button")! } : {}),
              text: lines.map((l) => l.text),
              values: lines.map((l) => l.values),
              ...(behind ? { back: behind } : {}),
              ...(/yes|true/i.test(it("default") ?? "") ? { first: true } : {}),
              ...(ours ? { ours } : {}),
              ...(camera ? { camera } : {}),
            });
            if (it("button")) on(it("button"));
          }
          if (!pages.length || !fonts.length) break;
          const g: Glass = {
            on: on(get("screenTransform")),
            cols: n("screenWidth", 32),
            rows: n("screenHeight", 8),
            w: n("screenPixelWidth", 512),
            h: n("screenPixelHeight", 256),
            lw: n("fontLetterWidth", 16),
            lh: n("fontLetterHeight", 32),
            fonts,
            order: order?.replace(/[\r\n]/g, "") || ASCII,
            pages,
          };
          live.screens.push(g);
          break;
        }
      }
    }
  }
  if (
    !live.shows.length &&
    !live.labels.length &&
    !live.presses.length &&
    !live.screens.length
  )
    return null;
  pieces.delete("");
  const notes = unknown.size
    ? [
        `${unknown.size} kinds of number its instruments ask for aren't here, and read 0: ${[
          ...unknown.keys(),
        ]
          .slice(0, 40)
          .join(", ")}`,
      ]
    : [];
  return { live, pieces, notes };
}
const ASCII = Array.from({ length: 95 }, (_, i) =>
  String.fromCharCode(32 + i),
).join("");
/** Pages that code of the mod's own paints, and the one of ours that shows the same. */
const OURS: [RegExp, string][] = [
  [/PrimaryFlightDisplay|HeadsUpDisplay/, "FLIGHT"],
  [/OrbitDisplay/, "MAP"],
  [/TargetMenu|DPAI/, "TARGET"],
  [/SCANsat/i, "SCAN"],
  [/MechJeb|Astrogator/, "BURN"],
  [/VesselView/, "SHIP"],
];
/** The other way up. */
function over(im: { w: number; h: number; px: Uint8Array }) {
  const px = new Uint8Array(im.px.length);
  const row = im.w * 4;
  for (let y = 0; y < im.h; y++)
    px.set(im.px.subarray(y * row, (y + 1) * row), (im.h - 1 - y) * row);
  return { ...im, px };
}
