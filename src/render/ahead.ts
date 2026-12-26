import type * as THREE from "three/webgpu";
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
  material: THREE.Material;
}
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
/** ms after which it is drawn with whatever there is; the rest is then built the slow way. */
const PATIENCE = 60_000;
/** Lets the page do whatever else is waiting, up to its next frame: three.js draws a pass only once in each. (A hidden page has none.) */
const breath = () =>
  new Promise((ok) => {
    requestAnimationFrame(() => setTimeout(ok));
    setTimeout(ok, 200);
  });
/** What is made of it is left out of the picture until its shader is built, whenever that is: for what turns up later than any frame drawn ahead. */
export function comesLater<M extends THREE.Material>(m: M): M {
  m.userData.comesLater = true;
  return m;
}

export class Ahead {
  /** Shaders are being built: draw nothing yet. */
  busy = false;
  /** How many of those that come later are being built. */
  coming = 0;
  private done = false;
  private asked: Promise<unknown>[] | null = null;
  private lighting = false;
  constructor(renderer: THREE.WebGPURenderer) {
    const backend = renderer.backend as unknown as {
      device?: GPUDevice;
      createRenderPipeline: Pipelines;
      createComputePipeline: Kernels;
      compute: Run;
      get(pipeline: object): { pipeline?: unknown };
    };
    // Safari's engine builds one at a time however it is asked, but each worker has a queue of its own.
    if (backend.device && navigator.vendor.startsWith("Apple"))
      new Helpers(backend.device);
    const own = backend.createRenderPipeline.bind(backend);
    backend.createRenderPipeline = (o, promises) => {
      const { name, userData } = o.material;
      // (Light worked out from a picture is drawn once and kept, so it can't be left out.)
      if (promises || (name.startsWith("PMREM") && !this.lighting))
        return own(o, promises);
      if (this.asked || !userData.comesLater) return own(o, this.asked);
      const its: Promise<unknown>[] = [];
      own(o, its);
      this.coming++;
      void Promise.allSettled(its).then(() => this.coming--);
    };
    if (!backend.device) return;
    // Kernels too: those asked for are left out until they are built.
    const kernel = backend.createComputePipeline.bind(backend);
    backend.createComputePipeline = (p, bindings, promises) =>
      kernel(p, bindings, promises ?? this.asked);
    const run = backend.compute.bind(backend);
    backend.compute = (group, node, bindings, p, size) => {
      if (backend.get(p).pipeline) run(group, node, bindings, p, size);
    };
  }
  /**
   * draws: draw the frame, or a part of it each, with a breath for the page between them; they may be called again. Their
   * shaders are there when this is over.
   */
  async build(...draws: (() => void)[]) {
    const asked: Promise<unknown>[] = [];
    this.busy = true;
    try {
      for (const [i, draw] of draws.entries()) {
        if (i) await breath();
        this.asked = asked;
        try {
          draw();
        } finally {
          this.asked = null;
        }
      }
      let late = 0;
      await Promise.race([
        Promise.all(asked),
        new Promise((ok) => (late = window.setTimeout(ok, PATIENCE))),
      ]);
      clearTimeout(late);
    } finally {
      this.busy = false;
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
        .catch((e) => console.error("shaders not built ahead", e))
        .then(() => (this.done = true));
    }
    return false;
  }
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
