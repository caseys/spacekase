/**
 * The insides of station modules, in the part's own axes, drawn in the world scene with the world camera. They
 * light themselves (lamps worked out in the shader): no scene lights to recompile anything, and no sun shadow
 * needed, which would be far too coarse in here. Built when someone leaves their seat, thrown away after.
 */
import * as THREE from "three/webgpu";
import {
  attribute,
  dot,
  float,
  length,
  max,
  mix,
  normalLocal,
  normalView,
  normalize,
  positionLocal,
  smoothstep,
  uniform,
  vec3,
} from "three/tsl";
import { faceAt, racked, racks } from "./racks";
import {
  alarm,
  alarmLight,
  alarmTint,
  beacons,
  bleached,
} from "./airlockAlarm";
import { lostTint } from "./lostTint";
import { freeObjects } from "./free";
import type { PartDef } from "../vessel/catalog";
import { Bag, beam, C, onWall, polar, rod, TAU, type Geo, type V } from "./bag";
import { furnishings } from "./furnishings";
import {
  importedInside,
  insideNow,
  leaveInside,
  type Gap,
} from "./importedInside";
import { sign, type Place } from "./signs";
import { seatRoom } from "./seatRoom";
import { hatchesOf } from "../vessel/interior";

/** How lit the cabin is, each room its own: 1 with the lights on, 0 with them off (the little status lamps stay). */
const lamp = uniform(1).onObjectUpdate(
  ({ object }) => (object?.userData.lamp as number | undefined) ?? 1,
);
/** How thick the hull is, m: between the outside of the part and the room's walls and ends. */
export const SKIN = 0.07;
const SHAPES = ["node", "habitat", "lab", "airlock", "cupola"];
export const hasInside = (d: PartDef) =>
  !!d.inside || SHAPES.includes(d.shape ?? "");

/** Can one look out of it? */
export const hasWindows = (d: PartDef) =>
  !!d.inside || d.shape === "habitat" || d.shape === "cupola";

/** The room of a module: a cylinder, standing on the part's own axis but in a cupola, whose axis points out from the hull. */
export function roomOf(d: PartDef): {
  r: number;
  h: number;
  frame: THREE.Matrix4;
} {
  if (d.inside)
    return { r: d.inside.r + SKIN, h: d.h, frame: new THREE.Matrix4() };
  if (d.shape !== "cupola")
    return { r: d.rTop, h: d.h, frame: new THREE.Matrix4() };
  return {
    r: d.rTop,
    h: 2 * d.srfR,
    frame: new THREE.Matrix4()
      .makeRotationZ(-Math.PI / 2)
      .setPosition(-d.srfR, d.h / 2, 0),
  };
}
/** Turned inside out: seen from within. */
function inward(g: Geo): Geo {
  const flat = g.index ? g.toNonIndexed() : g;
  const p = flat.getAttribute("position");
  const n = flat.getAttribute("normal");
  for (let i = 0; i < p.count; i += 3) {
    for (const a of [p, n, flat.getAttribute("uv")]) {
      for (let k = 0; a && k < a.itemSize; k++) {
        const x = a.getComponent(i + 1, k);
        a.setComponent(i + 1, k, a.getComponent(i + 2, k));
        a.setComponent(i + 2, k, x);
      }
    }
  }
  for (let i = 0; i < n.count; i++)
    n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  return flat;
}
/** A band of the wall at radius r: angle a (0 toward +X, a quarter turn toward -Z) and w radians wide. */
const curved = (r: number, y: number, h: number, a: number, w: number) =>
  inward(
    new THREE.CylinderGeometry(
      r,
      r,
      h,
      Math.max(3, Math.round((w / TAU) * 72)),
      1,
      true,
      a + TAU / 4 - w / 2,
      w,
    ).translate(0, y, 0),
  );
