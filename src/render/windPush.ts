// What moves the plants: gusts of wind rolling over the land, and whatever the vessel does to them
// (engine blast, a crash's shock wave, the hull standing on them). A handful of uniforms, read by the
// vertex shaders of the grass, shrubs and trees; nothing here costs anything per pixel.
import * as THREE from "three/webgpu";
import {
  Fn,
  If,
  abs,
  cos,
  dot,
  exp,
  float,
  length,
  max,
  sin,
  smoothstep,
  time,
  uniform,
  uniformArray,
  vec2,
  vec4,
} from "three/tsl";
import {
  Vec3,
  add,
  cross,
  dot as vdot,
  len,
  norm,
  scale,
  sub,
} from "../sim/vec";
import { vnoise } from "./shore";
import { fixedToWorld } from "../sim/axis";
import type { Body } from "../sim/bodies";

type Node = any;

// A flat, planet-fixed coordinate frame (m) around the camera, in render space, for the wind pattern.
const center = uniform(new THREE.Vector3());
const ex = uniform(new THREE.Vector3(1, 0, 0));
const ez = uniform(new THREE.Vector3(0, 0, 1));
const off = uniform(new THREE.Vector2());
/** Local up and the camera, render space. */
export const UP = uniform(new THREE.Vector3(0, 1, 0));
const air = uniform(1);

// Four pushes. A: centre (render space), radius. B: lean outward, shaking, flattened/burnt at the middle, shock ring radius (< 0: a disc).
const BLAST = 0;
const SHIP = 1;
const SHOCKS = [2, 3];
const A = uniformArray(
  Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, 1)),
  "vec4",
);
const B = uniformArray(
  Array.from({ length: 4 }, () => new THREE.Vector4(0, 0, 0, -1)),
  "vec4",
);

/** How far out each is burnt, as a radius whose third it is, m. */
const BURNS = uniformArray([1, 1, 1, 1], "float");

/** What a blast has knocked over: how far out, m, how far its front has got, how much has recovered, 0..1, and m the front goes on while one tree falls. Its middle is that of the ring (A). */
const FELL = uniformArray(
  SHOCKS.map(() => new THREE.Vector4(0, 0, 0, 0)),
  "vec4",
);
const felled = uniform(0); // 0: nothing lies, skip
/** How far over the n-th of the two last blasts has a tree at root (radians), and which way that is, r m from it. */
function fall(root: Node, seed: Node, n: number) {
  const d = root.sub((A.element(SHOCKS[n]) as Node).xyz);
  const h = dot(d, UP);
  const flat = d.sub(UP.mul(h));
  const r = length(flat).max(0.5).toVar();
  const F: Node = FELL.element(n);
  const hit = r
    .lessThan(F.x.mul(seed.mul(0.55).add(0.6)))
    .and(abs(h).lessThan(60));
  // It goes over slowly at first, as they do, and comes to lie on its crown.
  const t = F.y.sub(r).div(F.w.max(1)).clamp(0, 1);
  return {
    // Each stands again in its own time.
    a: hit.select(
      t
        .mul(t)
        .mul(seed.mul(0.16).add(1.16))
        .mul(smoothstep(seed.mul(0.7), seed.mul(0.7).add(0.3), F.z).oneMinus()),
      0,
    ) as Node,
    out: flat.div(r),
  };
}
/** 0 standing .. 1 lying. */
export const fallen = (root: Node, seed: Node): Node =>
  Fn(() => {
    const f = float(0).toVar();
    If(felled.greaterThan(0), () => {
      f.assign(max(fall(root, seed, 0).a, fall(root, seed, 1).a).min(1));
    });
    return f;
  })();
/**
 * Where point p of a tree rooted at root goes when a blast knocks it over, away from it: near the blast all of them, further
 * out some. Worked out where it is drawn, so ten thousand cost no more than one, and next to nothing while none lies.
 */
export const toppled = (p: Node, root: Node, seed: Node): Node =>
  Fn(() => {
    const q = p.toVar();
    If(felled.greaterThan(0), () => {
      SHOCKS.forEach((_, n) => {
        const { a, out } = fall(root, seed, n);
        const rel = q.sub(root);
        const y = dot(rel, UP);
        const x = dot(rel, out);
        q.addAssign(
          out
            .mul(
              x
                .mul(cos(a))
                .add(y.mul(sin(a)))
                .sub(x),
            )
            .add(
              UP.mul(
                y
                  .mul(cos(a))
                  .sub(x.mul(sin(a)))
                  .sub(y),
              ),
            ),
        );
      });
    });
    return q;
  })();

/** Position (render space) → the planet-fixed frame, m. */
export const landChart = (p: Node): Node => {
  const d = p.sub(center);
  return vec2(dot(d, ex), dot(d, ez)).add(off);
};

/**
 * How a plant rooted at p leans: xyz sideways (as a share of its height, render space), w how crushed or burnt down it is.
 * Also gives the gust strength there and how charred it is, 0..1.
 */
