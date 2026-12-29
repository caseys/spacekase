import type { Limit } from "./ui/pace";

// Graphics quality: presets the player picks by hand; a phone or a headset starts on a lighter one than a computer (DEFAULT).
// Nothing changes it unasked (the check they can start, and what it says, are in the settings: app/deviceTest.ts). Under a
// preset, what it sets can be changed one at a time (ui/graphicsSettings.ts).
// All of it is taken up at once, none of it needs the page loaded again (app/applying.ts has what does): what is worked out
// ahead, planet maps and the plants on the ground, is made anew while the old is shown (QuadTerrain.follow).

export type Preset = "low" | "medium" | "high" | "ultra";
export interface Quality {
  pixelRatio: number; // cap on device pixel ratio
  dots: number; // the most dots the picture has, with the resolution left on auto
  atlasRes: number; // planet data map, texels per cube face edge (6 faces side by side: keep 6·(N+2) ≤ 8192)
  atmoSteps: number; // atmosphere ray-march steps
  airLut: boolean; // sky air from a small lookup redrawn when the sun or height changes (render/sky.ts), else marched per pixel
  cloudSteps: number; // cloud ray-march steps
  cloudLight: number; // steps toward the sun inside clouds
  thermals: number; // clouds on rising air shown at once, at most (render/thermalClouds.ts)
  thermalTile: number; // the picture of one, dots along it
  thermalSteps: number; // and the steps through it, for each dot
  cloudDome: number; // where the sky is cheap: the picture of the big clouds round the eye, dots along it (render/cloudDome.ts; 0: only the sheet)
  cloudTiles: number; // squares along it, one drawn a frame
  domeSteps: number; // and the steps through the clouds, for each dot
  cloudGlobe: number; // the picture of a whole world's clouds, dots round it, half as many from pole to pole (render/sky.ts)
  cityLights: number; // and the one of its lights at night (render/nightLights.ts)
  scatter: number; // scatter density multiplier (0 = off)
  scatterLevels: number; // how many of the finest terrain levels get scatter (stones go by terrainSplit: render/terrain.ts)
  shadowMap: number; // shadow map size
  keptShadow: number; // size of the kept shadow map of a base's buildings, 0 none (render/keptShadow.ts)
  crewShadow: number; // size of the shadow map of those outside alone (render/crewShadow.ts)
  mirrors: number; // how many of those outside show in metal, water and puddles near them (render/crewMirror.ts); 0 = none, 3 at most
  terrainSplit: number; // terrain refines when closer than this × tile size
  ground: number; // how far a tile of the ground may be off where it is drawn with fewer lines (render/groundJoin.ts), dots of the screen
  surface: number; // how many pixels wide the patterns on the ground still have to be to be drawn (render/groundNoise.ts), as a share of the usual; from 2 on its widest patches are read instead of computed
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
  plantShade: boolean; // what grows is shaded by what stands between it and the sun (render/treeShadow.ts): a read for each of its dots
  cityShadows: boolean; // the houses' shadows, a second drawing of every one
  faces: number; // how near the crew outside have their sculpted faces (render/crewFace.ts), m; else the light ones (0 = always)
  hole: "picture" | "simple" | "full"; // the black hole (render/blackHole.ts): a small still turned to face you, nothing bent behind it; bent light; all of it, with jets
  adrift: number; // leaves, dandelion seeds, insects and birds in the air (render/adrift.ts, birds.ts), at most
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
  lamps: number; // lamps that give real light at once, nearest first (render/lampPool.ts; 0 = every lamp)
  lampShadows: number; // how many of them, the nearest, cast shadows (0 = none). Each is a texture in everything lit, which has 16 in all (the kept shadows are two more): 4 at most
  lampCones: boolean; // a faint beam in the air from each lamp that holds a real light (render/lampCones.ts)
  bumpWidest: number; // the widest a world's normal map is kept on the graphics chip, dots; wider ones are made smaller as they are read (render/bumpPic.ts)
  pixels: number; // how far off its shape a thing may be drawn, dots of the screen: from how far off it is drawn plainer (render/detail.ts)
  pads: "light" | "full"; // the heavy launch pads and their tower close by: without glass and small parts; or all of it
  padWater: "streaks" | "liquid"; // the launch pad's water (render/padFx.ts): separate drops; or blobs that join into one liquid, in a pass of their own
  shipsWhole: number; // ships nobody flies drawn whole at once, the nearest first; any more are one plain shape in the agency's colors (render/fleet.ts)
  tris: number; // triangles for ships nobody flies; with more asked for, ships, wrecks and buildings are drawn as if farther off (render/detail.ts)
  debrisWhole: number; // pieces of debris drawn whole at once, after the ships and as they are
  debrisShape: number; // and as the plain shape after those; any more aren't drawn, as no ship ever is (render/fleet.ts)
  debrisNear: number; // how far off debris is still drawn whole, and as a shape, as a share of how far a ship is
  debrisAwake: number; // pieces of debris simulated at once, at most (sim/crowd.ts, which never takes under 8)
  fps: number; // frames drawn a second while the player's limit is left at auto (0: about 60, ui/pace.ts)
}

