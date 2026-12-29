/**
 * Both eyes drawn at once ("multiview"): half the draw calls for the processor. three.js 0.187 has it, with two
 * faults that are put right from here, so that three itself stays as it is installed:
 *
 * 1. It asks for OVR_multiview2 and then calls a function for smooth edges that only OCULUS_multiview has. A Quest's
 *    browser has that one, so it is what three is handed.
 * 2. In a session it writes every shader for two eyes, also those of the passes that draw into a picture of their own
 *    (the shadow map), where they draw nothing.
 */
import type * as THREE from "three/webgpu";

type Gl = WebGL2RenderingContext;

/**
 * For a page that wants it, before its renderer is made. giveUp: told why, when what came of it was wrong.
 * on: it is used; prepare: with the renderer made; glError: with what was found after a frame.
 */
export function multiview(wanted: boolean, giveUp: (why: string) => void) {
  const on = wanted && offer(() => giveUp("a shader did not link"));
  return {
    on,
    /** straight: the eyes are drawn with no target of their own set (vrBackend.ts). */
    prepare(renderer: THREE.WebGPURenderer, straight: () => boolean) {
      if (on) byTarget(renderer, straight);
    },
    glError(err: number) {
      if (on && err) giveUp(`gl error ${err}`);
    },
  };
}

/** Hand three the Quest's extension under the name it asks for. False: there is none here. */
function offer(failed: () => void) {
  const gl = document.createElement("canvas").getContext("webgl2");
  const has = !!gl?.getExtension("OCULUS_multiview");
  gl?.getExtension("WEBGL_lose_context")?.loseContext();
  if (!has) return false;
  const P = WebGL2RenderingContext.prototype;
  // eslint-disable-next-line @typescript-eslint/unbound-method -- called on the context it was asked of
  const { getExtension, getSupportedExtensions, getProgramParameter } = P;
  const byName: (this: Gl, name: string) => unknown = getExtension;
  P.getExtension = function (this: Gl, name: string) {
    return byName.call(
      this,
      name === "OVR_multiview2" ? "OCULUS_multiview" : name,
    );
  } as Gl["getExtension"];
  P.getSupportedExtensions = function (this: Gl) {
    const all = getSupportedExtensions.call(this);
    return all && [...new Set([...all, "OVR_multiview2"])];
  };
  // A shader that doesn't link leaves things out of the picture without stopping anything.
  P.getProgramParameter = function (this: Gl, program, name) {
    const is = getProgramParameter.call(this, program, name) as unknown;
    if (name === this.LINK_STATUS && is === false) failed();
    return is;
  };
  return true;
}

/** Shaders for two eyes only where what is drawn into has two layers: three goes by the headset's picture instead. */
function byTarget(renderer: THREE.WebGPURenderer, straight: () => boolean) {
  const r = renderer as unknown as {
    getRenderTarget(): THREE.RenderTarget | null;
    getOutputRenderTarget(): THREE.RenderTarget | null;
    _nodes: Record<string, (...a: unknown[]) => unknown>;
  };
  for (const name of ["_createNodeBuilder", "getCacheKey"]) {
    const was = r._nodes[name].bind(r._nodes);
    r._nodes[name] = (...a) => {
      // eslint-disable-next-line @typescript-eslint/unbound-method -- put back as it was
      const out = r.getOutputRenderTarget;
      // (nothing set is then the headset's picture, which has two layers)
      r.getOutputRenderTarget = () =>
        r.getRenderTarget() ?? (straight() ? out.call(r) : null);
      try {
        return was(...a);
      } finally {
        r.getOutputRenderTarget = out;
      }
    };
  }
}
