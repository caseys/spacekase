import * as THREE from "three/webgpu";
import { frames } from "../app/frames";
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
  private readonly waits = frames.tally();
  /** A moment that is watched closely (a staging), if one is under way, and its waits. */
  private close: { what: string; until: number; shaders: number } | null = null;
  private readonly closely = frames.tally();
  // Each long wait for a picture is also told by itself, with what was new in it: from the first frame, loading and all.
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
    this.waits.clear();
    this.close = this.before = null;
    this.since = performance.now() + 5000;
    this.stalls = this.unsaid = this.saidAt = 0;
  }
  /** Where they are, for the line: which camera, what world, how high. */
  where: () => string = () => "";
  /** What is drawn now is no play (the graphics check): it is in no line and no stall. */
  rest() {
    this.n = this.game = this.draw = this.gpu = this.gpuN = 0;
    this.waits.clear();
    this.before = null;
    this.since = performance.now();
  }
  /** Something happened that a stall may come of. */
  mark(what: string) {
    this.event = { what, at: performance.now() };
  }
  /** Whether the game was at rest, for a line of the log. */
  private get rest5() {
    return frames.settled(5) ? "settled" : `not settled: ${frames.why}`;
  }
  /** The picture before this one: whose time it took, and what there was more of. A long wait for this one is told with it. */
  private before: { said: string; draws: number; rest: string } | null = null;
  private stall(start: number, t: number, end: number) {
    const { memory, render } = this.renderer.info;
    const now = {
      shaders: memory.programs,
      textures: memory.textures,
      shapes: memory.geometries,
    };
    const was = this.has;
    this.has = now;
    const more = (k: keyof typeof now) =>
      `${k} ${now[k] < was[k] ? "" : "+"}${now[k] - was[k]}`;
    const last = this.before;
    this.before = {
      said: `(game ${(t - start).toFixed(0)}, drawing ${(end - t).toFixed(0)}), ${more("shaders")}, ${more("textures")}, ${more("shapes")}`,
      draws: (render as unknown as { drawCalls: number }).drawCalls,
      rest: this.rest5,
    };
    const { gap } = frames;
    if (gap < 100 || !last) return;
    // (a few are enough to tell by, and they must not crowd out the rest)
    if (this.stalls >= 40 || end - this.saidAt < 1500) {
      this.unsaid++;
      return;
    }
    this.stalls++;
    this.saidAt = end;
    const ago = (end - this.event.at) / 1000;
    vrStep(
      "stall",
      `${gap.toFixed(0)} ms ${last.said}, ${last.draws} draws, ${last.rest}${this.event.what && ago < 5 ? `, ${this.event.what} ${ago.toFixed(1)} s ago` : ""}${this.unsaid ? `, ${this.unsaid} more untold` : ""}`,
    );
    this.unsaid = 0;
  }
  /** Watch the next three seconds, and tell of them by themselves. */
  watch(what: string) {
    this.close = {
      what,
      until: performance.now() + 3000,
      shaders: this.renderer.info.memory.programs,
    };
    this.closely.clear();
  }
  /** t: when this frame's drawing began. */
  private watched(t: number) {
    const c = this.close;
    if (!c || t < c.until) return;
    this.close = null;
    const more = this.renderer.info.memory.programs - c.shaders;
    vrStep(
      c.what,
      `worst wait ${this.closely.worst.toFixed(0)} ms, ${this.closely.long} over 50 ms, shaders ${more >= 0 ? "+" : ""}${more}, sound ${audio.health}`,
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
    const i = render as unknown as {
      drawCalls: number;
      triangles: number;
      frameCalls: number;
    };
    const n = Math.max(1, this.n);
    // (what tells most comes first: the headset shows only the start of it)
    return `${(this.n / s).toFixed(0)} a second, ${this.draws.name}, game ${(this.game / n).toFixed(1)} ms, drawing ${(this.draw / n).toFixed(1)} ms, ${i.drawCalls} draws, ${i.frameCalls} passes, ${this.where()}, multiview ${this.renderer.xr.useMultiview() ? "on" : "off"}, ${this.picture()}, gpu ${this.gpuN ? (this.gpu / this.gpuN).toFixed(1) : "?"} ms, worst wait ${this.waits.worst.toFixed(0)} ms, ${this.waits.long} over 50 ms, ${this.rest5}, sound ${audio.health}, ${(i.triangles / 1e6).toFixed(2)}M triangles, ${memory.textures} textures`;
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
    if (t < this.since) return this.waits.clear();
    this.watched(t);
    this.n++;
    this.game += t - start;
    this.draw += end - t;
    if (end - this.since < (this.told ? 15_000 : 5000) || this.told >= 60)
      return;
    this.told++;
    vrStep("speed", this.line());
    this.n = this.game = this.draw = this.gpu = this.gpuN = 0;
    this.waits.clear();
    this.since = end;
  }
}
