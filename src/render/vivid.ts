// The curve that brings the scene's light to a screen, and what screens with wide color (Display P3) or whites brighter than
// white (HDR) are given. One curve for all: it is told how bright the screen goes (its peak) and which colors it has, so
// ordinary things look the same everywhere and what is far brighter than white (the sun, flames, glints) gets the room there
// is, and keeps its color. Colors are made in P3 (strong), past what sRGB can show: the ship's highlight color, paints,
// lights and engine plumes all the way, the landscape as far as VIVID says.
import * as THREE from "three/webgpu";
import {
  Fn,
  clamp,
  dot,
  float,
  floor,
  log2,
  materialColor,
  materialOpacity,
  mrt,
  output,
  max,
  mix,
  pow,
  renderOutput,
  select,
  storage,
  texture3D,
  uint,
  uniform,
  unpackHalf2x16,
  vec3,
  vec4,
} from "three/tsl";
import {
  DisplayP3ColorSpace,
  DisplayP3ColorSpaceImpl,
} from "three/addons/math/ColorSpaces.js";
import { settings } from "../quality";

type Node = any;

const hdrScreen = matchMedia("(dynamic-range: high)");
const wideScreen = matchMedia("(color-gamut: p3)");
const gpu = "gpu" in navigator;
/** The canvas's type, which has to be known before the renderer is made: floats, to go above white. */
export const outputType =
  gpu && hdrScreen.matches ? THREE.HalfFloatType : undefined;

let canHdr = false;
let canWide = false;
const uWide = uniform(0);

/** The game's own renderer. Thumbnails and other small pictures have theirs (vividSmall). */
let main: THREE.WebGPURenderer | null = null;
/** The small ones whose canvas is P3 too. */
const small = new WeakSet<object>();
const takesStrong = (renderer: unknown) =>
  renderer === main || small.has(renderer as object);
interface Gpu {
  isWebGPUBackend?: boolean;
  device: unknown;
  context: Node;
  utils: { getPreferredCanvasFormat(): string };
  parameters: { alpha?: boolean; outputType?: THREE.TextureDataType };
}
const gpuOf = (r: THREE.WebGPURenderer) => r.backend as unknown as Gpu;
/** Set a renderer's canvas up in P3, and above white where it is made of floats. */
function setCanvas(renderer: THREE.WebGPURenderer, colorSpace = "display-p3") {
  const b = gpuOf(renderer);
  const float = b.parameters.outputType === THREE.HalfFloatType;
  b.context.configure({
    device: b.device,
    format: b.utils.getPreferredCanvasFormat(),
    usage: 0x10 | 0x01, // render attachment, copy source
    alphaMode: b.parameters.alpha ? "premultiplied" : "opaque",
    colorSpace,
    toneMapping: { mode: float ? "extended" : "standard" },
  });
}
/** Put a renderer's canvas in P3, and keep it so: three.js configures it anew, as sRGB, after every change of size. */
function inP3(renderer: THREE.WebGPURenderer): Node {
  if (!gpuOf(renderer).isWebGPUBackend) return null;
  try {
    setCanvas(renderer);
  } catch (e) {
    console.warn("No wide color here", e);
    setCanvas(renderer, "srgb");
    return null;
  }
  // (heard after three.js's own, which has dropped the old setup by now: the context makes its own again, and ours goes over it)
  (renderer as Node)
    .getCanvasTarget()
    .addEventListener("resize", () => setCanvas(renderer));
  return gpuOf(renderer).context;
}
/** After the renderer's init: give it the curve, and the canvas its color space (three.js leaves it at sRGB). */
export function setupVivid(renderer: THREE.WebGPURenderer) {
  main = renderer;
  curve = new Curve(renderer);
  if (!(hdrScreen.matches || wideScreen.matches)) return;
  const c = inP3(renderer);
  if (!c) return;
  const now = c.getConfiguration?.();
  canWide = true;
  canHdr = !!outputType && now?.toneMapping?.mode === "extended";
  if (peakNow() === 1) floats(false); // (nothing above white to show: before the first picture)
  THREE.ColorManagement.define({
    [DisplayP3ColorSpace]: DisplayP3ColorSpaceImpl,
  });
  renderer.outputColorSpace = DisplayP3ColorSpace;
  for (const m of [hdrScreen, wideScreen])
    m.addEventListener("change", applyVivid); // moved to another screen
  applyVivid();
}

