/**
 * where.ts: where a ship, site or body is at any time, worked out from what the game last told (the plan's 2.6, `ctx.world.positionAt`).
 *
 * What it is for: nothing is sent a frame. News carries each body's orbit and each coasting ship's way, and the mod
 * works out the place itself, as exactly as the game does. It is the game's own math (src/sim/kepler.ts `propagate`,
 * src/sim/bodies.ts `bodyPos` and `orbitAt`, src/sim/axis.ts `turnedAbout`), written as one function that uses nothing
 * outside itself, because `makeWhere` is sent as text into the mod's worker (src/wall/frame.ts) and used on the page too.
 * What it owns: `makeWhere`. Change the game's math and change this with it.
 */

type V = [number, number, number];
/** What `bodies` news says of a body, as far as this needs. */
export interface WhereBody {
  id: number;
  mu: number;
  position: V;
  parent: number | null;
  orbit?: {
    a: number;
    period: number;
    phase0: number;
    e?: number;
    i?: number;
    Om?: number;
    w?: number;
  };
  turn: { phase: number; period: number; tilt?: number; tiltTurn?: number };
}
/** A ship or site from news, or a body: a body has `radius`, a coasting ship `orbit`, others a `position` at the news' time. */
export interface WhereThing {
  id?: unknown;
  body?: number;
  landed?: boolean;
  flying?: boolean;
  radius?: number;
  position?: V;
  orbit?: { body: number; t0: number; r0: V; v0: V }[];
}

