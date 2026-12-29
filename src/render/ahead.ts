import type * as THREE from "three/webgpu";
import { awake } from "../waiting";
import type { Job, Picture } from "./aheadWorker";

/**
 * Has shaders built side by side, before the frame that needs them. Drawing builds them one at a time and holds the page
 * till the last: with nothing cached (a first visit, and after most updates) that was half a minute in Chrome, a whole one
 * in Safari's engine.
 *
 * The frame is drawn twice: once only to ask for its shaders, in which three.js leaves out what isn't ready, and once in
 * earnest when they are there. In between nothing else may draw (`busy`).
 */

interface Drawn {
  object: THREE.Object3D;
  material: THREE.Material;
  pipeline: object;
}
/**
 * Something that was made to draw with. text: three.js wrote a shader's text, which the page itself waits for. shader, kernel:
 * the graphics chip built one.
 */
interface Built {
  kind: "text" | "shader" | "kernel";
  what: string;
  /** asked: ahead of the picture. held: in it, and it waited. later: left out of the picture until it was there. */
  how: "asked" | "held" | "later";
  /** ms since the page began. */
  at: number;
  /** What it was for, and three.js's own of it (with the texts), while they are there. */
  object?: WeakRef<THREE.Object3D>;
  pipeline?: WeakRef<object>;
}
/** So many of the latest are known. */
const KNOWN = 4000;
export const nameOf = (o: THREE.Object3D, m: THREE.Material) =>
  [o.type, o.name, m.type, m.name].filter(Boolean).join(" ");
type Pipelines = (o: Drawn, promises: Promise<unknown>[] | null) => void;
type Kernels = (
  pipeline: object,
  bindings: unknown,
  promises?: Promise<unknown>[] | null,
) => void;
type Run = (
  group: unknown,
  node: unknown,
  bindings: unknown,
  pipeline: object,
  size: unknown,
) => void;
/**
 * Nobody goes in while shaders are being built, on the flat screen or in a headset, however long it takes. Only after so many
 * ms (of time the page was awake) in which none came has it hung: then loading fails, and the game says so.
 */
export const STUCK = 20_000;
/** Lets the page do whatever else is waiting, up to its next frame: three.js draws a pass only once in each. (A hidden page has none.) */
export const breath = () =>
  new Promise((ok) => {
    requestAnimationFrame(() => setTimeout(ok));
    setTimeout(ok, 200);
  });
/** What is made of it is left out of the picture until its shader is built, whenever that is: for what turns up later than any frame drawn ahead. */
export function comesLater<M extends THREE.Material>(m: M): M {
  m.userData.comesLater = true;
  return m;
}

let computed = false;
/** The same for what is computed: what runs in here is left out until its shaders are built. */
export function computesLater(run: () => void) {
  computed = true;
  try {
    run();
  } finally {
    computed = false;
  }
}

let must = false;
/** What is drawn in here is drawn once and kept, so nothing is left out of it. */
export function allOfIt(draw: () => void) {
  must = true;
  try {
    draw();
  } finally {
    must = false;
  }
}

/** How three.js's WebGL backend takes in a shader that is built. */
interface Compiles {
  _completeCompile(o: unknown, pipeline: object): void;
  get(pipeline: object): { programGPU?: WebGLProgram };
}
/**
 * WebGL: the shaders being built now, since when (ms), and how many have been so far. again: found among those kept
 * (keepShaders); held: built while the page waited, as something was drawn with it. For the headset's log (shaderCost.ts): ms
 * from asking for each to seeing it ready, together and at most, and ms the page was held by asking whether it is; whether
 * they are built side by side; and who is told of the texts of a new one.
 */
export const programs = {
  building: new Map<WebGLProgram, number>(),
  built: 0,
  again: 0,
  held: 0,
  took: 0,
  longest: 0,
  asking: 0,
  parallel: false,
  asked: null as ((vertex: string, fragment: string) => void) | null,
};
/** ms of a frame for taking in what is built; the rest waits for the next. */
const TAKEN_IN = 12;
/** The same in a headset, where three's own turn follows in that frame, and a frame is 11 to 14 ms. */
const TAKEN_IN_VR = 3;
/**
 * WebGL: a shader that is built is only taken in once none is being built any more. three.js does it with each as it comes,
 * asking after its parts, and every such question holds the page till the graphics chip is done with those before it: the
 * page stood still for seconds, and all of it took twice as long. And one that is thrown away meanwhile it asked after for
 * ever: whoever waited for the shaders did so till their patience ended.
 */