/** Are colors shown strong just now? (A wide screen, the Vivid setting, no headset.) */
export const vividNow = () => uWide.value > 0;
/**
 * The same for a small renderer of pictures (editor/thumbs.ts), after its init: it has the curve, ending at white, and where
 * colors are strong just now its canvas is P3 and paints are strong in it. Its pictures belong on a pictureContext.
 */
export function vividSmall(r: THREE.WebGPURenderer) {
  const wide = vividNow() && !!inP3(r);
  new Curve(r, wide);
  r.toneMapping = THREE.CustomToneMapping;
  if (!wide) return;
  r.outputColorSpace = DisplayP3ColorSpace;
  small.add(r);
}
/** A 2D canvas to copy such a picture to: P3 where the picture is. */
export const pictureContext = (c: HTMLCanvasElement) =>
  c.getContext("2d", { colorSpace: vividNow() ? "display-p3" : "srgb" })!;

let off = false;
/** For a headset drawn with WebGPU, which has sRGB only. */
export function vividOff(yes: boolean) {
  off = yes;
  applyVivid();
}

/** Whether there is anything brighter than white here to set. */
export const hdrMatters = () => canHdr && hdrScreen.matches;
/** How bright the brightest is just now: 1 is white, and no HDR. */
const peakNow = () =>
  !off && settings.color === "auto" && hdrMatters() ? settings.peak : 1;
/**
 * The game's canvas made of floats, twice the bytes, or of 8 bits. (One that smooths its own edges, as a headset's page has,
 * stays as it was made: three.js keeps a picture of that kind beside it.)
 */
function floats(yes: boolean) {
  const type = yes ? THREE.HalfFloatType : undefined;
  if (!main || main.samples || gpuOf(main).parameters.outputType === type)
    return;
  gpuOf(main).parameters.outputType = type;
  // (Its width set, though to the same, begins it anew. Else Chrome goes on copying it as the kind it was, which fails: whoever
  // copies it, as holdPicture does, gets its last picture from before.)
  const { width } = main.domElement;
  main.domElement.width = width;
  setCanvas(main);
}
/** What the settings say, from the next picture on. */
export function applyVivid() {
  const on = !off && settings.color === "auto";
  const wide = on && canWide && wideScreen.matches;
  const peak = peakNow();
  uWide.value = wide ? 1 : 0;
  curve?.set(peak, wide);
  // (made with HDR off, and now it is on: the same canvas, set up anew. Turned off, it stays as it is, and the curve ends at white.)
  if (peak > 1) floats(true);
  // The page's own signs that are shown strong (style.css).
  document.documentElement.classList.toggle("vivid", on && wideScreen.matches);
}
/** Whether the Color setting changes anything on this screen. */
export const vividMatters = () => canHdr || canWide;
const encode = (c: Node): Node =>
  select(
    c.lessThanEqual(0.0031308),
    c.mul(12.92),
    pow(c, vec3(1 / 2.4))
      .mul(1.055)
      .sub(0.055),
  );
const by3 =
  (m: number[]) =>
  (c: Node): Node =>
    vec3(
      dot(c, vec3(m[0], m[1], m[2])),
      dot(c, vec3(m[3], m[4], m[5])),
      dot(c, vec3(m[6], m[7], m[8])),
    );
