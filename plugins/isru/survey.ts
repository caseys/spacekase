import type { MapOverlay, ModCtx, ShipView } from "../../src/plugins/api";
import { depositAt, pct, type Deposit } from "./deposits";

// What is known of the ground, kept with the world: what scanners in orbit have passed over (5° cells, broad strokes), what
// localizers on the ground have sharpened (a circle round each), and the spots somebody has scanned by hand (exact).

type Place = readonly [number, number, number];
type Spot = [number, number, number];
interface Known {
  seen?: string;
  sharp?: Spot[];
  spots?: Spot[];
}
const W = 72;
const H = 36;
const PX = 2048;
const PY = 1024;
const TAU = Math.PI * 2;
/** A localizer sharpens this far round it, m, and keeps to this many a world. */
const REACH = 40_000;
const MOST = 60;
/** A hand scan counts this far round it, m. */
const NEAR = 1500;
const dot = (a: Place, b: Place) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const apart = (a: Place, b: Place, R: number) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) * R;
const short = (p: Place): Spot =>
  p.map((v) => Math.round(v * 1e6) / 1e6) as Spot;
const dirOf = (u: number, v: number): Spot => {
  const a = u * TAU;
  const p = v * Math.PI;
  const s = Math.sin(p);
  return [s * Math.cos(a), Math.cos(p), -s * Math.sin(a)];
};
const cellOf = (p: Place) =>
  Math.min(
    H - 1,
    Math.floor((Math.acos(Math.max(-1, Math.min(1, p[1]))) / Math.PI) * H),
  ) *
    W +
  Math.min(
    W - 1,
    Math.floor(((((Math.atan2(-p[2], p[0]) / TAU) % 1) + 1) % 1) * W),
  );
const CELLS = Array.from({ length: W * H }, (_, i) =>
  dirOf(((i % W) + 0.5) / W, (Math.floor(i / W) + 0.5) / H),
);

/** Poor ground is blue and faint, good ground orange, the best white-hot. */
function color(rich: number): [number, number, number, number] {
  const stops: [number, number, number, number, number][] = [
    [0, 30, 50, 110, 90],
    [0.2, 70, 60, 150, 110],
    [0.35, 190, 70, 110, 140],
    [0.5, 240, 140, 50, 165],
    [0.75, 255, 225, 110, 190],
    [1, 255, 255, 240, 210],
  ];
  let k = 1;
  while (k < stops.length - 1 && rich > stops[k][0]) k++;
  const a = stops[k - 1];
  const b = stops[k];
  const t = Math.max(0, Math.min(1, (rich - a[0]) / (b[0] - a[0])));
  return [1, 2, 3, 4].map((i) => a[i] + (b[i] - a[i]) * t) as [
    number,
    number,
    number,
    number,
  ];
}

interface Body {
  id: number;
  name: string;
  radius: number;
}
/** A known place, and what is thought to be in the ground there. */
export interface Found {
  place: Spot;
  rich: number;
  fuel: number;
  how: "foot" | "localizer" | "orbit";
}
export class Survey {
  private readonly seen = new Map<number, Uint8Array>();
  private readonly pics = new Map<number, MapOverlay & { todo: Set<number> }>();
  private dirty = false;
  constructor(private readonly world: Record<string, any>) {}

  private known(body: number): Known {
    return ((this.world.known ??= {})[body] ??= {});
  }
  private cells(body: number): Uint8Array {
    let s = this.seen.get(body);
    if (!s) {
      s = new Uint8Array(W * H);
      const raw = atob(this.world.known?.[body]?.seen ?? "");
      for (let i = 0; i < s.length; i++)
        s[i] = ((raw.charCodeAt(i >> 3) || 0) >> (i & 7)) & 1;
      this.seen.set(body, s);
    }
    return s;
  }
  /** Is there anything new to save? Puts it in the world if so. */
  flush(): boolean {
    if (!this.dirty) return false;
    this.dirty = false;
    for (const [body, s] of this.seen) {
      const b = new Uint8Array(Math.ceil(s.length / 8));
      let any = false;
      s.forEach((on, i) => {
        if (on) {
          b[i >> 3] |= 1 << (i & 7);
          any = true;
        }
      });
      if (any) this.known(body).seen = btoa(String.fromCharCode(...b));
    }
    return true;
  }
  share(body: number) {
    const s = this.cells(body);
    let n = 0;
    s.forEach((on, i) => {
      if (on) n += Math.sqrt(1 - CELLS[i][1] ** 2);
    });
    return n / ((W * H * 2) / Math.PI);
  }