/** A round door set in the wall at angle a, with its frame and handle. */
function door(lit: Bag, glow: Bag, W: number, a: number, y: number, r: number) {
  const at = (g: Geo, x: number) =>
    g
      .rotateY(-TAU / 4)
      .translate(x, y, 0)
      .rotateY(a); // made facing +Z, turned to face the axis
  const x = Math.sqrt(W * W - r * r) - 0.005;
  lit.add(
    C.trim,
    at(new THREE.TorusGeometry(r, 0.035, 4, 12), x),
    at(new THREE.TorusGeometry(r * 0.55, 0.012, 6, 32), x - 0.02),
  );
  lit.add(C.pad, at(new THREE.CircleGeometry(r, 40), x));
  lit.add(C.dark, at(new THREE.BoxGeometry(r * 0.9, 0.04, 0.035), x - 0.035));
  glow.add(
    C.led,
    at(new THREE.CircleGeometry(0.014, 10).translate(0, r * 0.75, 0), x - 0.02),
  );
}

/** An end of the room at height y, facing up (1) or down (-1): a hatch in the middle, open through the hull or shut. */
function end(
  lit: Bag,
  glow: Bag,
  W: number,
  y: number,
  up: 1 | -1,
  hole: number,
  open: boolean,
  outer: number,
) {
  const flat = (g: Geo) => g.rotateX(-up * (TAU / 4));
  if (!hole) {
    lit.add(C.wall, flat(new THREE.CircleGeometry(W, 64)).translate(0, y, 0));
    return;
  }
  lit.add(
    C.wall,
    flat(new THREE.RingGeometry(hole, W, 64, 1)).translate(0, y, 0),
  );
  // Panel seams, and the frame round the hatch.
  lit.add(
    C.trim,
    flat(new THREE.RingGeometry(W * 0.78, W * 0.8, 64)).translate(
      0,
      y + up * 0.002,
      0,
    ),
  );
  lit.add(
    C.trim,
    flat(new THREE.RingGeometry(hole, hole + 0.06, 12)).translate(
      0,
      y + up * 0.012,
      0,
    ),
  );
  for (let i = 0; i < 12; i++) {
    const a = ((i + 0.5) / 12) * TAU;
    lit.add(
      C.dark,
      new THREE.CylinderGeometry(0.008, 0.008, 0.012, 6).translate(
        ...polar(hole + 0.035, a, y + up * 0.016),
      ),
    );
  }
  for (let i = 0; i < 4; i++) {
    const a = (i * TAU) / 4 + TAU / 8;
    const at = (turn: number, lift: number) =>
      polar(hole + 0.13, a + turn, y + up * lift);
    lit.add(
      C.rail,
      rod(at(-0.3, 0.06), at(0.3, 0.06), 0.015),
      rod(at(-0.3, 0), at(-0.3, 0.06), 0.012),
      rod(at(0.3, 0), at(0.3, 0.06), 0.012),
    );
    glow.add(
      C.led,
      flat(new THREE.CircleGeometry(0.014, 10)).translate(
        ...polar(hole + 0.22, a, y + up * 0.004),
      ),
    );
  }
  if (open) {
    // Its half of the way through to the next room.
    lit.add(
      C.dark,
      inward(
        new THREE.CylinderGeometry(
          hole,
          hole,
          Math.abs(y - outer),
          40,
          1,
          true,
        ).translate(0, (y + outer) / 2, 0),
      ),
    );
    // In a tunnel, rails along the sides to pull oneself by: nothing across the way.
    const far = Math.abs(y - outer);
    for (const a of [TAU / 8, (5 * TAU) / 8]) {
      const at = (x: number) => polar(hole - 0.035, a, y - up * x);
      if (far > 0.2) lit.add(C.rail, rod(at(0.05), at(far), 0.012));
    }
    return;
  }
  lit.add(
    C.pad,
    flat(new THREE.CircleGeometry(hole, 48)).translate(0, y + up * 0.006, 0),
  );
  lit.add(
    C.trim,
    flat(new THREE.RingGeometry(hole * 0.5, hole * 0.56, 40)).translate(
      0,
      y + up * 0.009,
      0,
    ),
  );
  lit.add(
    C.dark,
    new THREE.BoxGeometry(hole, 0.03, 0.045).translate(0, y + up * 0.025, 0),
    new THREE.BoxGeometry(0.045, 0.03, hole).translate(0, y + up * 0.025, 0),
  );
}