const TO_P3 = [
  0.822462, 0.177538, 0, 0.033194, 0.966806, 0, 0.017083, 0.072397, 0.91052,
];
const FROM_P3 = [
  1.22494, -0.22494, 0, -0.042057, 1.042057, 0, -0.019638, -0.078636, 1.098274,
];
const toP3 = by3(TO_P3);
const fromP3 = by3(FROM_P3);
type Rgb = [number, number, number];
const times = (m: number[], [r, g, b]: Rgb): Rgb => [
  m[0] * r + m[1] * g + m[2] * b,
  m[3] * r + m[4] * g + m[5] * b,
  m[6] * r + m[7] * g + m[8] * b,
];
const smooth = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
// ACES as three.js has it: what the curve's foot and middle are.
const ACES_IN = [
  0.59719, 0.35458, 0.04823, 0.076, 0.90834, 0.01566, 0.0284, 0.13383, 0.83777,
];
const ACES_OUT = [
  1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276,
  1.07602,
];
const aces = (x: number) => {
  const v = x / 0.6;
  const y =
    (v * (v + 0.0245786) - 0.000090537) /
    (v * (v * 0.983729 + 0.432951) + 0.238081);
  return Math.max(y, 0); // (near black it goes a little below)
};
/** How many times brighter than on an ordinary screen a light is shown. (Sunlit white is about 1: that is shown the same.) */
const lift = (x: number, peak: number) => {
  const over = Math.max(x - 1.4, 0);
  return 1 + ((peak - 1) * over) / (over + 12);
};

// Oklab: brightness, and color apart from it, as the eye has them.
const LMS = [
  0.4122214708, 0.5363325363, 0.0514459929, 0.2119034982, 0.6806995451,
  0.1073969566, 0.0883024619, 0.2817188376, 0.6299787005,
];
const LAB = [
  0.2104542553, 0.793617785, -0.0040720468, 1.9779984951, -2.428592205,
  0.4505937099, 0.0259040371, 0.7827717662, -0.808675766,
];
const FROM_LAB = [
  1, 0.3963377774, 0.2158037573, 1, -0.1055613458, -0.0638541728, 1,
  -0.0894841775, -1.291485548,
];
const FROM_LMS = [
  4.0767416621, -3.3077115913, 0.2309699292, -1.2684380046, 2.6097574011,
  -0.3413193965, -0.0041960863, -0.7034186147, 1.707614701,
];
const toLab = (c: Rgb) => times(LAB, times(LMS, c).map(Math.cbrt) as Rgb);
const fromLab = (c: Rgb) =>
  times(FROM_LMS, times(FROM_LAB, c).map((x) => x ** 3) as Rgb);

/** The light by which a strong color has gone most of the way to white, for a peak of 1. */
const PALE = 30;
/**
 * The curve: light in, what the screen shows out, both in linear P3. After Gran Turismo 7's (SIGGRAPH 2025): brightness is bent,
 * and color is kept apart from it. ACES bends red, green and blue each by itself, so a bright orange ends as yellow and then
 * white. It stands for all that is ordinary, dim or pale; the brighter and the stronger a color, the more it is shown in its
 * own hue instead, going to white only near the top. What the screen has no color for is drawn toward the grey as bright.
 */
function curveTo(peak: number, wide: boolean) {
  /** What the screen has no color for, drawn toward the grey as bright only as far as it must, its strongest channel kept. */
  const squeezed = (c: Rgb, top: number): Rgb => {
    const at = wide ? times(TO_P3, c) : c;
    const grey = Math.min(
      top,
      Math.max(0, 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]),
    );
    let share = 1;
    for (const x of at) {
      if (x < 0) share = Math.min(share, grey / (grey - x));
      if (x > top) share = Math.min(share, (top - grey) / (x - grey));
    }
    if (share === 1) return at;
    const drawn = at.map((x) => grey + (x - grey) * share);
    const k = Math.min(Math.max(...at), top) / Math.max(...drawn, 1e-9);
    return drawn.map((x) => Math.min(top, Math.max(0, x * k))) as Rgb;
  };
  return (p3: Rgb): Rgb => {
    const c = times(FROM_P3, p3);
    // In the screen's own numbers: its strongest channel, and how much of the color is more than grey.
    const own = wide ? p3 : c;
    const most = Math.max(...own, 1e-6);
    const strength = 1 - Math.max(Math.min(...own), 0) / most;
    const more = lift(most, peak);
    const plain = squeezed(
      times(
        ACES_OUT,
        times(ACES_IN, c).map((x) => aces(Math.max(x, 0))) as Rgb,
      ),
      1,
    ).map((x) => x * more) as Rgb;
    const by = 0.8 * smooth(0.4, 4, most) * smooth(0.4, 1, strength);
    let out = plain;
    if (by > 0) {
      const top = Math.min(aces(most), 1) * more;
      const [l, a, b] = toLab(c.map((x) => (x * top) / most) as Rgb);
      const white = Math.cbrt(top);
      const pale =
        0.8 * smooth(Math.log2(0.7), Math.log2(PALE * peak), Math.log2(most));
      const kept = [l + (white - l) * pale, a * (1 - pale), b * (1 - pale)];
      const was = toLab(wide ? times(FROM_P3, plain) : plain);
      out = squeezed(
        fromLab(was.map((x, i) => x + (kept[i] - x) * by) as Rgb),
        more,
      );
    }
    return wide ? out : times(TO_P3, out);
  };
}