function queued(
  backend: { gl: WebGL2RenderingContext } & Compiles,
  presenting: () => boolean,
) {
  const { gl } = backend;
  const built = gl.getExtension(
    "KHR_parallel_shader_compile",
  )?.COMPLETION_STATUS_KHR;
  if (!built) return;
  const { building } = programs;
  programs.parallel = true;
  const done = (p: WebGLProgram) => {
    const since = building.get(p);
    if (since === undefined) return;
    building.delete(p);
    programs.built++;
    const ms = performance.now() - since;
    programs.took += ms;
    programs.longest = Math.max(programs.longest, ms);
  };
  const link = gl.linkProgram.bind(gl);
  gl.linkProgram = (p) => {
    building.set(p, performance.now());
    link(p);
  };
  const own = gl.getProgramParameter.bind(gl);
  const ask = (p: WebGLProgram, what: number) => {
    const from = performance.now();
    const is = own(p, what) as unknown;
    programs.asking += performance.now() - from;
    return is;
  };
  const gone = new WeakSet<WebGLProgram>();
  const drop = gl.deleteProgram.bind(gl);
  gl.deleteProgram = (p) => {
    if (p) {
      building.delete(p);
      gone.add(p);
    }
    drop(p);
  };
  const takeIn = backend._completeCompile.bind(backend);
  backend._completeCompile = (o, pipeline) => {
    if (backend.get(pipeline).programGPU) takeIn(o, pipeline);
  };
  let since = 0;
  gl.getProgramParameter = (p, what) => {
    if (gone.has(p)) return true;
    if (what !== built) {
      const is = ask(p, what); // (it is waited for, or was)
      done(p);
      return is;
    }
    if (building.has(p) && ask(p, what)) done(p);
    if (building.size) return false;
    const now = performance.now();
    if (!since) {
      since = now;
      setTimeout(() => (since = 0));
    }
    return now - since < (presenting() ? TAKEN_IN_VR : TAKEN_IN);
  };
}

/** What is drawn only to ask for its shaders doesn't go to the page, where the last picture stays up meanwhile. */
// (0x10: to be drawn into)
function aside(device: GPUDevice, page: GPUCanvasContext, draw: () => void) {
  const { width, height } = page.canvas;
  const { format, usage = 0x10 } = page.getConfiguration()!;
  let other: GPUTexture | undefined;
  page.getCurrentTexture = () =>
    (other ??= device.createTexture({ size: [width, height], format, usage }));
  try {
    draw();
  } finally {
    delete (page as Partial<GPUCanvasContext>).getCurrentTexture;
    other?.destroy();
  }
}

/** What three.js counts the users of, and throws away with the last. */
interface Used {
  usedTimes: number;
}
/** A finished shader of three.js's: its texts, two or that of a kernel, each with users of its own, and what was built of them. */
interface Shader extends Used {
  vertexProgram?: Used & { code: string };
  fragmentProgram?: Used & { code: string };
  computeProgram?: Used & { id: number };
}
/**
 * So many that nothing uses are kept. By the counts of one load at Medium: a change of level leaves some 60 behind, and what is
 * shown at the title and in the hangar, but not at the pad, some 50; the map and the builder in a headset have some 40. Two
 * levels back, with all the scenes there are, come to about that.
 */
const IDLE = 200;
/**
 * What is built stays for the whole visit: three.js throws a shader away with the last thing that is drawn with it, and
 * builds it anew from the same text after a change of level, in a scene come back to, or for the next ship. It is counted as used
 * once more, by us: three then finds it by its texts, as it does one in use, and throws it away itself once we let go too.
 * What is wanted now (the world they are at, those on the way, the cabin: app/worldReady.ts) has things made that use it, so it
 * is never among the idle; of those the one goes first that has been wanted by nothing for the longest.
 * (Good for three.js 0.187. They go with the renderer that has them.)
 */