/** The hatch at one end of a room: how wide (0: none), and whether it stands open. */
export interface End {
  size: number;
  open: boolean;
  /** How long the tunnel behind it is, to the next room's hatch, m (none: straight into it). */ far?: number;
  /** There is no room at its other end to draw the other half of it. */
  whole?: boolean;
  /** What a sign beside it says. */
  says?: Place[];
}
/** An open hatch in the wall: its angle (as `curved`), height and width. */
export interface Side {
  says?: Place[];
  a: number;
  y: number;
  size: number;
  far?: number;
  whole?: boolean;
}
/** A sign, put where `place` turns it. */
function post(lit: Bag, glow: Bag, places: Place[], place: (g: Geo) => Geo) {
  const s = sign(places);
  lit.add(C.dark, place(s.plate));
  for (const { color, geos } of s.inks) glow.add(color, ...geos.map(place));
}
/** A sign on the wall at angle a and height y, upright along the room. */
const wallSign = (
  lit: Bag,
  glow: Bag,
  W: number,
  a: number,
  y: number,
  to: Place[],
) =>
  post(lit, glow, to, (g) =>
    g
      .rotateY(-TAU / 4)
      .translate(W - 0.05, y, 0)
      .rotateY(a),
  );
/** Signs on an end, above and below the hatch: one of them reads upright whichever way up one comes. */
function endSigns(
  lit: Bag,
  glow: Bag,
  y: number,
  up: 1 | -1,
  hole: number,
  to: Place[],
) {
  for (const s of [1, -1]) {
    const far = hole + 0.19 + to.length * 0.045;
    post(lit, glow, to, (g) =>
      g
        .translate(0, far, 0)
        .rotateZ(s > 0 ? 0 : TAU / 2)
        .rotateX(-up * (TAU / 4))
        .translate(0, y + up * 0.02, 0),
    );
  }
}
/** The way through the wall of a room of radius W: a frame, and its half of the tube out to the hull. */
function sideWay(lit: Bag, glow: Bag, W: number, outer: number, s: Side) {
  const r = s.size / 2;
  const x = Math.sqrt(W * W - r * r);
  const turn = (g: Geo) =>
    g
      .rotateY(TAU / 4)
      .translate(x - 0.01, s.y, 0)
      .rotateY(s.a);
  lit.add(C.trim, turn(new THREE.TorusGeometry(r + 0.04, 0.035, 4, 12)));
  lit.add(C.rail, turn(new THREE.TorusGeometry(r + 0.13, 0.016, 6, 8)));
  lit.add(
    C.dark,
    inward(new THREE.CylinderGeometry(r, r, outer - x, 40, 1, true))
      .rotateZ(-TAU / 4)
      .translate((x + outer) / 2, s.y, 0)
      .rotateY(s.a),
  );
  for (const way of [1, -1]) {
    const at = (out: number): V => {
      const p = polar(out, s.a, s.y);
      const side = way * (r - 0.035);
      return [p[0] + side * Math.sin(s.a), p[1], p[2] + side * Math.cos(s.a)];
    };
    if (outer - x > 0.2) lit.add(C.rail, rod(at(x + 0.05), at(outer), 0.012));
  }
  glow.add(
    C.led,
    new THREE.SphereGeometry(0.016, 8, 6)
      .translate(W - 0.03, s.y + r + 0.12, 0)
      .rotateY(s.a),
  );
}
const windows = (d: PartDef): { at: V; r: number }[] =>
  d.shape === "habitat"
    ? [0, -TAU / 4, TAU / 2].flatMap((a) =>
        [d.h * 0.38, d.h * 0.66].map((y) => ({
          at: polar(d.rTop - SKIN, a, y),
          r: 0.145,
        })),
      )
    : [];

