/**
 * What VR draws with: WebGL 2, or, switched on as an experiment, WebGPU where the browser can put that in a headset. The page's renderer is
 * made for one of the two, so a change counts from the next load. What differs between them is here.
 *
 * With WebGPU the world goes straight into the headset's own picture, as three.js does not by itself: each material
 * tone-maps and encodes what it draws (with a little noise against bands), so blending and smooth edges are worked on
 * the encoded picture, as with WebGL. (The headset's picture can't be written through an sRGB view: the browser makes
 * it without one.) That also leaves foveation to the headset, which can't coarsen a picture drawn aside first. There is no wider color or brighter white to be had in there.
 *
 * WebGL draws that way too on a Quest (vrPrefs.ts). Where that fails, the next load draws through three.js's buffer.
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
import { dropDepth, floatDepth, lendDepth, worldDepth } from "./vrDepth";
import { vividOff } from "./vivid";
import {
  VR,
  gpuTry,
  vrAt,
  vrFailed,
  vrRecord,
  vrDownNext,
  vrFault,
  vrStep,
} from "./vrLog";
import {
  chose,
  MULTIPASS,
  VR_SAFE,
  keepVr,
  leaveWebgpu,
  noStraightHere,
  setStraight,
  straight,
  straightDied,
  straightOff,
  straightTry,
  vrPrefs,
  wantsStraight,
} from "./vrPrefs";

type Node = any;

/** A pass of three.js, as far as it is looked at here. */
interface Pass {
  renderTarget:
    (THREE.RenderTarget & { _autoAllocateDepthBuffer?: boolean }) | null;
  getCacheKey(): string;
}