/** Gives `(bodies, thing, time, held) => position`: m, root frame. `held`: the time the thing's `position` is for. */
export function makeWhere() {
  const rotY = (v: V, a: number): V => {
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
  };
  const rotX = (v: V, a: number): V => {
    const c = Math.cos(a);
    const s = Math.sin(a);
    return [v[0], v[1] * c - v[2] * s, v[1] * s + v[2] * c];
  };
  const stumpffC = (z: number) =>
    z > 1e-8
      ? (1 - Math.cos(Math.sqrt(z))) / z
      : z < -1e-8
        ? (Math.cosh(Math.sqrt(-z)) - 1) / -z
        : 0.5 - z / 24;
  const stumpffS = (z: number) => {
    if (z > 1e-8) {
      const s = Math.sqrt(z);
      return (s - Math.sin(s)) / (s * s * s);
    }
    if (z < -1e-8) {
      const s = Math.sqrt(-z);
      return (Math.sinh(s) - s) / (s * s * s);
    }
    return 1 / 6 - z / 120;
  };
  /** Exact two-body flight of (r0v, v0v) for dt seconds round a body of pull mu: the position. */
  const propagate = (r0v: V, v0v: V, dt: number, mu: number): V => {
    const r0 = Math.hypot(r0v[0], r0v[1], r0v[2]);
    const v0 = Math.hypot(v0v[0], v0v[1], v0v[2]);
    const vr0 = (r0v[0] * v0v[0] + r0v[1] * v0v[1] + r0v[2] * v0v[2]) / r0;
    const alpha = 2 / r0 - (v0 * v0) / mu;
    const sqmu = Math.sqrt(mu);
    if (alpha > 1e-12)
      dt %= (2 * Math.PI) / Math.sqrt(mu * alpha * alpha * alpha);
    if (dt === 0) return [...r0v] as V;
    const k = (r0 * vr0) / sqmu;
    const F = (x: number) => {
      const z = alpha * x * x;
      return (
        k * x * x * stumpffC(z) +
        (1 - alpha * r0) * x * x * x * stumpffS(z) +
        r0 * x -
        sqmu * dt
      );
    };
    const dF = (x: number) => {
      const z = alpha * x * x;
      return (
        k * x * (1 - z * stumpffS(z)) +
        (1 - alpha * r0) * x * x * stumpffC(z) +
        r0
      );
    };
    let x =
      alpha > 1e-12
        ? sqmu * alpha * dt
        : Math.sign(dt) * Math.cbrt(6 * sqmu * Math.abs(dt));
    let lo: number;
    let hi: number;
    if (alpha < 0) {
      const most = 60 / Math.sqrt(-alpha);
      x = Math.min(most, Math.max(-most, x));
    }
    if (dt > 0) {
      lo = 0;
      hi = Math.max(x, 1e-6);
      while (F(hi) < 0) {
        lo = hi;
        hi *= 2;
      }
    } else {
      hi = 0;
      lo = Math.min(x, -1e-6);
      while (F(lo) > 0) {
        hi = lo;
        lo *= 2;
      }
    }
    x = Math.min(Math.max(x, lo), hi);
    for (let n = 0; n < 200; n++) {
      const f = F(x);
      if (f < 0) lo = x;
      else hi = x;
      let xn = x - f / dF(x);
      if (!(xn > lo && xn < hi)) xn = (lo + hi) / 2;
      if (Math.abs(xn - x) < 1e-12 * Math.max(1, Math.abs(xn))) {
        x = xn;
        break;
      }
      x = xn;
    }
    const z = alpha * x * x;
    const f = 1 - ((x * x) / r0) * stumpffC(z);
    const g = dt - ((x * x * x) / sqmu) * stumpffS(z);
    return [
      r0v[0] * f + v0v[0] * g,
      r0v[1] * f + v0v[1] * g,
      r0v[2] * f + v0v[2] * g,
    ];
  };

  /** Where a body is on its orbit round its parent, at mean anomaly M (sim/bodies.ts orbitAt). */
  const orbitAt = (
    o: NonNullable<WhereBody["orbit"]>,
    mu: number,
    M: number,
  ) => {
    const e = o.e ?? 0;
    const inc = o.i ?? 0;
    const Om = o.Om ?? 0;
    const w = o.w ?? 0;
    if (e === 0 && inc === 0 && Om === 0 && w === 0)
      return [o.a * Math.cos(M), 0, -o.a * Math.sin(M)] as V;
    const Mw = M - 2 * Math.PI * Math.floor(M / (2 * Math.PI));
    let E = e < 0.8 ? Mw : Math.PI;
    for (let k = 0; k < 20; k++) {
      const d = (E - e * Math.sin(E) - Mw) / (1 - e * Math.cos(E));
      E -= d;
      if (Math.abs(d) < 1e-13) break;
    }
    const nu = Math.atan2(Math.sqrt(1 - e * e) * Math.sin(E), Math.cos(E) - e);
    const rr = (o.a * (1 - e * e)) / (1 + e * Math.cos(nu));
    const si = Math.sin(inc);
    const ci = Math.cos(inc);
    const sw = Math.sin(w);
    const cw = Math.cos(w);
    const ep = [cw, sw * si, -sw * ci];
    const eq = [-sw, cw * si, -cw * ci];
    const cn = Math.cos(nu);
    const sn = Math.sin(nu);
    return rotY(
      [
        rr * (cn * ep[0] + sn * eq[0]),
        rr * (cn * ep[1] + sn * eq[1]),
        rr * (cn * ep[2] + sn * eq[2]),
      ],
      Om,
    );
  };

  // The bodies of the last news, by id, and where each was at the last time asked.
  let was: readonly WhereBody[] | null = null;
  let byId = new Map<number, WhereBody>();
  let at = NaN;
  const memo = new Map<number, V>();
  const bodyAt = (b: WhereBody, t: number): V => {
    if (!b.orbit || b.parent === null) return b.position;
    if (t !== at) {
      at = t;
      memo.clear();
    }
    let p = memo.get(b.id);
    if (!p) {
      const parent = byId.get(b.parent)!;
      const up = bodyAt(parent, t);
      const r = orbitAt(
        b.orbit,
        parent.mu,
        b.orbit.phase0 + (2 * Math.PI * t) / b.orbit.period,
      );
      p = [up[0] + r[0], up[1] + r[1], up[2] + r[2]];
      memo.set(b.id, p);
    }
    return p;
  };
  const spin = (b: WhereBody, t: number) =>
    b.turn.phase + (2 * Math.PI * t) / b.turn.period;
  /** What the world's turn by `by` does to a vector standing still on it (sim/axis.ts turnedAbout). */
  const turned = (b: WhereBody, v: V, by: number): V =>
    b.turn.tilt
      ? rotY(
          rotX(
            rotY(rotX(rotY(v, -(b.turn.tiltTurn ?? 0)), -b.turn.tilt), by),
            b.turn.tilt,
          ),
          b.turn.tiltTurn ?? 0,
        )
      : rotY(v, by);

  return (
    bodies: readonly WhereBody[],
    thing: WhereThing,
    t: number,
    held: number,
  ): V => {
    if (bodies !== was) {
      was = bodies;
      byId = new Map(bodies.map((b) => [b.id, b]));
      at = NaN;
    }
    // (As it was told, with its orbit: a mod in the page is given bodies without.)
    if (thing.radius !== undefined)
      return bodyAt(byId.get(thing.id as number) ?? (thing as WhereBody), t);
    if (thing.orbit?.length) {
      const p = thing.orbit.reduce(
        (on, x) => (t >= x.t0 ? x : on),
        thing.orbit[0],
      );
      const B = byId.get(p.body)!;
      const r = propagate(p.r0, p.v0, t - p.t0, B.mu);
      const o = bodyAt(B, t);
      return [o[0] + r[0], o[1] + r[1], o[2] + r[2]];
    }
    const at0 = thing.position!;
    const B = thing.body === undefined ? undefined : byId.get(thing.body);
    if (!B) return at0;
    // On the ground (a site, a landed ship): it goes with its world, turning too. Otherwise it only keeps its place beside it.
    const from = bodyAt(B, held);
    const to = bodyAt(B, t);
    const rel = turned(
      B,
      [at0[0] - from[0], at0[1] - from[1], at0[2] - from[2]],
      thing.landed || thing.flying === undefined
        ? spin(B, t) - spin(B, held)
        : 0,
    );
    return [to[0] + rel[0], to[1] + rel[1], to[2] + rel[2]];
  };
}
