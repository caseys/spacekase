import {
  flatSide,
  onFoot,
  partDef,
  portSink,
  type PartDef,
} from "../vessel/catalog";
import type { Craft, CraftPart } from "../vessel/craft";
import { partQ, qBetween } from "../vessel/dock";
import { onFace, sectionAt, sideNear } from "../vessel/hullSection";
import {
  add,
  conj,
  dot,
  len,
  qRotate,
  qmul,
  scale,
  sub,
  type Quat,
  type Vec3,
} from "../sim/vec";
import { asPart } from "./poses";

/** How wide a hull is y above its foot: a cone is narrower toward its small end. */
export const girth = (d: PartDef, y: number) =>
  d.rBot + ((d.rTop - d.rBot) * Math.min(d.h, Math.max(0, y))) / d.h;

/**
 * Where on a hull's side a part goes that the file has h = [x, z] out from its axis, and which way it looks out: on a round
 * hull r out along h; on a flat-sided one (box) on the face h points at, as far along it as the file has it (on a side, within its flat).
 */
export function sideOf(
  d: PartDef,
  h: [number, number],
  r: number,
): { at: [number, number, number]; n: [number, number, number] } {
  const l = Math.hypot(h[0], h[1]);
  if (!d.box) {
    const u: [number, number] = l > 1e-4 ? [h[0] / l, h[1] / l] : [1, 0];
    return { at: [u[0] * r, 0, u[1] * r], n: [u[0], 0, u[1]] };
  }
  const [hx, hz] = d.box;
  const lim = (v: number, m: number) => Math.max(-m, Math.min(m, v));
  if (Math.abs(h[0]) / hx >= Math.abs(h[1]) / hz) {
    const out = Math.sign(h[0]) || 1;
    const [lo, hi] = flatSide(d);
    return {
      at: [out * hx, 0, Math.max(lo, Math.min(hi, h[1]))],
      n: [out, 0, 0],
    };
  }
  const out = Math.sign(h[1]) || 1;
  return { at: [lim(h[0], hx), 0, out * hz], n: [0, 0, out] };
}

/** The nearest place on a wing to one y above its foot and x out from its root: they lean back, so there is less of it further out. */
export function onChord(d: PartDef, x: number, y: number): number {
  const f = d.fin;
  if (!f) return Math.min(d.h, Math.max(0, y));
  const out = Math.min(1, Math.abs(x) / f.span);
  const lead = d.h - f.sweep * out;
  const back = (d.h - f.sweep - f.tip) * out;
  return Math.max(back, Math.min(lead, y));
}

/** A gear leg of ours, that goes down along its own +X. */
export const isLeg = (d: PartDef) =>
  !!d.tire?.up && Math.abs(d.tire.up[1]) < 0.5;
/** How high up a wheel of ours its mount is, its own axes: where it was put on a face (asFiled). */
export const mountY = (d: PartDef) =>
  isLeg(d) ? (d.srfY ?? d.h / 2) : (d.tire?.hub[1] ?? d.h / 2);

/** Further than this from ours, a part on a side is where the file has it on purpose (KSP's offset tool), m. */
const REACH = 1.2;
/** Not seated: what meets the air as it is set, and what reaches between two parts. */
const unseated = (d: PartDef) => !!d.fin || d.id.startsWith("strut.");

/**
 * Where a part on a side meets the one it is on, its own axes, as seen from the parent (L: its own point to the parent's axes),
 * and how far into the parent's skin that point goes (a port on its foot, into the hull). A port by its
 * foot; a wheel by its bracket; the rest by the nearest of its back (a cone's side at that height), but a plate or a parachute's case turned
 * to lie along the hull by the nearest of it.
 */
