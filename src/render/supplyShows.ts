import { blocks } from "./boardPaint";
import {
  AMBER,
  BLUE,
  DIM,
  GREEN,
  INK,
  RED,
  SAND,
  TEAL,
  VIOLET,
  figure,
  font,
  mono,
  num,
  said,
  tag,
  type Deck,
} from "./consoles";

type G = CanvasRenderingContext2D;
const BRIGHT = "#eef4f8";
const RULE = "#2b3946";
/** Red when nearly gone, amber when low. */
const warned = (v: number, color: string) =>
  v < 0.1 ? RED : v < 0.25 ? AMBER : color;
const rule = (g: G, w: number, y: number) => {
  g.strokeStyle = RULE;
  g.lineWidth = 0.8;
  g.beginPath();
  g.moveTo(8, y);
  g.lineTo(w - 8, y);
  g.stroke();
};
/** One supply: its name and how much is left, over a bar of how full it is. */
interface Row {
  name: string;
  value: string;
  v: number;
  color: string;
  size: number;
}
function supply(g: G, w: number, y: number, tall: number, r: Row) {
  mono(g, r.size);
  const room = w - 22 - g.measureText(r.value).width;
  g.textAlign = "right";
  g.textBaseline = "middle";
  g.fillStyle = BRIGHT;
  g.fillText(r.value, w - 8, y + 5);
  font(g, 8);
  g.textAlign = "left";
  g.fillStyle = r.color;
  g.fillText(r.name, 8, y + 5.5, room);
  const c = r.color;
  blocks(g, 8, y + 12, w - 16, Math.min(9, tall - 18), 24, r.v, () => c);
}
/** The fuel of every stage, what is in the tanks of the one in use, and the rest of what the ship lives on. */
function carried(d: Deck): Row[] {
  const of = (k: string, name: string, color: string): Row[] =>
    said(d, k) === "NONE"
      ? []
      : [
          {
            name,
            value: said(d, k),
            v: num(d, k),
            color: warned(num(d, k), color),
            size: 13,
          },
        ];
  const fuel = of("fuel", "ALL FUEL", SAND);
  const tanks = fuel.length ? (d.stages?.list[0]?.tanks ?? []) : [];
  return [
    ...of("cabin", "CABIN AIR", BLUE),
    ...fuel,
    ...tanks.slice(0, 3).map((t) => ({
      name: t.name,
      value: t.amount,
      v: t.level,
      color: warned(t.level, t.oxidizer ? BLUE : SAND),
      size: 10.5,
    })),
    ...of("rcs", "RCS FUEL", VIOLET),
    ...of("battery", "BATTERY", GREEN),
    // Made against used: green while the battery fills, amber while it drains.
    ...(said(d, "made") === "NONE"
      ? []
      : [
          {
            name: "GENERATION",
            value: said(d, "made"),
            v: num(d, "power"),
            color: num(d, "power") < 0.5 ? AMBER : GREEN,
            size: 11,
          },
        ]),
  ];
}
export function supplies(g: G, w: number, h: number, d: Deck) {
  tag(g, "SUPPLIES", 8, 12, 8, TEAL);
  const top = 24;
  const rows = carried(d);
  const each = Math.min(34, (h - top - 4) / rows.length);
  rows.forEach((r, i) => supply(g, w, top + i * each, each, r));
}

export function stages(g: G, w: number, h: number, d: Deck) {
  const st = d.stages;
  const now = st?.list[0];
  const n = (v: number) => Math.round(v).toLocaleString("en-US");
  const x =
    8 +
    tag(
      g,
      now ? `STAGE ${now.n}` : "STAGES",
      8,
      12,
      8,
      now?.lit ? AMBER : SAND,
    ) +
    5;
  if (!st || !now) {
    font(g, 11);
    g.fillStyle = DIM;
    g.textAlign = "center";
    g.fillText("No stages left", w / 2, h / 2);
    return;
  }
  font(g, 8);
  g.fillStyle = INK;
  g.textAlign = "left";
  g.fillText(now.what, x, 12.5, w - x - 6);
  tag(g, "THIS STAGE", 8, 30, 7, GREEN);
  figure(g, `${n(now.dv)} m/s`, 8, 48, 19, w * 0.5 - 12, BRIGHT);
  tag(g, "ALL LEFT", w * 0.52, 30, 7, TEAL);
  figure(g, `${n(st.dv)} m/s`, w * 0.52, 48, 19, w * 0.48 - 8, BRIGHT);
  const f = now.fuel;
  supply(g, w, 65, 31, {
    name: "FUEL",
    value: f === null ? "--" : `${Math.round(f * 100)}%`,
    v: f ?? 0,
    color: f === null ? DIM : warned(f, SAND),
    size: 13,
  });
  rule(g, w, 98);
  tag(g, "NEXT", 8, 108, 7, TEAL);
  font(g, 7);
  g.textAlign = "right";
  g.fillStyle = DIM;
  g.fillText("m/s", w - 8, 108);
  const next = st.list.slice(1, 7);
  if (next.length === 0) {
    font(g, 10);
    g.textAlign = "left";
    g.fillStyle = DIM;
    g.fillText("Last stage", 8, 126);
  }
  const gap = Math.min(24, 92 / Math.max(1, next.length));
  const big = gap > 19 ? 1.2 : 1;
  next.forEach((s, i) => {
    const y = 128 + i * gap;
    mono(g, 12 * big);
    g.textAlign = "left";
    g.fillStyle = DIM;
    g.fillText(`${s.n}`, 8, y);
    font(g, 10 * big);
    g.fillStyle = INK;
    g.fillText(s.what, 8 + 14 * big, y, w - 85);
    mono(g, 12 * big);
    g.textAlign = "right";
    g.fillStyle = s.dv > 0.5 ? GREEN : DIM;
    g.fillText(s.dv > 0.5 ? n(s.dv) : "--", w - 8, y);
  });
}