const PRESETS: Record<Preset, Quality> = {
  low: {
    sky: "cheap",
    grass: 0,
    grassRange: 0,
    flowers: 0,
    flowerRange: 0,
    shore: "simple",
    ocean: 0,
    pixelRatio: 0.75,
    dots: 1_200_000,
    atlasRes: 384,
    atmoSteps: 8,
    airLut: true,
    cloudSteps: 16,
    cloudLight: 3,
    thermals: 9,
    thermalTile: 128,
    thermalSteps: 32,
    cloudDome: 1024,
    cloudTiles: 8,
    domeSteps: 48,
    cloudGlobe: 2048,
    cityLights: 2048,
    scatter: 0.25,
    scatterLevels: 1,
    shadowMap: 512,
    crewShadow: 512,
    keptShadow: 0,
    mirrors: 0,
    surface: 3,
    ground: 6,
    terrainSplit: 1.2,
    cloudRes: 0.5,
    plumeSteps: 8,
    smokeN: 600,
    wreckFire: 400,
    wreckSmoke: 300,
    blast: 0,
    msaa: 0,
    cityNear: 0.6,
    plantShade: false,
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
    lamps: 4,
    lampShadows: 0,
    lampCones: false,
    bumpWidest: 1024,
    pixels: 3,
    pads: "light",
    padWater: "streaks",
    shipsWhole: 3,
    tris: 250_000,
    debrisWhole: 4,
    debrisShape: 16,
    debrisNear: 0.6,
    debrisAwake: 8,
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
    dots: 2_500_000,
    atlasRes: 640,
    atmoSteps: 12,
    airLut: true,
    cloudSteps: 20,
    cloudLight: 3,
    thermals: 20,
    thermalTile: 256,
    thermalSteps: 48,
    cloudDome: 1536,
    cloudTiles: 10,
    domeSteps: 56,
    cloudGlobe: 4096,
    cityLights: 4096,
    scatter: 0.7,
    scatterLevels: 2,
    shadowMap: 640,
    crewShadow: 1024,
    keptShadow: 0,
    mirrors: 0,
    surface: 1.4,
    ground: 2.5,
    terrainSplit: 1.8,
    cloudRes: 0.5,
    plumeSteps: 12,
    smokeN: 1000,
    wreckFire: 650,
    wreckSmoke: 500,
    blast: 1,
    msaa: 4,
    cityNear: 1,
    plantShade: false,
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
    lamps: 8,
    lampShadows: 1,
    lampCones: true,
    bumpWidest: Infinity,
    pixels: 1.5,
    pads: "full",
    padWater: "liquid",
    shipsWhole: 8,
    tris: 600_000,
    debrisWhole: 8,
    debrisShape: 24,
    debrisNear: 0.8,
    debrisAwake: 12,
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
    dots: 5_000_000,
    atlasRes: 1024,
    atmoSteps: 16,
    airLut: false,
    cloudSteps: 44,
    cloudLight: 5,
    thermals: 30,
    thermalTile: 320,
    thermalSteps: 72,
    cloudDome: 1536,
    cloudTiles: 10,
    domeSteps: 64,
    cloudGlobe: 4096,
    cityLights: 4096,
    scatter: 1,
    scatterLevels: 2,
    shadowMap: 768,
    crewShadow: 1024,
    keptShadow: 0,
    mirrors: 1,
    surface: 1,
    ground: 1.5,
    terrainSplit: 2.1,
    cloudRes: 0.5,
    plumeSteps: 14,
    smokeN: 1400,
    wreckFire: 900,
    wreckSmoke: 700,
    blast: 2,
    msaa: 4,
    cityNear: 1,
    plantShade: false,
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
    lamps: 16,
    lampShadows: 4,
    lampCones: true,
    bumpWidest: Infinity,
    pixels: 1,
    pads: "full",
    padWater: "liquid",
    shipsWhole: 12,
    tris: 1_000_000,
    debrisWhole: 12,
    debrisShape: 32,
    debrisNear: 1,
    debrisAwake: 16,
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
    dots: 8_000_000,
    atlasRes: 1280,
    atmoSteps: 20,
    airLut: false,
    cloudSteps: 64,
    cloudLight: 6,
    thermals: 36,
    thermalTile: 384,
    thermalSteps: 110,
    cloudDome: 2048,
    cloudTiles: 12,
    domeSteps: 72,
    cloudGlobe: 4096,
    cityLights: 4096,
    scatter: 1.5,
    scatterLevels: 3,
    shadowMap: 1024,
    crewShadow: 2048,
    keptShadow: 2048,
    mirrors: 3,
    surface: 1,
    ground: 1,
    terrainSplit: 2.5,
    cloudRes: 0.75,
    plumeSteps: 16,
    smokeN: 1400,
    wreckFire: 900,
    wreckSmoke: 700,
    blast: 2,
    msaa: 4,
    cityNear: 1,
    plantShade: true,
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
    lamps: 0,
    lampShadows: 4,
    lampCones: true,
    bumpWidest: Infinity,
    pixels: 0.75,
    pads: "full",
    padWater: "liquid",
    shipsWhole: 12,
    tris: 1_400_000,
    debrisWhole: 16,
    debrisShape: 48,
    debrisNear: 1.2,
    debrisAwake: 24,
    fps: 0,
  },
};
/** What only says how finely a picture is made, never what or how much is drawn: all a device may have otherwise. */
type Fineness =
  | "shadowMap"
  | "keptShadow"
  | "thermalTile"
  | "thermalSteps"
  | "cloudDome"
  | "cloudTiles"
  | "domeSteps"
  | "cloudGlobe"
  | "cityLights"
  | "msaa"
  | "atlasRes"
  | "crewShadow"
  | "bumpWidest"
  | "pixels"
  | "pixelRatio";
