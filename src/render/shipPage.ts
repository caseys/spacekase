import {
  AMBER,
  DIM,
  FOOT,
  GREEN,
  RED,
  W,
  blank,
  say,
  type Key,
  type Readings,
  type Sheet,
  type Turn,
} from "./cockpitPages";
import { glitch, lookKey, STEADY, type Look } from "./glitch";

/** One part of the ship, side on: where it runs from and to (m, x across and y along the ship) and how wide it is at each end. */
export interface VesselPart {
  /** Its place in the ship's list. */ i: number;
  name: string;
  a: [number, number];
  b: [number, number];
  ra: number;
  rb: number;
  /** A tank's fill, 0..1. */ fuel: number | null;
  lit: boolean;
  /** 0..1 */ heat: number;
  broken: boolean;
}
/** A line of a part's menu: what to press has a use. */
export interface VesselLine {
  label: string;
  value: string;
  head?: boolean;
  use?: () => void;
}
export interface VesselNow {
  /** Nose first. */ parts: VesselPart[];
  menu(part: number): { title: string; lines: VesselLine[] };
}

const pc = (x: number) => Math.round(Math.max(0, Math.min(1, x)) * 100);
const cut = (s: string, n: number) =>
  s.length > n ? `${s.slice(0, n - 1)}…` : s;
const rgb = (hex: string) =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
/** A colour part of the way from one to another. */
const mix = (a: string, b: string, t: number) => {
  const [p, q] = [rgb(a), rgb(b)];
  return `rgb(${p.map((x, i) => Math.round(x + (q[i] - x) * t)).join()})`;
};

const TOP = 56;
/** (the page is 400 wide: W, read at draw time, since the two files import each other) */
const ROOM = { x0: 12, x1: 400 - 12, y0: TOP + 8, y1: 370 };
type Pt = [number, number];
interface Drawn {
  part: VesselPart;
  poly: Pt[];
  box: [number, number, number, number];
  dir: Pt;
}
/** The parts as they sit on the glass, scaled to fill the room there is. */
function lay(parts: VesselPart[]): Drawn[] {
  const shapes = parts.map((part) => {
    const dx = part.b[0] - part.a[0];
    const dy = part.b[1] - part.a[1];
    const n = Math.hypot(dx, dy) || 1;
    const dir: Pt = [dx / n, dy / n];
    const nx = -dir[1];
    const ny = dir[0];
    const poly: Pt[] = [
      [part.a[0] + nx * part.ra, part.a[1] + ny * part.ra],
      [part.b[0] + nx * part.rb, part.b[1] + ny * part.rb],
      [part.b[0] - nx * part.rb, part.b[1] - ny * part.rb],
      [part.a[0] - nx * part.ra, part.a[1] - ny * part.ra],
    ];
    return { part, poly, dir };
  });
  const xs = shapes.flatMap((s) => s.poly.map((p) => p[0]));
  const ys = shapes.flatMap((s) => s.poly.map((p) => p[1]));
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
  const w = ROOM.x1 - ROOM.x0;
  const h = ROOM.y1 - ROOM.y0;
  const sc = Math.min(
    w / Math.max(0.1, x1 - x0),
    h / Math.max(0.1, y1 - y0),
    60,
  );
  const ox = (ROOM.x0 + ROOM.x1) / 2 - ((x0 + x1) / 2) * sc;
  const oy = (ROOM.y0 + ROOM.y1) / 2 + ((y0 + y1) / 2) * sc;
  return shapes.map(({ part, poly, dir }) => {
    const out = poly.map((p): Pt => [ox + p[0] * sc, oy - p[1] * sc]);
    const px = out.map((p) => p[0]);
    const py = out.map((p) => p[1]);
    return {
      part,
      poly: out,
      dir: [dir[0], -dir[1]],
      box: [Math.min(...px), Math.min(...py), Math.max(...px), Math.max(...py)],
    };
  });
}
/** Fingers are wide: a part is hit this far outside its outline. */
const REACH = 18;
const hit = (d: Drawn[], x: number, y: number): number | null => {
  let best: number | null = null;
  let near = Infinity;
  for (const s of d) {
    const [a, b, c, e] = s.box;
    if (x < a - REACH || x > c + REACH || y < b - REACH || y > e + REACH)
      continue;
    const dist = Math.hypot(x - (a + c) / 2, y - (b + e) / 2);
    if (dist < near) {
      near = dist;
      best = s.part.i;
    }
  }
  return best;
};