function keepShaders(renderer: THREE.WebGPURenderer) {
  const { _pipelines: p, backend } = renderer as unknown as {
    _pipelines: {
      caches: Map<string, Shader>;
      get(o: object): { pipeline?: Shader };
      delete(o: object): unknown;
      _getRenderPipeline(...a: unknown[]): Shader;
      _getRenderCacheKey(...a: unknown[]): string;
      getForCompute(node: object, bindings: object[], ...a: unknown[]): Shader;
      _getComputePipeline(...a: unknown[]): Shader;
      _getComputeCacheKey(node: object, text: { id: number }): string;
      _releasePipeline(x: Used): void;
      _releaseProgram(x: Used): void;
    };
    backend: {
      device?: GPUDevice;
      get(o: object): { layoutKey?: string | number };
    };
  };
  /** The one that was used last comes last. */
  const kept = new Set<Shader>();
  const idle = (x: Shader) => x.usedTimes === 1;
  const used = (x: Shader) => {
    kept.delete(x);
    kept.add(x);
  };
  const texts = (x: Shader) =>
    [x.vertexProgram, x.fragmentProgram, x.computeProgram].filter((y) => !!y);
  const count = (x: Shader, by: number) => {
    for (const y of [x, ...texts(x)]) y.usedTimes += by;
  };
  let dropped = 0;
  const letGo = (x: Shader) => {
    dropped++;
    kept.delete(x);
    count(x, -1);
    if (!x.usedTimes) p._releasePipeline(x);
    for (const y of texts(x)) if (!y.usedTimes) p._releaseProgram(y);
  };
  const keep = (x: Shader) => {
    if (kept.has(x)) return x;
    count(x, 1);
    kept.add(x);
    if (x.vertexProgram && x.fragmentProgram)
      programs.asked?.(x.vertexProgram.code, x.fragmentProgram.code);
    // (Once three is done: x itself has no user yet, and the one it replaces three lets go of itself, right after this.)
    queueMicrotask(() => {
      const spare = [...kept].filter((y) => y !== x && idle(y));
      for (const y of spare.slice(0, Math.max(0, spare.length - IDLE)))
        letGo(y);
    });
    return x;
  };
  const make = p._getRenderPipeline.bind(p);
  p._getRenderPipeline = (...a) => keep(make(...a));
  // three asks for this whenever something new is to be drawn, just before it looks for a shader under it.
  const found = (k: string) => {
    const x = p.caches.get(k);
    if (x && kept.has(x)) {
      programs.again += +idle(x);
      used(x);
    }
    return k;
  };
  const key = p._getRenderCacheKey.bind(p);
  p._getRenderCacheKey = (...a) => found(key(...a));
  // Kernels: three looks for one under the thing that is computed, so a new one of the same would never find it. Here it is
  // under its text and the kinds of what it is given. (Not in WebGL, where one is bound to the very buffers it was made with.)
  if (backend.device) {
    let given: object[] = [];
    const compute = p.getForCompute.bind(p);
    p.getForCompute = (node, bindings, ...a) => {
      given = bindings;
      return compute(node, bindings, ...a);
    };
    const kernel = p._getComputePipeline.bind(p);
    p._getComputePipeline = (...a) => keep(kernel(...a));
    p._getComputeCacheKey = (_, text) =>
      found(
        [
          "compute",
          text.id,
          ...given.map((g) => backend.get(g).layoutKey),
        ].join(),
      );
  }
  const drop = p.delete.bind(p);
  p.delete = (o) => {
    const x = p.get(o).pipeline;
    const out = drop(o);
    if (x && kept.has(x) && idle(x)) used(x);
    return out;
  };
  const lost = () => [...kept].forEach(letGo);
  renderer.domElement.addEventListener("webglcontextlost", lost);
  void backend.device?.lost.then(lost);
  return () => ({
    all: kept.size,
    idle: [...kept].filter(idle).length,
    dropped,
  });
}

