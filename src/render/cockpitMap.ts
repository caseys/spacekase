import type { Vec3 } from "../sim/vec";
import { add, dot, scale } from "../sim/vec";
import { propagate } from "../sim/kepler";
import { BODIES } from "../sim/bodies";
import { goesRound, type Patch } from "../sim/predict";
import { GroundMap, compass, placeAt, spanAt } from "./groundMap";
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
  /** It flies by itself: a loop round its mark. */ auto?: boolean;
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
  lines: { pts: Vec3[]; kind: "way" | "plan" | "orbit" | "aimed" | "auto" }[];
  /** The world it is about, and all it could be: the ship's is the first. */
  about: number;
  views: number[];
  /** The stretches of the path round the one in the middle, on which a press puts a burn. */
  ways: { pts: Vec3[]; put: (at: Vec3) => void }[];
  /** The burn offered next, and the one planned. */
  next: { name: string; run: () => void } | null;
  burn: {
    name: string;
    in: number;
    dv: number;
    open(): void;
    drop(): void;
  } | null;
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
  if (!goesRound(p)) {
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
const burnIn = (b: { in: number }) =>
  b.in > 0 ? `in ${fmtTime(b.in)}` : "now";
const key = (label: string, run: () => void, on?: boolean): Key => ({
  label,
  act: "mod",
  run,
  on,
});

/** What each screen's chart was last painted for. */
const charted = new WeakMap<Turn, { when: string; key: string }>();
/** A chart's key: what it shows is looked at every so many ms, or when it is set otherwise (set), and it is painted if that has changed. */
function charts(
  turn: Turn,
  set: string,
  every: number,
  shows: () => unknown,
): string {
  const when = `${set} ${Math.floor(performance.now() / every)}`;
  const was = charted.get(turn);
  if (was?.when === when) return was.key;
  const key = `${set} ${JSON.stringify(shows())}`;
  charted.set(turn, { when, key });
  return key;
}

export function mapPage(s: Readings, turn: Turn): Sheet {
  const zoom = turn.zoom ?? 0;
  const m = s.map(zoom, turn.about);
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
  // Round to the next world there is to look at: where the path leads, and the target.
  if (m.views.length > 1)
    keys.push(
      key(
        "VIEW",
        () => {
          turn.about = m.views[(m.views.indexOf(m.about) + 1) % m.views.length];
          turn.zoom = 0;
        },
        m.about !== m.views[0],
      ),
    );
  else keys.push({ label: "PLAN", act: "plan" });
  return {
    key: charts(turn, `${zoom} ${m.about}`, 400, () => {
      const dots = (v: Vec3) => at(v).map(Math.round);
      return [
        m.name,
        fmtDist(2 * m.span),
        [cx, cy, m.radius * k, m.air * k].map(Math.round),
        m.color,
        m.sun && [dot(m.sun, m.x), dot(m.sun, m.y)].map((x) => x.toFixed(2)),
        m.lines.map((l) => [l.kind, l.pts.map(dots)]),
        m.spots.map((p) => [
          p.kind,
          p.name,
          p.color,
          !!p.aimed,
          dots(p.at),
          Math.round((p.radius ?? 0) * k),
        ]),
        m.burn && [m.burn.name, burnIn(m.burn), Math.round(m.burn.dv)],
        m.next?.name,
      ];
    }),
    keys,
    press: (u, v) => {
      if (v > foot) {
        if (!m.burn) m.next!.run();
        else if (u > W - 80) m.burn.drop();
        else m.burn.open();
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
      if (best) {
        m.aim(best.id!);
        return true;
      }
      // On the path itself: a burn there.
      let on: (() => void) | null = null;
      least = 14;
      for (const { pts, put } of m.ways)
        for (const p of pts) {
          const [x, y] = at(p);
          const d = Math.hypot(x - u, y - v);
          if (d < least) {
            least = d;
            on = () => put(p);
          }
        }
      on?.();
      return !!on;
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
          auto: "#5f7488",
        }[kind];
        g.lineWidth = kind === "orbit" || kind === "auto" ? 1.5 : 3;
        g.setLineDash(
          kind === "plan" ? [9, 6] : kind === "auto" ? [12, 5, 3, 5] : [],
        );
        g.beginPath();
        pts.forEach((p, i) => (i ? g.lineTo(...at(p)) : g.moveTo(...at(p))));
        g.stroke();
      }
      g.setLineDash([]);
      // (from where to where, and how far down, each name goes: none is written over another)
      const said: [number, number, number][] = [];
      const name = (text: string, x: number, y: number, color: string) => {
        if (!text || x < -20 || x > W + 10 || y < 34 || y > foot - 8) return;
        const left = x > W - 130;
        const wide = text.length * 15.7;
        const from = left ? x - 12 - wide : x + 12;
        if (
          said.some(
            ([a, b, h]) =>
              from < b + 8 && from + wide > a - 8 && Math.abs(h - y) < 28,
          )
        )
          return;
        said.push([from, from + wide, y]);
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
          if (p.auto) {
            g.strokeStyle = g.fillStyle;
            g.lineWidth = 2;
            g.beginPath();
            g.arc(x, y, 10, 0.5, 5.8);
            g.stroke();
          }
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
            `${burnIn(m.burn)}   ${Math.round(m.burn.dv)} m/s`,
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
  /** Places marked on the ground map; on: aimed at. */
  spots: { id: string; name: string; d: Vec3; on: boolean }[];
}
export function scanPage(s: Readings, turn: Turn): Sheet {
  const n = s.ground();
  const R = BODIES[n.body].radius;
  const zoom = turn.scan ?? 0;
  const cx = W / 2;
  const cy = FOOT / 2;
  const span = spanAt(R, Math.max(5000, n.alt * 1.5), zoom);
  const map = (turn.ground ??= new GroundMap(s));
  const seen = map.look(n.body, n.here, span);
  const keys = [
    key("−", () => {
      turn.scan = Math.min(12, zoom + 1);
    }),
    key("+", () => {
      turn.scan = Math.max(-5, zoom - 1);
    }),
    key(
      "ORE",
      () => {
        turn.ore = !turn.ore;
      },
      !!turn.ore,
    ),
  ];
  const mid = compass(n.here);
  const k = FOOT / 2 / span;
  const at = (d: Vec3) =>
    [
      cx + dot(d, mid.e) * R * k,
      cy - dot(d, mid.n) * R * k,
      dot(d, n.here),
    ] as const;
  return {
    // (the sweep turns: until there is a map, nothing does)
    key: seen ? `${zoom} ${Math.floor(performance.now() / 300)}` : "waits",
    keys,
    // On a spot: aim at it, or no longer. Elsewhere: mark the place.
    press: (u, v) => {
      if (v > FOOT) return false;
      const on = n.spots.find((p) => {
        const [x, y, up] = at(p.d);
        return up > 0 && Math.hypot(x - u, y - v) < 30;
      });
      if (on) s.aimAt(on.on ? null : `shipspot:${on.id}`);
      else {
        const d = placeAt(n.body, n.here, (u - cx) / k, (cy - v) / k);
        if (d) s.markGround(n.body, d);
      }
      return true;
    },
    paint: (g) => {
      if (!seen) return say(g, "SCANNING…", cx, cy, 32, DIM, "center");
      const over = turn.ore ? s.over(n.body) : null;
      g.save();
      g.beginPath();
      g.rect(0, 0, W, FOOT);
      g.clip();
      map.paint(g, n.here, span, [cx, cy, FOOT / 2], over);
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
      for (const p of n.spots) {
        const [x, y, up] = at(p.d);
        if (up <= 0 || x < 0 || x > W || y < 0 || y > FOOT) continue;
        g.fillStyle = AMBER;
        g.beginPath();
        g.moveTo(x, y - 13);
        g.lineTo(x + 13, y);
        g.lineTo(x, y + 13);
        g.lineTo(x - 13, y);
        g.closePath();
        g.fill();
        if (p.on) {
          g.strokeStyle = "#fff";
          g.lineWidth = 3;
          g.stroke();
        }
        const left = x > W - 170;
        tagged(
          g,
          p.name,
          left ? x - 18 : x + 18,
          y + 8,
          AMBER,
          left ? "right" : "left",
          25,
        );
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
