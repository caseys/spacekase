import type { Limit } from "./ui/pace";

// Graphics quality: presets the player picks by hand; everybody starts on the same one. Nothing
// changes it unasked (the Auto button measures when it is pressed: render/autoLevel.ts). Under a
// preset, what it sets can be changed one at a time (ui/graphicsSettings.ts).
// Static settings (data-map size, scatter, terrain detail, MSAA) apply when things are
// (re)built; resolution, cloud steps and the sky's kind follow a preset change at once.

export type Preset = "low" | "medium" | "high" | "ultra";
export interface Quality {
  pixelRatio: number; // cap on device pixel ratio
  atlasRes: number; // planet data map, texels per cube face edge (6 faces side by side: keep 6·(N+2) ≤ 8192)
  atmoSteps: number; // atmosphere ray-march steps
  airLut: boolean; // sky air from a small lookup redrawn when the sun or height changes (render/sky.ts), else marched per pixel
  cloudSteps: number; // cloud ray-march steps
  cloudLight: number; // steps toward the sun inside clouds
  scatter: number; // scatter density multiplier (0 = off)
  scatterLevels: number; // how many of the finest terrain levels get scatter
  shadowMap: number; // shadow map size
  crewShadow: number; // size of the shadow map of those outside alone (render/crewShadow.ts)
  mirrors: number; // how many of those outside show in metal, water and puddles near them (render/crewMirror.ts); 0 = none, 3 at most
  terrainSplit: number; // terrain refines when closer than this × tile size
  msaa: number; // scene-pass MSAA samples (when anti-aliasing is left on Auto)
  plumeSteps: number; // plume ray-march steps per nozzle (fewer in vacuum)
  smokeN: number; // exhaust smoke trail pool
  wreckFire: number; // wreck fire/spark pool
  wreckSmoke: number; // wreck smoke pool
  blast: 0 | 1 | 2; // a ship blowing up: how many cards of fire, how rich the shock ring, how many chunks
  sky: "cheap" | "full"; // cheap: haze worked out where each thing is drawn and one thin sheet of clouds (render/vrSky.ts), no full-screen air pass; full: the march
  cloudRes: number; // cloud pass resolution, fraction of the screen's (soft clouds hide 0.5 well)
  grass: number; // close-up grass: tufts per ground cell (~3.6 m²) where thickest (0 = off)
  grassRange: number; // how far from the camera it grows, m
  flowers: number; // in a meadow (render/flowers.ts), per ground cell where thickest (0 = none)
  flowerRange: number; // and how far from the camera, m
  shore: "simple" | "rich"; // beach waves (render/shore.ts): simple is one foam line and wet sand; WebGL always uses simple
  ocean: number; // near-ocean FFT cascades (0 = off: the terrain's water only)
  cityNear: number; // how far houses stand up before the town is drawn flat, as a share of the full distance
  cityShadows: boolean; // the houses' shadows, a second drawing of every one
  faces: number; // how near the crew outside have their sculpted faces (render/crewFace.ts), m; else the light ones (0 = always)
  hole: "picture" | "simple" | "full"; // the black hole (render/blackHole.ts): a small still turned to face you, nothing bent behind it; bent light; all of it, with jets
  adrift: number; // leaves, dandelion seeds and bees in the air by the ground (render/adrift.ts), at most
  godRays: number; // steps of the light that fans out from the sun through the clouds (render/godRays.ts); 0 = none
  nooks: 0 | 1 | 2 | 3; // soft dark where things meet (render/nooks.ts): none; 8 looks round each place; 18; 32
  haze: number; // motes of gas hanging about the ship in sunlight (render/gasHaze.ts), at most (0 = none)
  shells: boolean; // soft glow shells on engines and thrusters (render/glow.ts), else only the part's own glow
  rooms: boolean; // rooms behind the windows (render/rooms.ts), else dark glass
  ice: 0 | 1 | 2; // polar ice (render/terrain.ts iceLook): a flat white cap; plates and cracks in it; and glints
  aurora: 0 | 1 | 2; // auroras round magnetic poles on the night side (render/aurora.ts): none; one layer of ribbons; two (the second drifting the other way). No ray march; the stepped curtain for Ultra is not built, Ultra has the two layers
  bubble: 0 | 1 | 2; // shield soap bubbles (render/shields.ts): film colours from draining and two slow waves; a noise swirl too; two octaves and colour bands
  steam: 0 | 1 | 2; // Cinder's steam (render/steam.ts): banks over the ice and thin plumes from the volcanoes; plumes from the vents on the ice too; thicker ones
  chaff: number; // bits of what shattered, drawn and stepped on the graphics card at once (render/chaff.ts), at most
  looseSolid: number; // loose pieces (torn-off parts) the sim solves at once, all owners (sim/loose.ts)
  loosePairs: number; // GJK pairs with a loose piece, a step
  loosePoints: number; // contact points with a loose piece, a step
  lamps: number; // lamps that give real light at once, nearest first (render/lampPool.ts; 0 = every lamp)
  lampShadows: number; // how many of them, the nearest, cast shadows (0 = none). Each is a texture in everything lit, which has 16 in all: 4 at most
  lampCones: boolean; // a faint beam in the air from each lamp that holds a real light (render/lampCones.ts)
  pads: "light" | "full"; // the heavy launch pads and their tower close by: without glass and small parts; or all of it
  padWater: "streaks" | "liquid"; // the launch pad's water (render/padFx.ts): separate drops; or blobs that join into one liquid, in a pass of their own
  shipsWhole: number; // ships nobody flies drawn whole at once, the nearest first; any more are one plain grey shape (render/fleet.ts)
  fps: number; // frames drawn a second while the player's limit is left at auto (0: about 60, ui/pace.ts)
}

