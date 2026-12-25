/**
 * galaxyView.ts: all the stars at once, as they lie round the black hole in the middle, with where you are among them. An
 * arrow at the map's edge opens it; a star pressed there takes the map to it. Drawn flat, once, over the game;
 * what twinkles in it is only styles, which the compositor runs without drawing anything again.
 */
import voragoPicture from "./vorago.webp";
import { snap } from "../app/ctx";
import {
  BODIES,
  HOLE,
  SUN,
  betweenStars,
  bodyPos,
  systemOf,
  type Body,
} from "../sim/bodies";
import { add, type Vec3 } from "../sim/vec";
import { inRing, middleSize, paintStars, RING } from "../render/galaxyPaint";
import { dotOf } from "../render/worldColors";

/** How far the ring is tipped: its height on the screen against its width. On a tall screen it is seen more from above. */
const tipFor = (W: number, H: number) =>
  Math.min(0.95, Math.max(0.5, (0.6 * H) / W));
/** Where it is in the picture, m from the middle: to the right, and down. */
function flat(p: Vec3, tip: number): [number, number] {
  const [x, up, z] = inRing(p);
  return [x, z * tip - up * Math.sqrt(1 - tip * tip) * 0.5];
}
const spot = (b: Body) => bodyPos(b, 0);

/** The picture of the black hole in the middle: light on black, to be added to what is there. */
const hole = new Image();

/** Small lights here and there over the picture, each coming and going at its own pace. */
function twinkles() {
  const all = document.createElement("div");
  all.className = "gv-twinkles";
  for (let i = 0; i < 70; i++) {
    const s = document.createElement("s");
    const size = 1.5 + 2 * Math.random() ** 3;
    s.style.cssText = `left:${100 * Math.random()}%;top:${100 * Math.random()}%;width:${size}px;height:${size}px;animation-duration:${2 + 4 * Math.random()}s;animation-delay:${-6 * Math.random()}s`;
    all.append(s);
  }
  return all;
}

export interface Shown {
  body: Body;
  icon: string;
  /** How far off it is from there, in words. */ far: (from: Vec3) => string;
}
export class GalaxyView {
  private readonly el = document.createElement("dialog");
  private readonly dust = document.createElement("canvas");
  private readonly places = document.createElement("div");
  private all: Shown[] = [];
  constructor(private readonly go: (id: number) => void) {
    this.el.id = "galaxyView";
    this.el.setAttribute("aria-label", "The stars");
    const shut = document.createElement("button");
    shut.className = "gv-shut";
    shut.textContent = "✕";
    shut.setAttribute("aria-label", "Close");
    shut.autofocus = true; // (the stars are made anew each time, and the focus would be lost with them)
    shut.onclick = () => this.el.close();
    this.el.append(this.dust, twinkles(), this.places, shut);
    // The game's keys rest while it is open; Escape and M close it.
    this.el.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.code === "KeyM" || e.code === "Escape") {
        e.preventDefault();
        this.el.close();
      }
    });
    for (const k of ["pointerdown", "wheel"])
      this.el.addEventListener(k, (e) => e.stopPropagation());
    this.el.onclick = (e) => {
      if (e.target === this.places) this.el.close();
    };
    addEventListener("resize", () => this.el.open && this.draw());
    document.body.append(this.el);
  }
  open(all: Shown[]) {
    this.all = all;
    this.el.showModal();
    this.draw();
    if (hole.src) return;
    hole.onload = () => this.el.open && this.draw();
    hole.src = voragoPicture;
  }
  private draw() {
    const [W, H] = [innerWidth, innerHeight];
    const tip = tipFor(W, H);
    const s = snap;
    const at = s ? BODIES[s.body] : SUN;
    const out = !!s && betweenStars(at, s.r);
    const me: Vec3 = s ? add(bodyPos(at, s.t), s.r) : spot(SUN);
    const spots = this.all.map((x) => flat(spot(x.body), tip));
    if (out) spots.push(flat(me, tip));
    // As large as fits: the farthest from the middle decides.
    const wide = Math.max(
      ...spots.map(([x, y]) => Math.hypot(x, y / tip)),
      RING,
    );
    const ring = Math.min((W - 130) / 2, (H - 190) / 2 / tip);
    const k = ring / wide;
    paintStars(
      this.dust,
      W,
      H,
      RING * k,
      tip,
      this.all.map((x) => spot(x.body)),
      "#05070c",
      hole,
    );
    this.places.style.setProperty("--middle", `${middleSize(RING * k)}px`);
    // (little room for each: names only)
    this.places.classList.toggle("tight", this.all.length * 70 > W);
    const taken: DOMRect[] = [];
    this.places.replaceChildren();
    const put = (el: HTMLElement, [x, y]: [number, number]) => {
      el.style.left = `${W / 2 + x * k}px`;
      el.style.top = `${H / 2 + y * k}px`;
      this.places.append(el);
      // Its name goes below it, or above where another's is in the way.
      const words = el.querySelector("span")!;
      const meets = () => {
        const r = words.getBoundingClientRect();
        return taken.some(
          (o) =>
            r.left < o.right &&
            r.right > o.left &&
            r.top < o.bottom &&
            r.bottom > o.top,
        );
      };
      if (meets()) el.classList.add("over");
      taken.push(words.getBoundingClientRect());
    };
    this.all.forEach(({ body, icon, far }, i) => {
      const el = document.createElement("button");
      el.className = body === HOLE ? "gv-middle" : "gv-star";
      el.style.setProperty("--star", dotOf(body));
      const here = !out && systemOf(at) === body;
      el.innerHTML = `<i>${body === HOLE ? "" : icon}</i><span><b></b><small>${here ? "You are here" : far(me)}</small></span>`;
      el.querySelector("b")!.textContent = body.name;
      el.classList.toggle("here", here);
      el.onclick = () => {
        this.el.close();
        this.go(body.id);
      };
      put(el, spots[i]);
    });
    if (out) {
      const el = document.createElement("div");
      el.className = "gv-ship here";
      el.innerHTML = "<i></i><span><small>You are here</small></span>";
      put(el, spots.at(-1)!);
    }
  }
}
