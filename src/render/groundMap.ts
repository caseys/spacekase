import { BODIES } from "../sim/bodies";
import { cross, dot, norm, type Vec3 } from "../sim/vec";
import {
  CHART,
  HATCH,
  layOver,
  OVER,
  type Chart,
  type ChartAsk,
  type Cut,
  type LayAsk,
  type Part,
} from "../terrain/groundChart";
import type { MapOverlay } from "./mapOverlay";

/** East and north where one is, seen from above. */
export function compass(c: Vec3): { e: Vec3; n: Vec3 } {
  const flat = Math.hypot(c[0], c[2]);
  const e: Vec3 = flat > 1e-6 ? [c[2] / flat, 0, -c[0] / flat] : [1, 0, 0];
  return { e, n: cross(c, e) };
}

const canvas = (w: number, h = w) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
};
/** It is worked out for this much more than is shown, so that it can slide, and anew once it has slid so much of what is shown. */
const WIDER = 1.25;
const SLIDE = 0.15;
/** ms between two charts, at least: under time warp the ground runs past far faster. And between two versions of what is laid over one. */
const REST = 1000;
interface Piece {
  ask: ChartAsk;
  land: HTMLCanvasElement;
  hatch: HTMLCanvasElement;
  part: Part;
}
/** What is worked out elsewhere (the predictor's worker): a chart, and a mod's picture laid over it (null: it can't there). */
export interface GroundWork {
  chart(a: ChartAsk): Promise<Chart>;
  lay(a: LayAsk): Promise<Uint8ClampedArray<ArrayBuffer> | null>;
}
const drawn = (px: Uint8ClampedArray<ArrayBuffer>, w: number) => {
  const c = canvas(w);
  c.getContext("2d")!.putImageData(new ImageData(px, w), 0, 0);
  return c;
};
/** Is there a canvas in a worker? (Not in an older Safari.) */
let away = typeof OffscreenCanvas !== "undefined";

/** The ground below, seen from straight above: one for each place that shows it (ui/groundPanel.ts, the cockpit's SCAN page). */
export class GroundMap {
  private piece: Piece | null = null;
  private asked: ChartAsk | null = null;
  private last = -Infinity;
  /** What was last laid over it, of which chart and version: it stays until the next is ready. */
  private over: {
    pic: HTMLCanvasElement;
    ask: ChartAsk;
    of: MapOverlay;
    version: number;
  } | null = null;
  private laying = false;
  private laid = -Infinity;
  private failed = false;
  /** One more each time there is something new to paint. */
  version = 0;
  constructor(private readonly work: GroundWork) {}

  /** Have the ground round `here` ready, half m to each side. True: there is some of that world to show. */
  look(body: number, here: Vec3, half: number): boolean {
    const now = this.piece?.ask.body === body ? this.piece.ask : null;
    const R = BODIES[body].radius;
    const wide = half * WIDER;
    if (
      !this.asked &&
      performance.now() - this.last > REST &&
      (now?.half !== wide ||
        Math.hypot(...here.map((x, i) => x - now.c[i])) * R > half * SLIDE)
    ) {
      const ask = { body, c: here, ...compass(here), half: wide };
      this.asked = ask;
      this.last = performance.now();
      this.work.chart(ask).then(
        ({ land, hatch, part }) => {
          this.piece = {
            ask,
            part,
            land: drawn(land, CHART),
            hatch: drawn(hatch, HATCH),
          };
          this.asked = null;
          this.version++;
        },
        () => (this.asked = null), // asked again when it is looked at next
      );
    }
    return !!now;
  }