/**
 * The same levels on a phone, a tablet or a headset: the same things and as many, some of them in coarser pictures, as
 * the chip is small and gets warm, and in a headset every picture is drawn twice.
 */
const coarser = (level: Preset, what: Partial<Pick<Quality, Fineness>>) => ({
  ...PRESETS[level],
  ...what,
});
const MOBILE: Record<Preset, Quality> = {
  low: coarser("low", {
    bumpWidest: 1024,
    pixels: 2,
    pixelRatio: 1,
    msaa: 4, // (where its samples cost little: levelAA)
    thermalTile: 96,
    thermalSteps: 26,
    cloudDome: 768,
    domeSteps: 40,
    shadowMap: 384,
  }),
  medium: coarser("medium", {
    bumpWidest: 1024,
    thermalTile: 160,
    thermalSteps: 40,
    cloudDome: 1024,
    cloudTiles: 8,
    domeSteps: 48,
    cloudGlobe: 2048,
    cityLights: 2048,
    shadowMap: 512,
  }),
  high: coarser("high", {
    atlasRes: 640,
    bumpWidest: 1024,
    thermalTile: 256,
    thermalSteps: 56,
    domeSteps: 56,
    shadowMap: 512,
  }),
  ultra: coarser("ultra", {
    atlasRes: 640,
    crewShadow: 1024,
    bumpWidest: 1024,
    thermalTile: 320,
    thermalSteps: 72,
    cloudDome: 1536,
    cloudTiles: 10,
    domeSteps: 64,
    shadowMap: 768,
    keptShadow: 0, // (not yet tried in a headset)
  }),
};
const SETS = { desktop: PRESETS, mobile: MOBILE };
type LevelSet = keyof typeof SETS;
/** Whose levels this device goes by. A computer with a headset has the headset's while it is worn (render/vr.ts). */
const OWN: LevelSet =
  navigator.userAgent.includes("OculusBrowser") ||
  (typeof matchMedia === "function" &&
    matchMedia("(hover: none) and (pointer: coarse)").matches)
    ? "mobile"
    : "desktop";
/** A phone, or a headset by itself: what is fixed in a shader takes the lighter way there, whatever the level. */
export const LIGHT = OWN === "mobile";
/** The most any level has of it: what is made once has room for that. */
export const mostOf = (k: "smokeN" | "wreckFire" | "wreckSmoke") =>
  Math.max(...Object.values(PRESETS).map((q) => q[k]));
