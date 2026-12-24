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
