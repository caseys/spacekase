/**
 * What VR draws with: WebGL 2, or, switched on as an experiment, WebGPU where the browser can put that in a headset. The page's renderer is
 * made for one of the two, so a change counts from the next load. What differs between them is here.
 *
 * With WebGPU the world goes straight into the headset's own picture, as three.js does not by itself: each material
 * tone-maps what it draws (with a little noise against bands), and the picture is written through its sRGB view, so
 * blending and smooth edges are worked in linear light. That also leaves foveation to the headset, which can't
 * coarsen a picture drawn aside first. There is no wider color or brighter white to be had in there.
 */
import * as THREE from "three/webgpu";
import {
  context,
  float,
  fract,
  max,
  renderOutput,
  screenCoordinate,
  sqrt,
  vec2,
  vec4,
} from "three/tsl";
import { multiview } from "./multiview";
import { floatDepth } from "./vrDepth";
import { vividOff } from "./vivid";
import { VR, vrAt, vrFailed, vrRecord, vrStep } from "./vrLog";
import { VR_SAFE, keepVr, vrPrefs } from "./vrPrefs";

type Node = any;

/** Set while a page or a session made for WebGPU is starting: found at the next load, it never got through. */
const BOOT = "spacerace.vrGpuBoot";
export interface VrBackend {
  /** It draws with WebGPU. */
  readonly gpu: boolean;
  /** What a session has to be asked for, besides. */
  readonly features: XRSessionInit;
  /** For the log. */
  readonly name: string;
  /** Before the session is given to three.js. sharp: how much of the headset's picture, each way. */
  before(sharp: number): void;
  /** With the session set up. */
  start(): void;
  /** Over: the flat picture is as before. */
  stop(): void;
  /** What the first frames are told of; how many is this one. */
  frame(drawn: number): string;
  /** The GPU's time for a frame drawn by draw(), ms, told to got when it is known. */
  timed(draw: () => void, got: (ms: number) => void): void;
}

/** Whether this browser says it can put WebGPU in a headset. */
export const webgpuVrHere = () =>
  "XRGPUBinding" in window && "gpu" in navigator;

const flag = (set?: boolean) => {
  try {
    if (set === true) localStorage.setItem(BOOT, "1");
    if (set === false) localStorage.removeItem(BOOT);
    return !!localStorage.getItem(BOOT);
  } catch {
    return false;
  }
};

/** Told when WebGPU failed while the page was running. */
let failing: () => void = () => {};
export function onNoWebgpu(tell: () => void) {
  failing = tell;
}
/** Its switch goes off with it. The renderer is made: this page can't change to WebGL any more, the next one does. */
export function noWebgpu(why: string) {
  keepVr({ webgpuTrial: false });
  flag(false);
  vrStep("WebGPU failed, WebGL from the next load", why);
  vrFailed(why);
  vrAt(null); // (not a try that counts against the headset)
  failing();
}
/** A session could not be had. (Not allowed, or one is there already: that says nothing about WebGPU.) */
export function noSession(e: Error) {
  if (e.name !== "NotAllowedError" && e.name !== "InvalidStateError")
    noWebgpu(e.message);
}
/** A session that never gets a picture says nothing about it. */
export function watchForFrames(s: XRSession, drawn: () => number) {
  const late = setTimeout(() => {
    if (!drawn() && s.visibilityState === "visible")
      noWebgpu("no picture in 20 s");
  }, 20_000);
  s.addEventListener("end", () => clearTimeout(late));
}

