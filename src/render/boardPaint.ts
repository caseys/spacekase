/**
 * What is painted on the cockpit's boards (consoles.ts), in mm, y down: the symbols on their keys, the keys, and the
 * sub-plates that hold a group of them. Bright things glow: keep what isn't writing dark.
 */
type G = CanvasRenderingContext2D;
const INK = "#e2e7ec";
const DIM = "#8d97a3";
const SWEEP = (135 * Math.PI) / 180;
const font = (g: G, mm: number) => {
  g.font = `700 ${mm}px ui-sans-serif, system-ui, sans-serif`;
};

// ---- Symbols, in a box from -1 to 1 ---------------------------------------------------------------
const line = (g: G, a: number, b: number, c: number, d: number) => {
  g.beginPath();
  g.moveTo(a, b);
  g.lineTo(c, d);
  g.stroke();
};
const ring = (g: G, x: number, y: number, r: number) => {
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.stroke();
};
const dot = (g: G, x: number, y: number, r: number) => {
  g.beginPath();
  g.arc(x, y, r, 0, 7);
  g.fill();
};
const head = (g: G, x: number, y: number, a: number, s = 0.42) => {
  g.save();
  g.translate(x, y);
  g.rotate(a);
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(-s, -s * 0.62);
  g.lineTo(-s, s * 0.62);
  g.closePath();
  g.fill();
  g.restore();
};
const arrow = (
  g: G,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  s = 0.42,
) => {
  const a = Math.atan2(y2 - y1, x2 - x1);
  line(g, x1, y1, x2 - Math.cos(a) * s * 0.7, y2 - Math.sin(a) * s * 0.7);
  head(g, x2, y2, a, s);
};
const tri = (g: G, tip: number, base: number, h: number) => {
  g.beginPath();
  g.moveTo(tip, 0);
  g.lineTo(base, -h);
  g.lineTo(base, h);
  g.closePath();
  g.fill();
};
const poly = (g: G, pts: number[][], close = true, fill = false) => {
  g.beginPath();
  for (const [x, y] of pts) g.lineTo(x, y);
  if (close) g.closePath();
  if (fill) g.fill();
  else g.stroke();
};
const SYM = {
  hold(g: G) {
    ring(g, 0, 0, 0.5);
    dot(g, 0, 0, 0.14);
    [
      [0, -1],
      [0, 1],
      [-1, 0],
      [1, 0],
    ].forEach(([x, y]) => line(g, x * 0.75, y * 0.75, x, y));
  },
  prograde(g: G) {
    dot(g, -0.72, 0, 0.17);
    arrow(g, -0.45, 0, 0.98, 0);
  },
  retro(g: G) {
    ring(g, 0.72, 0, 0.17);
    arrow(g, 0.45, 0, -0.98, 0);
  },
  normal(g: G) {
    g.beginPath();
    g.ellipse(0, 0.55, 0.88, 0.28, 0, 0, 7);
    g.stroke();
    arrow(g, 0, 0.35, 0, -0.98);
  },
  antinormal(g: G) {
    g.beginPath();
    g.ellipse(0, -0.55, 0.88, 0.28, 0, 0, 7);
    g.stroke();
    arrow(g, 0, -0.35, 0, 0.98);
  },
  out(g: G) {
    ring(g, -0.52, 0.52, 0.3);
    arrow(g, -0.22, 0.22, 0.92, -0.92);
  },
  in(g: G) {
    ring(g, -0.52, 0.52, 0.3);
    arrow(g, 0.92, -0.92, -0.25, 0.25);
  },
  burn(g: G) {
    g.beginPath();
    g.arc(-0.1, 0.2, 0.62, -0.5 * Math.PI, 1.3 * Math.PI);
    g.stroke();
    dot(g, -0.1, -0.42, 0.18);
    arrow(g, -0.1, -0.42, 0.98, -0.42, 0.4);
  },
  target(g: G) {
    ring(g, 0, 0, 0.88);
    ring(g, 0, 0, 0.5);
    dot(g, 0, 0, 0.15);
  },
  level(g: G) {
    line(g, -0.98, 0, -0.36, 0);
    line(g, 0.36, 0, 0.98, 0);
    ring(g, 0, 0, 0.2);
    g.save();
    g.setLineDash([0.22, 0.2]);
    line(g, -0.7, 0.62, 0.7, 0.62);
    g.restore();
  },
  detranslate(g: G) {
    dot(g, 0, 0, 0.17);
    arrow(g, -0.98, 0, -0.3, 0, 0.4);
    arrow(g, 0.98, 0, 0.3, 0, 0.4);
  },
  stopspin(g: G) {
    g.beginPath();
    g.arc(0, 0, 0.78, -0.35 * Math.PI, 1.1 * Math.PI);
    g.stroke();
    const a = 1.1 * Math.PI;
    head(
      g,
      Math.cos(a) * 0.78,
      Math.sin(a) * 0.78,
      Math.atan2(Math.cos(a), -Math.sin(a)),
      0.4,
    );
    g.fillRect(-0.27, -0.27, 0.54, 0.54);
  },
  land(g: G) {
    arrow(g, 0, -0.95, 0, 0.32, 0.45);
    line(g, -0.85, 0.78, 0.85, 0.78);
  },
  sasoff(g: G) {
    ring(g, 0, 0, 0.55);
    dot(g, 0, 0, 0.14);
    line(g, -0.85, 0.85, 0.85, -0.85);
  },
  map(g: G) {
    ring(g, 0, 0, 0.42);
    g.beginPath();
    g.ellipse(0, 0, 0.98, 0.4, -0.45, 0, 7);
    g.stroke();
    dot(g, 0.62, -0.57, 0.14);
  },
  circap(g: G) {
    ring(g, 0, 0.12, 0.72);
    dot(g, 0, -0.6, 0.27);
  },
  circpe(g: G) {
    ring(g, 0, -0.12, 0.72);
    dot(g, 0, 0.6, 0.27);
  },
  autoburn(g: G) {
    ring(g, 0, 0, 0.88);
    poly(
      g,
      [
        [-0.25, -0.42],
        [0.48, 0],
        [-0.25, 0.42],
      ],
      true,
      true,
    );
  },
  next(g: G) {
    ring(g, -0.4, 0, 0.52);
    dot(g, -0.4, 0, 0.13);
    poly(
      g,
      [
        [0.5, -0.5],
        [0.95, 0],
        [0.5, 0.5],
      ],
      false,
    );
  },
  flylevel(g: G) {
    line(g, -0.98, 0.12, -0.3, 0.12);
    line(g, 0.3, 0.12, 0.98, 0.12);
    poly(
      g,
      [
        [-0.3, 0.12],
        [0, -0.5],
        [0.3, 0.12],
      ],
      false,
    );
    g.save();
    g.setLineDash([0.22, 0.2]);
    line(g, -0.7, 0.68, 0.7, 0.68);
    g.restore();
  },
  brake(g: G) {
    ring(g, 0, 0, 0.36);
    g.beginPath();
    g.arc(0, 0, 0.76, -0.3 * Math.PI, 0.3 * Math.PI);
    g.stroke();
    g.beginPath();
    g.arc(0, 0, 0.76, 0.7 * Math.PI, 1.3 * Math.PI);
    g.stroke();
  },
  slower(g: G) {
    tri(g, -0.98, -0.2, 0.6);
    tri(g, -0.2, 0.58, 0.6);
  },
  faster(g: G) {
    tri(g, 0.98, 0.2, 0.6);
    tri(g, 0.2, -0.58, 0.6);
  },
  warpto(g: G) {
    arrow(g, -0.98, 0, 0.5, 0, 0.5);
    line(g, 0.88, -0.7, 0.88, 0.7);
  },
  settings(g: G) {
    ring(g, 0, 0, 0.42);
    g.save();
    g.lineWidth = 0.3;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * 2 * Math.PI;
      line(
        g,
        Math.cos(a) * 0.66,
        Math.sin(a) * 0.66,
        Math.cos(a) * 0.9,
        Math.sin(a) * 0.9,
      );
    }
    g.restore();
  },
  radio(g: G) {
    poly(g, [
      [-0.95, -0.3],
      [-0.55, -0.3],
      [-0.15, -0.7],
      [-0.15, 0.7],
      [-0.55, 0.3],
      [-0.95, 0.3],
    ]);
    g.beginPath();
    g.arc(-0.15, 0, 0.45, -0.6, 0.6);
    g.stroke();
    g.beginPath();
    g.arc(-0.15, 0, 0.82, -0.6, 0.6);
    g.stroke();
  },
  shipview(g: G) {
    g.beginPath();
    g.moveTo(0, -0.98);
    g.quadraticCurveTo(0.52, -0.4, 0.36, 0.5);
    g.lineTo(-0.36, 0.5);
    g.quadraticCurveTo(-0.52, -0.4, 0, -0.98);
    g.stroke();
    poly(
      g,
      [
        [0.36, 0.05],
        [0.72, 0.72],
        [0.36, 0.5],
      ],
      false,
    );
    poly(
      g,
      [
        [-0.36, 0.05],
        [-0.72, 0.72],
        [-0.36, 0.5],
      ],
      false,
    );
    ring(g, 0, -0.2, 0.16);
  },
  outside(g: G) {
    ring(g, 0, 0, 0.82);
    g.beginPath();
    g.ellipse(0, -0.02, 0.52, 0.34, 0, 0, 7);
    g.stroke();
    line(g, -0.3, 0.55, 0.3, 0.55);
  },
  seat(g: G) {
    arrow(g, -0.95, -0.36, 0.95, -0.36, 0.4);
    arrow(g, 0.95, 0.36, -0.95, 0.36, 0.4);
  },
  panels(g: G) {
    g.strokeRect(-0.95, -0.7, 1.9, 1.0);
    line(g, -0.32, -0.7, -0.32, 0.3);
    line(g, 0.32, -0.7, 0.32, 0.3);
    line(g, -0.95, -0.2, 0.95, -0.2);
    line(g, 0, 0.3, 0, 0.8);
    line(g, -0.45, 0.8, 0.45, 0.8);
  },
  antennas(g: G) {
    g.beginPath();
    g.arc(0, -0.15, 0.7, 0.1 * Math.PI, 0.9 * Math.PI);
    g.stroke();
    line(g, 0, 0.55, 0, 0.95);
    dot(g, 0, -0.15, 0.12);
    g.beginPath();
    g.arc(0, -0.15, 0.36, -0.85 * Math.PI, -0.15 * Math.PI);
    g.stroke();
    g.beginPath();
    g.arc(0, -0.15, 0.62, -0.85 * Math.PI, -0.15 * Math.PI);
    g.stroke();
  },
  parachute(g: G) {
    g.beginPath();
    g.arc(0, 0.0, 0.95, Math.PI, 2 * Math.PI);
    g.stroke();
    for (const x of [-0.63, 0, 0.63]) {
      g.beginPath();
      g.arc(x, 0, 0.32, 0, Math.PI);
      g.stroke();
    }
    line(g, -0.95, 0, 0, 0.8);
    line(g, 0.95, 0, 0, 0.8);
    line(g, 0, 0.32, 0, 0.8);
    g.fillRect(-0.14, 0.78, 0.28, 0.22);
  },
  engine(g: G) {
    poly(g, [
      [-0.35, -0.9],
      [0.35, -0.9],
      [0.35, -0.3],
      [0.85, 0.6],
      [-0.85, 0.6],
      [-0.35, -0.3],
    ]);
    line(g, -0.4, 0.95, 0.4, 0.95);
  },
  sun(g: G) {
    ring(g, 0, 0, 0.35);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * 2 * Math.PI;
      line(
        g,
        Math.cos(a) * 0.58,
        Math.sin(a) * 0.58,
        Math.cos(a) * 0.9,
        Math.sin(a) * 0.9,
      );
    }
  },
  nose(g: G) {
    poly(g, [
      [0, -0.95],
      [0.55, 0.8],
      [0, 0.4],
      [-0.55, 0.8],
    ]);
  },
  nav(g: G) {
    ring(g, 0, 0, 0.85);
    poly(
      g,
      [
        [0.35, -0.35],
        [0.12, 0.12],
        [-0.35, 0.35],
        [-0.12, -0.12],
      ],
      true,
      true,
    );
  },
  steady(g: G) {
    line(g, -0.95, -0.3, 0.95, -0.3);
    line(g, -0.95, 0.3, 0.95, 0.3);
  },
  clock(g: G) {
    ring(g, 0, 0, 0.85);
    line(g, 0, 0, 0, -0.55);
    line(g, 0, 0, 0.4, 0.2);
  },
  cabin(g: G) {
    g.strokeRect(-0.9, -0.7, 1.8, 1.4);
    line(g, -0.9, 0.2, 0.9, 0.2);
  },
  actions(g: G) {
    for (const [x, y] of [
      [-0.5, -0.5],
      [0.5, -0.5],
      [-0.5, 0.5],
      [0.5, 0.5],
    ])
      ring(g, x, y, 0.32);
  },
};
export type Sym = keyof typeof SYM;
function sym(
  g: G,
  name: Sym,
  cx: number,
  cy: number,
  size: number,
  color: string,
  lw = 0.15,
) {
  g.save();
  g.translate(cx, cy);
  g.scale(size / 2, size / 2);
  g.strokeStyle = g.fillStyle = color;
  g.lineWidth = lw;
  g.lineCap = g.lineJoin = "round";
  SYM[name](g);
  g.restore();
}