export class Ahead {
  /** Shaders are being built: draw nothing yet. */
  busy = false;
  /** How many of those that come later are being built. */
  coming = 0;
  /** Why not all of them can be there: the first that couldn't be built, or that none came any more. */
  failed: string | null = null;
  /** All that was built with this renderer, in turn: what is held or later once they play was missed while loading. */
  readonly log: Built[] = [];
  /** The shaders there are, how many of them nothing uses, and how many were thrown away so far. */
  readonly kept: () => { all: number; idle: number; dropped: number };
  /** Another way than build() has some asked for just now (vrWarm.ts). */
  asking = () => false;
  /** Told of what was left out of a picture though nothing had it built ahead, and for how long, ms. */
  leftOut: (what: string, ms: number) => void = () => {};
  private missing: { what: string; from: number }[] = [];
  /** Of what build() is at, so much is there, 0 to 1. */
  share = 0;
  private done = false;
  private asked: Promise<unknown>[] | null = null;
  private lighting = false;
  private readonly aside: (draw: () => void) => void = (draw) => draw();
  constructor(renderer: THREE.WebGPURenderer) {
    const backend = renderer.backend as unknown as {
      device?: GPUDevice;
      context: GPUCanvasContext;
      gl?: WebGL2RenderingContext;
      createRenderPipeline: Pipelines;
      createComputePipeline: Kernels;
      compute: Run;
      get(pipeline: object): {
        pipeline?: unknown;
        error?: boolean;
        programGPU?: WebGLProgram;
      };
    };
    // Safari's engine builds one at a time however it is asked, but each worker has a queue of its own.
    if (backend.device && navigator.vendor.startsWith("Apple"))
      new Helpers(backend.device);
    // (three.js only writes to the console that one can't be built, and draws without it.)
    const { gl } = backend;
    const unlinked = new WeakSet<WebGLProgram>();
    if (gl) {
      const ask = gl.getProgramParameter.bind(gl);
      gl.getProgramParameter = (p, what) => {
        const is = ask(p, what) as unknown;
        if (what === gl.LINK_STATUS && is === false) unlinked.add(p);
        return is;
      };
    }
    const make = backend.createRenderPipeline.bind(backend);
    const own: Pipelines = (o, promises) => {
      const { pipeline, material, object } = o;
      const from = promises?.length ?? 0;
      make(o, promises);
      const look = () => {
        const { error, programGPU } = backend.get(pipeline);
        if (error || (programGPU && unlinked.has(programGPU)))
          this.failed ??= `a shader can't be built: ${nameOf(object, material)}`;
      };
      const its = promises?.splice(from) ?? [];
      if (!its.length) return look();
      promises!.push(...its.map((p) => p.then(look)));
    };
    const { _nodes: nodes } = renderer as unknown as {
      _nodes: { _createNodeBuilder(o: Drawn, m: THREE.Material): unknown };
    };
    const write = nodes._createNodeBuilder.bind(nodes);
    nodes._createNodeBuilder = (o, m) => {
      const how = this.asked || this.asking() ? "asked" : "held";
      const object = new WeakRef(o.object);
      this.note({ kind: "text", what: nameOf(o.object, m), how, object });
      return write(o, m);
    };
    backend.createRenderPipeline = (o, promises) => {
      const { name, userData } = o.material;
      const late =
        userData.comesLater ||
        this.slowly?.took.has(o.object) ||
        (name === "ShadowMaterial" && !must && !!this.slowly?.playing());
      const mine = this.asked && !name.startsWith("PMREM");
      const how = (promises ?? mine) ? "asked" : late ? "later" : "held";
      programs.held += +(how === "held");
      this.note({
        kind: "shader",
        what: nameOf(o.object, o.material),
        how,
        object: new WeakRef(o.object),
        pipeline: new WeakRef(o.pipeline),
      });
      // (Light worked out from a picture is drawn once and kept, so it can't be left out.)
      if (promises || (name.startsWith("PMREM") && !this.lighting))
        return own(o, promises);
      if (this.asked || !late) {
        const from = this.asked?.length ?? 0;
        own(o, this.asked);
        // (Whoever draws with it only once has to know that it isn't there yet.)
        if (!this.asked || !userData.comesLater) return;
        userData.coming = true;
        const there = () => (userData.coming = false);
        void Promise.all(this.asked.slice(from)).then(there, there);
        return;
      }
      if (this.slowly?.playing() && !this.slowly.took.has(o.object))
        this.missed(o.object, o.material);
      const its: Promise<unknown>[] = [];
      own(o, its);
      userData.coming = true;
      this.later(its, () => (userData.coming = false));
    };
    this.kept = keepShaders(renderer);
    if (backend.gl)
      queued(renderer.backend as never, () => renderer.xr.isPresenting);
    if (!backend.device) return;
    this.aside = (draw) => aside(backend.device!, backend.context, draw);
    // Kernels too: those asked for are left out until they are built.
    const kernel = backend.createComputePipeline.bind(backend);
    backend.createComputePipeline = (p, bindings, promises) => {
      const later = computed && !promises && !this.asked;
      const all = later ? [] : (promises ?? this.asked);
      const { name } = (p as { computeProgram: { name: string } })
        .computeProgram;
      const how = later ? "later" : all ? "asked" : "held";
      const pipeline = new WeakRef(p);
      this.note({ kind: "kernel", what: name, how, pipeline });
      kernel(p, bindings, all);
      if (later) this.later(all!);
    };
    const run = backend.compute.bind(backend);
    backend.compute = (group, node, bindings, p, size) => {
      if (backend.get(p).pipeline) run(group, node, bindings, p, size);
    };
  }
  private later(its: Promise<unknown>[], done = () => {}) {
    this.coming++;
    void this.all(its).then(() => {
      this.coming--;
      done();
      if (this.coming) return;
      const now = performance.now();
      for (const m of this.missing.splice(0))
        this.leftOut(m.what, now - m.from);
    });
  }
  /** It would be in the picture, and isn't. (Not what is drawn as nothing to have it built: userData.early.) */
  private missed(o: THREE.Object3D, m: THREE.Material) {
    if (!o.userData.early)
      this.missing.push({ what: nameOf(o, m), from: performance.now() });
  }
  private slowly: Slowly | null = null;
  /** From now on, while playing() says so, what is new in these scenes holds up no picture: it is left out until its shader is there. */
  neverHold(
    renderer: THREE.WebGPURenderer,
    scenes: THREE.Scene[],
    playing: () => boolean,
  ) {
    this.slowly = new Slowly(renderer, new Set(scenes), {
      playing: () => playing() && !this.asked && !this.asking(),
      coming: (n) => (this.coming += n),
      built: (its) => this.later(its),
      missed: (o, m) => this.missed(o, m),
    });
  }
  /** Once a frame: the next of the texts are written after it. */
  frame() {
    this.slowly?.frame();
  }
  private note(b: Omit<Built, "at">) {
    this.log.push({ ...b, at: performance.now() });
    if (this.log.length > KNOWN) this.log.shift();
  }
  /**
   * draws: draw the frame, or a part of it each, with a breath for the page between them; they may be called again. Their
   * shaders are there when this is over.
   */
  async build(...draws: (() => void)[]) {
    const asked: Promise<unknown>[] = [];
    this.busy = true;
    this.share = 0;
    try {
      for (const [i, draw] of draws.entries()) {
        if (i) await breath();
        this.share = i / draws.length / 2;
        this.asked = asked;
        try {
          this.aside(draw);
        } finally {
          this.asked = null;
        }
      }
      await this.all(asked, (got) => (this.share = 0.5 + got / 2));
    } finally {
      this.busy = false;
    }
  }
  /** Until they are there, or none has come for STUCK. */
  private async all(asked: Promise<unknown>[], tell?: (got: number) => void) {
    let got = 0;
    for (const p of asked)
      void p.then(
        () => {
          got++;
          tell?.(got / asked.length);
        },
        () => {},
      );
    // (WebGL's are taken in all at once at the end: programs counts them as they come.)
    const far = () => got + programs.built;
    let seen = far();
    let stuck = () => {};
    const clock = awake(STUCK, () => {
      if (far() === seen) {
        this.failed ??= `${got} of ${asked.length} shaders came, and then none for ${STUCK / 1000} s`;
        return stuck();
      }
      seen = far();
      clock.again();
    });
    try {
      await Promise.race([
        Promise.all(asked),
        new Promise<void>((ok) => (stuck = ok)),
      ]);
    } finally {
      clock.off();
    }
  }
  /** Light worked out from a picture (make): done twice, the first time for its shaders. */
  async light(make: () => THREE.RenderTarget) {
    this.lighting = true;
    try {
      await this.build(() => make().dispose());
    } finally {
      this.lighting = false;
    }
    return make().texture;
  }
  private wanted = "";
  /** The same for the frame loop: called each frame, it is true once, when they are built. what: if that has changed since, they are built anew. */
  ready(what: string, ...draws: (() => void)[]) {
    if (this.done) {
      this.done = false;
      if (this.wanted === what) return true;
    }
    if (!this.busy) {
      this.wanted = what;
      void this.build(...draws)
        .catch((e: unknown) => {
          console.error("shaders not built ahead", e);
          this.failed ??= (e as Error)?.message ?? String(e);
        })
        .then(() => (this.done = true));
    }
    return false;
  }
}

