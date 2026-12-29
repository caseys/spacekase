import { doseOf, type CrewMember } from "../crew/roster";
import { flushOf, sickOf } from "../crew/warmth";
import { glowOf } from "../science/radiation";
import { outOfSight } from "./column";
import { crewFilm, crewThumb } from "../editor/thumbs";
import { FILM } from "../render/crewFilm";
import type { Mood } from "../render/crewModel";

/** A crew member's moving picture. All of them are drawn by one clock, which stops when there are none on the page. */
const playing = new Set<Face>();
let clock = 0;
const still = matchMedia("(prefers-reduced-motion: reduce)");
function tick() {
  for (const f of playing) {
    if (!f.el.isConnected && f.shown) playing.delete(f);
    else f.draw();
  }
  if (!playing.size) {
    clearInterval(clock);
    clock = 0;
  }
}

export class Face {
  readonly el = document.createElement("canvas");
  shown = false;
  private film: CanvasImageSource | null = null;
  private mood: Mood | null = null;
  private since = 0;
  private start = performance.now() - Math.random() * 4000;
  private last = -1;

  constructor(private readonly who: CrewMember) {
    this.el.width = this.el.height = FILM.size;
    this.el.setAttribute("aria-hidden", "true");
    crewThumb(who).then(
      (u) => {
        // until the film is ready
        const img = new Image();
        img.onload = () => {
          if (!this.film)
            this.el
              .getContext("2d")!
              .drawImage(img, 0, 0, FILM.size, FILM.size);
        };
        img.src = u;
      },
      () => {
        /* the name will do */
      },
    );
    this.feel("calm");
    if (!still.matches) {
      playing.add(this);
      clock ||= window.setInterval(tick, 1000 / FILM.rate);
    }
  }

  /** A mood lasts a little while, so that faces don't flicker; fright comes at once. */
  feel(mood: Mood) {
    const now = performance.now();
    if (
      mood === this.mood ||
      still.matches ||
      (this.mood &&
        mood !== "panic" &&
        mood !== "strain" &&
        now - this.since < 1500)
    )
      return;
    this.mood = mood;
    this.since = now;
    crewFilm(this.who, mood).then(
      (f) => {
        if (this.mood === mood) {
          if (this.film) this.start = performance.now();
          this.film = f;
        }
      },
      (e) => console.warn(`No film of "${this.who.name}"`, e),
    );
  }
  private flush = 0;
  /** Red with suit heat (style.css: canvas.hot). */
  private heated() {
    // (only once the card says so in a word: red and green are alike to some)
    const said = sickOf(this.who.id)?.why === "hot";
    const h = said ? Math.round(flushOf(this.who.id) * 50) / 50 : 0;
    if (h === this.flush) return;
    this.flush = h;
    this.el.classList.toggle("hot", h > 0);
    this.el.style.setProperty("--hot", String(h));
  }
  private glow = -1;
  /** The green glow of what they have taken (style.css: canvas.rad). */
  private irradiate() {
    const g = Math.round(glowOf(doseOf(this.who.id)) * 50) / 50;
    if (g === this.glow) return;
    this.glow = g;
    this.el.classList.toggle("rad", g > 0);
    this.el.style.setProperty("--rad", String(g));
  }
  draw() {
    this.irradiate();
    this.heated();
    if (this.el.isConnected) this.shown = true;
    if (!this.film || document.hidden || outOfSight(this.el)) return;
    const n =
      Math.floor(((performance.now() - this.start) / 1000) * FILM.rate) %
      FILM.frames;
    const s = FILM.size;
    if (n === this.last) return;
    this.last = n;
    const g = this.el.getContext("2d")!;
    g.clearRect(0, 0, s, s);
    g.drawImage(
      this.film,
      (n % FILM.across) * s,
      Math.floor(n / FILM.across) * s,
      s,
      s,
      0,
      0,
      s,
      s,
    );
  }
  stop() {
    playing.delete(this);
  }
}