/** The widest picture the device takes, dots. */
let most = Infinity;
/** A level with no picture wider than that (the planet maps are six faces side by side, each with a border). */
const fitted = (q: Quality): Quality => ({
  ...q,
  atlasRes: Math.min(q.atlasRes, Math.floor(most / 6) - 2),
  bumpWidest: Math.min(q.bumpWidest, most),
});
/** What a level is on this device. */
export const levelOf = (level: Preset) => fitted(SETS[OWN][level]);
const KEY = "spacerace.quality.v1";
/** What everybody starts on: it has to run on a slow computer. A phone's low is what a headset has as Standard (render/vrPrefs.ts). */
export const DEFAULT: Preset = LIGHT ? "low" : "medium";

/** The level a headset is drawn at. VR's choices hand it in, so that asking here doesn't bring VR's modules along. */
export let headsetLevel = (): Preset => "low";
export function headsetLevelFrom(f: () => Preset) {
  headsetLevel = f;
}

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
  shadows: [
    "shadowMap",
    "keptShadow",
    "crewShadow",
    "cityShadows",
    "plantShade",
    "nooks",
  ],
  clouds: [
    "cloudSteps",
    "cloudLight",
    "cloudRes",
    "sky",
    "thermals",
    "thermalTile",
    "thermalSteps",
    "cloudDome",
    "cloudTiles",
    "domeSteps",
    "cloudGlobe",
  ],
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
/** What the player calls it: the lowest is Standard on a phone or a headset. */
export const levelName = (l: Preset) =>
  LIGHT && l === "low" ? "Standard" : l[0].toUpperCase() + l.slice(1);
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
/** How far HDR brightness goes. A page is not told what the screen can do: most go to between 2 and 8. */
export const MOST_PEAK = 8;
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
  /** How bright the brightest is on an HDR screen, ordinary white being 1: that is off. */
  peak: savedPeak(),
};
let drawn = mix(chosen, settings.parts);
export const Q = () => drawn;
/** The level and parts last taken up: the settings are ahead of them from a change by hand till Apply. */
let used = { mode: chosen, parts: { ...settings.parts } };
export const inUse = () => used;
export const waits = () =>
  JSON.stringify(mix(used.mode, used.parts)) !==
  JSON.stringify(mix(settings.mode, settings.parts));
/** Resolution and anti-aliasing as they were before a level that waits reset them (null: none did). */
let before: Partial<Pick<typeof settings, "res" | "aa">> | null = null;
/** The level and parts as last taken up, chosen and kept again, with what picking a level reset: what waits is dropped. */
export function putBack() {
  if (before?.res) setRes(before.res);
  if (before?.aa) setAA(before.aa);
  before = null;
  settings.mode = used.mode;
  settings.parts = { ...used.parts };
  keep(KEY, used.mode);
  keep(PARTS_KEY, JSON.stringify(used.parts));
}
export function takeUp() {
  usePreset(settings.mode);
  graphicsChanged();
}
function mix(
  level: Preset,
  parts: Partial<Record<Part, Preset>>,
  set = OWN,
): Quality {
  const q = { ...SETS[set][level] };
  for (const [part, from] of Object.entries(parts)) {
    for (const k of PARTS[part as Part])
      Object.assign(q, { [k]: SETS[set][from][k] });
  }
  return fitted(q);
}
/** A headset draws with its own levels, bare. */
let worn = false;
/** How much is made of the sound at the level drawn with (audio.rich): 0 low and medium, and any headset; 1 high; 2 ultra. */
export const soundLevel = (): 0 | 1 | 2 =>
  worn || navigator.userAgent.includes("OculusBrowser")
    ? 0
    : settings.preset === "ultra"
      ? 2
      : settings.preset === "high"
        ? 1
        : 0;