/** Six windows round and one straight ahead: all frame, and the world in between. */
function bay(d: PartDef, lit: Bag, glow: Bag) {
  const { r, h } = roomOf(d);
  const W = r - SKIN;
  const r1 = W * 0.56;
  const y0 = 0.12;
  const y1 = h - SKIN;
  lit.add(C.wall, curved(W, (SKIN + y0) / 2 + 0.01, y0 - SKIN + 0.02, 0, TAU));
  // Machined frames with flat faces: a six-sided sill, the posts, and a six-sided ring round the top window.
  const r2 = r1 * 0.62;
  for (let i = 0; i < 6; i++) {
    const a = (i * TAU) / 6;
    const b = a + TAU / 6;
    lit.add(
      C.trim,
      beam(polar(W - 0.03, a, y0), polar(W - 0.03, b, y0), 0.07, 0.05),
      beam(polar(r2, a, y1), polar(r2, b, y1), 0.045, 0.035),
    );
    lit.add(
      C.wall,
      beam(polar(W - 0.03, a, y0), polar(r1, a, y1), 0.07, 0.045),
      beam(polar(r1, a, y1), polar(r1, b, y1), 0.07, 0.045),
      beam(polar(r2, a, y1), polar(r1, a, y1), 0.055, 0.035),
    );
    lit.add(
      C.rail,
      rod(
        polar(W - 0.11, a + 0.14, y0 + 0.07),
        polar(W - 0.11, b - 0.14, y0 + 0.07),
        0.014,
      ),
    );
    // A bolted knuckle where the frames meet, and its lamp.
    lit.add(C.dark, onWall(r1 - 0.035, a, y1 - 0.02, 0.014, 0.035, 0.035));
    glow.add(
      C.led,
      new THREE.BoxGeometry(0.018, 0.018, 0.018).translate(
        ...polar(W - 0.08, a, y0 + 0.05),
      ),
    );
  }
}
/** The cupola's shutters, closed over its windows. */
function shutters(d: PartDef, lit: Bag) {
  const { r, h } = roomOf(d);
  const W = r - SKIN;
  const r1 = W * 0.56;
  const y0 = 0.12;
  const y1 = h - SKIN;
  lit.add(
    C.pad,
    inward(
      new THREE.CylinderGeometry(
        r1,
        W - 0.02,
        y1 - y0,
        6,
        1,
        true,
        TAU / 4,
      ).translate(0, (y0 + y1) / 2, 0),
    ),
  );
  lit.add(
    C.pad,
    new THREE.CircleGeometry(r1, 6).rotateX(TAU / 4).translate(0, y1, 0),
  );
}
/** Racks of equipment between the rails, a bench, a glove box and screens. */
/** The airlock's outer door (angle as `curved`, height, width) and the panel beside it. */
export const LOCK = {
  a: TAU / 4,
  y: 1.1,
  size: 0.9,
  panel: { a: 2.5, y: 1.25 },
};
/** Suits on two walls, their tanks and hoses, and the way out. */
function lock(d: PartDef, lit: Bag, glow: Bag) {
  const W = d.rTop - SKIN;
  const h = d.h;
  sideWay(lit, glow, W, d.rTop + 0.02, LOCK);
  for (const a of [0, TAU / 2]) {
    const at = (g: Geo, x: number, y: number, z = 0) =>
      g.translate(W - x, y, z).rotateY(a);
    lit.add(
      C.pad,
      at(
        new THREE.CapsuleGeometry(0.19, 0.3, 8, 18).scale(0.62, 1, 1),
        0.16,
        h * 0.52,
      ),
    );
    lit.add(
      C.pad,
      at(new THREE.SphereGeometry(0.15, 20, 14), 0.17, h * 0.52 + 0.47),
    );
    lit.add(
      C.dark,
      at(
        new THREE.SphereGeometry(0.11, 18, 12).scale(0.6, 0.85, 1),
        0.27,
        h * 0.52 + 0.47,
      ),
    );
    for (const z of [-0.11, 0.11]) {
      lit.add(
        C.pad,
        at(
          new THREE.CapsuleGeometry(0.075, 0.42, 6, 12),
          0.14,
          h * 0.52 - 0.6,
          z,
        ),
      );
    }
    for (const z of [-0.27, 0.27]) {
      lit.add(
        C.pad,
        at(
          new THREE.CapsuleGeometry(0.062, 0.42, 6, 12).rotateX(
            z > 0 ? -0.18 : 0.18,
          ),
          0.14,
          h * 0.52,
          z,
        ),
      );
    }
    for (const z of [-0.11, 0.11]) {
      lit.add(
        C.bag,
        at(new THREE.BoxGeometry(0.16, 0.09, 0.15), 0.17, h * 0.52 - 0.93, z),
      );
    }
    lit.add(
      C.rail,
      at(new THREE.BoxGeometry(0.02, 0.05, 0.34), 0.28, h * 0.52 + 0.14),
    );
    glow.add(
      C.led,
      at(new THREE.BoxGeometry(0.008, 0.06, 0.1), 0.29, h * 0.52 + 0.04),
    );
  }
  // What the panel stands on, and the pump's tanks on the wall across from the door.
  const { a, y } = LOCK.panel;
  lit.add(C.dark, onWall(W - 0.04, a, y, 0.05, 0.4, 0.33));
  for (const z of [-0.14, 0, 0.14]) {
    lit.add(
      C.locker,
      new THREE.CapsuleGeometry(0.055, 0.34, 6, 12)
        .translate(W - 0.09, h * 0.25, z)
        .rotateY((3 * TAU) / 4),
    );
  }
}