/** What three.js draws one thing with, and what it keeps of it. */
interface Direct {
  _renderObjectDirect(...a: DirectArgs): void;
  _currentSourceMaterial: THREE.Material | null;
  _currentRenderContext: object;
  _precompilationState: object | null;
  _beginPreCompile(s: object): void;
  _finishPreCompile(): void;
  _objects: { get(...a: unknown[]): RenderThing };
  _nodes: {
    nodeBuilderCache: Map<unknown, unknown>;
    getForRenderCacheKey(o: RenderThing): unknown;
    getForRenderAsync(
      o: RenderThing,
      rest: () => Promise<void>,
    ): Promise<unknown>;
    get(o: RenderThing): { nodeBuilderState?: unknown };
    updateForRender(o: RenderThing): void;
    delete(o: RenderThing): void;
  };
  _geometries: { updateForRender(o: RenderThing): void };
  _bindings: { updateForRender(o: RenderThing): void };
  _pipelines: { getForRender(o: RenderThing, its: Promise<unknown>[]): void };
}
interface RenderThing {
  drawRange: unknown;
  group: unknown;
  onDispose: () => void;
}
/** The lights of a scene, as three.js last drew it. */
interface Lights {
  getLights(): unknown[];
  setLights(all: unknown[]): unknown;
}
type DirectArgs = [
  object: THREE.Object3D,
  material: THREE.Material,
  scene: THREE.Scene,
  camera: THREE.Camera,
  lights: Lights,
  group: unknown,
  clipping: unknown,
  pass?: string | null,
];
/** ms after a frame for writing shaders' texts. A step of three.js's can't be cut, and takes as long as it does. */
const WRITES = 3;
/**
 * Has three.js write the text of a new shader in steps, some after each frame, where it does it in the middle of the picture
 * otherwise. As its compileAsync does, but for one thing, in just the way it is about to be drawn. (Good for 0.187.)
 */
