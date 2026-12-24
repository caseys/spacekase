import type { Vec3 } from "../sim/vec";
import { add, dot, scale } from "../sim/vec";
import { propagate } from "../sim/kepler";
import { BODIES } from "../sim/bodies";
import type { Patch } from "../sim/predict";
import { surfaceHeight } from "../terrain/height";
import {
  AMBER,
  BACK,
  BLUE,
  DIM,
  FOOT,
  GREEN,
  RED,
  W,
  say,
  tagged,
  type Key,
  type Readings,
  type Sheet,
  type Turn,
} from "./cockpitPages";
import { fmtDist, fmtTime } from "../ui/hud";

/**
 * The cockpit's two drawn charts: MAP, the paths from above, and SCAN, the ground from above. Both are plain 2D
 * drawings a few times a second, not the world drawn again, so that they cost a headset next to nothing.
 */
type G = CanvasRenderingContext2D;
/** id: what to aim at when it is pressed. at: m from the middle of the chart. */
export interface Spot {
  id?: string;
  /** Which world it is. */
  body?: number;
  name: string;
  at: Vec3;
  kind: "body" | "ship" | "site" | "me" | "mark" | "burn" | "hit";
  radius?: number;
  color: string;
  aimed?: boolean;
}
export interface MapNow {
  /** The body in the middle, and which way the picture's right and up are. */
  name: string;
  x: Vec3;
  y: Vec3;
  /** Middle to edge, m. middle: what the picture is centred on, from the body's own middle: closer in, the ship. */
  span: number;
  middle: Vec3;
  /** there is nothing further out */ widest: boolean;
  /** Toward the sun; null: it is the sun. */
  sun: Vec3 | null;
  radius: number;
  air: number;
  color: string;
  spots: Spot[];
  lines: { pts: Vec3[]; kind: "way" | "plan" | "orbit" | "aimed" }[];
  /** The burn offered next, and the one planned. */
  next: { name: string; run: () => void } | null;
  burn: { name: string; in: number; dv: number; drop(): void } | null;
  aim(id: string): void;
}

/** What the map in a headset is about: the world in the middle, middle to edge, and what is in the midst, m from that world. */
export interface MapView {
  body: number;
  span: number;
  mid: Vec3;
}

/** A stretch of a path, from its body's middle. */
export function patchLine(p: Patch, n = 72): Vec3[] {
  const { el } = p;
  const nu = (r: Vec3) => Math.atan2(dot(r, el.Q), dot(r, el.P));
  const a0 = nu(p.r0);
  let a1 = a0 + 2 * Math.PI;
  if (p.end !== "none" || el.e >= 1) {
    a1 = nu(propagate(p.r0, p.v0, p.t1 - p.t0, BODIES[p.body].mu).r);
    if (a1 <= a0) a1 += 2 * Math.PI;
  }
  const out: Vec3[] = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    const d = 1 + el.e * Math.cos(a);
    if (d > 1e-4)
      out.push(
        add(
          scale(el.P, (el.p / d) * Math.cos(a)),
          scale(el.Q, (el.p / d) * Math.sin(a)),
        ),
      );
  }
  return out;
}

const INK = "#c3ccd8";
const STRIP = 372;
const disc = (g: G, x: number, y: number, r: number, color: string) => {
  g.fillStyle = color;
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fill();
};
const key = (label: string, run: () => void, on?: boolean): Key => ({
  label,
  act: "mod",
  run,
  on,
});