/** Set while a page or a session made for WebGPU is starting: found at the next load, it never got through. */
const BOOT = "spacerace.vrGpuBoot";
export interface VrBackend {
  /** It draws with WebGPU. */
  readonly gpu: boolean;
  /** Both eyes are drawn at once: the headset's picture is one with two layers. */
  readonly both: boolean;
  /** What a session has to be asked for, besides. */
  readonly features: XRSessionInit;
  /** For the log. */
  readonly name: string;
  /** With before() done, ahead of three.js: what a session has died at, tried by itself. It throws where it can't be had. What it makes is three.js's then. */
  probe(s: XRSession): void;
  /** Before the session is given to three.js. sharp: how much of the headset's picture, each way. */
  before(sharp: number): void;
  /** With the session set up. */
  start(): void;
  /** Over: the flat picture is as before. untried: the game or the player ended it, and no picture had been begun. */
  stop(untried?: boolean): void;
  /** What the first frames are told of; how many is this one. */
  frame(drawn: number): string;
  /** After each picture is drawn. world: it is of a place, not of the room where one waits. */
  after?(world: boolean): void;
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

/** Told when what draws failed: the next one down takes another page, or (stuck) that can't be kept. */
let failing: () => void = () => {};
let stuck: () => void = () => {};
export function onNewPage(tell: () => void, end: () => void) {
  failing = tell;
  stuck = end;
}
let failed = false;
/** Its switch goes off with it. The renderer is made: this page can't change to WebGL any more, the next one does. */
export function noWebgpu(why: string) {
  if (failed) return; // (a picture that fails says so every frame)
  failed = true;
  leaveWebgpu();
  flag(false);
  vrStep("WebGPU failed, WebGL from the next load", why);
  vrFailed(why);
  vrFault("WebGPU", why);
  vrAt(null); // (not a try that counts against the headset)
  failing();
}
/** Drawing straight into the headset's picture failed: the next page draws as before. */
function noStraight(why: string) {
  if (failed) return true;
  const kept = straightOff(why);
  vrStep("straight into the headset's picture failed, not from now on", why);
  if (!kept) return false; // (a new page would try it again)
  failed = true;
  failing();
  return true;
}
/** A session could not be had. (Not allowed, or one is there already: that says nothing about WebGPU.) */
export function noSession(e: Error) {
  if (e.name !== "NotAllowedError" && e.name !== "InvalidStateError")
    noWebgpu(`${e.name}: ${e.message}`);
}
/**
 * A try with WebGL failed: one step down. "here": Space Warp is off, and this page can ask again without it. "page":
 * what is next down is what a renderer is made with, so the next page has it, for that one load: each eye by itself,
 * and only where that failed too all else left out. "": there is nothing under it.
 */
export function noWebgl(why: string, warped: boolean): "here" | "page" | "" {
  // (first down from that is both eyes at once through three.js's buffer)
  if (straight) {
    if (noStraight(why)) return "page";
    noStraightHere(); // (that could not be kept: down the ladder as without it)
  }
  vrFault(
    warped
      ? "Space Warp"
      : VR_SAFE
        ? "Safe mode"
        : MULTIPASS
          ? "WebGL multipass"
          : "WebGL single pass",
    why,
  );
  if (warped) {
    const quiet = !chose("drawing"); // (only the level wanted it)
    keepVr({ drawing: "single", warp: false });
    vrStep("failed with Space Warp, WebGL single pass now", why, quiet);
    return "here";
  }
  if (VR_SAFE) {
    vrStep("failed with all left out, nothing under that", why);
    return "";
  }
  if (!failed) {
    // (where that can't be kept, a new page would only fail the same way: the session ends instead)
    if (!vrDownNext(MULTIPASS ? "safe" : "multi")) return "";
    failed = true;
    vrStep(
      MULTIPASS
        ? "failed with each eye by itself, all else left out for one load"
        : "failed with both eyes at once, each by itself for one load",
      why,
    );
    failing();
  }
  return "page";
}
/** A session that never gets a picture says nothing about it: none is told. */
export function watchForFrames(
  s: XRSession,
  drawn: () => number,
  none: () => void,
) {
  const late = setTimeout(() => {
    if (!drawn() && s.visibilityState === "visible") none();
  }, 20_000);
  s.addEventListener("end", () => clearTimeout(late));
}

/**
 * WebGPU only for whoever switched it on: it fails on a Quest 3, and then WebGL is back, both eyes at once. Only where that
 * fails too does one load draw each eye by itself, without the headset's layers (which can be chosen, too).
 */
function choose() {
  if (webgpuVrHere() && (flag() || gpuTry)) {
    leaveWebgpu();
    flag(false);
    vrFailed("the page was gone before it drew for long");
    vrFault("WebGPU", "the page was gone before it drew for long", true);
  }
  const gpu = vrPrefs.drawing === "webgpu" && !VR_SAFE && webgpuVrHere();
  if (gpu) {
    vrRecord(true);
    flag(true);
    addEventListener("pagehide", () => flag(false)); // (a page that dies doesn't say so)
  }
  if (straightDied)
    vrStep(
      "straight into the headset's picture left out",
      "the page was gone in it",
    );
  let inVr = () => false;
  const eyes = multiview(!gpu && !MULTIPASS, (why) => {
    if (straight) return void noStraight(why);
    const kept = vrDownNext("multi");
    vrFault("WebGL single pass", why);
    vrStep(
      kept
        ? "each eye by itself at the next load"
        : "each eye by itself can't be kept for the next load",
      why,
    );
    if (!inVr() || failed) return;
    // (where that can't be kept, a new page would only fail the same way: the session ends instead)
    if (!kept) return void stuck();
    failed = true; // (in a headset now: that load is this one)
    failing();
  });
  return {
    /** Why this page draws each eye by itself though that wasn't chosen; "" otherwise. */
    multipass:
      VR_SAFE || (MULTIPASS && vrPrefs.drawing !== "multi")
        ? "Multipass this time: VR failed to start"
        : gpu || MULTIPASS || eyes.on
          ? ""
          : "This browser draws each eye by itself",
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
      inVr = () => renderer.xr.isPresenting;
      if ((renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend)
        return webgpu(renderer);
      if (renderer.reversedDepthBuffer) floatDepth(renderer);
      dropDepth(renderer);
      if (!eyes.on) noStraightHere();
      eyes.prepare(renderer, () => straight);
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
  const into = eyes.on ? intoHeadset(renderer) : null;
  const deep = eyes.on ? lendDepth(renderer, () => straight) : null;
  /** Straight: the headset's framebuffer was found not complete; and so many pictures have been looked at, and of a place. */
  let incomplete = false;
  let looked = 0;
  let worlds = 0;
  const headset = () =>
    (renderer.xr as unknown as { _xrRenderTarget: THREE.RenderTarget | null })
      ._xrRenderTarget;
  // The last copy into the headset's picture covers all of it. Cleared first, the chip has nothing to load from memory.
  let cleared = false;
  const passes = renderer as unknown as {
    _renderOutputLayers(...a: unknown[]): void;
    getRenderTarget(): THREE.RenderTarget | null;
    getOutputRenderTarget(): THREE.RenderTarget | null;
  };
  const copy = passes._renderOutputLayers.bind(renderer);
  passes._renderOutputLayers = (...a) => {
    const was = renderer.autoClear;
    const to = passes.getRenderTarget();
    cleared =
      renderer.xr.isPresenting &&
      (to === null || to === passes.getOutputRenderTarget());
    if (cleared) renderer.autoClear = true;
    try {
      copy(...a);
    } finally {
      renderer.autoClear = was;
    }
  };
  // With no samples on the layer three.js never drops its depth. It is dropped here, but not where the headset reads it:
  // the flag is off only where the headset ignores the depth, or has Space Warp's stand-in (vrWarp.ts) lent in its place.
  let dropped = false;
  const backend = renderer.backend as unknown as {
    _supportsInvalidateFramebuffer: boolean;
    _resolveRenderTarget(context: Pass): void;
    get(of: object): {
      framebuffers?: Record<string, WebGLFramebuffer>;
      depthInvalidationArray: number[];
    };
    state: { bindFramebuffer(to: number, fb: WebGLFramebuffer): void };
  };
  const resolve = backend._resolveRenderTarget.bind(backend);
  backend._resolveRenderTarget = (pass) => {
    // (what was just drawn into is still bound)
    if (
      straight &&
      (looked < 100 || worlds < 60) &&
      pass.renderTarget &&
      pass.renderTarget === headset() &&
      gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE
    )
      incomplete = true;
    resolve(pass);
    const t = pass.renderTarget;
    if (
      !t ||
      t !== headset() ||
      t.storeMultisampledDepthBuffer ||
      t._autoAllocateDepthBuffer ||
      !backend._supportsInvalidateFramebuffer
    )
      return;
    if (!t.samples) {
      const data = backend.get(t);
      const fb = data.framebuffers?.[pass.getCacheKey()];
      if (!fb) return;
      backend.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb);
      gl.invalidateFramebuffer(
        gl.DRAW_FRAMEBUFFER,
        data.depthInvalidationArray,
      );
    }
    dropped = true; // (with samples three.js has done it)
  };
  const written = lookWritten(renderer, gl, () =>
    noStraight("nothing written into the picture"),
  );
  /** Sessions had on this page: a later one was switched to in the running game. */
  let sessions = 0;
  return {
    gpu: false,
    both: eyes.on,
    features: {},
    name: "WebGL",
    probe() {},
    before() {
      setStraight(!!into && wantsStraight());
      if (straight) into!.on();
    },
    start() {
      sessions++;
      const has = renderer.xr.getBaseLayer() as {
        ignoreDepthValues?: boolean;
      } | null;
      // (a headset that reads the depth must have it in its own, which lending takes away)
      if (straight && has?.ignoreDepthValues === false) {
        noStraightHere();
        into!.off();
        vrStep(
          "not straight into the headset's picture",
          "depth unused false",
          true,
        );
      }
      incomplete = false;
      looked = 0;
      worlds = 0;
      written.again();
      if (straight) {
        straightTry(true);
        vrStep("drawing straight into the headset's picture", "", true);
      }
      // (three.js makes it with samples only for a canvas that has smooth edges, and this one hasn't)
      const out = straight && headset();
      if (out) out.samples = 4;
      // (an error stays flagged till it is asked for: what the last session, or its end, left is not this one's)
      const left: number[] = [];
      for (let e = gl.getError(); e && left.length < 8; e = gl.getError())
        left.push(e);
      if (left.length)
        vrStep("gl errors left from before", left.join(" "), true);
    },
    stop(untried) {
      // (a try that failed or stayed black keeps its mark: the next load leaves straight out)
      if (straight && (looked || untried)) straightTry(false);
      into?.off();
      deep?.end();
    },
    frame(drawn) {
      const err = gl.getError();
      // (the first picture after a switch is not judged by: what lasts is there at the next look)
      const judged = drawn > 1 || sessions < 2;
      looked = drawn;
      if (straight) {
        if (incomplete) noStraight("framebuffer not complete");
        else if (judged && err) noStraight(`gl error ${err}`);
        else if (drawn >= 100) straightTry(false);
      } else if (judged) eyes.glError(err);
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
      const out = (
        renderer as unknown as {
          getOutputRenderTarget(): THREE.RenderTarget | null;
        }
      ).getOutputRenderTarget();
      // (what the headset's chip writes to memory and reads back: vrDepth.ts)
      const buffer = !own
        ? "none"
        : own.texture.type === THREE.HalfFloatType
          ? "16F"
          : "8";
      const kept = `buffer ${buffer}, keeps depth ${own?.storeMultisampledDepthBuffer}, layer samples ${out?.samples}, layer keeps depth ${out?.storeMultisampledDepthBuffer}, layer cleared ${straight || cleared}, layer depth dropped ${dropped}`;
      dropped = false;
      return `frame ${drawn}: gl error ${err}, framebuffer ${gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE ? "ok" : "BAD"}, samples ${(own ?? out)?.samples}, own depth ${own?._autoAllocateDepthBuffer}, depth unused ${layer?.ignoreDepthValues}, depth ${straight ? "32F" : worldDepth(renderer, own)}, ${kept}`;
    },
    after(world) {
      if (!straight) return;
      // (frame()'s looks are mostly at the room where one waits)
      if (world && [1, 10, 60].includes(++worlds)) {
        const err = gl.getError();
        if (incomplete) noStraight("framebuffer not complete");
        // (not by the first picture after a switch: frame())
        else if (err && (looked || sessions < 2)) noStraight(`gl error ${err}`);
      }
      written.look(world);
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

/**
 * Straight: was anything written into the headset's picture? Once, at the 60th picture of a place, nine dots of one eye are
 * read, and nothing waits for them. Only alpha tells: whatever is drawn, however dark, has 1, and so has what it is
 * cleared to. (All nine clear: nothing reached it. A black but opaque picture is not found out.)
 */
function lookWritten(
  renderer: THREE.WebGPURenderer,
  gl: WebGL2RenderingContext,
  nothing: () => void,
) {
  const AT = [0.15, 0.5, 0.85];
  let pictures = 0;
  let asked: {
    done: WebGLSync;
    from: WebGLFramebuffer;
    pack: WebGLBuffer;
  } | null = null;
  const drop = () => {
    if (!asked) return;
    gl.deleteSync(asked.done);
    gl.deleteFramebuffer(asked.from);
    gl.deleteBuffer(asked.pack);
    asked = null;
  };
  function ask() {
    const { xr } = renderer;
    const session = xr.getSession()!;
    const base = xr.getBaseLayer();
    const space = xr.getReferenceSpace();
    const view = space && xr.getFrame()?.getViewerPose(space)?.views[0];
    // (seen through, it is cleared to alpha 0; and only the headset's own layer can be read this way)
    if (session.environmentBlendMode !== "opaque" || !view) return;
    if (!base || !("textureWidth" in base)) return;
    const { colorTexture, viewport } = (
      xr as unknown as { getBinding(): XRWebGLBinding }
    )
      .getBinding()
      .getViewSubImage(base, view);
    const read = gl.getParameter(
      gl.READ_FRAMEBUFFER_BINDING,
    ) as WebGLFramebuffer;
    const from = gl.createFramebuffer();
    const pack = gl.createBuffer();
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, from);
    const to = [gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0] as const;
    if (xr.useMultiview())
      gl.framebufferTextureLayer(...to, colorTexture, 0, 0);
    else gl.framebufferTexture2D(...to, gl.TEXTURE_2D, colorTexture, 0);
    // (a read that fails leaves zeros, which say nothing)
    if (
      gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE
    ) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
      gl.deleteFramebuffer(from);
      gl.deleteBuffer(pack);
      return;
    }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pack);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, AT.length ** 2 * 4, gl.STREAM_READ);
    const { x, y, width, height } = viewport;
    AT.forEach((v, j) =>
      AT.forEach((u, i) =>
        gl.readPixels(
          x + Math.floor(u * width),
          y + Math.floor(v * height),
          1,
          1,
          gl.RGBA,
          gl.UNSIGNED_BYTE,
          (j * AT.length + i) * 4,
        ),
      ),
    );
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, read);
    let bad = false;
    for (let i = 0; i < 8 && gl.getError(); i++) bad = true;
    if (bad) {
      gl.deleteFramebuffer(from);
      gl.deleteBuffer(pack);
      return;
    }
    const done = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!;
    asked = { done, from, pack };
  }
  return {
    /** For another session. */
    again() {
      drop();
      pictures = 0;
    },
    look(world: boolean) {
      if (asked) {
        if (gl.getSyncParameter(asked.done, gl.SYNC_STATUS) !== gl.SIGNALED)
          return;
        const got = new Uint8Array(AT.length ** 2 * 4);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, asked.pack);
        gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, got);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        drop();
        if (got.every((v, i) => i % 4 !== 3 || v === 0)) nothing();
      } else if (world && ++pictures === 60) ask();
    },
  };
}