  /** A scanner passed over p and saw this far round it (radians). */
  sweep(body: Body, p: Place, reach: number) {
    const s = this.cells(body.id);
    const c = Math.cos(reach);
    const rows = Math.ceil((reach / Math.PI) * H) + 1;
    const row = Math.floor(cellOf(p) / W);
    for (
      let j = Math.max(0, row - rows);
      j <= Math.min(H - 1, row + rows);
      j++
    ) {
      for (let i = j * W; i < (j + 1) * W; i++) {
        if (s[i] || dot(CELLS[i], p) < c) continue;
        s[i] = 1;
        this.dirty = true;
        this.pics.get(body.id)?.todo.add(i);
      }
    }
  }
  /** A localizer stands at p. True if that told something new. */
  sharpen(body: Body, p: Place): boolean {
    const l = (this.known(body.id).sharp ??= []);
    if (l.some((x) => apart(x, p, body.radius) < REACH * 0.1)) return false;
    l.push(short(p));
    if (l.length > MOST) l.shift();
    this.redo(body, p);
    return (this.dirty = true);
  }
  mark(body: Body, p: Place) {
    const l = (this.known(body.id).spots ??= []);
    const near = l.findIndex((x) => apart(x, p, body.radius) < 100);
    if (near >= 0) l.splice(near, 1);
    l.push(short(p));
    if (l.length > MOST * 3) l.shift();
    this.redo(body, p);
    this.dirty = true;
  }
  private redo(body: Body, p: Place) {
    const pic = this.pics.get(body.id);
    if (pic) {
      CELLS.forEach((c, i) => {
        if (dot(c, p) > Math.cos(REACH / body.radius + 0.15)) pic.todo.add(i);
      });
    }
  }
  private isSharp(body: Body, p: Place) {
    return !!this.world.known?.[body.id]?.sharp?.some(
      (x: Place) => apart(x, p, body.radius) < REACH,
    );
  }

  /** Every place something is known of, as well as it is known: hand scans, a close grid round localizers, and a wide one seen from orbit. */
  places(body: Body): Found[] {
    const k: Known = this.world.known?.[body.id] ?? {};
    const out: Found[] = (k.spots ?? []).map((place) => ({
      place,
      ...depositAt(body, place, body.radius),
      how: "foot",
    }));
    const s = this.cells(body.id);
    const add = (u: number, v: number, sharp: boolean) => {
      const place = dirOf(u, v);
      if (!s[cellOf(place)] || this.isSharp(body, place) !== sharp) return;
      out.push({
        place,
        ...depositAt(body, place, body.radius, !sharp),
        how: sharp ? "localizer" : "orbit",
      });
    };
    const FINE = 5;
    s.forEach((on, i) => {
      if (!on) return;
      for (let n = 0; n < FINE * FINE; n++)
        add(
          ((i % W) + ((n % FINE) + 0.5) / FINE) / W,
          (Math.floor(i / W) + (Math.floor(n / FINE) + 0.5) / FINE) / H,
          false,
        );
    });
    // About 1 km apart.
    const NEXT = 1000 / body.radius / Math.PI;
    const wide = Math.ceil(REACH / 1000);
    for (const p of k.sharp ?? []) {
      const u = Math.atan2(-p[2], p[0]) / TAU;
      const v = Math.acos(Math.max(-1, Math.min(1, p[1]))) / Math.PI;
      const round = Math.max(0.05, Math.sqrt(1 - p[1] * p[1]));
      for (let y = -wide; y <= wide; y++)
        for (let x = -wide; x <= wide; x++)
          if (v + y * NEXT > 0 && v + y * NEXT < 1)
            add(u + (x * NEXT) / 2 / round, v + y * NEXT, true);
    }
    return out;
  }