// ---- Words ---------------------------------------------------------------------------------------
/** Spaced capitals, engraved. x: their left edge, or their middle. Returns the width. */
function spaced(
  g: G,
  text: string,
  x: number,
  y: number,
  mm: number,
  color: string,
  gap: number,
  mid = false,
) {
  font(g, mm);
  const ws = [...text].map((c) => g.measureText(c).width);
  const w = ws.reduce((a, b) => a + b, 0) + gap * (text.length - 1);
  let at = mid ? x - w / 2 : x;
  g.fillStyle = color;
  g.textAlign = "left";
  g.textBaseline = "middle";
  [...text].forEach((c, i) => {
    g.fillText(c, at, y);
    at += ws[i] + gap;
  });
  return w;
}
/** One line, made smaller until it fits. */
function legend(
  g: G,
  text: string,
  cx: number,
  cy: number,
  room: number,
  mm: number,
  color: string,
  min = 7,
) {
  for (font(g, mm); mm > min && g.measureText(text).width > room;)
    font(g, (mm -= 0.25));
  g.fillStyle = color;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, cx, cy, room);
}
/** A player's own name for something: on two lines where one is too short. */
function ownName(
  g: G,
  text: string,
  cx: number,
  cy: number,
  room: number,
  color: string,
) {
  font(g, 7.5);
  const words = text.split(" ");
  let n = words.length;
  while (n > 1 && g.measureText(words.slice(0, n).join(" ")).width > room) n--;
  const lines = [words.slice(0, n).join(" "), words.slice(n).join(" ")].filter(
    (x) => x,
  );
  g.fillStyle = color;
  g.textAlign = "center";
  g.textBaseline = "middle";
  lines.forEach((l, i) =>
    g.fillText(l, cx, cy + (i - (lines.length - 1) / 2) * 8.4, room),
  );
}
const box = (g: G, x: number, y: number, w: number, h: number, r: number) => {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
};