/** WebGPU only for whoever switched it on: it fails on a Quest 3. A try that never drew leaves out what is newer, and so does one that drew wrong. */
function choose() {
  if (webgpuVrHere() && flag()) {
    keepVr({ webgpuTrial: false });
    flag(false);
    vrFailed("the page was gone before it drew for long");
  }
  const gpu = vrPrefs.webgpuTrial && !VR_SAFE && webgpuVrHere();
  if (gpu) {
    vrRecord(true);
    flag(true);
    addEventListener("pagehide", () => flag(false)); // (a page that dies doesn't say so)
  }
  const eyes = multiview(!gpu && !VR_SAFE && vrPrefs.multiview, (why) => {
    keepVr({ multiview: false });
    vrStep("multiview off from the next load", why);
  });
  return {
    /** What the renderer is made with. three.js draws to its own buffer in a WebGL session, so that needs depth and samples. */
    renderer: {
      ...(gpu ? {} : { forceWebGL: true }),
      antialias: !VR_SAFE,
      depth: true,
      multiview: eyes.on,
    },
    /** The page is up. */
    booted: () => void flag(false),
    /** With the renderer made. (It takes WebGL by itself where there is no WebGPU to be had.) */
    prepare(renderer: THREE.WebGPURenderer): VrBackend {
      if ((renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend)
        return webgpu(renderer);
      if (renderer.reversedDepthBuffer) floatDepth(renderer);
      eyes.prepare(renderer);
      return webgl(renderer, eyes);
    },
  };
}

function webgl(
  renderer: THREE.WebGPURenderer,
  eyes: ReturnType<typeof multiview>,
): VrBackend {
  const gl = (renderer.backend as unknown as { gl: WebGL2RenderingContext }).gl;
  const timer = gl.getExtension("EXT_disjoint_timer_query_webgl2") as {
    TIME_ELAPSED_EXT: number;
    GPU_DISJOINT_EXT: number;
  } | null;
  let asked: WebGLQuery | null = null;
  renderer.domElement.addEventListener("webglcontextlost", () =>
    vrStep("graphics lost"),
  );
  vrStep(
    "drawing with",
    `${gl.getParameter(gl.VERSION)}, reversed ${renderer.reversedDepthBuffer}, ${(gl.getSupportedExtensions() ?? []).filter((x) => /multiview|clip_control|render_to_texture|timer_query|color_buffer/.test(x)).join(" ")}`,
  );
  return {
    gpu: false,
    features: {},
    name: "WebGL",
    before() {},
    start() {},
    stop() {},
    frame(drawn) {
      const err = gl.getError();
      eyes.glError(err);
      const own = (
        renderer as unknown as {
          _getFrameBufferTarget():
            | (THREE.RenderTarget & { _autoAllocateDepthBuffer?: boolean })
            | null;
        }
      )._getFrameBufferTarget();
      const layer = renderer.xr.getBaseLayer() as {
        ignoreDepthValues?: boolean;
      } | null;
      return `frame ${drawn}: gl error ${err}, framebuffer ${gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE ? "ok" : "BAD"}, samples ${own?.samples}, own depth ${own?._autoAllocateDepthBuffer}, depth unused ${layer?.ignoreDepthValues}`;
    },
    timed(draw, got) {
      // (with multiview, draws fail while the GPU's clock runs)
      if (!timer || renderer.xr.useMultiview()) return draw();
      if (
        asked &&
        (gl.getQueryParameter(asked, gl.QUERY_RESULT_AVAILABLE) as boolean)
      ) {
        if (!gl.getParameter(timer.GPU_DISJOINT_EXT))
          got((gl.getQueryParameter(asked, gl.QUERY_RESULT) as number) / 1e6);
        gl.deleteQuery(asked);
        asked = null;
      }
      const q = asked ? null : gl.createQuery();
      if (q) gl.beginQuery(timer.TIME_ELAPSED_EXT, q);
      try {
        draw();
      } finally {
        if (q) {
          gl.endQuery(timer.TIME_ELAPSED_EXT);
          asked = q;
        }
      }
    },
  };
}

/** Tone-mapped where it is drawn, with noise of one step of the 8 bits it ends up in. linear: the picture encodes it. */
function shaded(out: Node, builder: Node, linear: boolean): Node {
  const to = linear ? THREE.LinearSRGBColorSpace : THREE.SRGBColorSpace;
  const shown = renderOutput(out, THREE.ACESFilmicToneMapping, to) as Node;
  shown.premultipliedAlpha = builder.material.premultipliedAlpha;
  const at = screenCoordinate.xy.dot(vec2(0.06711056, 0.00583715));
  const noise = fract(fract(at).mul(52.9829189)).sub(0.5);
  // (a step of the encoded picture is this much of the linear one)
  const step = linear ? max(sqrt(shown.rgb).mul(2.2), 0.077) : float(1);
  return vec4(max(shown.rgb.add(noise.mul(step).div(255)), 0), shown.a) as Node;
}

function webgpu(renderer: THREE.WebGPURenderer): VrBackend {
  const backend = renderer.backend as unknown as {
    device: GPUDevice;
    trackTimestamp: boolean;
    get(t: THREE.Texture): { format: GPUTextureFormat };
    setXRRenderTargetTextures(
      target: THREE.RenderTarget,
      color: GPUTexture,
      views: GPUTextureViewDescriptor[],
    ): void;
  };
  const { device } = backend;
  // The headset's picture is 8 bits; through its sRGB view it takes linear light.
  const linear = device.features.has("core-features-and-limits");
  const timed = device.features.has("timestamp-query");
  if (linear) {
    const set = backend.setXRRenderTargetTextures.bind(backend);
    backend.setXRRenderTargetTextures = (target, color, views) => {
      const format = `${color.format}-srgb` as GPUTextureFormat;
      for (const v of views) v.format = format;
      set(target, color, views);
      backend.get(target.texture).format = format;
    };
  }
  // three.js asks for the headset's picture at full size whatever the player chose.
  let scale = 1;
  const Binding = (
    window as unknown as {
      XRGPUBinding: {
        prototype: {
          createProjectionLayer: (this: unknown, init: object) => unknown;
        };
      };
    }
  ).XRGPUBinding.prototype;
  const make = Binding.createProjectionLayer;
  Binding.createProjectionLayer = function (init) {
    return make.call(this, { ...init, scaleFactor: scale });
  };
  const own = renderer.contextNode;
  const shading = context({
    getOutput: (out: Node, builder: Node) =>
      builder.renderer.getRenderTarget() === null
        ? shaded(out, builder, linear)
        : out,
    ...(own as Node).getFlowContextData(),
  });
  // A call that is not right draws nothing and stops nothing, so it is listened for.
  let drawn = 0;
  let on = false;
  device.addEventListener("uncapturederror", (e) => {
    if (!on) return;
    const why = e.error.message.slice(0, 200);
    if (drawn < 100) noWebgpu(why);
    else vrStep("gpu error", why);
    on = drawn >= 100;
  });
  void device.lost.then((l) => {
    // In a session the renderer is dead with it: the next page draws with WebGL.
    if (on && l.reason !== "destroyed") noWebgpu(`device lost: ${l.message}`);
    else vrStep("graphics lost", l.message);
  });
  vrStep(
    "drawing with",
    `WebGPU, reversed ${renderer.reversedDepthBuffer}, sRGB view ${linear}, timer ${timed}, samples ${renderer.samples}, largest texture ${device.limits.maxTextureDimension2D}, buffer ${device.limits.maxBufferSize}`,
  );
  let flat: { tone: THREE.ToneMapping; space: string } | null = null;
  return {
    gpu: true,
    features: { requiredFeatures: ["webgpu"] },
    name: "WebGPU",
    before(sharp) {
      flag(true);
      scale = sharp;
      drawn = 0;
      on = true;
      // With neither of these three.js has no buffer of its own to draw in: the world goes straight to the eyes.
      flat ??= {
        tone: renderer.toneMapping,
        space: renderer.outputColorSpace,
      };
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
      renderer.contextNode = shading;
      vividOff(true);
      backend.trackTimestamp = timed;
    },
    start() {
      renderer.xr.setFoveation(1); // (three.js only tells a WebGL layer by itself)
    },
    stop() {
      flag(false);
      if (!flat) return;
      on = false;
      renderer.toneMapping = flat.tone;
      renderer.outputColorSpace = flat.space;
      renderer.contextNode = own;
      flat = null;
      vividOff(false);
      backend.trackTimestamp = false;
    },
    frame(n) {
      drawn = n;
      // (a page that dies after this is not put down to WebGPU)
      if (n >= 300) {
        flag(false);
        vrRecord(false);
      }
      const layer = renderer.xr.getBaseLayer() as { fixedFoveation?: number };
      return `frame ${n}: foveation ${layer.fixedFoveation}`;
    },
    timed(draw, got) {
      draw();
      if (!backend.trackTimestamp) return;
      void renderer.resolveTimestampsAsync("compute");
      void renderer.resolveTimestampsAsync("render").then((ms) => {
        if (ms) got(ms);
      });
    },
  };
}

export const backendChoice = VR ? choose() : null;