function contactOf(
  d: PartDef,
  pd: PartDef,
  L: (v: Vec3) => Vec3,
): { at: Vec3; sink: number } {
  if (d.tire) return { at: [-d.srfR, d.srfY ?? d.h / 2, 0], sink: 0 };
  if (onFoot(d)) {
    const l = L([0, 0, 0]);
    return {
      at: [0, 0, 0],
      sink: portSink(d, pd.box ? 0 : girth(pd, l[1])),
    };
  }
  // (its back is a line down its side: where on it is nearest the hull)
  const backAt = (y: number): Vec3 => [
    -(d.rTop === d.rBot ? d.srfR : Math.min(d.srfR, girth(d, y))),
    y,
    0,
  ];
  let y = d.srfY ?? d.h / 2;
  for (let i = 0; i <= 8; i++) {
    const v = (d.h * i) / 8;
    if (offSkin(pd, L(backAt(v))) < offSkin(pd, L(backAt(y))) - 0.005) y = v;
  }
  const back = L(backAt(y));
  const out = sub(L([0, y, 0]), back);
  // (what lies along the hull, a plate or a parachute's case, by the nearest of it)
  if (dot(out, skinNear(pd, back).n) > 0.5 * len(out) || !(d.box || d.chute))
    return { at: backAt(y), sink: 0 };
  let best: { at: Vec3; far: number } = { at: [0, y, 0], far: Infinity };
  for (let i = 0; i <= 6; i++)
    for (let j = 0; j < 16; j++)
      for (const f of [0.5, 1]) {
        const h = (d.h * i) / 6;
        const a = (j * Math.PI) / 8;
        const v: Vec3 = d.box
          ? [Math.cos(a) * d.box[0] * f, h, Math.sin(a) * d.box[1] * f]
          : [Math.cos(a) * girth(d, h) * f, h, Math.sin(a) * girth(d, h) * f];
        const far = offSkin(pd, L(v));
        if (far < best.far) best = { at: v, far };
      }
  return { at: best.at, sink: 0 };
}
/** The nearest place on a part's skin to l, its own axes: its side, or an end where l is past it and within its outline. */
function skinNear(d: PartDef, l: Vec3): { at: Vec3; n: Vec3 } {
  const s = sideNear(d, l);
  if (s.out >= 0 || (l[1] >= 0 && l[1] <= d.h)) return s;
  return endNear(d, l, l[1] > d.h);
}
/** The nearest place to l on a part's top or bottom, at least edge in from its rim where it is wide enough. */
function endNear(
  d: PartDef,
  l: Vec3,
  top: boolean,
  edge = 0,
): { at: Vec3; n: Vec3 } {
  const lim = (v: number, m: number) => Math.max(-m, Math.min(m, v));
  let [x, z] = [l[0], l[2]];
  if (d.box) {
    x = lim(x, Math.max(0, d.box[0] - edge));
    z = lim(z, Math.max(0, d.box[1] - edge));
  } else if (!sectionAt(d, 0)) {
    const r = Math.max(0, (top ? d.rTop : d.rBot) - edge);
    const h = Math.hypot(x, z);
    if (h > r) [x, z] = [(x * r) / h, (z * r) / h];
  }
  return { at: [x, top ? d.h : 0, z], n: [0, top ? 1 : -1, 0] };
}
/** How far a point (the part's axes) is off its side, up or down past its ends too; less than 0 inside. */
function offSkin(d: PartDef, l: Vec3): number {
  const s = sideNear(d, l);
  const past = Math.max(-l[1], l[1] - d.h, 0);
  return past > 0 ? Math.hypot(Math.max(0, s.out), past) : s.out;
}

/**
 * Each part on a side, where ours meet: KSP's hulls and ours aren't the same size or shape, so what the file has touching may
 * stand off ours. It is moved, with what hangs on it, until where it meets the hull (contactOf) is on the parent's skin: a
 * spaceplane's facets, a box's faces, a round one's side, no further up or down than the parent goes. On a facet that leans
 * (a slope, a chamfer) it is turned about the hull's length to lie flat on it; a wheel only when that keeps the way it rolls.
 * Wheels may go to the part they are beside instead (ours are moved along to balance the ship). level: wheels only, and only
 * sideways in the ship's axes, for once they have been let down to the ground (settle). What is further off than REACH, or
 * turned to the hull's end, stays.
 */