/** Through the game's curve (vivid.ts) where it is drawn, with noise of one step of the 8 bits it ends up in. linear: the picture encodes it. */
function shaded(out: Node, builder: Node, linear: boolean): Node {
  const to = linear ? THREE.LinearSRGBColorSpace : THREE.SRGBColorSpace;
  const shown = renderOutput(out, THREE.CustomToneMapping, to) as Node;
  shown.premultipliedAlpha = builder.material.premultipliedAlpha;
  const at = screenCoordinate.xy.dot(vec2(0.06711056, 0.00583715));
  const noise = fract(fract(at).mul(52.9829189)).sub(0.5);
  // (a step of the encoded picture is this much of the linear one)
  const step = linear ? max(sqrt(shown.rgb).mul(2.2), 0.077) : float(1);
  return vec4(max(shown.rgb.add(noise.mul(step).div(255)), 0), shown.a) as Node;
}

/**
 * The world straight into the headset's picture. on: with neither tone mapping nor another color space three.js has no
 * buffer of its own to draw in, and each material does both. off: as before.
 */
function intoHeadset(renderer: THREE.WebGPURenderer) {
  const own = renderer.contextNode;
  const shading = context({
    getOutput: (out: Node, builder: Node) => {
      const r = builder.renderer as {
        getRenderTarget(): unknown;
        getOutputRenderTarget(): unknown;
      };
      const to = r.getRenderTarget();
      // (the headset's picture is 8 bits with no sRGB view, so the shader encodes what it draws)
      return to === null || to === r.getOutputRenderTarget()
        ? shaded(out, builder, false)
        : out;
    },
    ...(own as Node).getFlowContextData(),
  });
  let flat: { tone: THREE.ToneMapping; space: string } | null = null;
  return {
    on() {
      flat ??= {
        tone: renderer.toneMapping,
        space: renderer.outputColorSpace,
      };
      renderer.toneMapping = THREE.NoToneMapping;
      renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
      renderer.contextNode = shading;
      vividOff(true);
    },
    off() {
      if (!flat) return;
      renderer.toneMapping = flat.tone;
      renderer.outputColorSpace = flat.space;
      renderer.contextNode = own;
      flat = null;
      vividOff(false);
    },
  };
}