  /** Paint it with `here` in the middle (x, y) of a square 2 r wide, half m to each side. over: laid over it; else what is too steep is hatched. */
  paint(
    g: CanvasRenderingContext2D,
    here: Vec3,
    half: number,
    [x, y, r]: [number, number, number],
    over: MapOverlay | null,
  ) {
    const p = this.piece;
    if (!p) return;
    const { e, n } = compass(here);
    const k = (r / half) * BODIES[p.ask.body].radius;
    const at = (a: ChartAsk) => {
      const w = (a.half / half) * r;
      return [
        x + dot(a.c, e) * k - w,
        y - dot(a.c, n) * k - w,
        2 * w,
        2 * w,
      ] as const;
    };
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    g.drawImage(p.land, ...at(p.ask));
    if (over) this.lay(over);
    const o = this.over;
    if (over && o?.ask.body === p.ask.body && dot(o.ask.c, here) > 0)
      g.drawImage(o.pic, ...at(o.ask));
    else g.drawImage(p.hatch, ...at(p.ask));
  }

  /** Have the part of a picture of the whole world (mapOverlay.ts) that lies over this piece ready. Costs nothing if it is. */
  lay(of: MapOverlay) {
    const p = this.piece;
    if (!p || this.laying) return;
    const o = this.over;
    const same = o?.ask === p.ask && o.of === of;
    if (same && o.version === of.version) return;
    // While it is being scanned there is a new version every frame.
    if ((same || this.failed) && performance.now() - this.laid < REST) return;
    this.laying = true;
    this.laid = performance.now();
    const version = of.version;
    cutOut(of.image, p.part)
      .then((cuts) => {
        const ask = { of: p.ask, part: p.part, cuts };
        return away ? this.work.lay(ask) : layHere(ask);
      })
      .then((px) => {
        this.failed = false;
        if (!px) return void (away = false); // asked again when it is looked at next
        this.over = { pic: drawn(px, OVER), ask: p.ask, of, version };
        this.version++;
      })
      .catch(() => (this.failed = true))
      .finally(() => (this.laying = false));
  }
}

/** That part of the picture, in up to three pieces: it may lie across where the picture's ends meet. */
function cutOut(image: HTMLCanvasElement, part: Part): Promise<Cut[]> {
  const { width: W, height: H } = image;
  const left = (part.mid + part.u0 + 1) % 1;
  const kx = OVER / ((part.u1 - part.u0) * W);
  const ky = OVER / ((part.v1 - part.v0) * H);
  // (a point more on each side, for the smoothing)
  const x0 = Math.floor(left * W) - 1;
  const x1 = Math.ceil((left + part.u1 - part.u0) * W) + 1;
  const y0 = Math.max(0, Math.floor(part.v0 * H) - 1);
  const y1 = Math.min(H, Math.ceil(part.v1 * H) + 1);
  const cuts: Promise<Cut>[] = [];
  for (const turn of [-W, 0, W]) {
    const a = Math.max(x0, turn);
    const w = Math.min(x1, turn + W) - a;
    if (w <= 0) continue;
    cuts.push(
      createImageBitmap(image, a - turn, y0, w, y1 - y0).then((pic) => ({
        pic,
        x: (a - left * W) * kx,
        y: (y0 - part.v0 * H) * ky,
        w: w * kx,
        h: (y1 - y0) * ky,
      })),
    );
  }
  return Promise.all(cuts);
}
/** On the page, where a worker has no canvas. */
function layHere(ask: LayAsk) {
  const g = canvas(OVER).getContext("2d", { willReadFrequently: true })!;
  const run = layOver(g, ask);
  for (;;) {
    const r = run.next();
    if (r.done) return r.value;
  }
}

/** The place at (x, y), m east and north of `here`; null: past the edge of the world. */
export function placeAt(
  body: number,
  here: Vec3,
  x: number,
  y: number,
): Vec3 | null {
  const R = BODIES[body].radius;
  const q = 1 - (x * x + y * y) / (R * R);
  if (q <= 0) return null;
  const { e, n } = compass(here);
  const z = Math.sqrt(q);
  return norm(
    [0, 1, 2].map((a) => (e[a] * x) / R + (n[a] * y) / R + here[a] * z) as Vec3,
  );
}
/** m to each side: wider the higher it flies, in steps, so that it isn't worked out again all the time. zoom: steps wider (or closer, below 0). */
export const spanAt = (radius: number, m: number, zoom: number) =>
  Math.min(radius * 1.04, Math.max(250, 2 ** Math.round(Math.log2(m) + zoom)));