/** Never quite zero: rounding would leave some a little below it, and the encoding makes that NaN: black through everything that lies over the canvas. */
const LEAST = 2e-5;
/** The table's steps a side; the brightest light in it; and how dim its steps begin to be even rather than doublings. */
const SIDE = 32;
const TOP = 574; // (one of its steps is then at 1.4, where lift begins)
const DIM = 0.01;
const DOUBLINGS = Math.log2(1 + TOP / DIM);
/**
 * Reads a picture (rgb), or a buffer that holds the same: in a headset drawn with WebGPU every material has the curve in it, and
 * one may have no room for another texture. (With no room for a buffer either it draws nothing, and pictures.ts says so.)
 */
class WhereRoom extends THREE.Node {
  private readonly picture: Node;
  private readonly buffer: Node;
  constructor(picture: Node, buffer: Node) {
    super("vec3");
    this.picture = picture;
    this.buffer = buffer;
  }
  // (by now the shader has all it reads before this: the color that is to be shown)
  override generate(builder: Node, output: string) {
    const { limits } = builder.renderer.backend.device ?? {};
    const all: Node[] = Object.values(
      builder.bindings[builder.shaderStage],
    ).flat();
    const full =
      off &&
      limits &&
      all.filter((b) => b.isSampledTexture && !b.store).length >=
        limits.maxSampledTexturesPerShaderStage &&
      all.filter((b) => b.isStorageBuffer).length <
        (limits.maxStorageBuffersInFragmentStage ??
          limits.maxStorageBuffersPerShaderStage);
    return (full ? this.buffer : this.picture).build(builder, output);
  }
}
/**
 * The curve as one renderer has it: worked out beforehand into a small 3D picture, read once a pixel, and given to three.js as
 * its tone mapping, so all that goes to its canvas gets it. Half floats: a Quest has no smooth reading of whole ones. It holds
 * square roots, which are nearer to straight lines between its steps. Out comes a color in the space things are lit in.
 */