export const PRESETS: Record<Preset, Quality> = {
  low: {
    sky: "cheap",
    grass: 0,
    grassRange: 0,
    flowers: 0,
    flowerRange: 0,
    shore: "simple",
    ocean: 0,
    pixelRatio: 0.75,
    atlasRes: 384,
    atmoSteps: 8,
    airLut: true,
    cloudSteps: 16,
    cloudLight: 3,
    scatter: 0.35,
    scatterLevels: 1,
    shadowMap: 1024,
    crewShadow: 512,
    mirrors: 0,
    terrainSplit: 1.4,
    cloudRes: 0.5,
    plumeSteps: 8,
    smokeN: 600,
    wreckFire: 400,
    wreckSmoke: 300,
    blast: 0,
    msaa: 0,
    cityNear: 0.6,
    cityShadows: false,
    faces: 0,
    hole: "picture",
    rooms: false,
    haze: 0,
    adrift: 150,
    godRays: 0,
    nooks: 0,
    shells: false,
    ice: 0,
    bubble: 0,
    steam: 0,
    aurora: 0,
    chaff: 512,
    looseSolid: 8,
    loosePairs: 48,
    loosePoints: 32,
    lamps: 4,
    lampShadows: 0,
    lampCones: false,
    pads: "light",
    padWater: "streaks",
    shipsWhole: 4,
    fps: 0,
  },
  medium: {
    sky: "full",
    grass: 14,
    grassRange: 32,
    flowers: 10,
    flowerRange: 60,
    shore: "rich",
    ocean: 2,
    pixelRatio: 1,
    atlasRes: 640,
    atmoSteps: 12,
    airLut: true,
    cloudSteps: 20,
    cloudLight: 3,
    scatter: 0.7,
    scatterLevels: 2,
    shadowMap: 2048,
    crewShadow: 1024,
    mirrors: 0,
    terrainSplit: 1.8,
    cloudRes: 0.5,
    plumeSteps: 12,
    smokeN: 1000,
    wreckFire: 650,
    wreckSmoke: 500,
    blast: 1,
    msaa: 4,
    cityNear: 1,
    cityShadows: true,
    faces: 0,
    hole: "simple",
    rooms: true,
    haze: 800,
    adrift: 500,
    godRays: 16,
    nooks: 1,
    shells: true,
    ice: 1,
    bubble: 1,
    steam: 1,
    aurora: 1,
    chaff: 2048,
    looseSolid: 16,
    loosePairs: 96,
    loosePoints: 64,
    lamps: 8,
    lampShadows: 1,
    lampCones: true,
    pads: "full",
    padWater: "liquid",
    shipsWhole: 8,
    fps: 30,
  },
  high: {
    sky: "full",
    grass: 24,
    grassRange: 42,
    flowers: 14,
    flowerRange: 75,
    shore: "rich",
    ocean: 3,
    pixelRatio: 1.5,
    atlasRes: 1024,
    atmoSteps: 16,
    airLut: false,
    cloudSteps: 44,
    cloudLight: 5,
    scatter: 1,
    scatterLevels: 2,
    shadowMap: 2048,
    crewShadow: 1024,
    mirrors: 1,
    terrainSplit: 2.1,
    cloudRes: 0.5,
    plumeSteps: 14,
    smokeN: 1400,
    wreckFire: 900,
    wreckSmoke: 700,
    blast: 2,
    msaa: 4,
    cityNear: 1,
    cityShadows: true,
    faces: 0,
    hole: "full",
    rooms: true,
    haze: 6000,
    adrift: 1000,
    godRays: 24,
    nooks: 2,
    shells: true,
    ice: 2,
    bubble: 2,
    steam: 2,
    aurora: 2,
    chaff: 4096,
    looseSolid: 24,
    loosePairs: 160,
    loosePoints: 96,
    lamps: 16,
    lampShadows: 4,
    lampCones: true,
    pads: "full",
    padWater: "liquid",
    shipsWhole: 12,
    fps: 0,
  },
  ultra: {
    sky: "full",
    grass: 32,
    grassRange: 50,
    flowers: 18,
    flowerRange: 90,
    shore: "rich",
    ocean: 3,
    pixelRatio: 1.75,
    atlasRes: 1280,
    atmoSteps: 20,
    airLut: false,
    cloudSteps: 64,
    cloudLight: 6,
    scatter: 1.5,
    scatterLevels: 3,
    shadowMap: 3072,
    crewShadow: 2048,
    mirrors: 3,
    terrainSplit: 2.5,
    cloudRes: 0.75,
    plumeSteps: 16,
    smokeN: 1400,
    wreckFire: 900,
    wreckSmoke: 700,
    blast: 2,
    msaa: 4,
    cityNear: 1,
    cityShadows: true,
    faces: 12,
    hole: "full",
    rooms: true,
    haze: 10_000,
    adrift: 1500,
    godRays: 32,
    nooks: 3,
    shells: true,
    ice: 2,
    bubble: 2,
    steam: 2,
    aurora: 2,
    chaff: 4096,
    looseSolid: 24,
    loosePairs: 160,
    loosePoints: 96,
    lamps: 0,
    lampShadows: 4,
    lampCones: true,
    pads: "full",
    padWater: "liquid",
    shipsWhole: 12,
    fps: 0,
  },
};
const KEY = "spacerace.quality.v1";
/** What everybody starts on: it has to run on a slow computer. */
const DEFAULT: Preset = "medium";