// ---- Keys and plates -----------------------------------------------------------------------------
/** stack: the symbol over the word. side: before it. badge: a number in a ring before a player's own name. big: the word alone. */
export interface Face {
  lay: "stack" | "side" | "badge" | "big";
  sym?: Sym;
  badge?: number;
}
/** A key as it is when off, on black: the shader turns it over when it is lit. (0, 0) its middle. */
export function paintFace(
  g: G,
  w: number,
  h: number,
  text: string,
  tint: string,
  { lay, sym: s, badge }: Face,
) {
  g.fillStyle = "#000";
  g.fillRect(-w / 2, -h / 2, w, h);
  g.globalAlpha = 0.42;
  g.strokeStyle = tint;
  g.lineWidth = 0.9;
  box(g, -w / 2 + 2.3, -h / 2 + 2.3, w - 4.6, h - 4.6, 3.5);
  g.stroke();
  g.globalAlpha = 1;
  if (lay === "big") return legend(g, text, 0, h * 0.03, w - 8, 17, tint, 10);
  if (lay === "stack") {
    if (s) sym(g, s, 0, -h * 0.2, Math.min(h * 0.46, 17), tint, 0.17);
    return legend(g, text, 0, h * 0.28, w - 8, 8, tint);
  }
  const size = lay === "badge" ? Math.min(h * 0.6, 17) : Math.min(h * 0.5, 17);
  const x = -w / 2 + 6 + size / 2;
  const from = x + size / 2 + 3;
  const room = w / 2 - 4 - from;
  if (lay === "badge") {
    g.strokeStyle = tint;
    g.lineWidth = 1.1;
    ring(g, x, 0, size / 2);
    legend(g, `${badge}`, x, size * 0.04, size - 4, size * 0.62, tint, 4);
    return ownName(g, text, from + room / 2, h * 0.02, room, tint);
  }
  if (s) sym(g, s, x, 0, size, tint, 0.17);
  legend(g, text, from + room / 2, h * 0.02, room, 8, tint);
}

