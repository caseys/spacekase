/* global ctx, OffscreenCanvas */
// Flight recorder: the flight since launch, about once a game second, with a graph. Runs in a wall, as any added mod would:
// `ctx` only. The graph is drawn on a canvas of its own and handed over as a picture.
const METRICS = [
  { id: "altitude", name: "Altitude", unit: "m", col: 1 },
  { id: "speed", name: "Speed", unit: "m/s", col: 2 },
  { id: "climb", name: "Climb", unit: "m/s", col: 3 },
];
const MAX = 400; // samples kept: thinned by half when passed
const W = 260;
const H = 140;
const SHARP = 2; // the picture is drawn twice as big, so it stays sharp
// The game's colors, as they are in its style sheet.
const LOOK = {
  ink: "#e6efff",
  dim: "#8a9bb5",
  line: "rgba(120, 160, 210, 0.22)",
  cyan: "#59d2ff",
  orange: "#ffb347",
  yellow: "#ffd04a",
  figures: (px) => `500 ${px}px ui-monospace, Menlo, monospace`,
  words: (px) => `500 ${px}px system-ui, sans-serif`,
};

let samples = []; // [t, altitude, speed, climb]
let marks = []; // { t, kind: "stage" | "burnout" }
let step = 1; // game seconds between samples; doubles with each thinning
const chosen = () =>
  METRICS.find((m) => m.id === ctx.kept.settings.metric) ?? METRICS[0];

function fmt(v, unit, span = v) {
  const a = Math.abs(span);
  if (unit === "m")
    return a >= 10000 ? `${+(v / 1000).toFixed(1)} km` : `${Math.round(v)} m`;
  return a >= 10000 ? `${+(v / 1000).toFixed(1)} km/s` : `${Math.round(v)} m/s`;
}
/** Beside the graph there is room for a figure only. */
const axis = (v, unit, span) =>
  fmt(v, unit, span).replace(" km/s", "k").replace(" m/s", "").replace(" ", "");
const clock = (s) => {
  const m = Math.floor(s / 60);
  return m >= 60
    ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`
    : `${m}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
};
function niceStep(span, n) {
  const raw = span / n || 1;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const f = raw / pow;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * pow;
}

let changed = true; // something to draw and say anew
function record() {
  const now = ctx.ship.figures;
  const t = ctx.clock.time;
  if (!now || typeof t !== "number") return;
  if (samples.length && t < samples[0][0]) {
    samples = [];
    marks = [];
    step = 1;
  }
  const last = samples[samples.length - 1];
  if (last && t - last[0] < step) return;
  if (now.situation === "destroyed") return;
  if (now.situation === "on the pad") {
    if (samples.length) changed = true;
    samples = [];
    return;
  }
  samples.push([t, now.altitude, now.speed, now.climb]);
  changed = true;
  if (samples.length > MAX) {
    samples = samples.filter((_, i) => i % 2 === 0 || i === samples.length - 1);
    step *= 2;
  }
}
function mark(kind) {
  if (ctx.ship.figures) marks.push({ t: ctx.clock.time, kind });
  changed = true;
}

function save() {
  const rows = ["time_s,altitude_m,speed_ms,climb_ms,event"];
  const t0 = samples[0]?.[0] ?? 0;
  samples.forEach((s, i) => {
    const next = samples[i + 1]?.[0] ?? Infinity;
    const ev = marks
      .filter((m) => m.t >= s[0] && m.t < next)
      .map((m) => m.kind)
      .join(" ");
    rows.push(
      [s[0] - t0, s[1], s[2], s[3]].map((n) => +n.toFixed(2)).join(",") +
        "," +
        ev,
    );
  });
  ctx.kept
    .download({ name: "flight-record.csv", text: rows.join("\n") })
    .catch((e) => ctx.screen.message({ text: `Not saved: ${e.message}` }));
}