const saved = (() => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
})();
// ("auto", saved by earlier versions, is no preset: it gives the default.)
const chosen =
  saved && Object.hasOwn(PRESETS, saved) ? (saved as Preset) : DEFAULT;
/** What of a level can be taken from another one. */
const PARTS = {
  shadows: ["shadowMap", "crewShadow", "cityShadows", "nooks"],
  clouds: ["cloudSteps", "cloudLight", "cloudRes", "sky"],
  plants: [
    "scatter",
    "scatterLevels",
    "grass",
    "grassRange",
    "flowers",
    "flowerRange",
  ],
} as const;
export type Part = keyof typeof PARTS;
export const LEVELS = Object.keys(PRESETS) as Preset[];
const PARTS_KEY = "spacerace.parts.v1";
function savedParts(): Partial<Record<Part, Preset>> {
  try {
    const v = JSON.parse(localStorage.getItem(PARTS_KEY) ?? "{}") as object;
    return Object.fromEntries(
      Object.entries(v).filter(
        ([k, l]) => Object.hasOwn(PARTS, k) && LEVELS.includes(l as Preset),
      ),
    );
  } catch {
    return {};
  }
}
const RESOLUTIONS = ["0.75", "1", "1.5", "2", "3"] as const;
/** How edges are smoothed. */
export type AA = "fxaa" | "smaa" | "msaa" | "both";
// (Earlier versions saved "fast" and "smooth".)
const savedAA = () => {
  const v = pick("spacerace.aa.v2", [
    "fxaa",
    "smaa",
    "msaa",
    "both",
    "fast",
    "smooth",
  ] as const);
  return v === "fast" ? "fxaa" : v === "smooth" ? "both" : v;
};
export const settings = {
  /** The preset the player picked, and the one drawn with (a headset lowers it for a while, render/vr.ts). */
  mode: chosen,
  preset: chosen,
  /** What was changed under the preset. */
  parts: savedParts(),
  /** Resolution scale, 0.5..1 of the preset's pixel ratio (fixed at 1; kept for the renderer). */
  resScale: 1,
  /** Pixels drawn per CSS pixel, each way; auto: the preset's. */
  res: pick("spacerace.res.v1", RESOLUTIONS),
  /** The most frames drawn a second (ui/pace.ts). */
  fps: savedFps(),
  /** How edges are smoothed; auto: the preset's. */
  aa: savedAA(),
  /** Auto: all the colour and brightness the screen has (render/vivid.ts). */
  color: pick("spacerace.color.v1", ["standard"] as const),
};
let drawn = mix(chosen, settings.parts);
export const Q = () => drawn;
function mix(level: Preset, parts: Partial<Record<Part, Preset>>): Quality {
  const q = { ...PRESETS[level] };
  for (const [part, from] of Object.entries(parts)) {
    for (const k of PARTS[part as Part])
      Object.assign(q, { [k]: PRESETS[from][k] });
  }
  return q;
}
/** Draw with a level. bare: without what was changed under the player's own (a headset's levels). */
export function usePreset(level: Preset, bare = false) {
  settings.preset = level;
  drawn = mix(level, bare ? {} : settings.parts);
}
const listeners: (() => void)[] = [];
/** Told whenever a graphics setting has changed. */
export const onGraphics = (f: () => void) => {
  listeners.push(f);
};
export const graphicsChanged = () => listeners.forEach((f) => f());
function keep(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode */
  }
}
function savedFps(): Limit {
  try {
    const v = localStorage.getItem("spacerace.fps.v1");
    return v === "max" ? v : Number(v) > 0 ? Number(v) : "auto";
  } catch {
    return "auto";
  }
}
function pick<T extends string>(key: string, of: readonly T[]): T | "auto" {
  try {
    const v = localStorage.getItem(key) as T;
    return of.includes(v) ? v : "auto";
  } catch {
    return "auto";
  }
}
/** What a level draws at on this screen, pixels per CSS pixel. */
export const levelRatio = () => Math.min(devicePixelRatio, Q().pixelRatio);
/** The resolutions worth offering on this screen: 3× only where the screen has that many pixels (phones). */
export const resChoices = () => {
  const most = Math.max(1, Math.ceil(devicePixelRatio * 2 - 0.01) / 2);
  return RESOLUTIONS.filter((r) => Number(r) <= most);
};
export const pixelRatio = () =>
  Math.min(
    devicePixelRatio,
    settings.res === "auto" ? Q().pixelRatio : Number(settings.res),
  ) * settings.resScale;
