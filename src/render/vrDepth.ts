import * as THREE from "three/webgpu";
import { vrStep } from "./vrLog";

/**
 * The headset's projection is made for ordinary depth, and three.js uses it as it comes, though it turns every depth
 * test round when depth is reversed. Nearest is 1 and infinitely far 0, so no far plane is left to lose precision to.
 */
export function reverse(c: THREE.Camera) {
  const e = c.projectionMatrix.elements;
  e[2] = e[6] = e[10] = 0;
  e[14] = (c as THREE.PerspectiveCamera).near;
  c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
  (c as unknown as { _reversedDepth: boolean })._reversedDepth = true;
}

/** On a headset three.js makes its multisampled depth 24 bits of whole numbers, which reversed depth gains nothing from: at 1 km, steps of half a metre. */
export function floatDepth(renderer: THREE.WebGPURenderer) {
  const gl = (renderer.backend as unknown as { gl: WebGL2RenderingContext }).gl;
  const ext = gl.getExtension("WEBGL_multisampled_render_to_texture") as {
    renderbufferStorageMultisampleEXT(
      target: number,
      samples: number,
      format: number,
      w: number,
      h: number,
    ): void;
  } | null;
  if (!ext) return;
  const make = ext.renderbufferStorageMultisampleEXT.bind(ext);
  ext.renderbufferStorageMultisampleEXT = (target, samples, format, w, h) => {
    if (format !== gl.DEPTH_COMPONENT24)
      return make(target, samples, format, w, h);
    gl.getError();
    make(target, samples, gl.DEPTH_COMPONENT32F, w, h);
    const bad = gl.getError();
    vrStep("float depth", bad ? `refused (${bad})` : "ok");
    if (bad) make(target, samples, format, w, h);
  };
}

/**
 * Nobody reads the world's multisampled depth once its pass is over, so in a headset it isn't written to memory: the
 * chip keeps it for as long as it draws, no longer. Asked at every call, as three.js copies the headset picture's say
 * there. Space Warp has its own depth (vrWarp.ts).
 */
export function dropDepth(renderer: THREE.WebGPURenderer) {
  const r = renderer as unknown as {
    _getFrameBufferTarget(): THREE.RenderTarget | null;
  };
  const target = r._getFrameBufferTarget.bind(r);
  r._getFrameBufferTarget = () => {
    const t = target();
    if (t && renderer.xr.isPresenting)
      t.storeMultisampledDepthBuffer = t.storeMultisampledStencilBuffer = false;
    return t;
  };
}

/**
 * For drawing straight into the headset's picture: its own depth is 24 bits, where reversed depth gains nothing, so one of
 * 32-bit float is lent to it in its place, as Space Warp lends its stand-in (vrWarp.ts, which then lends none). The
 * headset's own is then never written. wanted: this session draws that way. end: with the session.
 */
export function lendDepth(
  renderer: THREE.WebGPURenderer,
  wanted: () => boolean,
) {
  const backend = renderer.backend as unknown as {
    gl: WebGL2RenderingContext;
    setXRRenderTargetTextures(
      target: THREE.RenderTarget,
      color: WebGLTexture,
      depth?: WebGLTexture,
    ): void;
  };
  const { gl } = backend;
  let lent: { tex: WebGLTexture; w: number; h: number } | null = null;
  const end = () => {
    if (lent) gl.deleteTexture(lent.tex);
    lent = null;
  };
  const own = (w: number, h: number) => {
    if (lent?.w === w && lent.h === h) return lent.tex;
    end();
    const tex = gl.createTexture();
    const bound = gl.getParameter(
      gl.TEXTURE_BINDING_2D_ARRAY,
    ) as WebGLTexture | null;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.DEPTH_COMPONENT32F, w, h, 2);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, bound);
    lent = { tex, w, h };
    return tex;
  };
  const set = backend.setXRRenderTargetTextures.bind(backend);
  backend.setXRRenderTargetTextures = (target, color, depth) => {
    const xr = renderer.xr as unknown as { _xrRenderTarget: unknown };
    if (!wanted() || target !== xr._xrRenderTarget)
      return set(target, color, depth);
    target.storeMultisampledDepthBuffer = false;
    set(target, color, own(target.width, target.height));
  };
  return { end };
}

/**
 * For the log: the depth the world is drawn into. With both eyes at once that is a texture three.js makes itself (32-bit
 * float where depth is reversed), and the headset's own 24 bits only get the last copy.
 */
export function worldDepth(
  renderer: THREE.WebGPURenderer,
  own: (THREE.RenderTarget & { _autoAllocateDepthBuffer?: boolean }) | null,
) {
  if (!own) return "the headset's";
  if (own._autoAllocateDepthBuffer) return "renderbuffer"; // ("float depth" says which)
  const { _textures, backend } = renderer as unknown as {
    _textures: { get(of: object): { depthTexture?: THREE.Texture } };
    backend: {
      gl: WebGL2RenderingContext;
      get(of: object): { glInternalFormat?: number };
    };
  };
  const texture = _textures.get(own).depthTexture;
  const format = texture && backend.get(texture).glInternalFormat;
  const { gl } = backend;
  return format === gl.DEPTH_COMPONENT32F || format === gl.DEPTH32F_STENCIL8
    ? "32F"
    : format === gl.DEPTH_COMPONENT24 || format === gl.DEPTH24_STENCIL8
      ? "24"
      : String(format);
}