/** The next call of it is told, going in and coming out; after that it is as it was. */
function told(of: object, name: string) {
  const at = of as Record<string, (...a: unknown[]) => unknown>;
  const call = at[name];
  at[name] = (...a) => {
    delete at[name];
    vrStep(name, "asking", true);
    const got = call.apply(of, a);
    const done = () => vrStep(name, "done", true);
    if (got instanceof Promise) void got.then(done, () => {});
    else done();
    return got;
  };
}

function webgpu(renderer: THREE.WebGPURenderer): VrBackend {
  const backend = renderer.backend as unknown as {
    device: GPUDevice;
    trackTimestamp: boolean;
  };
  const { device } = backend;
  const timed = device.features.has("timestamp-query");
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
  // The layer probe() made, which is three.js's too: a second one would stay, as Chromium's destroy() does nothing.
  let probed: { by: unknown; layer: unknown } | null = null;
  const xr = renderer.xr as unknown as { _webgpuBinding: unknown };
  // (a try on a Quest 3 ended while the session was set up, and said nothing: each step of it is told)
  Binding.createProjectionLayer = function (init) {
    if (probed && probed.by === this) {
      const { layer } = probed;
      probed = null;
      vrStep("three.js has the probe's picture", "", true);
      return layer;
    }
    const ask = { ...init, scaleFactor: scale };
    vrStep("asking for the headset's picture", JSON.stringify(ask), true);
    const layer = make.call(this, ask) as {
      textureWidth?: number;
      textureHeight?: number;
    };
    vrStep(
      "the headset's picture",
      `${layer.textureWidth}x${layer.textureHeight}`,
      true,
    );
    return layer;
  };
  // (Chromium's XRGPUBinding gives the headset's picture no viewFormats: a view of the sRGB kind is a call that is not right)
  const into = intoHeadset(renderer);
  // A call that is not right draws nothing and stops nothing, so it is listened for.
  let drawn = 0;
  let on = false;
  let tried = false;
  device.addEventListener("uncapturederror", (e) => {
    if (!on) return;
    const why = e.error.message.slice(0, 200);
    if (drawn < 100) noWebgpu(why);
    else vrStep("gpu error", why);
    on = drawn >= 100;
  });
  void device.lost.then((l) => {
    // In a session the renderer is dead with it: the next page draws with WebGL.
    // (also after a session that ended before it drew for long: that end may come first)
    if (l.reason !== "destroyed" && (on || (tried && drawn < 100)))
      noWebgpu(`device lost: ${l.message}`);
    else vrStep("graphics lost", l.message);
  });
  vrStep(
    "drawing with",
    `WebGPU, reversed ${renderer.reversedDepthBuffer}, sRGB view false, timer ${timed}, samples ${renderer.samples}, largest texture ${device.limits.maxTextureDimension2D}, buffer ${device.limits.maxBufferSize}`,
  );
  return {
    gpu: true,
    both: false,
    features: { requiredFeatures: ["webgpu"] },
    name: "WebGPU",
    probe(s) {
      const Make = (
        window as unknown as {
          XRGPUBinding: new (
            s: XRSession,
            device: GPUDevice,
          ) => {
            getPreferredColorFormat(): string;
            createProjectionLayer(init: object): unknown;
            getViewSubImage(...a: unknown[]): unknown;
          };
        }
      ).XRGPUBinding;
      vrStep("probe", "making the binding", true);
      const binding = new Make(s, device);
      vrStep("probe", "binding made", true);
      const layer = binding.createProjectionLayer({
        colorFormat: binding.getPreferredColorFormat(),
      });
      probed = { by: binding, layer };
      xr._webgpuBinding = binding; // (three.js makes one only where it has none)
      vrStep("probe", "passed", true);
      // What three.js does next, each told once: a page that dies says nothing.
      told(s, "updateRenderState");
      told(s, "requestReferenceSpace");
      told(binding, "getViewSubImage");
    },
    before(sharp) {
      flag(true);
      scale = sharp;
      drawn = 0;
      on = tried = true;
      into.on();
      backend.trackTimestamp = timed;
    },
    start() {}, // (no foveation: Meta has it as experimental with WebGPU)
    stop() {
      flag(false);
      // (a session that three.js never got leaves them: they are no use to the next)
      probed = null;
      xr._webgpuBinding = null;
      on = false;
      into.off();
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