export function mapPage(s: Readings, turn: Turn): Sheet {
  const zoom = turn.zoom ?? 0;
  const m = s.map(zoom);
  const foot = m.burn || m.next ? STRIP : FOOT;
  const k = (foot / 2 - 16) / m.span;
  const cx = W / 2 - dot(m.middle, m.x) * k;
  const cy = foot / 2 + dot(m.middle, m.y) * k; // (cx, cy: the body)
  const at = (v: Vec3) => [cx + dot(v, m.x) * k, cy - dot(v, m.y) * k] as const;
  const keys: Key[] = [
    key("−", () => {
      if (!m.widest) turn.zoom = zoom + 1;
    }),
    key("+", () => {
      turn.zoom = Math.max(-12, zoom - 1);
    }),
  ];
  if (m.burn) keys.push({ label: "WARP", act: "warpBurn" });
  else if (m.next) keys.push(key("PLAN", m.next.run));
  return {
    key: `${zoom} ${Math.floor(performance.now() / 400)}`,
    keys,
    press: (u, v) => {
      if (v > foot) {
        if (!m.burn) m.next!.run();
        else if (u > W - 80) m.burn.drop();
        else return false;
        return true;
      }
      let best: Spot | null = null;
      let least = 34;
      for (const p of m.spots) {
        if (!p.id) continue;
        const [x, y] = at(p.at);
        const d = Math.max(0, Math.hypot(x - u, y - v) - (p.radius ?? 0) * k);
        if (d < least) {
          least = d;
          best = p;
        }
      }
      if (best) m.aim(best.id!);
      return !!best;
    },
    paint: (g) => {
      g.save();
      g.beginPath();
      g.rect(0, 0, W, FOOT);
      g.clip();
      const r = Math.max(3, m.radius * k);
      if (r < 4000) {
        if (m.air * k > 2)
          disc(g, cx, cy, (m.radius + m.air) * k, "rgba(90,150,220,0.22)");
        disc(g, cx, cy, r, m.color);
        if (m.sun) disc(g, cx, cy, r, "rgba(6,16,28,0.42)");
        if (m.sun) {
          // its night side
          const [x, y] = [dot(m.sun, m.x), -dot(m.sun, m.y)];
          const l = Math.hypot(x, y) || 1;
          const f = g.createLinearGradient(
            cx - (x / l) * r * 0.25,
            cy - (y / l) * r * 0.25,
            cx + (x / l) * r * 0.25,
            cy + (y / l) * r * 0.25,
          );
          f.addColorStop(0, "rgba(3,7,12,0.68)");
          f.addColorStop(1, "rgba(3,7,12,0)");
          g.fillStyle = f;
          g.beginPath();
          g.arc(cx, cy, r + 0.5, 0, 7);
          g.fill();
        }
      } else {
        g.fillStyle = "#10202c";
        g.fillRect(0, 0, W, FOOT);
      }
      for (const { pts, kind } of m.lines) {
        g.strokeStyle = {
          way: GREEN,
          plan: AMBER,
          orbit: "#31455a",
          aimed: BLUE,
        }[kind];
        g.lineWidth = kind === "orbit" ? 1.5 : 3;
        g.setLineDash(kind === "plan" ? [9, 6] : []);
        g.beginPath();
        pts.forEach((p, i) => (i ? g.lineTo(...at(p)) : g.moveTo(...at(p))));
        g.stroke();
      }
      g.setLineDash([]);
      const said: [number, number][] = [];
      const name = (text: string, x: number, y: number, color: string) => {
        if (
          !text ||
          x < -20 ||
          x > W + 10 ||
          y < 34 ||
          y > foot - 8 ||
          said.some(([a, b]) => Math.abs(a - x) < 120 && Math.abs(b - y) < 28)
        ) {
          return;
        }
        said.push([x, y]);
        const left = x > W - 130;
        say(
          g,
          text,
          left ? x - 12 : x + 12,
          y + 8,
          26,
          color,
          left ? "right" : "left",
        );
      };
      const rank = (p: Spot) =>
        p.aimed ? 0 : p.kind === "mark" ? 1 : p.kind === "body" ? 2 : 3;
      for (const p of [...m.spots].sort((a, b) => rank(a) - rank(b))) {
        const [x, y] = at(p.at);
        if (p.kind === "body") {
          disc(g, x, y, Math.max(5, (p.radius ?? 0) * k), p.color);
          name(p.name, x, y, p.aimed ? BLUE : INK);
        } else if (p.kind === "ship") {
          g.fillStyle = p.aimed ? BLUE : "#8fa3b8";
          g.fillRect(x - 4, y - 4, 8, 8);
          if (p.aimed || m.spots.length < 14)
            name(p.name, x, y, p.aimed ? BLUE : DIM);
        } else if (p.kind === "mark") {
          disc(g, x, y, 4, p.color);
          name(p.name, x, y, p.color);
        } else if (p.kind === "burn") {
          g.strokeStyle = AMBER;
          g.lineWidth = 3;
          g.beginPath();
          g.arc(x, y, 8, 0, 7);
          g.stroke();
        } else if (p.kind === "hit") {
          g.strokeStyle = RED;
          g.lineWidth = 4;
          g.beginPath();
          g.moveTo(x - 7, y - 7);
          g.lineTo(x + 7, y + 7);
          g.moveTo(x + 7, y - 7);
          g.lineTo(x - 7, y + 7);
          g.stroke();
        }
        if (p.aimed) {
          g.strokeStyle = BLUE;
          g.lineWidth = 2;
          g.beginPath();
          g.arc(x, y, Math.max(12, (p.radius ?? 0) * k + 5), 0, 7);
          g.stroke();
        }
      }
      const me = m.spots.find((p) => p.kind === "me");
      if (me) {
        const [x, y] = at(me.at);
        disc(g, x, y, 9, BACK);
        disc(g, x, y, 6.5, "#fff");
      }
      tagged(g, m.name.toUpperCase(), 14, 30, INK, "left");
      tagged(g, fmtDist(2 * m.span), W - 14, 30, DIM, "right");
      if (m.burn || m.next) {
        g.fillStyle = "rgba(13,23,33,0.94)";
        g.fillRect(0, STRIP, W, FOOT - STRIP);
        g.fillStyle = m.burn ? AMBER : GREEN;
        g.fillRect(0, STRIP, 5, FOOT - STRIP);
        if (m.burn) {
          say(g, m.burn.name, 16, STRIP + 28, 26, INK);
          say(
            g,
            `${m.burn.in > 0 ? `in ${fmtTime(m.burn.in)}` : "now"}   ${Math.round(m.burn.dv)} m/s`,
            16,
            STRIP + 58,
            26,
            AMBER,
          );
          say(g, "✕", W - 22, STRIP + 43, 32, RED, "right", 700);
        } else {
          say(g, "PLAN NEXT", 16, STRIP + 26, 24, DIM);
          say(g, m.next!.name, 16, STRIP + 57, 28, GREEN, "left", 700);
        }
      }
      g.restore();
    },
  };
}