export function lean(
  p: Node,
  seed: Node,
): { bend: Node; gust: Node; char: Node } {
  // Gusts: fronts some 30 m across travelling downwind, with finer ripples on them.
  const q = landChart(p);
  const g1 = vnoise(q.sub(vec2(time.mul(7), time.mul(2.5))), 1 / 26).r;
  const g2 = vnoise(q.sub(vec2(time.mul(4.5), time.mul(3))), 1 / 7).g;
  const gust = smoothstep(0.35, 0.85, g1.mul(0.7).add(g2.mul(0.3))).toVar();
  const flutter = sin(time.mul(3.1).add(seed.mul(40))).mul(
    gust.mul(0.09).add(0.03),
  );
  const side = ex.mul(0.94).add(ez.mul(0.34));
  let push: Node = side
    .mul(gust.mul(0.55).add(0.06).add(flutter))
    .add(ez.mul(flutter.mul(0.7)))
    .mul(air);
  let burn: Node = float(0);
  let char: Node = float(0);
  for (let i = 0; i < 4; i++) {
    const a: Node = A.element(i);
    const b: Node = B.element(i);
    const c: Node = BURNS.element(i);
    const d = p.sub(a.xyz);
    const h = dot(d, UP);
    const flat = d.sub(UP.mul(h));
    const r = length(flat).toVar();
    const near = float(1).sub(smoothstep(a.w.mul(0.25), a.w, r));
    const ring = exp(r.sub(b.w).div(b.w.mul(0.12).add(3)).pow(2).negate()).mul(
      1.2,
    );
    const f = b.w
      .lessThan(0)
      .select(near, ring)
      .mul(b.x)
      .mul(smoothstep(60, 20, abs(h)));
    const shake = sin(time.mul(31).add(seed.mul(60)).sub(r.mul(0.8)))
      .mul(0.28)
      .mul(b.y)
      .add(1);
    push = push.add(flat.div(max(r, 0.3)).mul(f.mul(shake)));
    const gone = b.z.mul(
      smoothstep(c.mul(0.32), c.mul(0.16), r.add(seed.mul(c.mul(0.07)))),
    );
    burn = burn.max(gone);
    if (i !== SHIP) char = char.max(gone);
  }
  return { bend: vec4(push, burn), gust, char };
}

const burnt = uniform(0); // 0: no burnt patches anywhere, skip
/** How burnt the ground is at render-space p, 0..1 (read per pixel by the terrain; next to free when nothing has burnt). */
export const charred = (p: Node): Node =>
  Fn(() => {
    const o = float(0).toVar();
    If(burnt.greaterThan(0), () => {
      const rag = vnoise(landChart(p), 0.35)
        .r.sub(0.5)
        .mul(0.1)
        .add(vnoise(landChart(p), 1.6).g.sub(0.5).mul(0.05));
      for (const i of [BLAST, ...SHOCKS]) {
        const a: Node = A.element(i);
        const b: Node = B.element(i);
        const c: Node = BURNS.element(i);
        o.assign(
          max(
            o,
            b.z.mul(
              smoothstep(0.33, 0.1, length(p.sub(a.xyz)).div(c).add(rag)),
            ),
          ),
        );
      }
    });
    return o;
  })();

interface Mark {
  pf: Vec3;
  R: number;
  lean: number;
  shake: number;
  mid: number;
  ring: number;
  /** The same for what is burnt, if that is less. */ burnt?: number;
  /** m out to which trees go over. */ fell?: number;
  /** m/s its front begins with. */ fast?: number;
  stays?: boolean;
  /** s since the blast. */ age?: number;
}
/** s until the land begins to recover from a blast, and s until it has. */
const LIE = 60;
const GROW = 90;
const marks: (Mark | null)[] = [null, null, null, null];

/** Engine blast on the ground this frame (pf: planet-fixed point, or null), strength 0..1, thrust in N. */
export function blastPush(
  pf: Vec3 | null,
  strength: number,
  thrust: number,
  dt: number,
) {
  let m = marks[BLAST];
  if (pf && strength > 0) {
    m ??= marks[BLAST] = { pf, R: 1, lean: 0, shake: 0, mid: 0, ring: -1 };
    m.mid *= Math.exp(-len(sub(pf, m.pf)) / 12); // scorching takes time in one place
    m.pf = pf;
    m.R = 14 + 95 * Math.sqrt(thrust / 1e6);
    const k = 1 - Math.exp(-dt / 0.15);
    const to = 1.5 * Math.sqrt(strength);
    m.lean += (to - m.lean) * k;
    m.shake += (1 - m.shake) * k;
    m.mid = Math.min(1, m.mid + dt * strength * 0.8);
  } else if (m) {
    // it springs back over a few seconds; the scorch stays
    m.lean *= Math.exp(-dt / 1.6);
    m.shake *= Math.exp(-dt / 0.5);
  }
}

/**
 * A crash or explosion on the ground: a ring of wind runs out over R m, trees go over as far as `fell`, and it leaves a
 * patch burnt out to a third of `burnt` m (0: none). Where two lie already it takes the smaller one's place, but not if it
 * is far weaker and lies within its reach: a tank that bursts in a wreck doesn't put the trees up again.
 */