  /** What is known about a place, in words. */
  about(body: Body, p: Place): string[] {
    const spot = this.world.known?.[body.id]?.spots
      ?.map((x: Spot) => ({ x, d: apart(x, p, body.radius) }))
      .sort((a: any, b: any) => a.d - b.d)[0];
    if (spot && spot.d < Math.max(NEAR, body.radius * 0.01)) {
      const g = depositAt(body, spot.x, body.radius);
      return [`Measured: ${pct(g.rich)} ore, ${pct(g.fuel)} of it fuel`];
    }
    if (!this.cells(body.id)[cellOf(p)]) {
      return this.isSharp(body, p)
        ? ["A localizer is here: it needs an orbital scan to sharpen"]
        : ["Ore: not scanned yet"];
    }
    if (this.isSharp(body, p)) {
      const g = depositAt(body, p, body.radius);
      const r = (x: number) => `about ${Math.round(x * 20) * 5}%`;
      return [`Localized: ${r(g.rich)} ore, ${r(g.fuel)} of it fuel`];
    }
    const g = depositAt(body, p, body.radius, true);
    return [
      `From orbit: ${g.rich < 0.15 ? "poor" : g.rich < 0.3 ? "fair" : g.rich < 0.5 ? "good" : "rich"} ground, ${g.fuel < 0.2 ? "mostly oxidizer" : g.fuel < 0.45 ? "a fair mix" : "plenty of fuel"}`,
    ];
  }

  /** The map of a world, with whatever has become known since last time drawn in. */
  picture(body: Body): MapOverlay | null {
    const s = this.cells(body.id);
    let pic = this.pics.get(body.id);
    if (!pic) {
      if (!s.some((x) => x) && !this.world.known?.[body.id]?.spots?.length)
        return null;
      const image = document.createElement("canvas");
      image.width = PX;
      image.height = PY;
      pic = {
        name: "Ore map",
        image,
        version: 0,
        about: (p) => this.about(body, p),
        todo: new Set([...s.keys()].filter((i) => s[i])),
      };
      this.pics.set(body.id, pic);
    }
    if (!pic.todo.size) return pic;
    const g = pic.image.getContext("2d")!;
    const until = performance.now() + 6; // a little each frame
    for (const i of pic.todo) {
      pic.todo.delete(i);
      if (s[i]) this.draw(g, body, i);
      if (performance.now() > until) break;
    }
    for (const x of (this.world.known?.[body.id]?.spots ?? []) as Spot[]) {
      const X = ((((Math.atan2(-x[2], x[0]) / TAU) % 1) + 1) % 1) * PX;
      const Y = (Math.acos(x[1]) / Math.PI) * PY;
      const [r, gr, b] = color(depositAt(body, x, body.radius).rich);
      g.beginPath();
      g.arc(X, Y, 5, 0, TAU);
      g.fillStyle = `rgb(${r},${gr},${b})`;
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = "#fff";
      g.stroke();
    }
    pic.version++;
    return pic;
  }
  private draw(g: CanvasRenderingContext2D, body: Body, i: number) {
    const x0 = Math.round(((i % W) / W) * PX);
    const x1 = Math.round((((i % W) + 1) / W) * PX);
    const y0 = Math.round((Math.floor(i / W) / H) * PY);
    const y1 = Math.round(((Math.floor(i / W) + 1) / H) * PY);
    const w = x1 - x0;
    const h = y1 - y0;
    const im = g.createImageData(w, h);
    const close = !!this.world.known?.[body.id]?.sharp?.some(
      (x: Place) => dot(x, CELLS[i]) > Math.cos(REACH / body.radius + 0.07),
    );
    const B = 5;
    for (let y = 0; y < h; y += close ? 1 : B) {
      for (let x = 0; x < w; x += close ? 1 : B) {
        const b = close ? 1 : B;
        const p = dirOf((x0 + x + b / 2) / PX, (y0 + y + b / 2) / PY);
        const sharp = close && this.isSharp(body, p);
        const c = color(depositAt(body, p, body.radius, !sharp).rich);
        for (let yy = y; yy < Math.min(h, y + b); yy++) {
          for (let xx = x; xx < Math.min(w, x + b); xx++) {
            im.data.set(
              [c[0], c[1], c[2], sharp ? Math.min(255, c[3] + 45) : c[3]],
              (yy * w + xx) * 4,
            );
          }
        }
      }
    }
    g.putImageData(im, x0, y0);
  }
}

