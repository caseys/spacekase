import type { Compiled } from "../vessel/craft";
import { planeFacts } from "../vessel/plane";
import {
  cross,
  dot,
  len,
  norm,
  qRotate,
  type Quat,
  type Vec3,
} from "../sim/vec";
import {
  AMBER,
  DIM,
  RED,
  W,
  say,
  type PageId,
  type Readings,
  type Sheet,
} from "./cockpitPages";
import { eastHere } from "../sim/north";

/**
 * The dials of an aeroplane, for the screen beside the ball (which is its horizon) and under the climb needle:
 * air speed, altitude, turn and slip, and the compass.
 */
export interface AirNow {
  /** Through the air, m/s, world axes. */ vel: Vec3;
  /** How fast its way over the ground turns to the right, degrees a second. */ turn: number;
  /** The slowest it flies at home, full, m/s. */ stall: number;
}
const stalls = new WeakMap<Compiled, number | null>();
/** What an aeroplane's dials need to know; null: this ship has no wings to fly on. */
export function airNow(
  c: Compiled,
  s: { t: number; r: Vec3 },
  vel: Vec3,
): AirNow | null {
  let stall = stalls.get(c);
  if (stall === undefined)
    stalls.set(c, (stall = planeFacts(c)?.stall ?? null));
  if (stall === null) return null;
  const dt = s.t - was.t;
  if (dt < 0 || dt > 5) was = { t: s.t, vel, turn: 0 };
  else if (dt > 0.05) {
    const both = len(was.vel) * len(vel);
    const now =
      both > 25
        ? (-dot(cross(was.vel, vel), norm(s.r)) / both / dt) * (180 / Math.PI)
        : 0;
    const ease = 1 - Math.exp(-3 * dt); // a needle has some weight
    was = { t: s.t, vel, turn: was.turn + (now - was.turn) * ease };
  }
  return { vel, turn: was.turn, stall };
}
/** The moment before, for how fast it turns. */
let was: { t: number; vel: Vec3; turn: number } = {
  t: -Infinity,
  vel: [0, 0, 0],
  turn: 0,
};

/** A plane has its dials where a rocket has the map of its orbit, until somebody chooses another page. */
export function dialsFirst(pages: PageId[], cabin: object) {
  const plane =
    "open" in cabin && (cabin.open === "jet" || cabin.open === "cockpit");
  if (pages[0] === (plane ? "MAP" : "GAUGES"))
    pages[0] = plane ? "GAUGES" : "MAP";
}

type G = CanvasRenderingContext2D;
const TAU = Math.PI * 2;
const R = 98;
const FACE = "#11161c";
const INK = "#e9eef2";
/** Clockwise from the top. */
const on = (x: number, y: number, a: number, r: number): [number, number] => [
  x + Math.sin(a) * r,
  y - Math.cos(a) * r,
];
function face(g: G, x: number, y: number) {
  g.beginPath();
  g.arc(x, y, R, 0, TAU);
  g.fillStyle = FACE;
  g.fill();
  g.strokeStyle = "#4b5561";
  g.lineWidth = 4;
  g.stroke();
}
function tick(
  g: G,
  x: number,
  y: number,
  a: number,
  long: number,
  wide = 3,
  color = INK,
) {
  g.beginPath();
  g.moveTo(...on(x, y, a, R - 6));
  g.lineTo(...on(x, y, a, R - 6 - long));
  g.strokeStyle = color;
  g.lineWidth = wide;
  g.stroke();
}
function hand(
  g: G,
  x: number,
  y: number,
  a: number,
  long: number,
  wide: number,
  color = "#fff",
) {
  const [tx, ty] = on(x, y, a, long);
  const [lx, ly] = on(x, y, a - Math.PI / 2, wide);
  const [rx, ry] = on(x, y, a + Math.PI / 2, wide);
  g.beginPath();
  g.moveTo(lx, ly);
  g.lineTo(tx, ty);
  g.lineTo(rx, ry);
  g.closePath();
  g.fillStyle = color;
  g.fill();
  g.beginPath();
  g.arc(x, y, 8, 0, TAU);
  g.fillStyle = "#c9d0d8";
  g.fill();
}
const number = (g: G, x: number, y: number, a: number, text: string) => {
  const [tx, ty] = on(x, y, a, R - 33);
  say(g, text, tx, ty + 9, 26, INK, "center", 700);
};
const under = (g: G, x: number, y: number, text: string, color = DIM) =>
  say(g, text, x, y + 44, 26, color, "center", 700);

/** Round numbers for the end of the air speed's scale: five times what it stalls at, or past what it does. */
const ENDS = [100, 200, 300, 400, 600, 800, 1200, 2000, 4000, 8000];
const FROM = -2.4;
const SPAN = 4.8;
function airSpeed(g: G, x: number, y: number, v: number, stall: number) {
  const end = endOf(v, stall);
  const at = (k: number) => FROM + SPAN * Math.min(1, k / end);
  face(g, x, y);
  // Too slow to fly, and fast enough to.
  for (const [a, b, color] of [
    [0, stall, RED],
    [stall, end, "#3f9d62"],
  ] as const) {
    g.beginPath();
    g.arc(x, y, R - 9, at(a) - Math.PI / 2, at(b) - Math.PI / 2);
    g.strokeStyle = color;
    g.lineWidth = 7;
    g.stroke();
  }
  for (let i = 0; i <= 20; i++)
    tick(g, x, y, at((i * end) / 20), i % 5 ? 8 : 16);
  for (let i = 0; i <= 4; i++)
    number(g, x, y, at((i * end) / 4), `${(i * end) / 4}`);
  under(g, x, y, "m/s");
  hand(g, x, y, at(v), R - 16, 6);
}
const endOf = (v: number, stall: number) =>
  ENDS.find((e) => e >= 4.5 * stall && e >= v) ?? ENDS[ENDS.length - 1];