class Slowly {
  /** What was left to this: its shader comes later too. */
  readonly took = new WeakSet<THREE.Object3D>();
  readonly playing: () => boolean;
  /** Drawn as ever: with which material last. */
  private readonly known = new WeakMap<THREE.Object3D, THREE.Material>();
  private readonly writing = new WeakSet<RenderThing>();
  private readonly todo: (() => Promise<void>)[] = [];
  private busy = false;
  private until = 0;
  private go: (() => void) | null = null;
  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    scenes: ReadonlySet<THREE.Scene>,
    private readonly on: {
      playing: () => boolean;
      coming(n: number): void;
      built(its: Promise<unknown>[]): void;
      missed(o: THREE.Object3D, m: THREE.Material): void;
    },
  ) {
    this.playing = on.playing;
    const r = renderer as unknown as Direct;
    const direct = r._renderObjectDirect.bind(r);
    r._renderObjectDirect = (...a) => {
      const [object, material, scene, camera, lights, group, clip, pass] = a;
      // (Shadows are drawn with a material of three's: those are written at once.)
      if (
        (!pass && this.known.get(object) === material) ||
        r._currentSourceMaterial ||
        !scenes.has(scene)
      )
        return direct(...a);
      const context = r._currentRenderContext;
      const o = r._objects.get(
        object,
        material,
        scene,
        camera,
        lights,
        context,
        clip,
        pass,
      );
      if (this.writing.has(o)) return;
      const { _nodes: n } = r;
      if (
        must ||
        n.get(o).nodeBuilderState ||
        n.nodeBuilderCache.has(n.getForRenderCacheKey(o)) ||
        !on.playing()
      ) {
        // (The back of what is drawn in two goes is another shader.)
        if (!pass) this.known.set(object, material);
        return direct(...a);
      }
      o.drawRange = (object as THREE.Mesh).geometry.drawRange;
      o.group = group;
      this.took.add(object);
      on.missed(object, material);
      this.write(r, o, object, material, context, lights);
    };
  }
  private write(
    r: Direct,
    o: RenderThing,
    object: THREE.Object3D,
    material: THREE.Material,
    renderContext: object,
    lights: Lights,
  ) {
    const { renderer } = this;
    // What is written goes by the scene's lights, a list that every picture of the scene sets: the last one, of the effects
    // alone, has none, and what was written after it stayed dark.
    const mine = [...lights.getLights()];
    let theirs: unknown[] | null = null;
    const state = {
      item: { object, material, side: material.side },
      materialSide: null,
      useFrameBufferTarget: true,
      renderTarget: renderer.getRenderTarget(),
      mrt: renderer.getMRT(),
      renderContext,
    };
    const begin = () => {
      theirs ??= lights.getLights();
      lights.setLights(mine);
      r._beginPreCompile(
        Object.assign(state, {
          outputRenderTarget: renderer.getRenderTarget(),
          activeCubeFace: renderer.getActiveCubeFace(),
          activeMipmapLevel: renderer.getActiveMipmapLevel(),
          outputMRT: renderer.getMRT(),
        }),
      );
    };
    const rest = () => {
      if (theirs) lights.setLights(theirs);
      theirs = null;
    };
    let gone = false;
    const { onDispose } = o;
    o.onDispose = () => {
      gone = true;
      onDispose();
    };
    this.writing.add(o);
    this.on.coming(1);
    this.todo.push(async () => {
      const its: Promise<unknown>[] = [];
      try {
        if (gone) return;
        begin();
        await r._nodes.getForRenderAsync(o, async () => {
          if (performance.now() < this.until) return;
          r._finishPreCompile();
          rest();
          await this.turn(r);
          begin();
        });
        if (gone) return r._nodes.delete(o);
        r._geometries.updateForRender(o);
        r._nodes.updateForRender(o);
        r._bindings.updateForRender(o);
        r._pipelines.getForRender(o, its);
      } catch (e) {
        // (Then it is drawn as ever, and three.js says what is wrong with it.)
        console.error("shader not written ahead", nameOf(object, material), e);
        this.known.set(object, material);
      } finally {
        if (r._precompilationState === state) r._finishPreCompile();
        rest();
        this.writing.delete(o);
        this.on.built(its);
        this.on.coming(-1);
      }
    });
    void this.work(r);
  }
  /** Till after the next frame, and till nothing else of three's is at such work. */
  private async turn(r: Direct) {
    do await new Promise<void>((ok) => (this.go = ok));
    while (r._precompilationState);
  }
  private async work(r: Direct) {
    if (this.busy) return;
    this.busy = true;
    while (this.todo.length) {
      if (performance.now() >= this.until || r._precompilationState)
        await this.turn(r);
      await this.todo.shift()!();
    }
    this.busy = false;
  }
  frame() {
    const { go } = this;
    if (!go) return;
    this.go = null;
    setTimeout(() => {
      this.until = performance.now() + WRITES;
      go();
    });
  }
}

