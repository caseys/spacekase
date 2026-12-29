/**
 * starArrows.ts: arrows at the map's edge to what stands far off among the stars: the next system each way round the ring,
 * and the black hole in the middle. Zoomed out only. Pressed, all the stars are shown at once (galaxyView.ts). What is on the screen has its name there
 * already (the map's own markers), and no arrow.
 */
import * as THREE from "three/webgpu";
import { AU_M, BODIES, HOLE, WORLDS, type Body } from "../sim/bodies";
import { MIDDLE, RING_UP } from "../sim/galaxy";
import { cross, dot, len, scale, sub, type Vec3 } from "../sim/vec";
import { dotOf } from "../render/worldColors";
import { GalaxyView } from "./galaxyView";

const spotOf = (b: Body): Vec3 => b.spot ?? [0, 0, 0];
/** Those that go round nothing: each is a system, or part of one. */
const ROOTS = WORLDS.filter((b) => b.star && b.parent === null && b !== HOLE);
/** AU: stars this near each other are one place to go to. */
const TOGETHER = 600;
/** AU from what is looked at: nearer than this the map is about that. */
const OUT = 0.3;

/** How far round the ring a place is, rad, against another. */
function round(from: Vec3, to: Vec3) {
  const a = sub(from, scale(MIDDLE, AU_M));
  const b = sub(to, scale(MIDDLE, AU_M));
  return Math.atan2(dot(cross(a, b), RING_UP), dot(a, b));
}
/** The systems of stars, each by its heaviest star, and the hole. */
export const SYSTEMS = [
  ...ROOTS.filter(
    (b) =>
      !ROOTS.some(
        (o) => o.mu > b.mu && len(sub(spotOf(o), spotOf(b))) < TOGETHER * AU_M,
      ),
  ),
  HOLE,
];
/** What there are arrows to from a place (m from Helios): the next each way, and the hole. */
export function arrowsFrom(at: Vec3): Body[] {
  const away = (b: Body) => len(sub(spotOf(b), at)) / AU_M;
  const systems = SYSTEMS.filter((b) => b !== HOLE && away(b) > TOGETHER);
  const atHole = away(HOLE) < TOGETHER;
  const near = atHole
    ? systems.sort((a, b) => away(a) - away(b)).slice(0, 2)
    : [1, -1].flatMap((way) => {
        const on = systems
          .map((b) => ({ b, by: way * round(at, spotOf(b)) }))
          .map((x) => ({ ...x, by: x.by < 0 ? x.by + 2 * Math.PI : x.by }))
          .sort((x, y) => x.by - y.by);
        return on.length ? [on[0].b] : [];
      });
  return [...new Set([...near, ...(atHole ? [] : [HOLE])])];
}
export const inAu = (m: number) =>
  `${Math.round(m / AU_M / 10) * 10 < 1000 ? Math.round(m / AU_M) : (Math.round(m / AU_M / 10) * 10).toLocaleString("en-US")} AU`;

const HOLE_ICON =
  '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="8.5" fill="#000" stroke="#ffd08a" stroke-width="2.6"/><path d="M1 19.5C8 15.5 24 13.5 31 13.5C25 18.5 9 21.5 1 19.5Z" fill="#ffc06a"/></svg>';
/** One from a mod: smaller, pale, with its light in two arms. */
const LESSER_ICON =
  '<svg viewBox="0 0 32 32" aria-hidden="true"><g fill="none" stroke="#cdd8ff" stroke-linecap="round"><path d="M16 6A10 10 0 0 1 26 16M16 26A10 10 0 0 1 6 16" stroke-width="2.4"/><circle cx="16" cy="16" r="5.4" fill="#000" stroke-width="2"/></g></svg>';
const iconOf = (b: Body) =>
  b === HOLE ? HOLE_ICON : b.hole ? LESSER_ICON : STAR_ICON;
const STAR_ICON =
  '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="10" fill="#fff" stroke="currentColor" stroke-width="5"/></svg>';
const CHEVRON =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3l9 9-9 9" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

interface Arrow {
  el: HTMLButtonElement;
  way: HTMLElement;
  far: HTMLElement;
  w: number;
  h: number;
  shown: string;
}
/** What lies over the map, which an arrow keeps clear of. */
const PANELS =
  ".lc, .pal, #mapinfo, #node, #actions, #mapbar, #mapfunds, #navCluster, #crewStrip, #stages, .m-rail, .m-pill, #environment";
const GAP = 8;