const presetListeners: (() => void)[] = [];
/** Told whenever a level is taken up, a headset's too (onGraphics isn't told of that one). */
export const onPreset = (f: () => void) => {
  presetListeners.push(f);
};
/** Draw with a level. bare: without what was changed under the player's own (a headset's levels). */
export function usePreset(level: Preset, bare = false, set = OWN) {
  settings.preset = level;
  if (!bare) {
    used = { mode: settings.mode, parts: { ...settings.parts } };
    before = null;
  }
  drawn = mix(level, bare ? {} : settings.parts, set);
  worn = bare;
  presetListeners.forEach((f) => f());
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
function savedPeak() {
  const usual = 6.5; // (the sun and glints as bright as they were before there was a choice)
  try {
    const v = Number(localStorage.getItem("spacerace.peak.v1"));
    return v >= 1 && v <= MOST_PEAK ? v : usual;
  } catch {
    return usual;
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
/** What a level draws at on this screen, pixels per CSS pixel: on a big one fewer, for its dots (never under a half for that). */
export const levelRatio = () => {
  // (down to hundredths, as it is shown; a screen with no size has no such cap)
  const fits = Math.sqrt(Q().dots / (innerWidth * innerHeight)) || Infinity;
  const room = Math.floor(100 * fits) / 100;
  return Math.min(devicePixelRatio, Q().pixelRatio, Math.max(0.5, room));
};
/** The resolutions worth offering on this screen: 3× only where the screen has that many pixels (phones). */
export const resChoices = () => {
  const most = Math.max(1, Math.ceil(devicePixelRatio * 2 - 0.01) / 2);
  return RESOLUTIONS.filter((r) => Number(r) <= most);
};
export const pixelRatio = () => {
  // (while a level waits, the player's own as it was)
  const res = before?.res ?? settings.res;
  return (
    (res === "auto" ? levelRatio() : Math.min(devicePixelRatio, Number(res))) *
    settings.resScale
  );
};
export function setRes(r: typeof settings.res) {
  settings.res = r;
  delete before?.res; // (chosen since a level reset it: it stays)
  keep("spacerace.res.v1", r);
  graphicsChanged();
}

// Anti-aliasing: MSAA takes several samples along the edges of shapes; FXAA and SMAA smooth the finished picture.
// No MSAA in Safari: its resolved multisampled depth reads as background in the sky pass, so the
// atmosphere (horizon band, haze) drew over the vessel on iPad. ?msaa in the address lets it be tried there again.
const ua = navigator.userAgent;
const TRY_MSAA =
  typeof location === "object" &&
  new URLSearchParams(location.search).has("msaa");
export const MSAA_OK =
  TRY_MSAA ||
  !(ua.includes("AppleWebKit") && !/Chrome|Chromium|Edg\//.test(ua));
let webgpu = false;
/** Told once the renderer is made, what it draws with and the widest picture that takes. */
export const drawsWith = (gpu: boolean, widest: number) => {
  webgpu = gpu;
  most = widest;
  Object.assign(drawn, fitted(drawn));
};
/**
 * A phone's chip makes MSAA cheaply where its samples are never written to memory: with WebGPU. With WebGL2 they are,
 * but for the Quest's browser, which has had it above the lowest level; at the lowest it is not yet looked at there.
 */
const cheap = () =>
  !LIGHT ||
  webgpu ||
  TRY_MSAA ||
  (ua.includes("OculusBrowser") && settings.preset !== "low");
/** Without MSAA a phone or a headset smooths with FXAA, one pass where SMAA has three. */
export const levelAA = (): AA =>
  MSAA_OK && Q().msaa && cheap() ? "msaa" : LIGHT ? "fxaa" : "smaa";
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
  delete before?.aa;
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
/** (Tells nobody: only the picture's last step goes by it, and a slider sets it many times a second.) */
export function setPeak(peak: number) {
  settings.peak = Math.min(MOST_PEAK, Math.max(1, peak));
  keep("spacerace.peak.v1", String(settings.peak));
}

/** Take a part from a level (its own level: as the preset has it). later: only kept, till takeUp. */
export function setPart(part: Part, from: Preset, later = false) {
  if (from === settings.mode) delete settings.parts[part];
  else settings.parts[part] = from;
  keep(PARTS_KEY, JSON.stringify(settings.parts));
  if (!later) takeUp();
}
/** Whether anything under the preset is not as it has it. */
export const changed = () =>
  Object.keys(settings.parts).length > 0 ||
  (settings.res !== "auto" &&
    Math.min(devicePixelRatio, Number(settings.res)) !== levelRatio()) ||
  (settings.aa !== "auto" && settings.aa !== levelAA());

/** A level picked: everything under it as it has it. later: only kept, till takeUp. */
export function setMode(mode: Preset, later = false) {
  if (later) before ??= { res: settings.res, aa: settings.aa };
  settings.mode = mode;
  settings.parts = {};
  settings.res = "auto";
  settings.aa = "auto";
  settings.resScale = 1;
  keep(KEY, mode);
  keep(PARTS_KEY, "{}");
  keep("spacerace.res.v1", "auto");
  keep("spacerace.aa.v2", "auto");
  // (a pick that leaves nothing waiting can't be cancelled)
  if (!later) takeUp();
  else if (!waits()) before = null;
}
