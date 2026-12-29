import type { Elements } from "../sim/kepler";
import { dot, len, type Vec3 } from "../sim/vec";
import { fmtDist, fmtTime } from "../ui/hud";
import {
  AMBER,
  BLUE,
  DIM,
  GREEN,
  W,
  blank,
  say,
  type Key,
  type Readings,
  type Sheet,
  type Turn,
} from "./cockpitPages";

/** The target on the ORBIT page. Places from the middle of the body the ship goes round. */
export interface MateNow {
  name: string;
  /** Where it is, and its way round: null and none if that is round another body. */
  at: Vec3 | null;
  path: Vec3[];
  /** When the two come nearest, how near, and where the ship is then (null: not on this orbit). */
  closest: { in: number; dist: number; meet: Vec3 | null } | null;
  /** The two seen from the body they share, for one that is far out or round another: where each is, its way round, and the ship's (its body's, and its own). */
  wide: {
    name: string;
    radius: number;
    here: Vec3;
    there: Vec3;
    path: Vec3[];
    ways: Vec3[][];
  } | null;
}
type Flat = [number, number];
/** Seen from straight above the ship's own orbit, its low point to the right. */
const flat = (el: Elements, v: Vec3): Flat => [dot(v, el.P), dot(v, el.Q)];

/** The points the picture has to have room for: a target much further out would leave the ship's own orbit a dot. */
const mateRoom = (m: MateNow | null, el: Elements, own: number) =>
  m?.path.length && Math.max(...m.path.map(len)) < 4 * own
    ? m.path.map((v) => flat(el, v))
    : [];

const mateKey = (m: MateNow | null, el: Elements) =>
  m && [
    m.name,
    m.at && Math.round(Math.atan2(...flat(el, m.at)) * 40),
    m.closest && fmtDist(m.closest.dist),
    m.closest && fmtTime(m.closest.in),
  ];

function drawMate(
  g: CanvasRenderingContext2D,
  m: MateNow,
  el: Elements,
  to: (x: number, y: number) => readonly [number, number],
) {
  g.save();
  g.beginPath();
  g.rect(0, 212, 400, 190);
  g.clip();
  g.strokeStyle = BLUE;
  g.lineWidth = 2.5;
  g.beginPath();
  m.path.forEach((v, i) =>
    i ? g.lineTo(...to(...flat(el, v))) : g.moveTo(...to(...flat(el, v))),
  );
  g.stroke();
  const ring = (v: Vec3, r: number, color: string) => {
    g.strokeStyle = color;
    g.lineWidth = 4;
    g.beginPath();
    g.arc(...to(...flat(el, v)), r, 0, 7);
    g.stroke();
  };
  if (m.at) {
    g.fillStyle = BLUE;
    g.beginPath();
    g.arc(...to(...flat(el, m.at)), 7, 0, 7);
    g.fill();
  }
  if (m.closest?.meet) ring(m.closest.meet, 11, AMBER);
  g.restore();
}

/** From above the plane the worlds go round in, the shared body in the middle, in the same room as the other picture. */
function drawWide(
  g: CanvasRenderingContext2D,
  w: NonNullable<MateNow["wide"]>,
) {
  // (a way out of here goes on for ever: the picture has room for the worlds)
  const all = [w.here, w.there, ...w.path, ...(w.ways[0] ?? [])];
  const k = 84 / Math.max(w.radius, ...all.map((v) => Math.hypot(v[0], v[2])));
  const at = (v: Vec3) => [W / 2 + v[0] * k, 306 + v[2] * k] as const;
  const dotAt = (v: Vec3, r: number, color: string) => {
    g.fillStyle = color;
    g.beginPath();
    g.arc(...at(v), r, 0, 7);
    g.fill();
  };
  g.save();
  g.beginPath();
  g.rect(0, 212, W, 190);
  g.clip();
  dotAt([0, 0, 0], Math.max(5, w.radius * k), "#c3ccd8");
  for (const [pts, color] of [
    ...w.ways.map((p) => [p, GREEN] as const),
    [w.path, BLUE] as const,
  ]) {
    g.strokeStyle = color;
    g.lineWidth = 2.5;
    g.beginPath();
    pts.forEach((v, i) => (i ? g.lineTo(...at(v)) : g.moveTo(...at(v))));
    g.stroke();
  }
  dotAt(w.there, 7, BLUE);
  dotAt(w.here, 7, "#fff");
  g.restore();
  say(g, w.name, 24, 236, 24, DIM);
}
function words(g: CanvasRenderingContext2D, m: MateNow) {
  const c = m.closest;
  const name = m.name.length > 10 ? `${m.name.slice(0, 9)}…` : m.name;
  say(g, name, 24, 202, 26, BLUE);
  say(g, "PASS", 24, 426, 24, DIM);
  say(
    g,
    c ? `${fmtDist(c.dist)} in ${fmtTime(c.in)}` : "—",
    376,
    426,
    24,
    c ? AMBER : DIM,
    "right",
  );
}

