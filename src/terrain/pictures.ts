/**
 * pictures.ts: the height pictures of worlds from mods, by the world's number. A height is asked for at once, on every
 * thread, so a picture has to be there before anything can ask: the page reads them before the game loads
 * (plugins/worlds.ts) and sends them to its workers ahead of everything else. Too big for a worker's name.
 * Nothing is imported here: whatever loads early may use it.
 */
export interface HeightPicture {
  /** Twice as wide as high. The middle is where longitude 0 crosses the equator; north is up, east to the right. */
  w: number;
  h: number;
  /** Row by row from the north: 0 is black, 65535 white. */ data: Uint16Array;
}
interface PicturesMsg {
  pictures: [number, HeightPicture][];
  /** Not needed here any more. */ drop: number[];
}
const here = new Map<number, HeightPicture>();
export const keepPicture = (world: number, p: HeightPicture) =>
  here.set(world, p);

/** How wide a world's is at most: a small one needs less. Each thread that needs it holds a copy, two bytes a point. */
export const widest = (radius: number) => (radius < 150_000 ? 1024 : 2048);
/** In bytes, of all worlds together. */
export const MOST_PICTURES = 32 * 1024 * 1024;

/** What is used of a Worker and of a message. (This file is compiled for the server too, which has neither.) */
interface To {
  postMessage(m: PicturesMsg): void;
}
interface Heard {
  data?: PicturesMsg | null;
  stopImmediatePropagation(): void;
}
// In a worker of the page: they come before what needs them, as messages of their own that the worker itself never sees.
if ("DedicatedWorkerGlobalScope" in globalThis)
  (
    globalThis as unknown as {
      addEventListener(type: "message", hear: (e: Heard) => void): void;
    }
  ).addEventListener("message", (e) => {
    if (!e.data?.pictures) return;
    e.stopImmediatePropagation();
    for (const [id, p] of e.data.pictures) here.set(id, p);
    for (const id of e.data.drop) here.delete(id);
  });

/** To a worker just made that may need any of them: before anything else is sent to it. */
export function sendPictures(to: To) {
  if (here.size) to.postMessage({ pictures: [...here], drop: [] });
}
/** To one that works on one world at a time: call it before each piece of work. Holds the last two, for a planet and its moon. */
export function pictureFor(to: To): (world: number) => void {
  let has: number[] = [];
  return (world) => {
    const p = here.get(world);
    if (!p || has.at(-1) === world) return;
    const had = has.includes(world);
    const keep = [...has.filter((x) => x !== world), world].slice(-2);
    const drop = has.filter((x) => !keep.includes(x));
    has = keep;
    if (!had) to.postMessage({ pictures: [[world, p]], drop });
  };
}

/** The four weights of a smooth curve (a uniform cubic B-spline) t of the way from one point to the next, and how they change. It never leaves the range of the points, and 8-bit steps don't show. */
const W = new Float64Array(4);
const D = new Float64Array(4);
function weigh(t: number, w: Float64Array, d: Float64Array) {
  const s = 1 - t;
  w[0] = (s * s * s) / 6;
  w[1] = (3 * t * t * t - 6 * t * t + 4) / 6;
  w[2] = (3 * s * s * s - 6 * s * s + 4) / 6;
  w[3] = (t * t * t) / 6;
  d[0] = (-s * s) / 2;
  d[1] = (3 * t * t - 4 * t) / 2;
  d[2] = (-3 * s * s + 4 * s) / 2;
  d[3] = (t * t) / 2;
}
const V = new Float64Array(4);
const E = new Float64Array(4);
let said = false;
/** The picture at a planet-fixed unit direction: 0 (black) to 1, and how much it changes from one point to the next there. */
export function pictureAt(
  world: number,
  d: readonly number[],
): { v: number; change: number } {
  const p = here.get(world);
  if (!p) {
    if (!said) console.error(`No height picture here for world ${world}`);
    said = true;
    return { v: 0, change: 0 };
  }
  const { w, h, data } = p;
  const x = (Math.atan2(-d[2], d[0]) / (2 * Math.PI) + 0.5) * w - 0.5;
  // (From the side for precision near the poles.)
  const lat = Math.atan2(d[1], Math.hypot(d[0], d[2]));
  const y = (0.5 - lat / Math.PI) * h - 0.5;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  weigh(x - x0, W, D);
  weigh(y - y0, V, E);
  let v = 0;
  let dx = 0;
  let dy = 0;
  for (let j = 0; j < 4; j++) {
    let row = y0 + j - 1;
    let col = x0 - 1;
    let way = 1;
    // Over a pole, on the other side, where east is the other way.
    if (row < 0) {
      row = -1 - row;
      col += w / 2;
      way = -1;
    } else if (row >= h) {
      row = 2 * h - 1 - row;
      col += w / 2;
      way = -1;
    }
    let a = 0;
    let b = 0;
    for (let i = 0; i < 4; i++) {
      const c = data[row * w + ((((col + i) % w) + w) % w)];
      a += W[i] * c;
      b += D[i] * c;
    }
    v += V[j] * a;
    dx += way * V[j] * b;
    dy += E[j] * a;
  }
  // Its points lie closer together toward the poles.
  const across = Math.max(0.02, Math.cos(lat));
  return { v: v / 65535, change: Math.hypot(dx / across, dy) / 65535 };
}