/** A node's shut hatches, and what each way says: an open one stands where the part fixed there is. */
function hub(
  d: PartDef,
  lit: Bag,
  glow: Bag,
  sides: Side[],
  flanks: (Place[] | undefined)[],
) {
  const W = d.rTop - SKIN;
  const mid = d.h / 2;
  const near = (a: number) =>
    sides.find((s) => Math.cos(s.a - a) > Math.cos(0.6));
  (d.flanks ?? []).forEach((f, i) => {
    const a = Math.atan2(-f.at[2], f.at[0]);
    const open = near(a);
    if (!open) door(lit, glow, W, a, mid, 0.36);
    const to = open ? open.says : flanks[i];
    if (to)
      wallSign(
        lit,
        glow,
        W,
        open?.a ?? a,
        (open?.y ?? mid) + 0.53 + to.length * 0.045,
        to,
      );
  });
  for (const s of sides) sideWay(lit, glow, W, d.rTop + half(s), s);
}
function furnish(
  d: PartDef,
  lit: Bag,
  glow: Bag,
  sides: Side[],
  flanks: (Place[] | undefined)[],
) {
  if (d.shape === "cupola") return bay(d, lit, glow);
  const W = d.rTop - SKIN;
  const h = d.h;
  const y0 = SKIN;
  const y1 = h - SKIN;
  const mid = h / 2;
  const hab = d.shape === "habitat";
  lit.add(
    d.shape === "node" ? C.node : C.wall,
    curved(W, mid, y1 - y0, 0, TAU),
  );
  // Frames round the hull, top, bottom and between.
  for (const y of hab
    ? [y0 + 0.02, h * 0.21, h * 0.52, h * 0.82, y1 - 0.02]
    : [y0 + 0.02, y1 - 0.02]) {
    lit.add(C.trim, curved(W - 0.012, y, 0.035, 0, TAU));
  }
  // Four runs between the doors and windows: padding, a handrail and, on two of them, a lamp.
  const faces = d.shape === "node" ? d.flanks?.length || 4 : 4;
  for (let i = 0; i < faces; i++) {
    const a = TAU / (2 * faces) + (i * TAU) / faces;
    const r = W - 0.085;
    const lo = y0 + 0.22;
    const hi = y1 - 0.22;
    lit.add(C.pad, curved(W - 0.02, mid, y1 - y0 - 0.12, a, hab ? 0.62 : 0.4));
    lit.add(C.rail, rod(polar(r, a - 0.2, lo), polar(r, a - 0.2, hi), 0.016));
    for (const y of [lo, mid, hi])
      lit.add(C.trim, rod(polar(r, a - 0.2, y), polar(W, a - 0.2, y), 0.011));
    if (i % 2 === 0) {
      lit.add(
        C.trim,
        onWall(W - 0.025, a + 0.1, mid, 0.03, (y1 - y0) * 0.66, 0.11),
      );
      glow.add(
        C.lamp,
        onWall(W - 0.043, a + 0.1, mid, 0.008, (y1 - y0) * 0.62, 0.065),
      );
    }
  }
  if (d.shape === "node") return hub(d, lit, glow, sides, flanks);
  const ways = sides.map((s) => s.a);
  if (d.shape === "lab") return racks(lit, glow, W, h, false, ways);
  if (d.shape === "airlock") return lock(d, lit, glow);
  // A cabin: racks and places to sleep, the windows at the back of those.
  racks(lit, glow, W, h, true, ways);
  for (const w of windows(d)) {
    const a = Math.atan2(-w.at[2], w.at[0]);
    lit.add(
      C.trim,
      new THREE.TorusGeometry(w.r + 0.02, 0.028, 10, 36)
        .rotateY(TAU / 4)
        .translate(W - 0.012, w.at[1], 0)
        .rotateY(a),
    );
  }
}

