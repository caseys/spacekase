import "./groundPanel.css";
import { BODIES } from "../sim/bodies";
import { dot, type Vec3 } from "../sim/vec";
import type { GroundNow } from "../render/cockpitMap";
import { compass, placeAt, spanAt, type GroundMap } from "../render/groundMap";
import type { MapOverlay } from "../render/mapOverlay";

/** A spot picked, in words. */
export interface SpotShown {
  id: string;
  name: string;
  about: string;
  aimed: boolean;
}
/** Enough to see whether the map has to be painted anew. */
export interface Glance {
  body: number;
  here: Vec3;
  alt: number;
  /** All else that goes on it: painted anew if any of these is another. */
  key: unknown[];
}
export interface GroundPanelHooks {
  close(): void;
  /** A place on the ground was pressed where no spot is. */
  mark(at: Vec3): void;
  pick(id: string): void;
  aim(id: string): void;
  drop(id: string): void;
}
/** How near a press has to be to a spot to be on it, px. */
const NEAR = 14;

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = "",
  text = "",
) => {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
};

/** The ground under the ship from straight above, by its heights or what ore is known of; a press marks a place. */
export class GroundPanel {
  readonly root = el("section", "pal");
  /** The ore instead of what is too steep. */
  ore = false;
  private zoom = 0;
  private readonly across = el("span", "num");
  private readonly tabs = [el("button", "", "Height"), el("button", "", "Ore")];
  private readonly glass = document.createElement("canvas");
  private readonly foot = el("div", "gd-spot");
  private readonly name = el("b");
  private readonly about = el("small");
  private readonly aim = el("button");
  private picked: string | null = null;
  private shown: { now: GroundNow; half: number } | null = null;
  /** What it was last painted from. */
  private key: unknown[] = [];
  private size = 0;
  /** Something was pressed, or its size is another: look again at once. */
  touched = false;

  constructor(
    private readonly map: GroundMap,
    private readonly hooks: GroundPanelHooks,
  ) {
    this.root.id = "ground";
    this.root.hidden = true;
    this.root.setAttribute("aria-label", "Ground map");
    const head = el("div", "gd-hd");
    const shut = el("button", "gd-x", "✕");
    shut.setAttribute("aria-label", "Close the ground map");
    shut.onclick = () => hooks.close();
    head.append(el("b", "", "Ground"), this.across, shut);
    const bar = el("div", "gd-bar");
    this.tabs.forEach((b, i) => {
      b.onclick = () => {
        this.ore = i === 1;
        this.touched = true;
      };
    });
    const nearer = (n: number, text: string, say: string) => {
      const b = el("button", "", text);
      b.setAttribute("aria-label", say);
      b.onclick = () => this.step(n);
      return b;
    };
    bar.append(
      ...this.tabs,
      nearer(1, "−", "See more ground"),
      nearer(-1, "+", "Look closer"),
    );
    this.glass.onclick = (e) => this.press(e);
    const words = el("div");
    words.append(this.name, this.about);
    const drop = el("button", "", "Remove");
    drop.onclick = () => this.picked && hooks.drop(this.picked);
    this.aim.onclick = () => this.picked && hooks.aim(this.picked);
    this.foot.append(words, this.aim, drop);
    const body = el("div", "gd-body");
    body.append(bar, this.glass, this.foot);
    this.root.append(head, body);
    // The view behind it stays as it is.
    this.root.addEventListener("pointerdown", (e) => e.stopPropagation());
    this.root.addEventListener("click", (e) => {
      const b = (e.target as HTMLElement).closest("button");
      b?.blur(); // (Space is the next stage)
    });
    let turned = 0;
    this.root.addEventListener(
      "wheel",
      (e) => {
        e.stopPropagation();
        e.preventDefault();
        turned += e.deltaY;
        if (Math.abs(turned) < 60) return;
        this.step(Math.sign(turned));
        turned = 0;
      },
      { passive: false },
    );
    document.body.append(this.root);
    new ResizeObserver(([e]) => {
      this.size = Math.round(e.contentRect.width);
      this.touched = true;
    }).observe(this.glass);
  }
  private step(n: number) {
    const { now, half } = this.shown ?? {};
    // (no further than there is something to see)
    if (now && (n > 0 ? half! >= BODIES[now.body].radius : half! <= 250))
      return;
    this.zoom += n;
    this.touched = true;
  }
  private press(e: MouseEvent) {
    if (!this.shown) return;
    const { now, half } = this.shown;
    const b = this.glass.getBoundingClientRect();
    const r = b.width / 2;
    const x = e.clientX - b.left - r;
    const y = e.clientY - b.top - r;
    const k = r / half;
    const near = now.spots
      .map((s) => {
        const [u, v] = this.place(now, s.d, k);
        return { id: s.id, far: Math.hypot(u - x, v - y) };
      })
      .sort((p, q) => p.far - q.far)[0];
    if (near && near.far < NEAR) return this.hooks.pick(near.id);
    const at = placeAt(now.body, now.here, x / k, -y / k);
    if (at) this.hooks.mark(at);
  }
  /** px from the middle; below 0: on the far side. */
  private place(n: GroundNow, d: Vec3, k: number): [number, number, number] {
    const R = BODIES[n.body].radius * k;
    const { e, n: north } = compass(n.here);
    return [dot(d, e) * R, -dot(d, north) * R, dot(d, n.here)];
  }

