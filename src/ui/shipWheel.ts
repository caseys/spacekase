import type { Quat, Vec3 } from "../sim/vec";
import {
  cross,
  dot,
  len,
  norm,
  qAxisAngle,
  qmul,
  qRotate,
  scale,
  sub,
} from "../sim/vec";
import { northHere } from "../sim/north";

// Attitude wheel (touch or mouse): press on or near the ship and a ring appears round it, showing the ship's
// angle about one axis: the axis (of the chosen frame) pointing most nearly at the camera. Dragging
// round the ring turns a target attitude about that axis; the ship steers there, and then it's done (main.ts, steerTo).

export type WheelFrame = "auto" | "ship";
interface Axis {
  v: Vec3;
  name: string;
  b: Vec3;
  c: Vec3;
  rel: boolean;
}

export interface WheelCtx {
  /** Flight view, flying: false hides the wheel. */
  live: boolean;
  /** Ship centre on screen, px. */
  center: [number, number] | null;
  /** Ship half-length on screen, px. */
  shipPx: number;
  /** Nose tip and tail on screen, px (null if either is behind the camera). */
  ends: [[number, number], [number, number]] | null;
  q: Quat;
  /** Unit vector from the ship toward the camera (world). */
  toCam: Vec3;
  /** World offset from the ship centre → screen px (null behind the camera). */
  project: (off: Vec3) => [number, number] | null;
  r: Vec3;
  v: Vec3;
  orbiting: boolean;
  /** The attitude being steered to now (SAS 'target'), if any. */
  held: Quat | null;
}

const NS = "http://www.w3.org/2000/svg";
const deg = (a: number) => (a * 180) / Math.PI;
const svgEl = (tag: string, cls: string) => {
  const e = document.createElementNS(NS, tag);
  e.setAttribute("class", cls);
  return e;
};

export class ShipWheel {
  private root = document.createElement("div");
  private ring = svgEl("circle", "sw-ring");
  private edgeIn = svgEl("circle", "sw-edge");
  private edgeOut = svgEl("circle", "sw-edge");
  private ticks = svgEl("g", "");
  private zero = svgEl("line", "sw-zero");
  private arc = svgEl("path", "sw-arc");
  private cur = svgEl("circle", "sw-cur");
  private tgt = svgEl("circle", "sw-tgt");
  private lbl = document.createElement("div");
  private seg = document.createElement("div");
  private segBtns: HTMLButtonElement[] = [];
  frame: WheelFrame =
    localStorage.getItem("spacerace.wheelFrame") === "ship" ? "ship" : "auto";

  private ctx: WheelCtx | null = null;
  private R = 120;
  private until = 0;
  /** The drag in progress: its pointer, the axis (fixed for the drag), the attitude it turns, and how far. */
  private drag: {
    id: number;
    axis: Axis;
    base: Quat;
    last: number;
    turned: number;
  } | null = null;
  /** Target set by the last drag (shown until the ship gets there). */
  private target: Quat | null = null;