const canvas = new OffscreenCanvas(W * SHARP, H * SHARP);
function draw() {
  const m = chosen();
  const g = canvas.getContext("2d");
  g.setTransform(SHARP, 0, 0, SHARP, 0, 0);
  g.clearRect(0, 0, W, H);
  g.font = LOOK.figures(10);
  if (samples.length < 2) {
    g.fillStyle = LOOK.dim;
    g.textAlign = "center";
    g.fillText("Starts at liftoff", W / 2, H / 2);
    return;
  }
  const t0 = samples[0][0];
  const t1 = samples[samples.length - 1][0];
  let lo = Math.min(0, ...samples.map((s) => s[m.col]));
  let hi = Math.max(...samples.map((s) => s[m.col]));
  if (hi - lo < 1) hi = lo + 1;
  const ys = niceStep(hi - lo, 3);
  lo = Math.floor(lo / ys) * ys;
  hi = Math.ceil(hi / ys) * ys;
  const L = 44;
  const R = W - 6;
  const T = 8;
  const B = H - 28;
  const X = (t) => L + ((t - t0) / (t1 - t0 || 1)) * (R - L);
  const Y = (val) => B - ((val - lo) / (hi - lo)) * (B - T);
  g.lineWidth = 1;
  g.textAlign = "right";
  g.textBaseline = "middle";
  for (let y = lo; y <= hi + ys / 2; y += ys) {
    g.strokeStyle = LOOK.line;
    g.beginPath();
    g.moveTo(L, Math.round(Y(y)) + 0.5);
    g.lineTo(R, Math.round(Y(y)) + 0.5);
    g.stroke();
    g.fillStyle = LOOK.dim;
    g.fillText(axis(y, m.unit, hi - lo), L - 4, Y(y));
  }
  g.textAlign = "center";
  g.textBaseline = "top";
  const xs = niceStep((t1 - t0) / 60, 3) * 60;
  for (let t = 0; t <= t1 - t0; t += Math.max(xs, 1)) {
    if (X(t0 + t) > R - 12) break;
    g.fillStyle = LOOK.dim;
    g.fillText(clock(t), X(t0 + t), B + 5);
  }
  g.strokeStyle = LOOK.cyan;
  g.lineWidth = 1.5;
  g.beginPath();
  samples.forEach((s, i) =>
    i ? g.lineTo(X(s[0]), Y(s[m.col])) : g.moveTo(X(s[0]), Y(s[m.col])),
  );
  g.stroke();
  g.lineWidth = 1;
  for (const k of marks) {
    if (k.t < t0) continue;
    g.strokeStyle = k.kind === "stage" ? LOOK.orange : LOOK.yellow;
    g.beginPath();
    g.moveTo(X(k.t), T);
    g.lineTo(X(k.t), B);
    g.stroke();
  }
  g.fillStyle = LOOK.ink;
  g.textAlign = "left";
  g.textBaseline = "alphabetic";
  g.font = LOOK.words(10);
  g.fillText(
    `${m.name}${m.unit === "m" ? "" : `, ${m.unit}`} · time since liftoff`,
    L,
    H - 3,
  );
}

let shown = "";
/** Say the panel again, and its picture, if anything changed. At most twice a second. */
function show() {
  const flying = !!ctx.ship.figures;
  if (changed) {
    changed = false;
    if (flying) {
      draw();
      ctx.screen.set("pictures", {
        images: { graph: canvas.transferToImageBitmap() },
      });
    }
  }
  const m = chosen();
  const last = samples[samples.length - 1];
  const rows = [
    {
      kind: "choice",
      id: "metric",
      label: "Graph",
      value: m.id,
      options: METRICS.map(({ id, name }) => ({ id, name })),
    },
    {
      kind: "value",
      label: "Now",
      value: last ? fmt(last[m.col], m.unit) : "–",
    },
  ];
  if (last) rows.push({ kind: "button", id: "save", label: "Save as CSV" });
  const panels = flying
    ? [
        {
          id: "graph",
          title: "Flight recorder",
          in: ["flight", "map"],
          about: [
            "The flight since launch, recorded all the time, about once a game second and thinned out as it grows.",
            "The lines: staging (orange) and burnout (yellow). Speed is over the ground.",
          ],
          rows,
          picture: "graph",
          size: [W, H],
        },
      ]
    : [];
  const text = JSON.stringify([panels, samples.length, last?.[0]]);
  if (text === shown) return;
  shown = text;
  ctx.screen.set("panel", { panels });
}

ctx.mod.on("begin", () => {
  ctx.ship.on("launch", () => {
    samples = [];
    marks = [];
    step = 1;
    changed = true;
  });
  ctx.ship.on("stage", () => mark("stage"));
  ctx.ship.on("burnout", () => mark("burnout"));
  ctx.screen.on("press", (e) => {
    if (e.id === "metric") {
      ctx.kept.settings.metric = e.value;
      ctx.kept.save();
      changed = true;
    } else if (e.id === "save") save();
    show();
  });
  // Twice a second is plenty for a sample a game second apart.
  setInterval(() => {
    record();
    show();
  }, 500);
});