export class StarArrows {
  private readonly all = new Map<number, Arrow>();
  private readonly root = document.createElement("div");
  private panels: DOMRect[] = [];
  private looked = 0;
  private from: Vec3 = [NaN, 0, 0];
  private to: Body[] = [];
  private readonly galaxy: GalaxyView;
  /** go: takes the map to a star. */
  constructor(go: (id: number) => void) {
    this.galaxy = new GalaxyView(go);
    this.root.id = "starArrows";
    document.body.append(this.root);
  }
  private make(b: Body): Arrow {
    const el = document.createElement("button");
    el.style.setProperty("--star", dotOf(b));
    el.innerHTML = `<i class="sa-way">${CHEVRON}</i><i class="sa-icon">${iconOf(b)}</i><span><b></b><small></small></span>`;
    el.querySelector("b")!.textContent = b.name;
    el.onclick = () => {
      el.blur();
      this.galaxy.open(
        SYSTEMS.map((body) => ({
          body,
          icon: iconOf(body),
          far: (from) => inAu(len(sub(spotOf(body), from))),
        })),
      );
    };
    this.root.append(el);
    const a = {
      el,
      way: el.querySelector<HTMLElement>(".sa-way")!,
      far: el.querySelector("small")!,
      w: 0,
      h: 0,
      shown: "",
    };
    this.all.set(b.id, a);
    return a;
  }
  /** on: the map shows, in flight. at: what it looks at, and eye: the camera, both from `origin` (what positions are measured from, m from Helios). */
  update(
    on: boolean,
    at: Vec3,
    eye: Vec3,
    origin: Vec3,
    camera: THREE.PerspectiveCamera,
  ) {
    on &&=
      !document.body.classList.contains("browsing") &&
      len(sub(eye, at)) > OUT * AU_M;
    if (this.root.hidden === on) this.root.hidden = !on;
    if (!on) return;
    const here = sub(at, scale(origin, -1));
    if (!(len(sub(here, this.from)) < AU_M)) {
      this.from = here;
      this.to = arrowsFrom(here);
      for (const [id, a] of this.all)
        a.el.hidden = !this.to.some((b) => b.id === id);
    }
    const now = performance.now();
    if (now - this.looked > 500) {
      this.looked = now;
      this.panels = [...document.querySelectorAll(PANELS)]
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0);
    }
    const turn = camera.quaternion.clone().invert();
    const tall = Math.tan((camera.fov * Math.PI) / 360);
    const W = innerWidth;
    const H = innerHeight;
    const taken = [...this.panels];
    for (const b of this.to) {
      const a = this.all.get(b.id) ?? this.make(b);
      const way = sub(sub(spotOf(b), origin), eye);
      const v = new THREE.Vector3(...scale(way, 1 / len(way))).applyQuaternion(
        turn,
      );
      // Where it is on the screen, from the middle; behind the eye, only the way to it counts.
      const x = v.x / (tall * Math.max(1e-6, Math.abs(v.z)));
      const y = v.y / (tall * Math.max(1e-6, Math.abs(v.z)));
      const seen =
        v.z < 0 && Math.abs(x) * H < W - 40 && Math.abs(y) * H < H - 40;
      if (a.el.hidden !== seen) a.el.hidden = seen;
      if (seen) continue;
      if (!a.w) {
        a.w = a.el.offsetWidth;
        a.h = a.el.offsetHeight;
      }
      const far = inAu(len(sub(spotOf(b), here)));
      if (a.far.textContent !== far) {
        a.far.textContent = far;
        a.w = 0; // (measured again next time)
      }
      const p = clearOf(taken, x, -y, W, H, a.w || 150, a.h || 46);
      taken.push(new DOMRect(p[0], p[1], a.w || 150, a.h || 46));
      const deg = Math.round((Math.atan2(-y, x) * 180) / Math.PI);
      const key = `${Math.round(p[0])}|${Math.round(p[1])}|${deg}`;
      if (key === a.shown) continue;
      a.shown = key;
      a.el.style.transform = `translate(${Math.round(p[0])}px, ${Math.round(p[1])}px)`;
      a.way.style.transform = `rotate(${deg}deg)`;
    }
  }
}
/** The place at the screen's edge for a box w × h, toward (x, y) from the middle, or the nearest along the edge that no panel covers. */
function clearOf(
  panels: DOMRect[],
  x: number,
  y: number,
  W: number,
  H: number,
  w: number,
  h: number,
): [number, number] {
  const hw = Math.max(1, (W - w) / 2 - GAP);
  const hh = Math.max(1, (H - h) / 2 - GAP);
  const around = 4 * (hw + hh);
  const k = Math.min(
    hw / Math.max(1e-9, Math.abs(x)),
    hh / Math.max(1e-9, Math.abs(y)),
  );
  // Along the edge from the upper left corner, clockwise.
  const ex = x * k;
  const ey = y * k;
  const start =
    ey <= -hh + 0.5
      ? ex + hw
      : ex >= hw - 0.5
        ? 2 * hw + ey + hh
        : ey >= hh - 0.5
          ? 2 * hw + 2 * hh + hw - ex
          : 4 * hw + 2 * hh + hh - ey;
  const point = (s: number): [number, number] => {
    s = ((s % around) + around) % around;
    const [px, py] =
      s < 2 * hw
        ? [s - hw, -hh]
        : s < 2 * hw + 2 * hh
          ? [hw, s - 2 * hw - hh]
          : s < 4 * hw + 2 * hh
            ? [3 * hw + 2 * hh - s, hh]
            : [-hw, 4 * hw + 3 * hh - s];
    return [W / 2 + px - w / 2, H / 2 + py - h / 2];
  };
  const free = ([l, t]: [number, number]) =>
    panels.every(
      (r) =>
        l + w + GAP <= r.left ||
        l >= r.right + GAP ||
        t + h + GAP <= r.top ||
        t >= r.bottom + GAP,
    );
  for (let d = 0; d < around / 2; d += 12)
    for (const s of [start + d, start - d]) {
      const p = point(s);
      if (free(p)) return p;
    }
  return point(start);
}
/** For the names of stars in the map: how far off one is, if the map looks at another system. */
export const farOff = (b: Body, at: Vec3, there: Vec3) => {
  const d = len(sub(there, at));
  return b.parent === null && b.star && d > TOGETHER * AU_M
    ? ` <small>${inAu(d)}</small>`
    : "";
};
/** What kind of dot stands for a world too small to see (mapInfo.css). */
export const dotKind = (b: Body) =>
  b === HOLE
    ? "star hole"
    : b.hole
      ? "star hole lesser"
      : b.star
        ? "star"
        : b.parent !== null && !BODIES[b.parent].star
          ? "moon"
          : "planet";