/** A group of keys on a plate of its own. spokes: lines that cross behind them there. grille: a loudspeaker's slots: its middle, w, h. */
export interface Plate {
  sym?: Sym;
  spokes?: [number, number];
  grille?: [number, number, number, number];
}
/** x, y: its upper left corner. */
export function paintPlate(
  g: G,
  x: number,
  y: number,
  w: number,
  h: number,
  title: string,
  tint: string,
  { sym: s, spokes, grille }: Plate,
) {
  g.fillStyle = "#1c2026";
  box(g, x, y, w, h, 5);
  g.fill();
  g.strokeStyle = "rgba(0,0,0,0.55)";
  g.lineWidth = 1.1;
  g.stroke();
  g.globalAlpha = 0.4;
  g.strokeStyle = tint;
  g.lineWidth = 0.7;
  box(g, x + 0.9, y + 0.9, w - 1.8, h - 1.8, 4.2);
  g.stroke();
  g.globalAlpha = 1;
  if (spokes) {
    const [mx, my] = spokes;
    g.save();
    g.beginPath();
    g.rect(x + 3, y + 14, w - 6, h - 17);
    g.clip();
    g.globalAlpha = 0.3;
    g.lineWidth = 0.7;
    line(g, mx - 110, my, mx + 110, my);
    line(g, mx, my - 80, mx, my + 80);
    line(g, mx - 90, my - 56, mx + 90, my + 56);
    line(g, mx + 90, my - 56, mx - 90, my + 56);
    g.restore();
  }
  if (grille) {
    const [gx, gy, gw, gh] = grille;
    for (let i = 0; i < Math.floor(gh / 4.6); i++) {
      const yy = gy - gh / 2 + 2 + i * 4.6;
      g.fillStyle = "#050607";
      box(g, gx - gw / 2, yy, gw, 2, 1);
      g.fill();
      g.fillStyle = "rgba(255,255,255,0.07)";
      box(g, gx - gw / 2 + 1, yy + 2, gw - 2, 0.7, 0.3);
      g.fill();
    }
  }
  // Its name, and a line from there to its end.
  const at = x + (s ? 17 : 9);
  if (s) sym(g, s, x + 11, y + 8.3, 7.5, tint, 0.14);
  const tw = spaced(g, title, at, y + 8.6, 6.2, tint, 0.7);
  g.globalAlpha = 0.35;
  g.strokeStyle = tint;
  g.lineWidth = 0.6;
  line(g, at + tw + 6, y + 8.3, x + w - 9, y + 8.3);
  g.globalAlpha = 1;
}
/** The scale round a knob: from a small sun to a large one. */
export function paintKnob(
  g: G,
  x: number,
  y: number,
  label: string,
  ends?: [string, string],
) {
  g.strokeStyle = INK;
  g.lineCap = "round";
  for (let i = 0; i < 7; i++) {
    const a = ((i / 6) * 2 - 1) * SWEEP * 0.8;
    const from = 20 - i / 3;
    g.lineWidth = 0.5 + (i / 6) * 1.1;
    line(
      g,
      x + Math.sin(a) * from,
      y - Math.cos(a) * from,
      x + Math.sin(a) * 23,
      y - Math.cos(a) * 23,
    );
  }
  if (ends) {
    spaced(g, ends[0], x - 22, y + 16, 4.6, DIM, 0.3, true);
    spaced(g, ends[1], x + 22, y + 16, 4.6, INK, 0.3, true);
  } else {
    sym(g, "sun", x - 24, y + 14, 6, DIM, 0.12);
    sym(g, "sun", x + 24, y + 14, 9, INK, 0.13);
  }
  spaced(g, label, x, y + 28, 6, INK, 0.5, true);
}
/** A name on a small plate, set into the stripes round something dangerous. x: its middle, y: the stripes' upper edge. */
export function paintWarned(g: G, x: number, y: number, title: string) {
  const w = title.length * 4.8 + 22;
  g.fillStyle = "#1c2026";
  box(g, x - w / 2, y - 5, w, 11, 3);
  g.fill();
  g.strokeStyle = "rgba(0,0,0,0.6)";
  g.lineWidth = 0.8;
  g.stroke();
  sym(g, "engine", x - w / 2 + 7.5, y + 0.6, 7, INK, 0.14);
  spaced(g, title, x - w / 2 + 14, y + 0.9, 6.4, INK, 0.6);
}
/** A key with only a word, by a bar of its colour. */
export function paintKey(
  g: G,
  w: number,
  h: number,
  text: string,
  tint?: string,
) {
  g.fillStyle = "#000";
  g.fillRect(-w / 2, -h / 2, w, h);
  const bar = tint ? Math.min(5, w * 0.07) : 0;
  if (tint) {
    g.fillStyle = tint;
    g.beginPath();
    g.roundRect(-w / 2 + 2.5, -h / 2 + 3, bar, h - 6, bar / 2);
    g.fill();
  }
  g.fillStyle = tint ?? "#a3adb8";
  g.textAlign = "center";
  g.textBaseline = "middle";
  const room = w - 6 - 1.5 * bar;
  let mm = Math.min(13, h * 0.5);
  font(g, mm);
  while (mm > 4 && g.measureText(text).width > room) font(g, (mm -= 0.5));
  g.fillText(text, bar * 0.75, h * 0.04, room);
}
/** A bar of n lit blocks. from: where nothing is, 0..1. */
export function blocks(
  g: G,
  x: number,
  y: number,
  w: number,
  h: number,
  n: number,
  v: number,
  color: (f: number) => string,
  from = 0,
) {
  const a = Math.min(v, from);
  const b = Math.max(v, from);
  const step = w / n;
  for (let i = 0; i < n; i++) {
    const f = (i + 0.5) / n;
    const on = f > a && f < b;
    g.fillStyle = on ? color(f) : "#1e2b38";
    g.beginPath();
    g.roundRect(x + i * step, y, step * 0.72, h, 1);
    g.fill();
  }
}