const working = (s: ShipView, module: string) =>
  s.powered
    ? s.parts.find(
        (p) =>
          p.modules[module] &&
          (p.state.deploy?.at ?? 1) >= 1 &&
          p.state[module],
      )?.modules[module]
    : undefined;
/** How far round the point below it a scanner sees from this height, radians; or why it can't. */
export function swath(
  d: { low: number; high: number },
  altitude: number,
  radius: number,
): number | string {
  if (altitude < d.low)
    return `Too low to scan: it works from ${d.low / 1000} km up`;
  if (altitude > d.high * radius)
    return `Too high to scan: come under ${Math.round((d.high * radius) / 1000)} km`;
  return Math.max(0.07, Math.min(0.32, (altitude * 1.2) / radius));
}
/** Let every scanner and localizer in the world do its work from time t0 to t1. Returns what to tell the player. */
export function survey(
  map: Survey,
  ctx: ModCtx,
  t0: number,
  t1: number,
): string | null {
  let say: string | null = null;
  for (const s of ctx.world.ships) {
    const scan = working(s, "isru.scanner");
    const loc = working(s, "isru.localizer");
    if (loc && s.landed) {
      const b = ctx.world.bodies.find((x) => x.id === s.body)!;
      if (map.sharpen(b, s.over(t1).place))
        say = `${s.name}: ground localized for ${REACH / 1000} km round`;
    }
    if (!scan || s.landed) continue;
    // Points close enough together to leave no gaps, unless time runs very fast: then enough of them to fill in over the orbits.
    const n = Math.max(1, Math.min(300, Math.ceil((t1 - t0) / 30)));
    for (let k = 1; k <= n; k++) {
      const at = s.over(t0 + ((t1 - t0) * k) / n);
      const b = ctx.world.bodies.find((x) => x.id === at.body)!;
      const r = swath(scan as any, at.altitude, b.radius);
      if (typeof r === "number" && b.solid) map.sweep(b, at.place, r);
    }
  }
  return say;
}

/** The exact ground at a place, and which way it gets better on foot. */
export function handScan(
  body: Body,
  p: Place,
): { here: Deposit; hint: string } {
  const here = depositAt(body, p, body.radius);
  const n0 = [-p[0] * p[1], 1 - p[1] * p[1], -p[2] * p[1]];
  const l = Math.hypot(...n0) || 1;
  const north = n0.map((v) => v / l);
  const east = [
    north[1] * p[2] - north[2] * p[1],
    north[2] * p[0] - north[0] * p[2],
    north[0] * p[1] - north[1] * p[0],
  ];
  let best = here.rich * 1.2 + 0.03;
  let hint = "";
  for (const m of [300, 800, 1500]) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      const q = p.map(
        (v, k) =>
          v +
          ((north[k] * Math.cos(a) + east[k] * Math.sin(a)) * m) / body.radius,
      );
      const L = Math.hypot(...q);
      const r = depositAt(
        body,
        q.map((v) => v / L),
        body.radius,
      ).rich;
      if (r > best) {
        best = r;
        hint = `${pct(r)} about ${m} m ${["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"][i]}`;
      }
    }
  }
  return { here, hint };
}
