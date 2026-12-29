/** The names of Tellus's cities: on the map from close by, and in flight near one of them, so that there is somewhere to fly to. */
import { TELLUS, bodyPos } from "../sim/bodies";
import { add, dot, len, norm, scale, sub, type Vec3 } from "../sim/vec";
import { cities } from "../terrain/height";
import { towns } from "../terrain/towns";
import { fmtDist } from "../ui/hud";
import { atBody, atWorld } from "../sim/axis";

/** Share of the distance to the middle of Tellus that its radius is, from which the big ones, and the others, are named. */
const BIG = 0.25;
const ALL = 0.34;
/** m: named in flight from here on, and no more once among its houses; and a small town. */
const FROM = 60_000;
const FROM_TOWN = 4_000;

/** ms between two choices of which are named: where they stand follows the view every frame. */
const CHOOSE = 250;
/** Those named: what is written, and where each is in the turning world's frame. */
let named: { id: string; html: string; at: Vec3 }[] = [];
let chosen = { at: -Infinity, mapMode: false };

export interface CityView {
  t: number;
  cam: Vec3;
  mapMode: boolean;
  /** The world the ship is at, if there is one. */ body: number | undefined;
  behind: (at: Vec3) => boolean;
  mark: (id: string, html: string, at: Vec3) => void;
}
export function drawCities({ t, cam, mapMode, body, behind, mark }: CityView) {
  const home = bodyPos(TELLUS, t);
  const near = TELLUS.radius / len(sub(cam, home));
  if (mapMode ? near < BIG : body !== TELLUS.id || near < 0.9) return;
  const now = performance.now();
  if (chosen.mapMode !== mapMode || now - chosen.at > CHOOSE) {
    chosen = { at: now, mapMode };
    named = [];
    choose(atBody(TELLUS, t, sub(cam, home)), mapMode, near);
  }
  for (const c of named) {
    const at = add(home, atWorld(TELLUS, t, c.at));
    if (!mapMode || !behind(at)) mark(c.id, c.html, at);
  }
}
/** over: where the camera is, in the turning world's frame. */
function choose(over: Vec3, mapMode: boolean, near: number) {
  if (!mapMode) {
    // (Only those near by are worked out: cos of FROM_TOWN round the planet, with room.)
    const way = norm(over);
    const close = Math.cos((2 * FROM_TOWN) / TELLUS.radius);
    towns().forEach((c, i) => {
      if (dot(c.dir, way) < close) return;
      const at = scale(c.dir, TELLUS.radius + c.h);
      const far = len(sub(at, over));
      if (far < FROM_TOWN && far > c.r * 1.2)
        named.push({
          id: `town${i}`,
          html: `<span>${c.name}<small>${fmtDist(far)}</small></span>`,
          at,
        });
    });
  }
  cities().forEach((c, i) => {
    if (mapMode && !c.major && near < ALL) return;
    const at = scale(c.dir, TELLUS.radius + c.h);
    const far = len(sub(at, over));
    if (!mapMode && (far > FROM || far < c.r * 1.2)) return;
    named.push({
      id: `city${i}`,
      html: `<span>${c.name}${mapMode ? "" : `<small>${fmtDist(far)}</small>`}</span>`,
      at,
    });
  });
}