const path = (g: CanvasRenderingContext2D, poly: Pt[]) => {
  g.beginPath();
  poly.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
};
const BASE = "#2c3a4b";
function drawPart(
  g: CanvasRenderingContext2D,
  { part, poly, box, dir }: Drawn,
  picked: boolean,
) {
  const heat = Math.min(1, part.heat);
  path(g, poly);
  g.fillStyle = part.lit ? AMBER : mix(BASE, "#d8442f", heat);
  g.fill();
  if (part.fuel !== null && part.fuel > 0) {
    g.save();
    g.clip();
    g.fillStyle = part.fuel < 0.15 ? RED : "#3f9a6a";
    const top = box[3] - (box[3] - box[1]) * part.fuel;
    g.fillRect(box[0], top, box[2] - box[0], box[3] - top);
    g.restore();
  }
  if (part.lit) {
    // the flame trails off the lower end
    const aLow = poly[0][1] + poly[3][1] > poly[1][1] + poly[2][1];
    const [p, q] = aLow ? [poly[0], poly[3]] : [poly[1], poly[2]];
    const sign = aLow ? -1 : 1;
    const long = Math.max(
      16,
      Math.hypot(box[2] - box[0], box[3] - box[1]) * 0.7,
    );
    g.fillStyle = "#ffe0a0";
    g.beginPath();
    g.moveTo(p[0], p[1]);
    g.lineTo(q[0], q[1]);
    g.lineTo(
      (p[0] + q[0]) / 2 + sign * dir[0] * long,
      (p[1] + q[1]) / 2 + sign * dir[1] * long,
    );
    g.closePath();
    g.fill();
  }
  path(g, poly);
  g.lineJoin = "round";
  g.strokeStyle = part.broken ? RED : "#56677d";
  g.lineWidth = part.broken ? 4 : 2;
  g.stroke();
  if (picked) {
    g.strokeStyle = "#ffffff";
    g.lineWidth = 5;
    g.stroke();
  }
}

/** The four readouts at the foot of the diagram. */
function strip(g: CanvasRenderingContext2D, s: Readings, looks: Look[]) {
  const f = pc(s.fuel);
  const h = pc(s.heat);
  const load = s.stress > 0.7;
  const row = (
    x: number,
    y: number,
    text: string,
    color: string,
    l: Look = STEADY,
  ) => {
    g.save();
    g.translate(l.dx * 10, l.dy * 5);
    g.globalAlpha = 1 - l.dim;
    say(g, l.out ? text.replace(/[\d.%]+$/, "--") : text, x, y, 26, color);
    g.restore();
  };
  g.fillStyle = "#1d2733";
  g.fillRect(0, 378, W, 2);
  row(16, 406, `FUEL ${f}%`, f < 10 ? RED : GREEN, looks[0]);
  row(208, 406, `THR ${pc(s.throttle)}%`, AMBER);
  row(16, 434, `HEAT ${h}%`, h > 75 ? RED : h > 40 ? AMBER : GREEN, looks[1]);
  row(
    208,
    434,
    load ? "HULL LOAD!" : `G ${s.g.toFixed(1)}`,
    load || s.g > 6 ? RED : GREEN,
    looks[2],
  );
}

const ROW = 44;
const SHOWN = 8;
/** The lines of a menu as the rows to show: a long note takes two. at: which control it is, if it is one. */
function rowsOf(lines: VesselLine[]) {
  let n = 0;
  return lines.flatMap((l) => {
    if (l.use) return [{ text: l.label, value: l.value, at: n++ }];
    if (l.value) return [{ text: l.label, value: l.value, at: -1 }];
    const words = l.label.split(" ");
    const out: string[] = [""];
    for (const w of words) {
      const last = out[out.length - 1];
      if (last && (last + " " + w).length > 22 && out.length < 2) out.push(w);
      else out[out.length - 1] = last ? `${last} ${w}` : w;
    }
    return out.map((text) => ({ text, value: "", at: -1, head: l.head }));
  });
}