class Curve {
  private readonly data = new Uint16Array(SIDE ** 3 * 4);
  private readonly table = new THREE.Data3DTexture(this.data, SIDE, SIDE, SIDE);
  private readonly dots = new THREE.StorageBufferAttribute(
    new Uint32Array(this.data.buffer),
    2,
  );
  /** The least a channel can be: a wide screen's strong colors are below zero here. */
  private readonly least = uniform(LEAST);
  private now = "";
  constructor(renderer: THREE.WebGPURenderer, wide = false) {
    const t = this.table;
    t.format = THREE.RGBAFormat;
    t.type = THREE.HalfFloatType;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.wrapS = t.wrapT = t.wrapR = THREE.ClampToEdgeWrapping;
    this.set(1, wide);
    // The same numbers for a shader with no room for the picture: only then are they on the graphics chip twice.
    const dots = storage(this.dots, "uvec2", SIDE ** 3).toReadOnly() as Node;
    const half = unpackHalf2x16 as Node;
    /** Smooth between the eight dots around a place, as a picture is read. */
    const inBuffer = (Fn as Node)(([at]: Node[]) => {
      const p = at
        .mul(SIDE)
        .sub(0.5)
        .clamp(0, SIDE - 1)
        .toVar();
      const low = floor(p)
        .min(SIDE - 2)
        .toVar();
      const by = p.sub(low).toVar();
      const cell = (x: number, y: number, z: number) => {
        const c = low.add(vec3(x, y, z));
        const i = c.x.add(c.y.mul(SIDE)).add(c.z.mul(SIDE * SIDE));
        const two = dots.element(uint(i));
        return vec3(half(two.x), half(two.y).x);
      };
      const row = (y: number, z: number) =>
        mix(cell(0, y, z), cell(1, y, z), by.x);
      const sheet = (z: number) => mix(row(0, z), row(1, z), by.y);
      return mix(sheet(0), sheet(1), by.z);
    });
    const map = (Fn as Node)(([color, exposure]: Node[]) => {
      const c = max(toP3(color.mul(exposure)), vec3(0)).toVar();
      // (brighter than the table goes: in its own color, as bright as that)
      const most = max(max(c.r, c.g), max(c.b, TOP));
      const step = log2(c.mul(float(TOP / DIM).div(most)).add(1));
      const at = step
        .mul((SIDE - 1) / SIDE / DOUBLINGS)
        .add(0.5 / SIDE)
        .toVar();
      const root = (
        new WhereRoom(texture3D(t, at, 0).rgb, inBuffer(at)) as Node
      ).toVar();
      return max(fromP3(max(root.mul(root), vec3(LEAST))), vec3(this.least));
    });
    (renderer as Node).library.addToneMapping(
      (c: Node, exposure: Node) => map(c, exposure),
      THREE.CustomToneMapping,
    );
  }
  /**
   * For a screen that goes this bright, with P3's colors or sRGB's. The same picture gets new numbers: with another, every
   * shader that reads it would be built again.
   */
  set(peak: number, wide: boolean) {
    const key = `${peak} ${wide}`;
    if (key === this.now) return;
    this.now = key;
    this.least.value = wide ? -peak : LEAST;
    const map = curveTo(peak, wide);
    const half = (x: number) => THREE.DataUtils.toHalfFloat(x);
    const light = Array.from(
      { length: SIDE },
      (_, i) => DIM * (2 ** ((i / (SIDE - 1)) * DOUBLINGS) - 1),
    );
    let i = 0;
    for (const b of light)
      for (const g of light)
        for (const r of light) {
          for (const x of map([r, g, b])) this.data[i++] = half(Math.sqrt(x));
          this.data[i++] = half(1);
        }
    this.table.needsUpdate = this.dots.needsUpdate = true;
  }
}
let curve: Curve | null = null;

/**
 * The same colour, as strong as P3 has it: its numbers read as P3's. Greys don't change. (Pushed further, orange turns red.)
 * by: 0..1, how much of that. For a pass that has no material (the sky's): a material's colours go through strongly(), as
 * three.js cuts off what this makes of a colour before it is lit.
 */
export const strong = (c: Node, by: Node | number = 1): Node =>
  mix(vec3(c), fromP3(vec3(c)), uWide.mul(by)); // (vertex colours come with an alpha)
/** How strong each part of the landscape is. Land all the way is neon: plants and ground run from near nothing to lush, for variety. */
export const VIVID = { sky: 0.85, sea: 1, land: 0.4 };
/** Plants and ground: t 0..1, from dull to lush. */
export const greenery = (t: Node): Node => mix(float(0.05), float(0.6), t);
/** What stands on the ground, a little of the ground's colour in it, as bright as it was. */
export const settled = (c: Node, soil: Node): Node => {
  const weigh = vec3(0.2126, 0.7152, 0.0722);
  return mix(c, soil.mul(dot(c, weigh).div(dot(soil, weigh))), 0.5);
};
const shownStrong = new WeakSet<THREE.Material>();
/** Is its colour shown strong? For whoever draws its colour with a material of its own. */
export const isStrong = (m: THREE.Material) => shownStrong.has(m);
/**
 * A material shown strong: by a renderer whose canvas is P3 only, as sRGB has no room for it. It is what the material comes
 * to, lit, whose numbers are read as P3's, not its colour beforehand: a strong colour has a channel below zero, and
 * three.js cuts every material's own result off at zero (NodeMaterial.setup). This comes after that. by: 0..1, how much
 * of it, where that differs from point to point.
 */