// ---- SCAN ----------------------------------------------------------------------------------------
/** Directions are unit vectors turning with the body. */
export interface GroundNow {
  body: number;
  name: string;
  here: Vec3;
  alt: number;
  /** Which way it goes over the ground; null: it stands. */
  way: Vec3 | null;
  /** Where it will have been over, and where it comes down. */
  track: Vec3[];
  hit: Vec3 | null;
  sites: { name: string; d: Vec3; on: boolean }[];
}
const N = 72;
/** A piece of ground, seen from straight above its middle: c, with east and north. */
export interface Tile {
  body: number;
  span: number;
  c: Vec3;
  e: Vec3;
  n: Vec3;
  row: number;
  h: Float32Array;
  pic: HTMLCanvasElement;
}
const unit = (v: Vec3): Vec3 => {
  const l = Math.hypot(...v) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
};
function tileAt(body: number, c: Vec3, span: number): Tile {
  const flat = Math.hypot(c[0], c[2]);
  const e: Vec3 = flat > 1e-6 ? [c[2] / flat, 0, -c[0] / flat] : [1, 0, 0];
  const n: Vec3 = [
    c[1] * e[2] - c[2] * e[1],
    c[2] * e[0] - c[0] * e[2],
    c[0] * e[1] - c[1] * e[0],
  ];
  const pic = document.createElement("canvas");
  pic.width = pic.height = N;
  return { body, span, c, e, n, row: 0, h: new Float32Array(N * N), pic };
}
/** Look at some more rows of it; the picture is made once all are in. */
function survey(t: Tile, rows: number) {
  const R = BODIES[t.body].radius;
  for (const end = Math.min(N, t.row + rows); t.row < end; t.row++) {
    for (let i = 0; i < N; i++) {
      const x = ((2 * (i + 0.5)) / N - 1) * (t.span / R);
      const y = (1 - (2 * (t.row + 0.5)) / N) * (t.span / R);
      const q = 1 - x * x - y * y;
      t.h[t.row * N + i] =
        q <= 0
          ? NaN
          : surfaceHeight(
              t.body,
              unit(
                [0, 1, 2].map(
                  (a) => t.e[a] * x + t.n[a] * y + t.c[a] * Math.sqrt(q),
                ) as Vec3,
              ),
              R,
            );
    }
  }
  if (t.row < N) return;
  const B = BODIES[t.body];
  const g = t.pic.getContext("2d")!;
  const im = g.createImageData(N, N);
  const land = [...t.h].filter((h) => !isNaN(h) && (!B.ocean || h > 0));
  const lo = Math.min(...land);
  const hi = Math.max(lo + 1, ...land);
  // the sea: ours, or darkened from its maker's color
  const own = B.sea?.color;
  const deep =
    own === undefined
      ? [18, 52, 84]
      : [own >> 16, (own >> 8) & 255, own & 255].map((x) => x * 0.7);
  const ramp: [number, number, number][] = B.ocean
    ? [
        [44, 92, 58],
        [104, 118, 62],
        [150, 128, 88],
        [226, 230, 234],
      ]
    : [
        [58, 56, 58],
        [104, 98, 94],
        [150, 142, 132],
        [206, 200, 190],
      ];
  const step = (2 * t.span) / N;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const o = j * N + i;
      const h = t.h[o];
      const p = o * 4;
      if (isNaN(h)) continue; // past its edge
      let c: number[];
      if (B.ocean && h <= 0) c = deep;
      else {
        const f = Math.max(0, Math.min(2.999, ((h - lo) / (hi - lo)) * 3));
        const a = Math.floor(f);
        const west = t.h[j * N + Math.max(0, i - 1)];
        const north = t.h[Math.max(0, j - 1) * N + i];
        const slope =
          ((isNaN(west) ? 0 : h - west) + (isNaN(north) ? 0 : h - north)) /
          step;
        const light = Math.max(
          0.45,
          Math.min(1.5, 1 - slope * Math.min(8, 1 + step / 400)),
        );
        c = ramp[a].map((v, q) => (v + (ramp[a + 1][q] - v) * (f - a)) * light);
      }
      im.data[p] = c[0];
      im.data[p + 1] = c[1];
      im.data[p + 2] = c[2];
      im.data[p + 3] = 255;
    }
  }
  g.putImageData(im, 0, 0);
}