export function shipPage(s: Readings, turn: Turn): Sheet {
  const now = performance.now() / 1000;
  const looks = [
    glitch("fuel", s.faults.fuel, now, 0),
    glitch("heat", s.faults.heat, now, 0),
    glitch("hull", s.faults.hull, now, 0),
  ];
  const v = s.vessel();
  if (!v.parts.length) return blank("none", ["NO PARTS"]);
  const at = Math.max(
    0,
    v.parts.findIndex((p) => p.i === turn.pick),
  );
  const picked = v.parts[at];
  turn.pick = picked.i;
  const go = (by: number) => () => {
    turn.pick = v.parts[(at + by + v.parts.length) % v.parts.length].i;
  };
  if (!turn.inMenu) {
    const d = lay(v.parts);
    const keys: Key[] = [
      { label: "PREV", act: "mod", run: go(-1) },
      { label: "NEXT", act: "mod", run: go(1) },
      {
        label: "MENU",
        act: "mod",
        run: () => {
          turn.inMenu = true;
          turn.row = 0;
        },
      },
    ];
    return {
      key: [
        "d",
        picked.i,
        f2(looks),
        pc(s.fuel),
        pc(s.throttle),
        Math.round(s.heat * 20),
        s.stress > 0.7,
        Math.round(s.g * 10),
        ...v.parts.map((p) =>
          [
            p.i,
            p.lit ? 1 : 0,
            p.broken ? 1 : 0,
            p.fuel === null ? "" : Math.round(p.fuel * 50),
            Math.round(p.heat * 20),
          ].join(":"),
        ),
      ].join(),
      keys,
      press: (x, y) => {
        const i = y < ROOM.y1 + REACH ? hit(d, x, y) : null;
        if (i === null) return false;
        turn.pick = i;
        return true;
      },
      paint: (g) => {
        say(g, cut(picked.name, 20), W / 2, 40, 30, GREEN, "center", 700);
        for (const x of d) drawPart(g, x, x.part.i === picked.i);
        strip(g, s, looks);
      },
    };
  }
  const { title, lines } = v.menu(picked.i);
  const rows = rowsOf(lines);
  const n = rows.filter((r) => r.at >= 0).length;
  const row = n ? Math.min(Math.max(0, turn.row ?? 0), n - 1) : 0;
  turn.row = row;
  const sel = Math.max(
    0,
    rows.findIndex((r) => r.at === row),
  );
  const from = Math.max(0, Math.min(sel - 3, rows.length - SHOWN));
  const shown = rows.slice(from, from + SHOWN);
  const press = (r: number) => lines.filter((l) => l.use)[r]?.use?.();
  const back = () => {
    turn.inMenu = false;
  };
  const keys: Key[] = [
    {
      label: "UP",
      act: "mod",
      run: () => (turn.row = (row + n - 1) % Math.max(1, n)),
    },
    {
      label: "DOWN",
      act: "mod",
      run: () => (turn.row = (row + 1) % Math.max(1, n)),
    },
    { label: "USE", act: "mod", run: () => press(row) },
  ];
  return {
    key: [
      "m",
      picked.i,
      row,
      from,
      title,
      ...shown.map((r) => `${r.text}=${r.value}`),
    ].join("|"),
    keys,
    press: (x, y) => {
      if (y < TOP) return (back(), true);
      const r = shown[Math.floor((y - TOP - 6) / ROW)];
      if (!r || y >= FOOT) return false;
      if (r.at >= 0) {
        turn.row = r.at;
        press(r.at);
      }
      return true;
    },
    paint: (g) => {
      say(
        g,
        `< ${cut(title || picked.name, 18)}`,
        16,
        40,
        30,
        GREEN,
        "left",
        700,
      );
      if (!n) say(g, "NOTHING TO PRESS", W / 2, 400, 26, DIM, "center");
      shown.forEach((r, i) => {
        const y = TOP + 6 + i * ROW;
        const on = r.at === row && r.at >= 0;
        if (on) {
          g.fillStyle = "#24513a";
          g.fillRect(8, y, W - 16, ROW - 4);
        }
        const color = on ? GREEN : r.at >= 0 ? "#c3ccd8" : DIM;
        const left = r.value ? cut(r.text, 13) : cut(r.text, 22);
        say(g, left, 16, y + 31, 28, color);
        if (r.value)
          say(
            g,
            cut(r.value, 8),
            W - 16,
            y + 31,
            28,
            on ? GREEN : AMBER,
            "right",
          );
      });
    },
  };
}
const f2 = (l: Look[]) => l.map(lookKey).join("");