/** Its own lamps: two down the sides of a long room, and the light they throw about. */
function lamps(d: PartDef) {
  const { r, h } = roomOf(d);
  const W = r - SKIN;
  const ys = h > 2 ? [h * 0.25, h * 0.75] : [h / 2];
  return ys.flatMap((y) =>
    [0, 2].map((i) =>
      polar(
        racked(d) ? faceAt(W) * 1.15 : W - 0.28,
        TAU / 8 + (i * TAU) / 4 + 0.1,
        y,
      ),
    ),
  );
}
const materials = new Map<string, THREE.Material>();
function litMaterial(d: PartDef, sides: Side[]): THREE.Material {
  const key = [
    d.id,
    ...sides.map((s) => `${s.a.toFixed(2)},${s.y.toFixed(2)}`),
  ].join(" ");
  let m = materials.get(key);
  if (m) return m;
  const mat = new THREE.MeshBasicNodeMaterial();
  const p = positionLocal;
  const n = normalize(normalLocal);
  const { r, h } = roomOf(d);
  const W = r - SKIN;
  let light = vec3(0.2, 0.2, 0.22).add(vec3(0.05, 0.045, 0.04).mul(n.y));
  for (const at of lamps(d)) {
    const to = vec3(...at).sub(p);
    const far = length(to);
    light = light.add(
      vec3(1, 0.93, 0.82)
        .mul(
          max(dot(n, to.div(far)), 0)
            .mul(0.75)
            .add(0.12),
        )
        .div(far.mul(far).mul(1.3).add(0.75))
        .mul(h > 2 ? 0.55 : 0.8),
    );
  }
  // Darker into the corners where the walls meet the ends.
  const toEnd = p.y.sub(SKIN).min(float(h - SKIN).sub(p.y));
  const corner = smoothstep(0, 0.3, toEnd).max(
    smoothstep(W, W - 0.3, length(p.xz)),
  );
  mat.colorNode = lostTint(
    attribute("color", "vec3")
      .mul(light)
      .mul(corner.mul(0.4).add(0.6))
      .mul(mix(0.16, 1, lamp)),
  );
  if (d.shape === "airlock")
    mat.colorNode = mix(
      mat.colorNode,
      bleached(attribute("color", "vec3")).mul(alarmLight(W, h)),
      alarm,
    );
  // The windows are holes: the world is behind them.
  // And so are the hatches in the wall, where the curved wall is cut away.
  const holes = [
    ...windows(d),
    ...sides.map((s) => ({ at: polar(W, s.a, s.y), r: s.size / 2 - 0.005 })),
  ];
  if (holes.length) {
    mat.maskNode = holes
      .map((w) => length(p.sub(vec3(...w.at))).greaterThan(w.r))
      .reduce((a, b) => a.and(b));
  }
  materials.set(key, (m = mat));
  return m;
}
let glowMaterial: THREE.Material | null = null;
function glows(): THREE.Material {
  if (glowMaterial) return glowMaterial;
  const m = new THREE.MeshBasicNodeMaterial();
  m.colorNode = mix(
    lostTint(attribute("color", "vec3").mul(mix(0.5, 1.25, lamp))),
    // the white lamps go out for the alarm, and what still glows is red
    bleached(attribute("color", "vec3")).mul(vec3(0.5, 0.05, 0.03)),
    alarm,
  );
  return (glowMaterial = m);
}

/** For what floats about in the rooms, coloured by its vertices: lit as they are, wherever the sun is. */
export function afloatMaterial(): THREE.Material {
  const m = new THREE.MeshBasicNodeMaterial();
  const color = attribute("color", "vec3");
  const shape = normalView.z.mul(0.4).add(normalView.y.mul(0.2)).add(0.4);
  m.colorNode = mix(
    lostTint(color.mul(shape).mul(mix(0.2, 1, lamp))),
    alarmTint(color).mul(shape),
    alarm,
  );
  return m;
}

/** The part of a tunnel that is drawn with the room here: the other half is the next room's. */
const half = (e: { far?: number; whole?: boolean }) =>
  (e.far ?? 0) / (e.whole ? 1 : 2);
