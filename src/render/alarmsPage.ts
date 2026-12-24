/** The ALARMS page of a cabin screen: the alarm lights (app/masterAlarm.ts) in two columns, a press silences one. */
import { MUTE } from "../ui/environment";
import { DIM, FOOT, say, W, type Readings, type Sheet } from "./cockpitPages";

const GAP = 10;
const COLS = 2;

export function alarmsPage(s: Readings): Sheet {
  const { cells, silence } = s.alarms;
  const w = (W - GAP * (COLS + 1)) / COLS;
  const rows = Math.ceil(cells.length / COLS);
  const h = (FOOT - GAP * (rows + 1)) / rows;
  const spot = (i: number) => ({
    x: GAP + (i % COLS) * (w + GAP),
    y: GAP + Math.floor(i / COLS) * (h + GAP),
  });
  const lit = Math.floor(performance.now() / 400) % 2;
  return {
    key: cells
      .map((c) => (c.text ? `${c.text}${c.muted}${lit}` : "-"))
      .join("|"),
    press: (px, py) => {
      const c = cells.find((_, i) => {
        const { x, y } = spot(i);
        return px >= x && px <= x + w && py >= y && py <= y + h;
      });
      if (!c?.text) return false;
      silence(c.id);
      return true;
    },
    paint: (g) =>
      cells.forEach((c, i) => {
        const { x, y } = spot(i);
        g.fillStyle = !c.text ? "#141c26" : lit ? "#c4281c" : "#5c1712";
        g.fillRect(x, y, w, h);
        say(
          g,
          c.label.toUpperCase(),
          x + 12,
          y + 34,
          24,
          c.text ? "#fff" : DIM,
        );
        if (!c.text) return;
        g.font = g.font.replace(/\d+px/, "26px");
        g.textAlign = "left";
        g.fillStyle = "#ffd21e";
        g.fillText(c.text, x + 12, y + 68, w - 24); // (high: the screen's foot is out of sight)
        if (!c.muted) return;
        g.save();
        g.translate(x + w - 40, y + 10);
        g.scale(1.25, 1.25);
        g.strokeStyle = "#fff";
        g.lineWidth = 2;
        g.lineCap = g.lineJoin = "round";
        g.stroke(new Path2D(MUTE));
        g.restore();
      }),
  };
}