export function seatSides(craft: Craft, level = false) {
  const parts = craft.parts;
  const byId = new Map(parts.map((p) => [p.id, p]));
  const kids = new Map<number, CraftPart[]>();
  for (const p of parts) {
    const k = kids.get(p.parent) ?? [];
    k.push(p);
    kids.set(p.parent, k);
  }
  const under = (p: CraftPart): CraftPart[] => [
    p,
    ...(kids.get(p.id) ?? []).flatMap(under),
  ];
  /** Turned by R about the point o, then moved by m: p and all that hangs on it (ship's axes). */
  const shift = (p: CraftPart, R: Quat, o: Vec3, m: Vec3) => {
    for (const x of under(p)) {
      const q = qmul(R, partQ(x));
      Object.assign(
        x,
        asPart({ p: add(add(o, qRotate(R, sub(x.pos, o))), m), q }),
      );
      if (!x.roll) delete x.roll;
      if (!x.pitch) delete x.pitch;
    }
  };
  for (const p of parts) {
    if (p.node !== "surface" || p.docked || p.grab) continue;
    const d = partDef(p.part);
    if (unseated(d) || (level && !d.tire)) continue;
    let on = byId.get(p.parent);
    if (!on || unseated(partDef(on.part))) continue;
    const local = (q: CraftPart) => {
      const iq = conj(partQ(q));
      return (v: Vec3) =>
        qRotate(iq, sub(add(p.pos, qRotate(partQ(p), v)), q.pos));
    };
    // A wheel past either end of its part: on the one it is beside, if that is nearer.
    if (d.tire) {
      const mount: Vec3 = [-d.srfR, d.srfY ?? d.h / 2, 0];
      const mine = new Set(under(p));
      let far = offSkin(partDef(on.part), local(on)(mount));
      for (const q of parts) {
        const qd = partDef(q.part);
        if (mine.has(q) || q === on || !qd.srfTarget || qd.tire || unseated(qd))
          continue;
        const f = offSkin(qd, local(q)(mount));
        if (f < far - 0.05) {
          far = f;
          on = q;
        }
      }
      p.parent = on.id;
    }
    const pd = partDef(on.part);
    let L = local(on);
    const Q = partQ(on);
    const c = contactOf(d, pd, L);
    let at = L(c.at);
    // (a port looks out along its own +Y, the rest +X)
    const ax = sub(L(onFoot(d) ? [0, 1, 0] : [1, 0, 0]), L([0, 0, 0]));
    // A port's foot no nearer either end of the hull than its edge reaches, where the hull is long enough for it.
    const e = onFoot(d) ? d.rBot * Math.sqrt(Math.max(0, 1 - ax[1] ** 2)) : 0;
    const y = pd.h > 2 * e ? Math.max(e, Math.min(pd.h - e, at[1])) : at[1];
    // (a port on an end, with its edge on it)
    const end = onFoot(d) && Math.abs(ax[1]) > 0.7 * len(ax);
    // A wheel goes on the face the file has its mount on (KSP's wheels are fixed by their hub, ours by a bracket above it).
    const face =
      d.tire && !level ? sideNear(pd, L([-d.srfR, mountY(d), 0])) : null;
    const near = (v: Vec3): { at: Vec3; n: Vec3 } =>
      face
        ? {
            at: face.edge ? onFace(face.edge, v, v[1]) : sideNear(pd, v).at,
            n: face.n,
          }
        : end
          ? endNear(pd, v, ax[1] > 0, d.rBot)
          : skinNear(pd, v);
    let s = near([at[0], y, at[2]]);
    // (a port stands along the skin's way out, the rest as they are but on a hull's slope)
    const tilt = onFoot(d)
      ? Math.acos(Math.max(-1, Math.min(1, dot(ax, s.n) / len(ax))))
      : 0;
    const want = (t: { at: Vec3; n: Vec3 }) =>
      sub(add(t.at, scale(t.n, -c.sink)), at);
    if (
      tilt < 0.03 &&
      (len(want(s)) < 0.005 ||
        (!end &&
          !face &&
          Math.abs(y - at[1]) < 0.005 &&
          offSkin(pd, at) <= -c.sink + 0.005))
    )
      continue;
    const o = add(on.pos, qRotate(Q, at));
    const ahead = sub(L([0, 0, 1]), L([0, 0, 0]));
    const flat = Math.hypot(ax[0], ax[2]);
    const turn = (u: Vec3) => {
      shift(p, qmul(qmul(Q, qBetween(u, s.n)), conj(Q)), o, [0, 0, 0]);
      L = local(on);
      at = L(c.at);
      s = near([at[0], y, at[2]]);
    };
    // Flat on a facet that leans (about the hull's length; a wheel only if it rolls along it).
    const lies =
      sectionAt(pd, at[1]) &&
      !onFoot(d) &&
      !d.engine &&
      !isLeg(d) &&
      flat > 0.85 &&
      (!d.tire || Math.abs(ahead[1]) > 0.9);
    const across = (n: Vec3) =>
      Math.acos(Math.max(-1, Math.min(1, dot(ax, n) / flat)));
    if (!level && lies) {
      const a = across(s.n);
      if (a > 0.03 && a < 1.05) turn([ax[0] / flat, 0, ax[2] / flat]);
    } else if (!level && tilt > 0.03 && tilt < 1.05)
      turn(sub(L([0, 1, 0]), L([0, 0, 0])));
    let m = want(s);
    if (level) {
      // across, not up or down: as far in as the skin is at that height
      const up = qRotate(conj(Q), [0, 1, 0]);
      m = [0, 0, 0];
      let x = at;
      for (let k = 0; k < 6; k++) {
        const t = sideNear(pd, x);
        let v = sub(t.at, x);
        v = sub(v, [
          up[0] * dot(v, up),
          up[1] * dot(v, up),
          up[2] * dot(v, up),
        ]);
        x = add(x, v);
        m = add(m, v);
      }
      // (none at that height: onto the nearest of it, up again)
      if (offSkin(pd, x) > 0.02) m = sub(s.at, at);
    }
    if (len(m) < 0.005 || len(m) > REACH) continue;
    shift(p, [0, 0, 0, 1], o, qRotate(Q, m));
    if (level && lies) {
      // let down onto a facet that leans: turned to it now, about where it meets it
      const f = sideNear(pd, L(c.at));
      const a = across(f.n);
      if (a > 0.03 && a < 1.05) {
        const w = add(on.pos, qRotate(Q, L(c.at)));
        shift(
          p,
          qmul(
            qmul(Q, qBetween([ax[0] / flat, 0, ax[2] / flat], f.n)),
            conj(Q),
          ),
          w,
          [0, 0, 0],
        );
      }
    }
  }
}