export function strongly<T extends THREE.Material>(m: T, by: Node = 1): T {
  if (shownStrong.has(m)) return m;
  shownStrong.add(m);
  Object.assign(m, {
    // (two that are alike but for this must not share a shader)
    customProgramCacheKey(this: object) {
      return `${Object.getPrototypeOf(this).customProgramCacheKey.call(this)}strong`;
    },
    // (its own, so that three.js takes it along when it makes its node material of this one)
    setupOutput(this: object, builder: { renderer: unknown }, out: Node) {
      return Object.getPrototypeOf(this).setupOutput.call(
        this,
        builder,
        takesStrong(builder.renderer) ? vec4(strong(out.rgb, by), out.a) : out,
      );
    },
  });
  return m;
}

/** What a material comes to, shown strong where strongly does it, as far as each point says (by: 0..1). */
export const strongOut = (renderer: unknown, out: Node, by: Node): Node =>
  takesStrong(renderer) ? vec4(strong(out.rgb, by), out.a) : out;
/** A colour node shown strong, where strongly does it. */
export const strongNode = (c: Node): Node =>
  (Fn as Node)((builder: { renderer: unknown }) =>
    takesStrong(builder.renderer) ? strong(c) : c,
  )();
/**
 * A sign the builder draws over its hangar (a ring, a marker, a box round a part, a handle). It also goes to a picture of its
 * own, the "sign" layer of the hangar's pass (signLayers), which plain() lays over the tone-mapped picture as it is: the tone
 * curve would whiten it, and on a wide screen its numbers are read as P3 (strong). Hidden where the ship is in front, as it is drawn
 * in the same pass.
 */
const SIGN = "sign";
export function signal<T extends THREE.Material>(m: T): T {
  const both = (mrt as Node)({
    output,
    [SIGN]: vec4((materialColor as Node).rgb, materialOpacity),
  });
  // (a headset draws the hangar straight to the eyes, with no layers: with two outputs nothing would come of it there)
  Object.defineProperty(m, "mrtNode", {
    get: () => (main?.getMRT() ? both : null),
    enumerable: true,
  });
  return strongly(m);
}
/** The layers of the hangar's pass: its picture, and the signs on a clear one. */
export function signLayers(): Node {
  const m = (mrt as Node)({ output, [SIGN]: vec4(0) });
  m.setClearColor(SIGN, 0x000000, 0);
  return m;
}

/**
 * The scene's light as the game's own canvas takes it: through the curve, and encoded. (Told which curve and which space:
 * in a headset the renderer's are others for the time.)
 */
export const shown = (c: Node): Node =>
  renderOutput(
    c,
    THREE.CustomToneMapping,
    canWide ? DisplayP3ColorSpace : THREE.SRGBColorSpace,
  );
/** The hangar's picture, for the canvas, and the signs over it. */
export const plain = (c: Node, renderer: THREE.WebGPURenderer): Node => {
  const seen = shown(c);
  if (!c.getTextureNode) return seen;
  // The signs over it, untouched by the curve (they were blended onto black: divide the cover back out).
  const s = c.getTextureNode(SIGN);
  const own = clamp(s.rgb.div(max(s.a, 1e-4)), vec3(0), vec3(1));
  const sign = canWide
    ? encode(own)
    : renderOutput(vec4(own, 1), THREE.NoToneMapping, renderer.outputColorSpace)
        .rgb;
  return vec4(mix(seen.rgb, sign, clamp(s.a, 0, 1)), seen.a);
};