export function orbitPage(s: Readings, turn: Turn): Sheet {
  const o = s.path();
  if (!o) return blank("none", ["NO ORBIT YET"]);
  const { el } = o;
  const open = el.e >= 1;
  const round = !open && el.apoapsis - el.periapsis < 2000; // a round orbit's high and low points are noise
  const ap = open ? "Escaping" : fmtDist(el.apoapsis - o.radius);
  const pe = fmtDist(el.periapsis - o.radius);
  const when = (t: number) =>
    !round && isFinite(t) && t > 0 ? `in ${fmtTime(t)}` : "";
  const apIn = when(o.toAp);
  const peIn = when(o.toPe);
  const tilt = `${((o.tilt * 180) / Math.PI).toFixed(1)}°`;
  const nu = Math.atan2(dot(s.r, el.Q), dot(s.r, el.P));
  const low = el.periapsis < o.radius + o.air;
  const mate = s.mate();
  const keys: Key[] = [];
  if (apIn) keys.push({ label: "» AP", act: "warpAp" });
  if (peIn && !low) keys.push({ label: "» PE", act: "warpPe" });
  // One that goes round something else can only be seen from further out.
  const wide = mate?.wide && (turn.wide ?? !mate.at) ? mate.wide : null;
  if (mate?.wide)
    keys.push({
      label: wide ? "NEAR" : "WIDE",
      act: "mod",
      run: () => {
        turn.wide = !wide;
      },
    });
  return {
    key: [
      o.body,
      ap,
      pe,
      apIn,
      peIn,
      tilt,
      Math.round(nu * 40),
      low,
      mateKey(mate, el),
      wide?.name,
      wide?.here.map((x) => (x / wide.radius).toFixed(1)),
    ].join(),
    keys,
    paint: (g) => {
      say(g, o.body.toUpperCase(), 24, 40, 30, DIM);
      say(g, tilt, 376, 40, 30, GREEN, "right");
      const row = (
        y: number,
        label: string,
        v: string,
        t: string,
        color: string,
      ) => {
        say(g, label, 24, y, 34, DIM);
        say(g, v, 376, y, 42, color, "right", 700);
        say(g, t, 376, y + 34, 28, DIM, "right");
      };
      row(90, "AP", ap, apIn, GREEN);
      row(168, "PE", pe, peIn, low ? AMBER : GREEN);
      if (mate) words(g, mate);
      if (wide) return drawWide(g, wide);
      // The orbit from straight above, low point to the right, in a box 352 × 196 under the figures.
      const rMax =
        open || el.apoapsis > 40 * el.periapsis
          ? Math.max(6 * el.periapsis, 2.5 * o.radius, Math.hypot(...s.r) * 1.2)
          : el.apoapsis;
      const pts: [number, number][] = [];
      for (let i = 0; i <= 120; i++) {
        const a = -Math.PI + (i / 120) * 2 * Math.PI;
        const d = 1 + el.e * Math.cos(a);
        const r = el.p / d;
        if (d > 1e-3 && r <= rMax * 1.001)
          pts.push([r * Math.cos(a), r * Math.sin(a)]);
      }
      const all = pts.concat(mateRoom(mate, el, rMax));
      const xs = all.map((p) => p[0]).concat(-o.radius, o.radius);
      const ys = all.map((p) => Math.abs(p[1])).concat(o.radius);
      const x0 = Math.min(...xs);
      const x1 = Math.max(...xs);
      const k = Math.min(340 / (x1 - x0), (mate ? 80 : 94) / Math.max(...ys));
      const cx = W / 2 - ((x0 + x1) / 2) * k;
      const cy = mate ? 308 : 324;
      const at = (x: number, y: number) => [cx + x * k, cy - y * k] as const;
      const disc = (x: number, y: number, r: number, color: string) => {
        g.fillStyle = color;
        g.beginPath();
        g.arc(...at(x, y), r, 0, 7);
        g.fill();
      };
      disc(0, 0, Math.max(3, o.radius * k), "#2b5d8c");
      g.strokeStyle = low ? AMBER : GREEN;
      g.lineWidth = 3;
      g.beginPath();
      pts.forEach((p, i) =>
        i ? g.lineTo(...at(...p)) : g.moveTo(...at(...p)),
      );
      g.stroke();
      if (mate) drawMate(g, mate, el, at);
      const here = Math.hypot(...s.r);
      disc(here * Math.cos(nu), here * Math.sin(nu), 8, "#fff");
    },
  };
}