export function shockPush(pf: Vec3, R: number, burnt: number, fell: number) {
  if (!(R > 1)) return; // next to nothing went off
  const free = SHOCKS.find((i) => !marks[i]);
  const small = SHOCKS.reduce((a, b) =>
    (marks[b]?.R ?? 0) < (marks[a]?.R ?? 0) ? b : a,
  );
  const was = marks[free ?? small];
  if (was && was.R > 2 * R && len(sub(was.pf, pf)) < was.R) return;
  marks[free ?? small] = {
    pf,
    R,
    burnt: Math.max(1, burnt),
    lean: 1.4,
    shake: 1,
    mid: burnt ? 1 : 0,
    ring: 0,
    fell,
    fast: Math.min(340, Math.max(75, 0.35 * R)),
    age: 0,
  };
}

/** Is any of the ground burnt within `reach` m of there (planet-fixed)? charred() ends at 0.33 of R, frayed by 0.075. */
export const burntNear = (pf: Vec3, reach: number) =>
  marks.some(
    (m, i) =>
      m &&
      i !== SHIP &&
      m.mid > 0 &&
      len(sub(m.pf, pf)) < (m.burnt ?? m.R) * 0.41 + reach,
  );

/** A patch that stays burnt for as long as this is called, out to about a third of R m. It gives way to a blast. */
export function burntGround(pf: Vec3, R: number) {
  const i =
    SHOCKS.find((k) => marks[k]?.stays) ?? SHOCKS.find((k) => !marks[k]);
  if (i !== undefined)
    marks[i] = { pf, R, lean: 0, shake: 0, mid: 1, ring: -1, stays: true };
}

/** The hull standing on the ground (or null): pushes aside and crushes what is under it. */
export function shipPush(pf: Vec3 | null, radius: number) {
  marks[SHIP] = pf
    ? { pf, R: radius * 3.2, lean: 0.9, shake: 0, mid: 1, ring: -1 }
    : null;
}

export function clearPushes() {
  marks.fill(null);
}

let anchor: { O: Vec3; ex: Vec3; ez: Vec3; R: number } | null = null;
/** Per frame, for the body being flown over: camPF planet-fixed camera, bodyRel body centre − render origin. */
export function updateWind(
  camPF: Vec3,
  bodyRel: Vec3,
  body: Body,
  spin: number,
  R: number,
  windy: boolean,
  dt: number,
) {
  const up = norm(camPF);
  const foot = scale(up, R);
  if (anchor?.R !== R || len(sub(foot, scale(anchor.O, R))) > 20_000) {
    const x = norm(cross(Math.abs(up[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], up));
    anchor = { O: up, ex: x, ez: cross(x, up), R };
  }
  const d = sub(foot, scale(anchor.O, R));
  const x = norm(sub(anchor.ex, scale(up, vdot(anchor.ex, up))));
  center.value.set(...add(bodyRel, fixedToWorld(body, foot, spin)));
  ex.value.set(...fixedToWorld(body, x, spin));
  ez.value.set(...fixedToWorld(body, cross(x, up), spin));
  UP.value.set(...fixedToWorld(body, up, spin));
  off.value.set(vdot(d, anchor.ex), vdot(d, anchor.ez));
  air.value = windy ? 1 : 0;
  for (const i of SHOCKS) {
    const m = marks[i];
    if (m && (m.age = (m.age ?? 0) + dt) > LIE + GROW) marks[i] = null;
  }
  burnt.value = marks.some((m, i) => m && i !== SHIP && m.mid > 0.02) ? 1 : 0;
  felled.value = SHOCKS.some((i) => marks[i]?.fell) ? 1 : 0;
  marks.forEach((m, i) => {
    const n = SHOCKS.indexOf(i);
    const back = Math.max(0, ((m?.age ?? 0) - LIE) / GROW);
    if (n >= 0)
      (FELL.array[n] as THREE.Vector4).set(
        m?.fell ?? 0,
        m?.ring ?? 0,
        back,
        0.6 * (m?.fast ?? 75),
      );
    const b = B.array[i] as THREE.Vector4;
    if (!m) {
      b.set(0, 0, 0, -1);
      return;
    }
    if (m.ring >= 0) {
      // the front slows and fades as it spreads
      m.ring += dt * (m.fast ?? 75) * Math.max(0.15, 1 - m.ring / m.R);
      m.lean = 1.4 * Math.max(0, 1 - m.ring / m.R);
    }
    const p = add(bodyRel, fixedToWorld(body, m.pf, spin));
    (A.array[i] as THREE.Vector4).set(p[0], p[1], p[2], m.R);
    BURNS.array[i] = m.burnt ?? m.R;
    b.set(m.lean, m.shake, m.mid * (1 - back), m.ring);
  });
}

/** Sideways and downward displacement of a point t (0 root .. 1 tip) up a plant of height h leaning by l. */
export const bent = (l: Node, t: Node, h: Node): Node =>
  l
    .mul(t.mul(t))
    .sub(UP.mul(dot(l, l).min(1.7).mul(0.5).mul(t.mul(t))))
    .mul(h);
