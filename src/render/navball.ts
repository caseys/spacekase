import * as THREE from "three/webgpu";
import type { Quat, Vec3 } from "../sim/vec";
import { navballFace } from "../gate/page";
import { Q } from "../quality";
import { cross, dot, norm, qRotate, scale } from "../sim/vec";
import { northHere } from "../sim/north";

const SIZE = 152;

/** The ball shows what lies ahead on its near side, so it is drawn mirrored; the lettering is mirrored here to read right. */
function horizonTexture(): THREE.CanvasTexture {
  const W = 1024;
  const H = 512;
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const g = c.getContext("2d")!;
  g.fillStyle = "#2f6db5";
  g.fillRect(0, 0, W, H / 2);
  g.fillStyle = "#7a4d22";
  g.fillRect(0, H / 2, W, H / 2);
  g.strokeStyle = "rgba(255,255,255,0.55)";
  g.fillStyle = "#fff";
  g.font = "bold 16px sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  // Pitch lines every 10°; row = H * (90 - pitch) / 180.
  for (let p = -80; p <= 80; p += 10) {
    const y = (H * (90 - p)) / 180;
    g.lineWidth = p === 0 ? 3 : 1;
    g.strokeStyle = p === 0 ? "#fff" : "rgba(255,255,255,0.5)";
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y);
    g.stroke();
  }
  // Heading lines every 30°. SphereGeometry maps u → heading = π − 2πu.
  const labels: Record<number, string> = {
    0: "N",
    90: "E",
    180: "S",
    270: "W",
  };
  for (let hd = 0; hd < 360; hd += 30) {
    const u =
      ((((Math.PI - (hd * Math.PI) / 180) / (2 * Math.PI)) % 1) + 1) % 1;
    const x = u * W;
    g.lineWidth = 1;
    g.strokeStyle = "rgba(255,255,255,0.45)";
    g.beginPath();
    g.moveTo(x, 0);
    g.lineTo(x, H);
    g.stroke();
    for (const y of [H * 0.25, H * 0.75]) {
      g.save();
      g.translate(x, y - 10);
      g.scale(-1, 1);
      g.fillText(labels[hd] ?? String(hd), 0, 0);
      g.restore();
    }
  }
  return asTexture(c);
}
function asTexture(c: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** A targeted ship, as the ball shows it: unit directions (world), or null where there is nothing to say. */
export interface ShipAim {
  at: Vec3 | null; // to it
  drift: Vec3 | null; // the way you move against it
  push: Vec3 | null; // thrust this way to meet it
  align: Vec3 | null; // the nose goes here for the ports to face each other
  off: Vec3 | null; // m to the port's line
}
/**
 * Attitude ball. Ball-local frame: X = north, Y = up, Z = east.
 * View frame: centre = vessel nose (+Y body), screen-up = body −Z, screen-right = body −X: the same as looking out along the nose.
 */
export class Navball {
  readonly scene = new THREE.Scene();
  /** What is on the ball: the game's own face, or a mod's. */
  private own = horizonTexture();
  private face: HTMLCanvasElement | null = null;
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  private ball: THREE.Mesh;
  private root: HTMLDivElement;
  private pro: HTMLDivElement;
  private retro: HTMLDivElement;
  private readout: HTMLDivElement;
  private node: HTMLDivElement;
  private renderer: THREE.WebGPURenderer;
  private ready = false;
  private dirty = true;
  private last = new Float32Array(16);
  private shown = new Map<HTMLDivElement, string>();
  private tgt: HTMLDivElement;
  private ship: Record<"at" | "push" | "align" | "away", HTMLDivElement>;
  private across: HTMLDivElement;
  private upright: HTMLDivElement;
  private axes: { X: Vec3; Y: Vec3; Z: Vec3 } | null = null;
  /**
   * Drag on the ball to steer: called with the world direction under the pointer when the drag
   * started (d0) and now (d1), both read with the ball as it was at the start (so the ball turning
   * under the finger as the ship follows doesn't feed back). phase 'end' on release.
   */
  onDrag:
    ((d0: Vec3, d1: Vec3, phase: "start" | "move" | "end") => void) | null =
    null;

  constructor() {
    this.camera.position.z = 5;
    const mat = new THREE.MeshBasicMaterial({
      map: this.own,
      depthTest: false,
      depthWrite: false,
    });
    mat.toneMapped = false;
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), mat);
    this.ball.matrixAutoUpdate = false;
    this.scene.add(this.ball);

    this.root = document.createElement("div");
    this.root.id = "navball";
    Object.assign(this.root.style, {
      position: "fixed",
      left: "50%",
      bottom: "12px",
      width: `${SIZE}px`,
      height: `${SIZE}px`,
      marginLeft: `${-SIZE / 2}px`,
      borderRadius: "50%",
      pointerEvents: "none",
      boxShadow:
        "0 0 0 1.5px rgba(150,185,235,0.45), 0 0 0 4px rgba(9,14,22,0.85), 0 6px 18px rgba(0,0,0,0.45)",
    });
    const cv = document.createElement("canvas");
    Object.assign(cv.style, {
      position: "absolute",
      inset: "0",
      width: "100%",
      height: "100%",
      borderRadius: "50%",
    });
    this.root.prepend(cv);
    this.renderer = new THREE.WebGPURenderer({
      canvas: cv,
      antialias: Q().msaa > 0,
      alpha: true,
      reversedDepthBuffer: true,
    });
    // (sharp on a touch screen at any level: it is steered by, and this small it costs next to nothing)
    const touch = matchMedia("(pointer: coarse)").matches;
    this.renderer.setPixelRatio(
      Math.min(devicePixelRatio, Q().msaa > 0 || touch ? 2 : 1),
    );
    this.renderer.setSize(SIZE, SIZE, false);
    void this.renderer.init().then(() => {
      this.ready = true;
      this.dirty = true;
    });
    const mk = (html: string, css: Partial<CSSStyleDeclaration>) => {
      const d = document.createElement("div");
      d.innerHTML = html;
      // A zero-size anchor, the icon centred on it by its own (definite) size: iOS Safari sized the
      // anchor to 0 when it was meant to shrink-wrap the svg, so translate(-50%) moved nothing.
      const ic = d.firstElementChild as HTMLElement | null;
      if (!ic) {
        Object.assign(d.style, {
          position: "absolute",
          transform: "translate(-50%,-50%)",
          ...css,
        }); // text: centred on its own box
      } else {
        Object.assign(d.style, {
          position: "absolute",
          width: "0",
          height: "0",
          ...css,
        });
        // Its own pixel size, set inline: the cluster's `.nc-ball svg { inset: 0; width: 100% }` would
        // otherwise size it to the zero-size anchor and the icon vanished.
        Object.assign(ic.style, {
          position: "absolute",
          left: "0",
          top: "0",
          right: "auto",
          bottom: "auto",
          display: "block",
          transform: "translate(-50%,-50%)",
          width: `${ic.getAttribute("width") ?? 22}px`,
          height: `${ic.getAttribute("height") ?? 22}px`,
        });
      }
      this.root.appendChild(d);
      return d;
    };
    // Fixed nose reticle.
    mk(
      '<svg width="44" height="16"><path d="M2 8h12l4 6 4-6 4 6 4-6h12" stroke="#ffb347" stroke-width="2.5" fill="none"/></svg>',
      { left: "50%", top: "50%" },
    );
    this.pro = mk(
      '<svg width="22" height="22"><circle cx="11" cy="11" r="6" stroke="#d6ff3a" stroke-width="2.5" fill="none"/><path d="M11 1v4M1 11h4M17 11h4" stroke="#d6ff3a" stroke-width="2.5"/></svg>',
      {},
    );
    this.retro = mk(
      '<svg width="22" height="22"><circle cx="11" cy="11" r="6" stroke="#d6ff3a" stroke-width="2.5" fill="none"/><path d="M7 7l8 8M15 7l-8 8M11 17v4M1 11h4M17 11h4" stroke="#d6ff3a" stroke-width="2"/></svg>',
      {},
    );
    this.node = mk(
      '<svg width="22" height="22"><circle cx="11" cy="11" r="5" stroke="#3aa0ff" stroke-width="3" fill="none"/><path d="M11 1v5M1 11h5M16 11h5M11 16v5" stroke="#3aa0ff" stroke-width="2.5"/></svg>',
      {},
    );
    // Steering target (from a drag on the ball): an orange diamond.
    this.tgt = mk(
      '<svg width="20" height="20"><path d="M10 1.5 18.5 10 10 18.5 1.5 10z" stroke="#ff9a2e" stroke-width="2.4" fill="rgba(255,154,46,0.18)"/><circle cx="10" cy="10" r="1.8" fill="#ff9a2e"/></svg>',
      { display: "none", pointerEvents: "none" },
    );
    // Against a targeted ship, all in pink: where it is and the opposite, which way to push, and how to point to dock.
    const P = "#ff7ad9";
    const pic = (w: number, d: string) =>
      `<svg width="${w}" height="${w}" viewBox="0 0 24 24" fill="none" stroke="${P}" stroke-width="2.4" stroke-linejoin="round">${d}</svg>`;
    this.ship = {
      at: mk(
        pic(
          22,
          `<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.2" fill="${P}"/>`,
        ),
        {
          display: "none",
        },
      ),
      push: mk(
        pic(
          22,
          `<path d="M12 3l8 9h-5v9H9v-9H4z" fill="rgba(255,122,217,.35)"/>`,
        ),
        { display: "none" },
      ),
      // Its opposite, for backing off: the circle, crossed.
      away: mk(
        pic(
          22,
          '<circle cx="12" cy="12" r="8"/><path d="M6.3 6.3l11.4 11.4M17.7 6.3 6.3 17.7"/>',
        ),
        { display: "none" },
      ),
      align: mk(pic(26, '<path d="M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5"/>'), {
        display: "none",
      }),
    };
    const line = (css: Partial<CSSStyleDeclaration>) => {
      const d = document.createElement("div");
      Object.assign(d.style, {
        position: "absolute",
        background: P,
        opacity: ".85",
        display: "none",
        ...css,
      });
      this.root.appendChild(d);
      return d;
    };
    this.across = line({ left: "22%", width: "56%", height: "1.5px" });
    this.upright = line({ top: "22%", height: "56%", width: "1.5px" });
    this.readout = mk("", {
      left: "50%",
      top: "-2px",
      color: "#e6efff",
      font: '600 10.5px/1 ui-monospace, "SF Mono", Menlo, monospace',
      fontVariantNumeric: "tabular-nums",
      letterSpacing: "0.04em",
      whiteSpace: "nowrap",
      padding: "4px 8px",
      background: "rgba(9,14,22,0.92)",
      border: "1px solid rgba(120,160,210,0.22)",
      borderRadius: "999px",
    });
    this.readout.className = "nb-read";
    // Glass sheen over the sphere (cosmetic, no pointer events).
    const sheen = document.createElement("div");
    Object.assign(sheen.style, {
      position: "absolute",
      inset: "0",
      borderRadius: "50%",
      pointerEvents: "none",
      background:
        "radial-gradient(circle at 34% 26%, rgba(255,255,255,0.16), rgba(255,255,255,0) 42%), radial-gradient(circle at 50% 50%, rgba(0,0,0,0) 62%, rgba(0,0,0,0.38) 100%)",
    });
    this.root.insertBefore(sheen, this.root.children[1] ?? null);
    document.body.appendChild(this.root);
    // Drag to steer. The markers ignore the pointer, so the ball gets it.
    for (const c of Array.from(this.root.children))
      if (c !== cv) (c as HTMLElement).style.pointerEvents = "none";
    Object.assign(this.root.style, {
      pointerEvents: "auto",
      cursor: "grab",
      touchAction: "none",
    });
    let start: {
      id: number;
      d0: Vec3;
      ax: { X: Vec3; Y: Vec3; Z: Vec3 };
      /** A finger near the middle: where it came down, px. */ from:
        [number, number] | null;
    } | null = null;
    const dirAt = (
      e: PointerEvent,
      ax: { X: Vec3; Y: Vec3; Z: Vec3 },
    ): Vec3 => {
      const b = this.root.getBoundingClientRect();
      let x = (((e.clientX - b.left) / b.width) * 100 - 50) / 48;
      let y = (50 - ((e.clientY - b.top) / b.height) * 100) / 48;
      const m = Math.hypot(x, y);
      if (m > 1) {
        x /= m;
        y /= m;
      }
      const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
      return norm([
        -x * ax.X[0] - y * ax.Z[0] + z * ax.Y[0],
        -x * ax.X[1] - y * ax.Z[1] + z * ax.Y[1],
        -x * ax.X[2] - y * ax.Z[2] + z * ax.Y[2],
      ]);
    };
    /**
     * A finger covers more of the ball than it can point at. So by touch the nose turns by how far the finger has gone, not
     * by what is under it: gently at first (0.4° a px), more the further it goes, and on past the ball's edge. Round the
     * rim it rolls, as with a mouse.
     */
    const swipe = (
      e: PointerEvent,
      ax: { X: Vec3; Y: Vec3; Z: Vec3 },
      [x0, y0]: [number, number],
    ): Vec3 => {
      const dx = e.clientX - x0;
      const dy = y0 - e.clientY;
      const far = Math.hypot(dx, dy);
      if (far < 0.5) return ax.Y;
      const a = (Math.min(170, 0.4 * far + 0.006 * far * far) * Math.PI) / 180;
      const x = (Math.sin(a) * dx) / far;
      const y = (Math.sin(a) * dy) / far;
      const z = Math.cos(a);
      return norm([
        -x * ax.X[0] - y * ax.Z[0] + z * ax.Y[0],
        -x * ax.X[1] - y * ax.Z[1] + z * ax.Y[1],
        -x * ax.X[2] - y * ax.Z[2] + z * ax.Y[2],
      ]);
    };
    const now = (e: PointerEvent, s: NonNullable<typeof start>) =>
      s.from ? swipe(e, s.ax, s.from) : dirAt(e, s.ax);
    this.root.addEventListener("pointerdown", (e) => {
      if (!this.axes || e.button !== 0 || start) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        this.root.setPointerCapture(e.pointerId);
      } catch {
        /* not a live pointer */
      }
      this.root.style.cursor = "grabbing";
      const ax = { ...this.axes };
      const b = this.root.getBoundingClientRect();
      const out = Math.hypot(
        e.clientX - b.left - b.width / 2,
        e.clientY - b.top - b.height / 2,
      );
      const finger = e.pointerType === "touch" && out < 0.42 * b.width;
      const d0 = finger ? ax.Y : dirAt(e, ax);
      start = {
        id: e.pointerId,
        d0,
        ax,
        from: finger ? [e.clientX, e.clientY] : null,
      };
      this.root.classList.add("held");
      this.onDrag?.(d0, d0, "start");
    });
    this.root.addEventListener("pointermove", (e) => {
      if (e.pointerId === start?.id)
        this.onDrag?.(start.d0, now(e, start), "move");
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== start?.id) return;
      this.onDrag?.(start.d0, now(e, start), "end");
      start = null;
      this.root.classList.remove("held");
      this.root.style.cursor = "grab";
    };
    this.root.addEventListener("pointerup", end);
    this.root.addEventListener("pointercancel", end);
  }

  /** The steering target's nose direction (world), or null to hide its marker. */
  private target: Vec3 | null = null;
  setTarget(d: Vec3 | null) {
    this.target = d;
  }

  private near: ShipAim | null = null;
  private byTarget = false;
  /** What to show of a targeted ship close by (null: none). byTarget: prograde and retrograde are against it (the speed readout's TARGET). */
  setShip(n: ShipAim | null, byTarget = false) {
    this.near = n;
    this.byTarget = byTarget && n !== null;
  }

  /** Re-parent the ball into a host element (centred, absolutely positioned). Used by NavCluster. */
  mountIn(parent: HTMLElement) {
    Object.assign(this.root.style, {
      position: "absolute",
      left: "50%",
      top: "50%",
      bottom: "",
      marginLeft: `${-SIZE / 2}px`,
      marginTop: `${-SIZE / 2}px`,
    });
    parent.appendChild(this.root);
  }

  /** Another face: a mod's picture, or the game's own again. */
  private wear(face: HTMLCanvasElement | null) {
    if (face === this.face) return;
    this.face = face;
    const mat = this.ball.material as THREE.MeshBasicMaterial;
    if (mat.map !== this.own) mat.map?.dispose();
    mat.map = face ? asTexture(face) : this.own;
    this.dirty = true;
  }

  /** r: position (any point near the vessel), vel: reference velocity for markers. */
  update(q: Quat, r: Vec3, vel: Vec3, maneuver: Vec3 | null) {
    this.wear(navballFace());
    const up = norm(r);
    const north = norm(northHere(up));
    const east = cross(north, up);
    const X = qRotate(q, [1, 0, 0]);
    const Y = qRotate(q, [0, 1, 0]);
    const Z = qRotate(q, [0, 0, 1]);
    this.axes = { X, Y, Z };
    const v3 = (a: Vec3) => new THREE.Vector3(a[0], a[1], a[2]);
    const M = new THREE.Matrix4()
      .makeBasis(v3(scale(X, -1)), v3(scale(Z, -1)), v3(Y))
      .transpose(); // world → view (a mirror: see horizonTexture)
    const S = new THREE.Matrix4().makeBasis(v3(north), v3(up), v3(east)); // ball → world
    this.ball.matrix.multiplyMatrices(M, S);
    this.ball.matrixWorldNeedsUpdate = true;
    const me = this.ball.matrix.elements;
    for (let i = 0; i < 16; i++) {
      if (Math.abs(me[i] - this.last[i]) > 1e-5) {
        this.dirty = true;
        break;
      }
    }
    if (this.dirty) for (let i = 0; i < 16; i++) this.last[i] = me[i];

    const place = (el: HTMLDivElement, d: Vec3) => {
      const x = -dot(d, X);
      const y = -dot(d, Z);
      const z = dot(d, Y);
      const key =
        z > 0 ? `${(50 + x * 48).toFixed(2)}|${(50 - y * 48).toFixed(2)}` : "x";
      if (this.shown.get(el) === key) return;
      this.shown.set(el, key);
      el.style.display = z > 0 ? "" : "none";
      el.style.left = `${50 + x * 48}%`;
      el.style.top = `${50 - y * 48}%`;
    };
    const hide = (el: HTMLDivElement) => {
      if (this.shown.get(el) === "x") return;
      this.shown.set(el, "x");
      el.style.display = "none";
    };
    const speed = Math.hypot(...vel);
    const d = this.byTarget
      ? (this.near?.drift ?? null)
      : speed > 0.5
        ? scale(vel, 1 / speed)
        : null;
    if (d) {
      place(this.pro, d);
      place(this.retro, scale(d, -1));
    } else {
      hide(this.pro);
      hide(this.retro);
    }
    if (maneuver && Math.hypot(...maneuver) > 0.05)
      place(this.node, norm(maneuver));
    else hide(this.node);
    if (this.target && dot(this.target, Y) < 0.9997) {
      place(this.tgt, this.target); // hidden once reached
    } else hide(this.tgt);
    // Behind you, these sit at the rim, faded: turn that way.
    const rim = (el: HTMLDivElement, d: Vec3 | null) => {
      if (!d) return hide(el);
      const x = -dot(d, X);
      const y = -dot(d, Z);
      const back = dot(d, Y) < 0;
      const k = back ? 1 / Math.max(1e-6, Math.hypot(x, y)) : 1;
      const key = `${(50 + x * k * 48).toFixed(1)}|${(50 - y * k * 48).toFixed(1)}|${back}`;
      if (this.shown.get(el) === key) return;
      this.shown.set(el, key);
      Object.assign(el.style, {
        display: "",
        left: `${50 + x * k * 48}%`,
        top: `${50 - y * k * 48}%`,
        opacity: back ? ".45" : "1",
      });
    };
    const n = this.near;
    rim(this.ship.at, n?.at ?? null);
    rim(this.ship.away, n?.at ? scale(n.at, -1) : null);
    rim(this.ship.push, n?.push ?? null);
    rim(this.ship.align, n?.align ?? null);
    const off = n?.off ?? null;
    const show = off ? "" : "none";
    if (this.across.style.display !== show)
      this.across.style.display = this.upright.style.display = show;
    if (off) {
      // Full deflection at 3 m, finer near the middle: fly toward the lines.
      const k = (m: number) =>
        24 * Math.sign(m) * Math.sqrt(Math.min(1, Math.abs(m) / 3));
      this.upright.style.left = `${(50 + k(-dot(off, X))).toFixed(1)}%`;
      this.across.style.top = `${(50 - k(-dot(off, Z))).toFixed(1)}%`;
    }
    const pitch =
      (Math.asin(Math.max(-1, Math.min(1, dot(Y, up)))) * 180) / Math.PI;
    // Heading of the nose is undefined pointing straight up (its sideways part is just
    // rounding noise), so near vertical use the vessel's top axis (navball "up", −Z).
    const H = Math.abs(pitch) < 85 ? Y : scale(Z, -1);
    const hdg =
      ((Math.atan2(dot(H, east), dot(H, north)) * 180) / Math.PI + 360) % 360;
    const txt = `HDG ${hdg.toFixed(0).padStart(3, "0")}°  PIT ${pitch.toFixed(0)}°`;
    if (this.readout.textContent !== txt) this.readout.textContent = txt;
  }

  /** Draw the ball on its own small canvas (independent of the main render pipeline). */
  render() {
    if (!this.ready || !this.dirty) return;
    this.dirty = false;
    this.renderer.render(this.scene, this.camera);
  }
}