export function scanPage(s: Readings, turn: Turn): Sheet {
  const n = s.ground();
  const R = BODIES[n.body].radius;
  const zoom = turn.scan ?? 0;
  const cx = W / 2;
  const cy = FOOT / 2;
  // Wider the higher it flies, in steps, so that it isn't looked at again all the time.
  const span = Math.min(
    R * 1.04,
    2 ** Math.round(Math.log2(Math.max(5000, n.alt * 1.5)) + zoom),
  );
  const scan = (turn.ground ??= { now: null, next: null });
  const far = (t: Tile) =>
    Math.hypot(...[0, 1, 2].map((i) => t.c[i] - n.here[i])) * R;
  if (scan.next && (scan.next.body !== n.body || scan.next.span !== span))
    scan.next = null;
  if (
    !scan.next &&
    (scan.now?.body !== n.body ||
      scan.now.span !== span * 1.25 ||
      far(scan.now) > span * 0.15)
  ) {
    scan.next = tileAt(n.body, n.here, span);
  }
  if (scan.next) {
    const t = scan.next;
    if (t.row === 0) t.span = span;
    surveyWide(t);
    if (t.row >= N) {
      scan.now = { ...t, span: span * 1.25 };
      scan.next = null;
    }
  }
  const keys = [
    key("−", () => {
      turn.scan = Math.min(12, zoom + 1);
    }),
    key("+", () => {
      turn.scan = Math.max(-5, zoom - 1);
    }),
  ];
  return {
    key: `${zoom} ${Math.floor(performance.now() / 300)}`,
    keys,
    paint: (g) => {
      const t = scan.now;
      if (t?.body !== n.body)
        return say(g, "SCANNING…", cx, cy, 32, DIM, "center");
      const k = FOOT / 2 / span;
      const mid = tileAt0(n.here);
      const at = (d: Vec3) =>
        [
          cx + dot(d, mid.e) * R * k,
          cy - dot(d, mid.n) * R * k,
          dot(d, n.here),
        ] as const;
      g.save();
      g.beginPath();
      g.rect(0, 0, W, FOOT);
      g.clip();
      const [tx, ty] = at(t.c);
      const half = t.span * k;
      g.imageSmoothingEnabled = true;
      g.imageSmoothingQuality = "high";
      g.drawImage(t.pic, tx - half, ty - half, 2 * half, 2 * half);
      g.strokeStyle = "rgba(143,240,176,0.22)";
      g.lineWidth = 1.5;
      for (const r of [FOOT / 4, FOOT / 2 - 4]) {
        g.beginPath();
        g.arc(cx, cy, r, 0, 7);
        g.stroke();
      }
      const a = (performance.now() / 900) % (2 * Math.PI);
      g.beginPath();
      g.moveTo(cx, cy);
      g.lineTo(cx + Math.cos(a) * FOOT, cy + Math.sin(a) * FOOT);
      g.stroke();
      g.strokeStyle = GREEN;
      g.lineWidth = 3;
      g.setLineDash([8, 7]);
      g.beginPath();
      let on = false;
      for (const d of n.track) {
        const [x, y, up] = at(d);
        if (up <= 0) {
          on = false;
          continue;
        }
        if (on) g.lineTo(x, y);
        else g.moveTo(x, y);
        on = true;
      }
      g.stroke();
      g.setLineDash([]);
      let names = 0;
      for (const p of n.sites) {
        const [x, y, up] = at(p.d);
        if (up <= 0 || x < 0 || x > W || y < 0 || y > FOOT) continue;
        g.fillStyle = p.on ? AMBER : INK;
        g.fillRect(x - 5, y - 5, 10, 10);
        if (names++ < 6) {
          tagged(
            g,
            p.name.length > 14 ? `${p.name.slice(0, 13)}…` : p.name,
            x > cx - 170 && x < cx
              ? Math.max(x, 170) - 14
              : x > W - 170
                ? x - 14
                : x + 14,
            y + (Math.abs(x - cx) < 40 && Math.abs(y - cy) < 30 ? 44 : 8),
            p.on ? AMBER : INK,
            (x > cx - 170 && x < cx) || x > W - 170 ? "right" : "left",
            25,
          );
        }
      }
      if (n.hit) {
        const [x, y, up] = at(n.hit);
        if (up > 0) {
          g.strokeStyle = RED;
          g.lineWidth = 5;
          g.beginPath();
          g.moveTo(x - 9, y - 9);
          g.lineTo(x + 9, y + 9);
          g.moveTo(x + 9, y - 9);
          g.lineTo(x - 9, y + 9);
          g.stroke();
        }
      }
      // The ship: an arrow the way it goes.
      const w = n.way;
      const turnTo = w ? Math.atan2(dot(w, mid.e), dot(w, mid.n)) : 0;
      g.translate(cx, cy);
      g.rotate(turnTo);
      g.fillStyle = "#fff";
      g.strokeStyle = BACK;
      g.lineWidth = 3;
      g.beginPath();
      if (w) {
        g.moveTo(0, -15);
        g.lineTo(10, 12);
        g.lineTo(0, 6);
        g.lineTo(-10, 12);
        g.closePath();
      } else g.arc(0, 0, 8, 0, 7);
      g.stroke();
      g.fill();
      g.restore();
      tagged(g, n.name.toUpperCase(), 14, 30, INK, "left");
      tagged(g, "N ↑", W - 14, 30, INK, "right");
      tagged(
        g,
        w
          ? `GOING ${String(Math.round(((turnTo * 180) / Math.PI + 360) % 360)).padStart(3, "0")}°`
          : "STANDING",
        14,
        FOOT - 14,
        GREEN,
        "left",
      );
      tagged(g, fmtDist(2 * span), W - 14, FOOT - 14, DIM, "right");
    },
  };
}
/** Only its directions are wanted. */
const tileAt0 = (c: Vec3) => {
  const flat = Math.hypot(c[0], c[2]);
  const e: Vec3 = flat > 1e-6 ? [c[2] / flat, 0, -c[0] / flat] : [1, 0, 0];
  return {
    e,
    n: [
      c[1] * e[2] - c[2] * e[1],
      c[2] * e[0] - c[0] * e[2],
      c[0] * e[1] - c[1] * e[0],
    ] as Vec3,
  };
};
/** Some rows of a piece a quarter wider than is shown, so that it can slide. */
function surveyWide(t: Tile) {
  const was = t.span;
  t.span = was * 1.25;
  survey(t, 4);
  t.span = was;
}
