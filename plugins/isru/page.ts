import type { CockpitPage, ModCtx, ShipView } from "../../src/plugins/api";
import type { Survey } from "./survey";

const TAU = Math.PI * 2;
const GREEN = "#8ff0b0";
const DIM = "#8794a6";
/** The map's box, and how many times wider than the box the world is, close to. */
const TOP = 64;
const HIGH = 200;
const CLOSE = 5;
const font = (g: CanvasRenderingContext2D, px: number, weight = 600) => {
  g.font = `${weight} ${px}px ui-monospace, Menlo, monospace`;
};

/** The words, broken into lines of at most n letters. */
const lines = (text: string, n: number) =>
  text.split(" ").reduce<string[]>((l, w) => {
    const last = l[l.length - 1];
    if (last !== undefined && last.length + w.length < n)
      l[l.length - 1] = `${last} ${w}`;
    else l.push(w);
    return l;
  }, []);

/** The cockpit's ORE MAP page: the world below with what is known of its ore, where the ship is, and what is under it. */
export function mapPage(
  map: Survey,
  me: ShipView,
  ctx: ModCtx,
  near: boolean,
  zoom: () => void,
): CockpitPage {
  const { body: id, place: p } = me.over(ctx.clock.time);
  const body = ctx.world.bodies.find((b) => b.id === id)!;
  const pic = map.picture(body);
  const share = map.share(id);
  // Across and down the map, 0 to 1.
  const u = (((Math.atan2(-p[2], p[0]) / TAU) % 1) + 1) % 1;
  const v = Math.acos(Math.max(-1, Math.min(1, p[1]))) / Math.PI;
  const about = map.about(body, p)[0] ?? "";
  const fine = near ? 2000 : 400;
  const done = `${Math.round(share * 100)}%`;
  return {
    title: "Ore map",
    version: [
      id,
      pic?.version,
      near,
      Math.round(u * fine),
      Math.round(v * fine),
      done,
      about,
    ].join(),
    keys: [{ label: "ZOOM", on: near, press: zoom }],
    draw(g, w) {
      font(g, 30);
      g.fillStyle = DIM;
      g.fillText(body.name.toUpperCase(), 24, 42);
      g.textAlign = "right";
      g.fillStyle = GREEN;
      g.fillText(`${done} seen`, w - 24, 42);
      // The whole world, or the part round the ship. Its left and right edges meet.
      const W = near ? w * CLOSE : w;
      const H = near ? HIGH * CLOSE : HIGH;
      const x = near ? w / 2 - u * W : 0;
      const y = near ? Math.min(0, Math.max(HIGH - H, HIGH / 2 - v * H)) : 0;
      g.save();
      g.beginPath();
      g.rect(0, TOP, w, HIGH);
      g.clip();
      g.translate(0, TOP);
      g.fillStyle = "#141c26";
      g.fillRect(0, 0, w, HIGH);
      for (const k of near ? [-1, 0, 1] : [0]) {
        if (pic && x + k * W < w && x + (k + 1) * W > 0)
          g.drawImage(pic.image, x + k * W, y, W, H);
      }
      g.strokeStyle = "rgba(135,148,166,0.35)";
      g.lineWidth = 1.5;
      g.beginPath();
      for (let i = 1; i < 6; i++) {
        g.moveTo(0, y + (i / 6) * H);
        g.lineTo(w, y + (i / 6) * H);
      }
      for (let i = -12; i < 24; i++) {
        const at = x + (i / 12) * W;
        if (at > 0 && at < w) {
          g.moveTo(at, 0);
          g.lineTo(at, HIGH);
        }
      }
      g.stroke();
      const X = x + u * W;
      const Y = y + v * H;
      for (const [color, width] of [
        ["#05080c", 9],
        ["#fff", 4],
      ] as const) {
        g.strokeStyle = color;
        g.lineWidth = width;
        g.beginPath();
        g.arc(X, Y, 12, 0, TAU);
        g.stroke();
      }
      g.restore();
      g.textAlign = "left";
      font(g, 28);
      g.fillStyle = DIM;
      g.fillText("BELOW US", 24, TOP + HIGH + 40);
      font(g, 30);
      g.fillStyle = GREEN;
      lines(about, 20)
        .slice(0, 4)
        .forEach((t, i) => g.fillText(t, 24, TOP + HIGH + 78 + i * 34));
    },
  };
}