  constructor(
    private canvas: HTMLElement,
    private onTarget: (q: Quat) => void,
    private enabled: () => boolean,
  ) {
    this.root.id = "shipWheel";
    const svg = document.createElementNS(NS, "svg");
    svg.append(
      this.ring,
      this.edgeIn,
      this.edgeOut,
      this.ticks,
      this.zero,
      this.arc,
      this.cur,
      this.tgt,
    );
    this.lbl.className = "sw-lbl";
    this.seg.className = "sw-seg";
    for (const f of ["auto", "ship"] as WheelFrame[]) {
      const b = document.createElement("button");
      b.onclick = () => {
        this.frame = f;
        localStorage.setItem("spacerace.wheelFrame", f);
        this.until = performance.now() + 2500;
      };
      b.addEventListener("pointerdown", (e) => e.stopPropagation());
      this.segBtns.push(b);
      this.seg.appendChild(b);
    }
    this.root.append(svg, this.lbl, this.seg);
    document.body.appendChild(this.root);
    for (let i = 0; i < 24; i++)
      this.ticks.appendChild(svgEl("line", "sw-tick"));

    canvas.addEventListener("pointermove", (e) => {
      const d = this.drag;
      if (e.pointerId !== d?.id || !this.ctx?.center) return;
      const a = this.ang(e);
      // Near the centre the angle is noise: track it, but turn only once the finger is out a way.
      if (
        Math.hypot(
          e.clientX - this.ctx.center[0],
          e.clientY - this.ctx.center[1],
        ) < 36
      ) {
        d.last = a;
        return;
      }
      d.turned += Math.atan2(Math.sin(a - d.last), Math.cos(a - d.last));
      d.last = a;
      // The axis points at the viewer, so a clockwise turn on screen (y down) is a negative rotation about it.
      this.target = qmul(qAxisAngle(d.axis.v, -d.turned), d.base);
      this.onTarget(this.target);
      this.until = performance.now() + 2500;
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId === this.drag?.id) {
        this.drag = null;
        this.until = performance.now() + 2500;
      }
      const t = this.tap;
      if (e.pointerId === t?.id) {
        this.tap = null;
        const c = this.ctx;
        if (
          e.type === "pointerup" &&
          performance.now() - t.t < 500 &&
          Math.hypot(e.clientX - t.x, e.clientY - t.y) < 8 &&
          c &&
          this.onShip(c, e.clientX, e.clientY)
        ) {
          this.until = performance.now() + 2500;
        }
      }
    };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
  }

  /** A finger is on the ring. */
  get dragging() {
    return this.drag !== null;
  }

  /** A press that may become a tap on the ship (opens the wheel). */
  private tap: { id: number; x: number; y: number; t: number } | null = null;

