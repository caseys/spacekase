import * as THREE from "three/webgpu";
import { ArrowTurn, dragged } from "../ui/keys";

/**
 * Chase camera orbiting the render origin, with "up" following the local
 * vertical so the horizon stays level. Drag or the arrow keys to orbit, wheel or pinch to zoom.
 */
export class ChaseCamera {
  az = 0.9;
  el = 0.15;
  dist = 45;
  minDist = 4;
  maxDist = 1e7;
  private drag = false;
  private readonly arrows = new ArrowTurn();
  private turning = false;
  /** The player is turning the view, by hand or with the arrow keys. */
  get dragging() {
    return this.drag || this.turning;
  }
  /** Radians the view goes round per pixel dragged. */
  private turn = 0.005;
  /** Mirror left/right drag (the map's frame turns the other way round). */
  flipAz = false;

  /** Touch: return true to take a pointer for something else (the ship wheel); the camera then ignores it. */
  claim: ((e: PointerEvent) => boolean) | null = null;
  /** True while something else owns the view (the inside view): drags and the wheel are ignored. */
  off: (() => boolean) | null = null;
  /** Cmd+wheel: slide the view along the vessel instead of zooming (deltaY). */
  onSlide: ((dy: number) => void) | null = null;

  constructor(el: HTMLElement) {
    let drag = false;
    let lx = 0;
    let ly = 0;
    // Touch pointers held on the view (two of them pinch to zoom); a claimed one is never added.
    const pts = new Map<number, { x: number; y: number }>();
    let span = 0;
    const spanNow = () => {
      const [a, b] = [...pts.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    el.addEventListener("pointerdown", (e) => {
      if (this.off?.() || this.claim?.(e)) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pts.size === 2) {
        drag = false;
        span = spanNow();
        return;
      }
      if (pts.size > 2) return;
      drag = this.drag = true;
      lx = e.clientX;
      ly = e.clientY;
      el.setPointerCapture(e.pointerId);
    });
    const up = (e: PointerEvent) => {
      if (!pts.delete(e.pointerId)) return;
      if (pts.size === 1) {
        const [p] = pts.values();
        lx = p.x;
        ly = p.y;
        drag = true;
        return;
      } // pinch → one-finger orbit
      if (pts.size === 0) drag = this.drag = false;
    };
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    el.addEventListener("pointermove", (e) => {
      const p = pts.get(e.pointerId);
      if (!p) return;
      p.x = e.clientX;
      p.y = e.clientY;
      if (pts.size === 2) {
        const s = spanNow();
        if (span > 0 && s > 0)
          this.dist = Math.max(
            this.minDist,
            Math.min(this.maxDist, this.dist * (span / s)),
          );
        span = s;
        return;
      }
      if (!drag) return;
      const [dx, dy] = dragged(e, e.clientX - lx, e.clientY - ly);
      this.orbit(dx * this.turn, dy * this.turn);
      lx = e.clientX;
      ly = e.clientY;
    });
    el.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        if (this.off?.()) return;
        if (e.metaKey && this.onSlide) {
          this.onSlide(e.deltaY);
          return;
        }
        this.dist = Math.max(
          this.minDist,
          Math.min(this.maxDist, this.dist * Math.exp(e.deltaY * 0.0015)),
        );
      },
      { passive: false },
    );
  }

  private orbit(dx: number, dy: number) {
    this.az -= dx * (this.flipAz ? -1 : 1);
    this.el = Math.max(-1.55, Math.min(1.55, this.el + dy));
  }
  /** One frame of the arrow keys held (slower close to a globe, as a drag is). */
  steer(keys: ReadonlySet<string>, dt: number) {
    this.turning = !this.off?.() && this.arrows.step(keys, dt);
    const k = this.turn / 0.005;
    if (this.turning) this.orbit(this.arrows.x * k, this.arrows.y * k);
  }

  /** On: close to a globe of this radius a drag turns it less, so the ground stays under the finger. */
  holdGround(on: boolean, R: number, fov: number) {
    const ground = 2 * (this.dist - R) * Math.tan((fov * Math.PI) / 360);
    this.turn = on ? Math.min(0.005, ground / innerHeight / R) : 0.005;
  }
  /** No nearer than this, from now on. */
  keepOff(m: number) {
    this.minDist = m;
    this.dist = Math.max(this.dist, m);
  }

  /** up/north: unit vectors of the local frame at the focus point. */
  apply(cam: THREE.PerspectiveCamera, up: THREE.Vector3, north: THREE.Vector3) {
    const east = new THREE.Vector3().crossVectors(north, up);
    const h = Math.cos(this.el) * this.dist;
    cam.position
      .set(0, 0, 0)
      .addScaledVector(north, h * Math.cos(this.az))
      .addScaledVector(east, h * Math.sin(this.az))
      .addScaledVector(up, Math.sin(this.el) * this.dist);
    cam.up.copy(up);
    cam.lookAt(0, 0, 0);
  }
}
