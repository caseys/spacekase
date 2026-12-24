// Wide colour (Display P3) and highlights brighter than white (HDR), on screens that have them.
// The picture is made as for any screen, so ordinary things look the same everywhere. Then what was far brighter
// than white (the sun, flames, glints) is lifted above it. Colours are made in P3 (strong), past what sRGB can
// show: the ship's highlight colour, paints, lights and engine plumes all the way, the landscape as far as VIVID says.
import * as THREE from "three/webgpu";
import {
  Fn,
  acesFilmicToneMapping,
  clamp,
  dot,
  float,
  materialColor,
  materialOpacity,
  mrt,
  output,
  max,
  mix,
  pow,
  renderOutput,
  select,
  uniform,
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
const uHdr = uniform(0);
const uWide = uniform(0);

/** The game's own renderer. Thumbnails and other small pictures have theirs, which stays with sRGB. */
let main: THREE.WebGPURenderer | null = null;
/** After the renderer's init: give the canvas its colour space (three.js leaves it at sRGB). */
export function setupVivid(renderer: THREE.WebGPURenderer) {
  main = renderer;
  const b = renderer.backend as unknown as {
    isWebGPUBackend?: boolean;
    device: unknown;
    context: Node;
    utils: { getPreferredCanvasFormat(): string };
    parameters: { alpha?: boolean };
  };
  if (!b.isWebGPUBackend || !(hdrScreen.matches || wideScreen.matches)) return;
  const c = b.context;
  const set = {
    device: b.device,
    format: b.utils.getPreferredCanvasFormat(),
    usage: 0x10 | 0x01, // render attachment, copy source
    alphaMode: b.parameters.alpha ? "premultiplied" : "opaque",
    colorSpace: "display-p3",
    toneMapping: { mode: outputType ? "extended" : "standard" },
  };
  try {
    c.configure(set);
  } catch (e) {
    console.warn("No wide colour here", e);
    c.configure({ ...set, colorSpace: "srgb" });
    return;
  }
  const now = c.getConfiguration?.();
  canWide = true;
  canHdr = !!outputType && now?.toneMapping?.mode === "extended";
  THREE.ColorManagement.define({
    [DisplayP3ColorSpace]: DisplayP3ColorSpaceImpl,
  });
  renderer.outputColorSpace = DisplayP3ColorSpace;
  for (const m of [hdrScreen, wideScreen])
    m.addEventListener("change", applyVivid); // moved to another screen
  applyVivid();
}

let off = false;
/** For a headset drawn with WebGPU, which has sRGB only. */
export function vividOff(yes: boolean) {
  off = yes;
  applyVivid();
}

export function applyVivid() {
  const on = !off && settings.color === "auto";
  uHdr.value = on && canHdr && hdrScreen.matches ? 1 : 0;
  uWide.value = on && canWide && wideScreen.matches ? 1 : 0;
}
/** Whether the setting changes anything on this screen. */
export const vividMatters = () => canHdr || canWide;
/** What the canvas is in, for the sky pass to encode to. */
export const wideCanvas = () => canWide;

/** How many times brighter than it's drawn a colour should be shown (linear, before tone mapping). Sunlit white is about 1. */
export const lift = (c: Node): Node => {
  const x = max(max(max(c.r, c.g), c.b).sub(1.4), 0);
  return float(1).add(uHdr.mul(5.5).mul(x).div(x.add(12)));
};

const decode = (c: Node): Node =>
  select(
    c.lessThanEqual(0.04045),
    c.div(12.92),
    pow(c.add(0.055).div(1.055), vec3(2.4)),
  );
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
const toP3 = by3([
  0.822462, 0.177538, 0, 0.033194, 0.966806, 0, 0.017083, 0.072397, 0.91052,
]);
const fromP3 = by3([
  1.22494, -0.22494, 0, -0.042057, 1.042057, 0, -0.019638, -0.078636, 1.098274,
]);
const acesIn = by3([
  0.59719, 0.35458, 0.04823, 0.076, 0.90834, 0.01566, 0.0284, 0.13383, 0.83777,
]);
const acesOut = by3([
  1.60475, -0.53108, -0.07367, -0.10208, 1.10813, -0.00605, -0.00327, -0.07276,
  1.07602,
]);

/** The same colour, as strong as P3 has it: its numbers read as P3's. Greys don't change. (Pushed further, orange turns red.) by: 0..1, how much of that. */
export const strong = (c: Node, by: Node | number = 1): Node =>
  mix(vec3(c), fromP3(vec3(c)), uWide.mul(by)); // (vertex colours come with an alpha)
/** How strong each part of the landscape is. Land all the way is neon: plants and ground run from near nothing to lush, for variety. */
export const VIVID = { sky: 0.85, sea: 1, land: 0.4 };
/** Plants and ground: t 0..1, from dull to lush. */
export const greenery = (t: Node): Node => mix(float(0.05), float(0.6), t);
/** A material whose own colour (or map) is shown strong: in the game's picture only, as sRGB has no room for it (a channel below zero, and the encoding makes that NaN). */
export function strongly<T extends THREE.Material>(m: T): T {
  const own: Node = (materialColor as Node).rgb;
  (m as unknown as { colorNode: Node }).colorNode = (Fn as Node)(
    (builder: { renderer: unknown }) =>
      builder.renderer === main ? strong(own) : own,
  )();
  return m;
}

/** A colour node shown strong, in the game's picture only (as strongly). */
export const strongNode = (c: Node): Node =>
  (Fn as Node)((builder: { renderer: unknown }) =>
    builder.renderer === main ? strong(c) : c,
  )();
/**
 * A sign the builder draws over its hangar (a ring, a marker, a box round a part, a handle). It also goes to a picture of its
 * own, the "sign" layer of the hangar's pass (signLayers), which plain() lays over the tone-mapped picture as it is: the tone
 * curve would whiten it, and on a wide screen its numbers are read as P3 (strong). Hidden where the ship is in front, as it is drawn
 * in the same pass.
 */
const SIGN = "sign";
export function signal<T extends THREE.Material>(m: T): T {
  (m as unknown as { mrtNode: Node }).mrtNode = (mrt as Node)({
    output,
    [SIGN]: vec4((materialColor as Node).rgb, materialOpacity),
  });
  return strongly(m);
}
/** The layers of the hangar's pass: its picture, and the signs on a clear one. */
export function signLayers(): Node {
  const m = (mrt as Node)({ output, [SIGN]: vec4(0) });
  m.setClearColor(SIGN, 0x000000, 0);
  return m;
}

/** three.js's ACES curve (exposure 1), encoded for the P3 canvas, keeping the colours sRGB would cut off. */
export const tone = (c: Node): Node => {
  const v = max(acesIn(c.div(0.6)), vec3(0)).toVar();
  const y = acesOut(
    v
      .mul(v.add(0.0245786))
      .sub(0.000090537)
      .div(v.mul(v.mul(0.983729).add(0.432951)).add(0.238081)),
  ).toVar();
  return encode(
    clamp(toP3(mix(clamp(y, vec3(0), vec3(1)), y, uWide)), vec3(0), vec3(1)),
  );
};
/**
 * The hangar's picture, for the canvas: tone-mapped and encoded, with no lift. three.js's own change to P3 can take green
 * just below zero where it is nearly black, and the encoding makes that NaN: black through everything that lies over the canvas.
 */
export const plain = (c: Node, renderer: THREE.WebGPURenderer): Node => {
  const shown = canWide
    ? vec4(encode(toP3(acesFilmicToneMapping(c.rgb, float(1)))), c.a)
    : renderOutput(c, renderer.toneMapping, renderer.outputColorSpace);
  if (!c.getTextureNode) return shown;
  // The signs over it, untouched by the curve (they were blended onto black: divide the cover back out).
  const s = c.getTextureNode(SIGN);
  const own = clamp(s.rgb.div(max(s.a, 1e-4)), vec3(0), vec3(1));
  const sign = canWide
    ? encode(own)
    : renderOutput(vec4(own, 1), THREE.NoToneMapping, renderer.outputColorSpace)
        .rgb;
  return vec4(mix(shown.rgb, sign, clamp(s.a, 0, 1)), shown.a);
};
/** The finished picture, lifted above white where it should be. */
export const toScreen = (shown: Node, by: Node): Node =>
  encode(decode(max(shown, vec3(0))).mul(by));