/** ms from one thing that Early has built to the next, while there is time. */
const GAP = 700;
/** So many things a world may need at most, and s before they come to it by when all of them are to be there. */
const THINGS = 30;
const SPARE = 5;
/** So many at a time, when there isn't that much time. */
const AT_ONCE = 4;
/** What is to be drawn as nothing is this much smaller. (Not by 0: what is mirrored has shaders of its own, and is to stay so.) */
export const NOTHING = 1e-12;
/** Pictures it is tried in: what isn't in them by then is let go. */
const TRIES = 5;
/**
 * While a flight goes on: what is not in the picture yet, and will be, has its shaders built one thing at a time. It is drawn
 * once, as nothing, in a picture there is anyway, and left out of that until it is built (comesLater).
 */
export class Early {
  look = "";
  private gone = new WeakSet<object>();
  private next: THREE.Object3D[] = [];
  private tries = 0;
  private last = 0;
  /** s of real time until they are where it is needed; 0: they are there. */
  left = Infinity;
  /** may: what the shaders go by now (when that changes, all is asked for again), or null when it is no time for this. */
  constructor(
    private readonly ahead: Ahead,
    private readonly may: () => string | null,
  ) {}
  /** What the shaders go by, if there is time for one more now; else null. */
  turn(): string | null {
    const { ahead } = this;
    const gap = Math.min(GAP, (Math.max(0, this.left - SPARE) * 1000) / THINGS);
    if (
      ahead.busy ||
      ahead.coming >= (gap < GAP ? AT_ONCE : 1) ||
      performance.now() - this.last < gap
    )
      return null;
    const look = this.may();
    if (look !== null && look !== this.look) {
      this.look = look;
      this.gone = new WeakSet();
      this.next = [];
    }
    return look;
  }
  /** That has had its turn, and all of it. */
  had(key: object) {
    return this.gone.has(key) && !this.next.length;
  }
  /** The turn is used. */
  took() {
    this.last = performance.now();
  }
  /** pick: what is wanted soonest of what there wasn't yet, and what of it is to be drawn. draw: the picture. */
  picture(
    pick: (had: (key: object) => boolean) => EarlyThing | null,
    draw: () => void,
  ) {
    if (this.turn() === null) return draw();
    if (!this.next.length) {
      const thing = pick((key) => this.had(key));
      if (thing) {
        this.gone.add(thing.key);
        this.next = thing.make();
        this.tries = 0;
      }
    }
    this.took();
    const [o] = this.next;
    if (!o) return draw();
    const { visible, frustumCulled } = o;
    const before = o.onBeforeRender.bind(o);
    const size = o.scale.clone();
    let seen = false;
    o.onBeforeRender = (...a) => {
      seen = true;
      before(...a);
    };
    o.visible = true;
    o.frustumCulled = false;
    o.userData.early = true;
    if (!visible) o.scale.multiplyScalar(NOTHING);
    try {
      draw();
    } finally {
      o.userData.early = false;
      Object.assign(o, { visible, frustumCulled, onBeforeRender: before });
      o.scale.copy(size);
    }
    if (!seen && ++this.tries < TRIES) return;
    this.next.shift();
    this.tries = 0;
  }
}
/** key: the same each time. make: what is to be drawn of it, if anything (it may see to it itself). */
export interface EarlyThing {
  key: object;
  make(): THREE.Object3D[];
}

const plain = (x: unknown): unknown => JSON.parse(JSON.stringify(x));