  /** On the ship as drawn: within a few px of its nose-to-tail line (wider when it's big on screen). */
  private onShip(c: WheelCtx, x: number, y: number): boolean {
    if (!c.center) return false;
    const [a, b] = c.ends ?? [c.center, c.center];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    const k =
      l2 > 0
        ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2))
        : 0;
    const dist = Math.hypot(x - (a[0] + k * dx), y - (a[1] + k * dy));
    return dist <= Math.max(16, c.shipPx * 0.22);
  }

  private ang(e: PointerEvent) {
    const [cx, cy] = this.ctx!.center!;
    return Math.atan2(e.clientY - cy, e.clientX - cx);
  }

  /** Camera's pointer hook: takes the touch if it's on or near the ship, or on the wheel while it shows. */
  claim(e: PointerEvent): boolean {
    const c = this.ctx;
    if (!this.enabled() || !c?.live || !c.center) return false;
    const d = Math.hypot(e.clientX - c.center[0], e.clientY - c.center[1]);
    const showing = performance.now() < this.until;
    // Closed: a press on the ship is only a candidate tap; the camera still gets it, so a drag that
    // starts on the ship turns the view. A clean tap (see pointerup) opens the wheel.
    if (!showing) {
      if (this.onShip(c, e.clientX, e.clientY)) {
        this.tap = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          t: performance.now(),
        };
      }
      return false;
    }
    if (d > this.R + 40) return false;
    const axis = this.pickAxis(c);
    const held = c.held ?? null;
    this.drag = {
      id: e.pointerId,
      axis,
      base: held ?? c.q,
      last: this.ang(e),
      turned: 0,
    };
    this.until = performance.now() + 2500;
    this.canvas.setPointerCapture(e.pointerId);
    return true;
  }

  /** Axes of the chosen frame (each with two in-plane reference axes for its angle), nearest the camera first. */
  private axes(c: WheelCtx): Axis[] {
    if (this.frame === "ship") {
      const X = qRotate(c.q, [1, 0, 0]);
      const Y = qRotate(c.q, [0, 1, 0]);
      const Z = qRotate(c.q, [0, 0, 1]);
      return [
        { v: X, name: "Pitch", b: Y, c: Z, rel: true },
        { v: Y, name: "Roll", b: Z, c: X, rel: true },
        { v: Z, name: "Yaw", b: X, c: Y, rel: true },
      ];
    }
    const U = norm(c.r);
    if (c.orbiting && len(cross(c.r, c.v)) > 1) {
      const Nn = norm(cross(c.r, c.v));
      const P = cross(Nn, U);
      return [
        { v: Nn, name: "Pitch", b: P, c: U, rel: false }, // 0° prograde horizon, +90° radial out
        { v: U, name: "Yaw", b: P, c: Nn, rel: false }, // 0° prograde, +90° toward normal
        { v: P, name: "Roll", b: U, c: Nn, rel: false },
      ];
    }
    let N = northHere(U);
    N = len(N) > 1e-6 ? norm(N) : [1, 0, 0];
    const E = cross(N, U);
    return [
      { v: U, name: "Heading", b: N, c: E, rel: false }, // from north toward east
      { v: E, name: "Pitch N–S", b: U, c: N, rel: false }, // from vertical toward north
      { v: N, name: "Pitch E–W", b: U, c: E, rel: false }, // from vertical toward east
    ];
  }

  private pickAxis(c: WheelCtx): Axis {
    let best: Axis | null = null;
    let bd = -1;
    for (const a of this.axes(c)) {
      const d = Math.abs(dot(a.v, c.toCam));
      if (d > bd) {
        bd = d;
        best = a;
      }
    }
    // Point it at the viewer so screen turns map one way round.
    if (dot(best!.v, c.toCam) < 0)
      best = { ...best!, v: scale(best!.v, -1), b: best!.c, c: best!.b };
    return best!;
  }

  /** The body axis (body coordinates) that best shows a turn about `axis`: the nose unless it's nearly along it. */
  private indicator(q: Quat, axis: Vec3): Vec3 {
    if (Math.abs(dot(qRotate(q, [0, 1, 0]), axis)) < 0.8) return [0, 1, 0];
    return Math.abs(dot(qRotate(q, [1, 0, 0]), axis)) <
      Math.abs(dot(qRotate(q, [0, 0, 1]), axis))
      ? [1, 0, 0]
      : [0, 0, 1];
  }

  /** Screen angle of a world direction, flattened onto the wheel's plane. */
  private screenAng(c: WheelCtx, axis: Vec3, dir: Vec3): number | null {
    const p = sub(dir, scale(axis, dot(dir, axis)));
    if (len(p) < 1e-6) return null;
    const s = c.project(norm(p));
    if (!s || !c.center) return null;
    return Math.atan2(s[1] - c.center[1], s[0] - c.center[0]);
  }

  /** Map view, menu, hangar: nothing to steer. */
  hide() {
    this.ctx = null;
    this.drag = null;
    this.root.classList.remove("on");
    this.seg.style.pointerEvents = "none";
  }

  frameUpdate(c: WheelCtx) {
    this.ctx = c;
    if (!c.held) this.target = null;
    else if (!this.drag) this.target = c.held;
    const on =
      this.enabled() &&
      c.live &&
      !!c.center &&
      (this.drag !== null || performance.now() < this.until);
    this.root.classList.toggle("on", on);
    this.seg.style.pointerEvents = on ? "" : "none";
    if (!on || !c.center) return;
    const [cx, cy] = c.center;
    this.R = Math.max(
      110,
      Math.min(0.42 * Math.min(innerWidth, innerHeight), c.shipPx + 56),
    );
    const R = this.R;
    for (const [e, r] of [
      [this.ring, R],
      [this.edgeIn, R - 11],
      [this.edgeOut, R + 11],
    ] as [Element, number][]) {
      e.setAttribute("cx", String(cx));
      e.setAttribute("cy", String(cy));
      e.setAttribute("r", String(r));
    }
    const axis = this.drag?.axis ?? this.pickAxis(c);
    const body = this.indicator(c.q, axis.v);
    const ind = qRotate(c.q, body);
    const aCur = this.screenAng(c, axis.v, ind);
    // Angle reference (0°): the frame's b axis; ticks every 15° from it.
    const aZero = axis.rel ? aCur : this.screenAng(c, axis.v, axis.b);
    const z0 = aZero ?? 0;
    [...this.ticks.children].forEach((t, i) => {
      const a = z0 + (i * Math.PI) / 12;
      const r0 = R - (i % 2 ? 4 : 8);
      const r1 = R + (i % 2 ? 4 : 8);
      t.setAttribute("x1", String(cx + r0 * Math.cos(a)));
      t.setAttribute("y1", String(cy + r0 * Math.sin(a)));
      t.setAttribute("x2", String(cx + r1 * Math.cos(a)));
      t.setAttribute("y2", String(cy + r1 * Math.sin(a)));
    });
    const showZero = !axis.rel && aZero !== null;
    this.zero.style.display = showZero ? "" : "none";
    if (showZero) {
      this.zero.setAttribute("x1", String(cx + (R - 14) * Math.cos(z0)));
      this.zero.setAttribute("y1", String(cy + (R - 14) * Math.sin(z0)));
      this.zero.setAttribute("x2", String(cx + (R + 14) * Math.cos(z0)));
      this.zero.setAttribute("y2", String(cy + (R + 14) * Math.sin(z0)));
    }
    const knob = (k: Element, a: number | null, r: number) => {
      k.setAttribute("display", a === null ? "none" : "");
      if (a === null) return;
      k.setAttribute("cx", String(cx + R * Math.cos(a)));
      k.setAttribute("cy", String(cy + R * Math.sin(a)));
      k.setAttribute("r", String(r));
    };
    knob(this.cur, aCur, 9);
    // Target: the same body axis, turned to the target attitude.
    const tq = this.target;
    const tInd = tq ? qRotate(tq, body) : null;
    const aT = tInd ? this.screenAng(c, axis.v, tInd) : null;
    knob(this.tgt, aT, 11);
    if (aT !== null && aCur !== null) {
      let d = Math.atan2(Math.sin(aT - aCur), Math.cos(aT - aCur));
      if (Math.abs(d) < 0.01) d = 0;
      const x0 = cx + R * Math.cos(aCur);
      const y0 = cy + R * Math.sin(aCur);
      const x1 = cx + R * Math.cos(aT);
      const y1 = cy + R * Math.sin(aT);
      this.arc.setAttribute(
        "d",
        d ? `M${x0} ${y0}A${R} ${R} 0 0 ${d > 0 ? 1 : 0} ${x1} ${y1}` : "",
      );
    } else this.arc.setAttribute("d", "");
    // Label: axis and angle (frame angle, or for the ship's own axes the turn still to go).
    const angIn = (v: Vec3) => deg(Math.atan2(dot(v, axis.c), dot(v, axis.b)));
    let txt: string;
    if (axis.rel) {
      const togo =
        aT !== null && aCur !== null
          ? -deg(Math.atan2(Math.sin(aT - aCur), Math.cos(aT - aCur)))
          : 0;
      txt = `<b>${axis.name}</b> ${tq ? `<i>to go</i> ${togo >= 0 ? "+" : ""}${togo.toFixed(0)}°` : ""}`;
    } else {
      const a = angIn(ind);
      const fmt = (x: number) =>
        `${(axis.name === "Heading" ? (x + 360) % 360 : x).toFixed(0)}°`;
      txt = `<b>${axis.name}</b> ${fmt(a)}${tInd ? ` <i>→</i> ${fmt(angIn(tInd))}` : ""}`;
    }
    if (this.lbl.innerHTML !== txt) this.lbl.innerHTML = txt;
    this.lbl.style.left = `${cx}px`;
    this.lbl.style.top = `${cy - R - 18}px`;
    this.seg.style.left = `${cx}px`;
    this.seg.style.top = `${Math.min(innerHeight - 50, cy + R + 18)}px`;
    const names = [c.orbiting ? "Orbit" : "Surface", "Ship"];
    this.segBtns.forEach((b, i) => {
      if (b.textContent !== names[i]) b.textContent = names[i];
      b.classList.toggle("on", (i === 0) === (this.frame === "auto"));
    });
  }
}