/** A room that came with the part, its walls cut through where a hatch is open, with our own frame and tunnel behind. */
function brought(d: PartDef, bottom: End, top: End, sides: Side[]) {
  const lit = new Bag();
  const glow = new Bag();
  const { low, high } = d.inside!;
  const gaps: Gap[] = [];
  const UP = new THREE.Vector3(0, 1, 0);
  for (const [e, up] of [
    [bottom, 1],
    [top, -1],
  ] as const) {
    if (!e.open) continue;
    const hole = e.size / 2;
    const y = up > 0 ? SKIN : d.h - SKIN;
    const wall = up > 0 ? low : high;
    end(
      lit,
      glow,
      hole + 0.2,
      y,
      up,
      hole,
      true,
      up > 0 ? -half(e) : d.h + half(e),
    );
    // From the hull's hatch to the room's own wall.
    const gap = up > 0 ? wall - y : y - wall;
    if (gap > 0)
      lit.add(
        C.trim,
        inward(
          new THREE.CylinderGeometry(
            hole,
            hole,
            gap + 0.04,
            48,
            1,
            true,
          ).translate(0, (y + wall) / 2, 0),
        ),
      );
    gaps.push({
      at: new THREE.Vector3(0, wall, 0),
      along: UP.clone().multiplyScalar(-up),
      r: hole,
      from: -0.45,
    });
  }
  for (const s of sides)
    gaps.push({
      at: new THREE.Vector3(0, s.y, 0),
      along: new THREE.Vector3(Math.cos(s.a), 0, -Math.sin(s.a)),
      r: s.size / 2,
      from: d.inside!.r * 0.8,
    });
  const g = importedInside(d, gaps, lamp);
  g.add(lit.mesh(litMaterial(d, sides)), glow.mesh(glows()));
  return g;
}
/** The inside of a module, with its two end hatches as given. */
export function buildInside(
  d: PartDef,
  bottom: End,
  top: End,
  sides: Side[] = [],
  flanks: (Place[] | undefined)[] = [],
): THREE.Group {
  if (d.inside) return brought(d, bottom, top, sides);
  const lit = new Bag();
  const glow = new Bag();
  const { r, h, frame } = roomOf(d);
  const W = r - SKIN;
  furnish(d, lit, glow, sides, flanks);
  furnishings(d, lit, glow, sides.length);
  end(lit, glow, W, SKIN, 1, bottom.size / 2, bottom.open, -half(bottom));
  if (bottom.says) endSigns(lit, glow, SKIN, 1, bottom.size / 2, bottom.says);
  if (d.shape !== "cupola") {
    // (a cupola's far end is its window)
    end(lit, glow, W, h - SKIN, -1, top.size / 2, top.open, h + half(top));
    if (top.says) endSigns(lit, glow, h - SKIN, -1, top.size / 2, top.says);
  }
  const g = new THREE.Group();
  if (d.shape === "airlock") g.add(beacons(W, h, lit));
  g.add(lit.mesh(litMaterial(d, sides)), glow.mesh(glows()));
  if (d.shape === "cupola") {
    const shut = new Bag();
    shutters(d, shut);
    const m = shut.mesh(litMaterial(d, sides));
    m.name = "shut";
    m.visible = false;
    g.add(m);
  }
  for (const m of g.children) m.applyMatrix4(frame); // the meshes keep the room's own axes, which their shader goes by
  return g;
}
export function dropInside(g: THREE.Group) {
  g.removeFromParent();
  leaveInside(g);
  for (const m of g.children)
    if (!m.userData.kept) (m as THREE.Mesh).geometry.dispose();
  freeObjects(g); // (the rooms' materials live on, and would hold on to it)
}
const habs = new Map<string, THREE.Group>();
/** A habitat's own room, as one floats in it, for whoever sits in its seats: its end hatches shut. */
function habRoom(d: PartDef) {
  let g = habs.get(d.id);
  if (!g) {
    const shut = { size: hatchesOf(d).bottom ?? 0.72, open: false };
    habs.set(d.id, (g = buildInside(d, shut, { ...shut })));
  }
  return g;
}
/** What is round somebody who flies from a place that is no capsule of ours: the part itself, or the room it brings or we make round its seats. null: not here yet. */
export const shellOf = (
  d: PartDef,
  { open }: { open: string },
  mesh: THREE.Object3D | null,
) =>
  open === "pod"
    ? insideNow(d, lamp)
    : open === "cab"
      ? d.shape === "habitat"
        ? habRoom(d)
        : (seatRoom(d) ?? mesh)
      : mesh;
