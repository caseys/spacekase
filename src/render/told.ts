import {
  BACK,
  H,
  W,
  paintSheet,
  sheetOf,
  type PageId,
  type Readings,
} from "./cockpitPages";
import type { Look } from "./formula";
import type { Told } from "./instruments";

/** What the instruments of a cabin that brings its own are told: our numbers, and our pages to paint where they have none. */
export const toldBy = (r: Readings, look: Look): Told => ({
  look,
  page: (id, g, w, h) => {
    const s = sheetOf(id as PageId, r, { more: 0, camera: false });
    const k = Math.min(w / W, h / H);
    g.save();
    g.fillStyle = BACK;
    g.fillRect(0, 0, w, h);
    g.translate((w - W * k) / 2, (h - H * k) / 2);
    g.scale(k, k);
    paintSheet(g, s);
    g.restore();
  },
});
