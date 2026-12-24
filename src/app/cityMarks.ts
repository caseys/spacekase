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
  if (!mapMode) {
    const over = atBody(TELLUS, t, sub(cam, home));
    // (Only those near by are worked out: cos of FROM_TOWN round the planet, with room.)
    const way = norm(over);
    const close = Math.cos((2 * FROM_TOWN) / TELLUS.radius);
    towns().forEach((c, i) => {
      if (dot(c.dir, way) < close) return;
      const at = scale(c.dir, TELLUS.radius + c.h);
      const far = len(sub(at, over));
      if (far < FROM_TOWN && far > c.r * 1.2)
        mark(
          `town${i}`,
          `<span>${c.name}<small>${fmtDist(far)}</small></span>`,
          add(home, atWorld(TELLUS, t, at)),
        );
    });
  }
  cities().forEach((c, i) => {
    if (mapMode && !c.major && near < ALL) return;
    const at = add(home, atWorld(TELLUS, t, scale(c.dir, TELLUS.radius + c.h)));
    const far = len(sub(at, cam));
    if (mapMode ? behind(at) : far > FROM || far < c.r * 1.2) return;
    mark(
      `city${i}`,
      `<span>${c.name}${mapMode ? "" : `<small>${fmtDist(far)}</small>`}</span>`,
      at,
    );
  });
}