/** Workers that build a shader first: the page then finds it in the system's own cache. */
class Helpers {
  private readonly code = new WeakMap<GPUShaderModule, string>();
  private readonly groups = new WeakMap<GPUBindGroupLayout, unknown>();
  private readonly layouts = new WeakMap<GPUPipelineLayout, unknown[]>();
  private idle: Worker[] = [];
  private all: Worker[] = [];
  private waiting: { job: Job; done: () => void }[] = [];
  private rest = 0;
  constructor(private readonly device: GPUDevice) {
    // What a pipeline is made of can't be read back from it, so it is noted as it is made.
    const module = device.createShaderModule.bind(device);
    device.createShaderModule = (d) => {
      const m = module(d);
      this.code.set(m, d.code);
      return m;
    };
    const group = device.createBindGroupLayout.bind(device);
    device.createBindGroupLayout = (d) => {
      const g = group(d);
      this.groups.set(g, plain([...d.entries]));
      return g;
    };
    const layout = device.createPipelineLayout.bind(device);
    device.createPipelineLayout = (d) => {
      const l = layout(d);
      this.layouts.set(
        l,
        [...d.bindGroupLayouts].map((g) => g && this.groups.get(g)),
      );
      return l;
    };
    // (three.js empties its descriptions at once, and uses them again)
    const pipeline = device.createRenderPipelineAsync.bind(device);
    device.createRenderPipelineAsync = (d) => {
      const job = this.job(d);
      if (!job) return pipeline(d);
      const kept = { ...d, multisample: { ...d.multisample } };
      return this.send(job).then(() => pipeline(kept));
    };
    const kernel = device.createComputePipelineAsync.bind(device);
    device.createComputePipelineAsync = (d) => {
      const code = this.code.get(d.compute.module);
      const groups =
        typeof d.layout === "string" ? undefined : this.layouts.get(d.layout);
      if (!code || !groups?.every(Boolean)) return kernel(d);
      const kept = { ...d };
      return this.send({ kernel: code, groups }).then(() => kernel(kept));
    };
  }
  private send(job: Job) {
    return new Promise<void>((done) => {
      this.waiting.push({ job, done });
      // (Not at once: the longest go first, or the rest wait for one of them at the end.)
      if (this.waiting.length === 1) setTimeout(() => this.deal());
    });
  }
  private job(d: GPURenderPipelineDescriptor): Job | null {
    const vertex = this.code.get(d.vertex.module);
    const fragment = d.fragment && this.code.get(d.fragment.module);
    const groups =
      typeof d.layout === "string" ? undefined : this.layouts.get(d.layout);
    if (!vertex || !groups?.every(Boolean) || (d.fragment && !fragment))
      return null;
    const rest = plain({
      ...d,
      layout: null,
      vertex: { ...d.vertex, module: null },
      fragment: d.fragment && { ...d.fragment, module: null },
    });
    return { vertex, fragment, groups, rest: rest as Picture["rest"] };
  }
  /** One more of them, up to a few: each has a connection to the graphics chip of its own. */
  private hire() {
    const cores = navigator.hardwareConcurrency || 4; // (Safari never says more than 8)
    // (A phone may take the graphics away from a page that holds many connections at once.)
    const most =
      navigator.maxTouchPoints > 1 ? 2 : cores < 8 ? Math.max(1, cores - 2) : 8;
    if (this.all.length >= most) return false;
    const limits: Record<string, number> = {};
    for (const k in this.device.limits)
      limits[k] = this.device.limits[k as keyof GPUSupportedLimits];
    const w = new Worker(new URL("./aheadWorker.ts", import.meta.url), {
      type: "module",
    });
    w.postMessage({ features: [...this.device.features], limits });
    this.all.push(w);
    this.idle.push(w);
    return true;
  }
  private deal() {
    const size = ({ job }: { job: Job }) =>
      "kernel" in job
        ? job.kernel.length
        : job.vertex.length + (job.fragment?.length ?? 0);
    clearTimeout(this.rest);
    this.waiting.sort((a, b) => size(b) - size(a));
    while (this.idle.length < this.waiting.length && this.hire());
    while (this.idle.length && this.waiting.length) {
      const w = this.idle.pop()!;
      const { job, done } = this.waiting.shift()!;
      const next = () => {
        done();
        this.idle.push(w);
        this.deal();
      };
      w.onmessage = next;
      w.onerror = next; // (the page then builds it itself)
      w.postMessage(job);
    }
    // (Each holds on to memory of the graphics chip's.)
    if (this.idle.length === this.all.length)
      this.rest = window.setTimeout(() => this.close(), 3000);
  }
  private close() {
    for (const w of this.all) w.terminate();
    this.all = [];
    this.idle = [];
  }
}