/** The long hand goes round once in 1,000 m, the short one in 10,000. */
function altitude(g: G, x: number, y: number, alt: number) {
  face(g, x, y);
  for (let i = 0; i < 50; i++)
    tick(g, x, y, (i / 50) * TAU, i % 5 ? 7 : 15, i % 5 ? 2 : 3);
  for (let i = 0; i < 10; i += 2) number(g, x, y, (i / 10) * TAU, `${i}`);
  say(g, "ALT", x, y + 44, 26, DIM, "center", 700);
  hand(g, x, y, (alt / 10_000) * TAU, R - 48, 9, AMBER);
  hand(g, x, y, (alt / 1000) * TAU, R - 16, 5);
}

/** The little plane leans as it turns: to the mark, and it is round in two minutes. The ball runs to the side it slips to. */
function turning(g: G, x: number, y: number, rate: number, slip: number) {
  face(g, x, y);
  const lean = 0.35;
  for (const s of [-1, 1]) {
    tick(g, x, y, (s * Math.PI) / 2, 14, 5);
    tick(g, x, y, s * (Math.PI / 2 + lean), 14, 5);
  }
  say(g, "L", x - 58, y + 58, 26, INK, "center", 700);
  say(g, "R", x + 58, y + 58, 26, INK, "center", 700);
  g.save();
  g.translate(x, y - 12);
  g.rotate(Math.max(-0.8, Math.min(0.8, (rate / 3) * lean)));
  g.fillStyle = "#fff";
  g.fillRect(-64, -3, 128, 7);
  g.fillRect(-4, -20, 8, 20);
  g.fillRect(-18, -18, 36, 5);
  g.beginPath();
  g.arc(0, 0, 11, 0, TAU);
  g.fill();
  g.restore();
  // The tube with its ball.
  g.beginPath();
  g.roundRect(x - 40, y + 36, 80, 24, 12);
  g.fillStyle = "#d9dfd0";
  g.fill();
  g.fillStyle = "#1b222a";
  for (const s of [-1, 1]) g.fillRect(x + s * 14 - 1.5, y + 36, 3, 24);
  g.beginPath();
  g.arc(x + slip * 27, y + 48, 10, 0, TAU);
  g.fill();
}

const WINDS = ["N", "E", "S", "W"];
/** The card turns under the plane: what is at the top is ahead. */
function compass(g: G, x: number, y: number, heading: number) {
  face(g, x, y);
  const h = (heading * Math.PI) / 180;
  for (let i = 0; i < 36; i++)
    tick(g, x, y, (i / 36) * TAU - h, i % 3 ? 7 : 15, i % 3 ? 2 : 4);
  WINDS.forEach((text, i) => {
    const a = (i / 4) * TAU - h;
    const [tx, ty] = on(x, y, a, R - 38);
    g.save();
    g.translate(tx, ty);
    g.rotate(a);
    say(g, text, 0, 12, 36, text === "N" ? AMBER : INK, "center", 700);
    g.restore();
  });
  g.beginPath();
  g.moveTo(x, y - R + 24);
  g.lineTo(x - 9, y - R + 4);
  g.lineTo(x + 9, y - R + 4);
  g.closePath();
  g.fillStyle = AMBER;
  g.fill();
  // The plane, from above.
  g.fillStyle = "#fff";
  g.fillRect(x - 3.5, y - 34, 7, 62);
  g.fillRect(x - 30, y - 10, 60, 8);
  g.fillRect(x - 13, y + 20, 26, 6);
}

/** Heading, degrees; turn, the same a second, to the right; slip, −1 to 1, to the right. ahead is +Y and the pilot's up −Z (Readings.q). */
export function motion(q: Quat, r: Vec3, a: AirNow) {
  const up = norm(r);
  const nose = qRotate(q, [0, 1, 0]);
  const right = qRotate(q, [-1, 0, 0]);
  const east = norm(eastHere(up));
  const north = cross(up, east);
  const deg = 180 / Math.PI;
  const v = len(a.vel);
  return {
    heading: (Math.atan2(dot(nose, east), dot(nose, north)) * deg + 360) % 360,
    rate: a.turn,
    slip: v > 5 ? Math.max(-1, Math.min(1, (dot(a.vel, right) / v) * 6)) : 0,
  };
}
export function gaugesPage(s: Readings): Sheet {
  const a = s.air();
  if (!a)
    return {
      key: "none",
      paint: (g) => say(g, "NO WINGS", W / 2, 220, 34, AMBER, "center"),
    };
  const v = len(a.vel);
  const { heading, rate, slip } = motion(s.q, s.r, a);
  return {
    key: [Math.round(heading * 2), rate.toFixed(1), slip.toFixed(2)].join(),
    // The two that are flown by have a canvas each (Quick, cockpitPages.ts).
    quick: [
      {
        x: 0,
        y: 8,
        w: 200,
        h: 200,
        key: `${Math.round(v * 2)} ${a.stall}`,
        paint: (g) => airSpeed(g, 101, 108, v, a.stall),
      },
      {
        x: 200,
        y: 8,
        w: 200,
        h: 200,
        key: `${Math.round(s.alt)}`,
        paint: (g) => altitude(g, 299, 108, s.alt),
      },
    ],
    paint: (g) => {
      turning(g, 101, 324, rate, slip);
      compass(g, 299, 324, heading);
    },
  };
}