export function setRes(r: typeof settings.res) {
  settings.res = r;
  keep("spacerace.res.v1", r);
  graphicsChanged();
}

// Anti-aliasing: MSAA takes several samples along the edges of shapes; FXAA and SMAA smooth the finished picture.
// No MSAA in Safari: its resolved multisampled depth reads as background in the sky pass, so the
// atmosphere (horizon band, haze) drew over the vessel on iPad.
const ua = navigator.userAgent;
export const MSAA_OK = !(
  ua.includes("AppleWebKit") && !/Chrome|Chromium|Edg\//.test(ua)
);
export const levelAA = (): AA => (MSAA_OK && Q().msaa ? "msaa" : "smaa");
export function antialias(): { samples: number; post: "fxaa" | "smaa" | null } {
  const m = settings.aa === "auto" ? levelAA() : settings.aa;
  const samples = MSAA_OK && (m === "msaa" || m === "both") ? 4 : 0;
  return {
    samples,
    post:
      m === "fxaa"
        ? "fxaa"
        : m === "smaa" || m === "both" || !samples
          ? "smaa"
          : null,
  };
}
export function setAA(a: typeof settings.aa) {
  settings.aa = a;
  keep("spacerace.aa.v2", a);
  graphicsChanged();
}
/** What a limit left at auto comes to on the level drawn with. */
export const autoLimit = (): Limit => Q().fps || "auto";
/** The limit frames are drawn by. */
export const frameLimit = (): Limit =>
  settings.fps === "auto" ? autoLimit() : settings.fps;
export function setFps(f: typeof settings.fps) {
  settings.fps = f;
  keep("spacerace.fps.v1", String(f));
  graphicsChanged();
}
export function setColor(c: typeof settings.color) {
  settings.color = c;
  keep("spacerace.color.v1", c);
  graphicsChanged();
}

/** Take a part from a level (its own level: as the preset has it). */
export function setPart(part: Part, from: Preset) {
  if (from === settings.mode) delete settings.parts[part];
  else settings.parts[part] = from;
  keep(PARTS_KEY, JSON.stringify(settings.parts));
  usePreset(settings.mode);
  graphicsChanged();
}
/** Whether anything under the preset is not as it has it. */
export const changed = () =>
  Object.keys(settings.parts).length > 0 ||
  (settings.res !== "auto" &&
    Math.min(devicePixelRatio, Number(settings.res)) !== levelRatio()) ||
  (settings.aa !== "auto" && settings.aa !== levelAA());

/** A level picked: everything under it as it has it. */
export function setMode(mode: Preset) {
  settings.mode = mode;
  settings.parts = {};
  settings.res = "auto";
  settings.aa = "auto";
  settings.resScale = 1;
  keep(KEY, mode);
  keep(PARTS_KEY, "{}");
  keep("spacerace.res.v1", "auto");
  keep("spacerace.aa.v2", "auto");
  usePreset(mode);
  graphicsChanged();
}