  /** now: asked only if it is painted. */
  update(
    at: Glance,
    over: MapOverlay | null,
    spot: SpotShown | null,
    now: () => GroundNow,
  ) {
    this.touched = false;
    const R = BODIES[at.body].radius;
    const half = spanAt(R, Math.max(2500, at.alt * 0.35), this.zoom);
    this.picked = spot?.id ?? null;
    const put = (e: Element, s: string) => {
      if (e.textContent !== s) e.textContent = s;
    };
    put(
      this.across,
      `${half < 5000 ? (half / 500).toFixed(1) : Math.round(half / 500)} km across`,
    );
    this.tabs.forEach((b, i) => {
      b.classList.toggle("on", this.ore === (i === 1));
      b.setAttribute("aria-pressed", String(this.ore === (i === 1)));
    });
    this.foot.hidden = !spot;
    if (spot) {
      put(this.name, spot.name);
      put(this.about, spot.about);
      put(this.aim, spot.aimed ? "Targeted" : "Target");
      this.aim.classList.toggle("on", spot.aimed);
    }
    if (!this.size) return;
    const px = Math.min(2, devicePixelRatio);
    const seen = this.map.look(at.body, at.here, half);
    if (over) this.map.lay(over);
    const key = [
      ...at.key,
      at.body,
      half,
      this.size,
      px,
      seen,
      this.map.version,
      this.ore,
      over,
      this.picked,
    ];
    const was = this.shown?.now.here;
    const moved = was
      ? Math.hypot(...at.here.map((x, i) => x - was[i])) * R
      : Infinity;
    if (
      (moved * this.size * px) / (2 * half) < 1 &&
      key.every((x, i) => x === this.key[i])
    )
      return;
    this.key = key;
    this.shown = { now: now(), half };
    this.draw(this.shown.now, half, over, px, seen);
  }
  private draw(
    now: GroundNow,
    half: number,
    over: MapOverlay | null,
    px: number,
    ready: boolean,
  ) {
    const size = this.size;
    if (this.glass.width !== Math.round(size * px))
      this.glass.width = this.glass.height = Math.round(size * px);
    const g = this.glass.getContext("2d")!;
    const r = size / 2;
    const k = r / half;
    g.setTransform(px, 0, 0, px, 0, 0);
    g.clearRect(0, 0, size, size);
    const say = (text: string) => {
      g.font = "600 13px system-ui, sans-serif";
      g.textAlign = "center";
      g.lineWidth = 3;
      g.strokeStyle = "#0a1019";
      g.fillStyle = "#e6efff";
      g.strokeText(text, r, size - 14);
      g.fillText(text, r, size - 14);
    };
    if (!ready) return say("Scanning…");
    this.map.paint(g, now.here, half, [r, r, r], this.ore ? over : null);
    if (this.ore && !over) say("No ore scanned here yet");

    g.save();
    g.translate(r, r);
    g.strokeStyle = "#6be38f";
    g.lineWidth = 2;
    g.setLineDash([6, 5]);
    g.beginPath();
    let on = false;
    for (const d of now.track) {
      const [x, y, up] = this.place(now, d, k);
      if (up > 0) {
        if (on) g.lineTo(x, y);
        else g.moveTo(x, y);
      }
      on = up > 0;
    }
    g.stroke();
    g.setLineDash([]);
    const label = (text: string, x: number, y: number) => {
      const left = x > r - 90;
      g.font = "600 12px system-ui, sans-serif";
      g.textAlign = left ? "right" : "left";
      g.lineWidth = 3;
      g.strokeStyle = "#0a1019";
      g.fillStyle = "#fff";
      g.strokeText(text, x + (left ? -12 : 12), y + 4);
      g.fillText(text, x + (left ? -12 : 12), y + 4);
    };
    const seen = (d: Vec3) => {
      const [x, y, up] = this.place(now, d, k);
      return up > 0 && Math.abs(x) < r && Math.abs(y) < r ? [x, y] : null;
    };
    g.lineJoin = "round";
    for (const s of now.sites.slice(0, 12)) {
      const p = seen(s.d);
      if (!p) continue;
      g.lineWidth = 2;
      g.strokeStyle = "#0a1019";
      g.fillStyle = "#59d2ff";
      g.strokeRect(p[0] - 5, p[1] - 5, 10, 10);
      g.fillRect(p[0] - 5, p[1] - 5, 10, 10);
      label(s.name, p[0], p[1]);
    }
    const hit = now.hit && seen(now.hit);
    if (hit) {
      // where it comes down: a cross
      for (const [w, c] of [
        [6, "#0a1019"],
        [3, "#ff5f56"],
      ] as const) {
        g.lineWidth = w;
        g.strokeStyle = c;
        g.beginPath();
        g.moveTo(hit[0] - 7, hit[1] - 7);
        g.lineTo(hit[0] + 7, hit[1] + 7);
        g.moveTo(hit[0] + 7, hit[1] - 7);
        g.lineTo(hit[0] - 7, hit[1] + 7);
        g.stroke();
      }
    }
    g.save();
    const way = now.way;
    const { e, n } = compass(now.here);
    g.lineWidth = 2;
    g.strokeStyle = "#0a1019";
    g.fillStyle = "#fff";
    g.beginPath();
    if (way) {
      g.rotate(Math.atan2(dot(way, e), dot(way, n)));
      g.moveTo(0, -10);
      g.lineTo(7, 8);
      g.lineTo(0, 4);
      g.lineTo(-7, 8);
      g.closePath();
    } else g.arc(0, 0, 6, 0, 7);
    g.stroke();
    g.fill();
    g.restore();
    for (const s of now.spots) {
      const p = seen(s.d);
      if (!p) continue;
      const w = s.id === this.picked ? 9 : 7;
      g.lineWidth = 2;
      g.strokeStyle = s.id === this.picked ? "#fff" : "#0a1019";
      g.fillStyle = "#ffb347";
      g.beginPath();
      g.moveTo(p[0], p[1] - w);
      g.lineTo(p[0] + w, p[1]);
      g.lineTo(p[0], p[1] + w);
      g.lineTo(p[0] - w, p[1]);
      g.closePath();
      g.fill();
      g.stroke();
      label(s.name, p[0], p[1]);
    }
    g.restore();
  }
}
