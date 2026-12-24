import * as THREE from "three/webgpu";
import { audio } from "../audio/engine";
import type { VrBackend } from "./vrBackend";
import { vrStep } from "./vrLog";

/** Where a frame's time goes in the headset, told with the rest (vrLog.ts): there are no tools to look with in there. */
export class VrSpeed {
  private n = 0;
  private game = 0;
  private draw = 0;
  private gpu = 0;
  private gpuN = 0;
  private since = 0;
  private told = 0;
  // An average hides a hitch: the longest wait for a picture, and how many waits were long, are told too.
  private last = 0;
  private worst = 0;
  private late = 0;
  /** A moment that is watched closely (a staging), if one is under way. */
  private close: {
    what: string;
    until: number;
    worst: number;
    late: number;
    shaders: number;
  } | null = null;
  // Each long wait for a picture is also told by itself, with what was new in it: from the first frame, loading and all.
  private done = 0;
  private has = { shaders: 0, textures: 0, shapes: 0 };
  private event = { what: "", at: 0 };
  private stalls = 0;
  private unsaid = 0;
  private saidAt = 0;
  constructor(
    private readonly renderer: THREE.WebGPURenderer,
    private readonly draws: VrBackend,
  ) {}
  reset() {
    this.n = this.game = this.draw = this.gpu = this.gpuN = this.told = 0;
    this.last = this.worst = this.late = 0;
    this.close = null;
    this.since = performance.now() + 5000;
    this.done = this.stalls = this.unsaid = this.saidAt = 0;
  }
  /** Something happened that a stall may come of. */
  mark(what: string) {
    this.event = { what, at: performance.now() };
  }
  /** Since the frame before this one was done: how long, whose time it was, and what there is more of. */
  private stall(start: number, t: number, end: number) {
    const { memory, render } = this.renderer.info;
    const now = {
      shaders: memory.programs,
      textures: memory.textures,
      shapes: memory.geometries,
    };
    const was = this.has;
    this.has = now;
    const gap = this.done ? end - this.done : 0;
    this.done = end;
    // (seconds more than that is a headset taken off)
    if (gap < 100 || gap > 20_000) return;
    // (a few are enough to tell by, and they must not crowd out the rest)
    if (this.stalls >= 40 || end - this.saidAt < 1500) {
      this.unsaid++;
      return;
    }
    this.stalls++;
    this.saidAt = end;
    const more = (k: keyof typeof now) =>
      `${k} ${now[k] < was[k] ? "" : "+"}${now[k] - was[k]}`;
    const ago = (end - this.event.at) / 1000;
    vrStep(
      "stall",
      `${gap.toFixed(0)} ms (game ${(t - start).toFixed(0)}, drawing ${(end - t).toFixed(0)}), ${more("shaders")}, ${more("textures")}, ${more("shapes")}, ${(render as unknown as { drawCalls: number }).drawCalls} draws${this.event.what && ago < 5 ? `, ${this.event.what} ${ago.toFixed(1)} s ago` : ""}${this.unsaid ? `, ${this.unsaid} more untold` : ""}`,
    );
    this.unsaid = 0;
  }
  /** Watch the next three seconds, and tell of them by themselves. */
  watch(what: string) {
    this.close = {
      what,
      until: performance.now() + 3000,
      worst: 0,
      late: 0,
      shaders: this.renderer.info.memory.programs,
    };
  }
  /** t: when this frame's drawing began. A gap of seconds is a headset taken off, not a slow frame. */
  private waited(t: number) {
    const gap = this.last ? t - this.last : 0;
    this.last = t;
    if (gap > 5000) return;
    const over = +(gap > 50);
    this.worst = Math.max(this.worst, gap);
    this.late += over;
    const c = this.close;
    if (!c) return;
    c.worst = Math.max(c.worst, gap);
    c.late += over;
    if (t < c.until) return;
    this.close = null;
    vrStep(
      c.what,
      `worst wait ${c.worst.toFixed(0)} ms, ${c.late} over 50 ms, shaders ${this.renderer.info.memory.programs - c.shaders >= 0 ? "+" : ""}${this.renderer.info.memory.programs - c.shaders}, sound ${audio.health}`,
    );
  }
  /** What is asked of the graphics chip: how much of a picture, and how coarse toward its edges. */
  private picture() {
    const { xr } = this.renderer;
    const layer = xr.getBaseLayer() as {
      textureWidth?: number;
      textureHeight?: number;
      fixedFoveation?: number;
    } | null;
    // (the scene goes into three's own buffer first: it is coarser at the edges only where the browser can do that)
    const own =
      "XRWebGLBinding" in window &&
      "foveateBoundTexture" in XRWebGLBinding.prototype;
    return `scale ${xr.getFramebufferScaleFactor()} (${layer?.textureWidth}x${layer?.textureHeight}), foveation ${layer?.fixedFoveation ?? "none"}${own || this.draws.gpu ? "" : " on the headset's buffer only"}`;
  }
  private line() {
    const s = (performance.now() - this.since) / 1000;
    const { render, memory } = this.renderer.info;
    const i = render as unknown as { drawCalls: number; triangles: number };
    const n = Math.max(1, this.n);
    // (what tells most comes first: the headset shows only the start of it)
    return `${(this.n / s).toFixed(0)} a second, ${this.draws.name}, game ${(this.game / n).toFixed(1)} ms, drawing ${(this.draw / n).toFixed(1)} ms, ${i.drawCalls} draws, multiview ${this.renderer.xr.useMultiview() ? "on" : "off"}, ${this.picture()}, gpu ${this.gpuN ? (this.gpu / this.gpuN).toFixed(1) : "?"} ms, worst wait ${this.worst.toFixed(0)} ms, ${this.late} over 50 ms, sound ${audio.health}, ${(i.triangles / 1e6).toFixed(2)}M triangles, ${memory.textures} textures`;
  }
  /** Draw a frame, and time it. start: when the game began on it. */
  frame(start: number, render: () => void) {
    const t = performance.now();
    this.draws.timed(render, (ms) => {
      if (t > this.since) {
        this.gpu += ms;
        this.gpuN++;
      }
    });
    const end = performance.now();
    this.stall(start, t, end);
    if (t < this.since) {
      this.last = t;
      return;
    }
    this.waited(t);
    this.n++;
    this.game += t - start;
    this.draw += end - t;
    if (end - this.since < (this.told ? 15_000 : 5000) || this.told >= 60)
      return;
    this.told++;
    vrStep("speed", this.line());
    this.n = this.game = this.draw = this.gpu = this.gpuN = 0;
    this.worst = this.late = 0;
    this.since = end;
  }
}
