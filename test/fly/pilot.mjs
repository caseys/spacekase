/**
 * A pilot with only what the screen says and the keys: once round and down again on the strip it left, or on a field beside it.
 * circuit.ts flies it through the sim, circuitHands.mjs in the real game. Every BEAT it looks, and says how long to hold each key.
 */
export const BEAT = 0.25; // s
const DEG = Math.PI / 180;
const G = 9.8;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const turnTo = (a) => ((((a + 180) % 360) + 360) % 360) - 180;

/**
 * How they fly. fast: times the speed to come in at. high: m above the glide path as they turn in. side: m off the line they
 * keep till late. late: the flare begins this much lower (1: in time). away: s at a time that they look elsewhere, every 12 s.
 */
export const STYLES = {
  careful: {},
  fast: { fast: 1.25 },
  high: { high: 60 },
  side: { side: 25 },
  late: { late: 0.45 },
  distracted: { away: 3 },
};

/**
 * plane: { lift, land }: m/s to lift the nose and to come in at, as its description says, brakes: it has airbrakes; long: m of the strip; field: m beside
 * the strip to come down on instead (0: on it).
 */
export class Pilot {
  phase = "start";
  was = null;
  bank = 0;
  lean = 0; // deg
  later = 0;
  last = 0; // deg: which way the screen last said to turn
  /** Times it has gone round again. */
  rounds = 0;
  log = [];
  constructor(plane, style = {}, { long = 600, field = 0, side = -1 } = {}) {
    this.plane = plane;
    this.style = { fast: 1, high: 0, side: 0, late: 1, away: 0, ...style };
    this.long = long;
    this.field = field;
    this.turn = side; // the side of the strip the circuit is on: -1 left
    this.cruise = Math.max(1.35 * plane.land, 45);
    this.high = clamp(3 * this.cruise, 180, 350);
    const r = this.cruise ** 2 / (G * Math.tan((plane.gentle ? 15 : 30) * DEG));
    this.radius = r;
    this.out = 2.2 * r + 200;
    this.slope = 4 * DEG;
  }
  /** m/s that it glides at. */
  slow() {
    return 1.2 * this.plane.land;
  }
  /**
   * o: t s, v and vs m/s, up m (radar), hdg deg from the strip's, rolls: on its wheels, gear: down (null: fixed), thr 0..1,
   * long: it is told that it is long, land: what the screen says to land at, if it does; bank: deg, right wing down, as the ball shows it, along: m past the strip's near end, right: m right of its middle line.
   */
  look(o) {
    const { style, plane } = this;
    if (o.land) plane.land = o.land; // (low and slow, the screen has it as the plane is now)
    const hold = {};
    const press = [];
    const dt = this.was ? Math.max(0.05, o.t - this.was.t) : BEAT;
    this.bank = o.bank;
    const sinkRate = this.was ? (o.vs - this.was.vs) / dt : 0;
    this.was = o;
    const key = (up, down, x) => {
      const s = clamp(Math.abs(x), 0, 1) * BEAT;
      if (s > 0.04) hold[x > 0 ? up : down] = Math.max(0.08, s); // (no finger is quicker)
    };
    const throttle = (want) => {
      // (0.8 a second; Z is all of it, X none)
      if (want >= 0.99 && o.thr < 0.99) press.push("KeyZ");
      else if (want <= 0.01 && o.thr > 0.01) press.push("KeyX");
      else if (Math.abs(want - o.thr) > 0.04)
        hold[want > o.thr ? "ShiftLeft" : "ControlLeft"] = clamp(
          Math.abs(want - o.thr) / 0.8,
          0.08,
          BEAT,
        );
    };
    // (a light tap does nothing: under 5 degrees plane mode levels the wings again)
    const bankTo = (want) => {
      // (from level the key is held till it leans enough to stay so)
      const x =
        Math.abs(want) > 6 && this.bank * Math.sign(want) < 6.5
          ? Math.sign(want)
          : (want - this.bank) / (12 + 0.25 * o.v);
      if (
        Math.abs(want - this.bank) > 4 ||
        (want === 0 && Math.abs(this.bank) > 2)
      )
        key("KeyD", "KeyA", x);
    };
    const headTo = (hdg, most = 30) => {
      const e = turnTo(hdg - o.hdg);
      const b = clamp(e * Math.max(1.2, o.v / 40), -most, most);
      const m = plane.gentle ? 15 : most;
      bankTo(
        Math.abs(e) < (this.phase === "flare" ? 4 : 0.7)
          ? 0
          : clamp(Math.sign(b) * Math.max(8, Math.abs(b)), -m, m),
      );
    };
    /** Up or down as fast as that, m/s. */
    const climb = (want, k = 0.12) =>
      key("KeyS", "KeyW", clamp((want - o.vs - 0.5 * sinkRate) * k, -1, 1));
    const speed = (want) =>
      throttle(clamp((this.base ?? 0.45) + (want - o.v) * 0.05, 0, 1));
    const go = (p) => {
      this.phase = p;
      this.since = o.t;
      this.log.push({ p, ...o });
    };
    this.since ??= o.t;
    const away = style.away && !o.rolls && o.up > 15 && o.t % 12 < style.away;
    if (away) return { hold, press };
    const line = this.field;
    const off = o.right - line;
    const aim = this.long > 1500 ? 300 : 70;
    // "You're long. Go around, or brake hard": off the ground still, it goes round again, as it was meant to come in the first time.
    if (
      o.long &&
      !o.rolls &&
      !plane.glides &&
      this.rounds < 2 &&
      /final|in|flare/.test(this.phase)
    ) {
      this.rounds++;
      this.style = { ...style, fast: 1, high: 0 };
      press.push("KeyZ");
      go("climb");
    }
    switch (this.phase) {
      case "start":
        press.push("Space");
        if (!plane.glides) press.push("KeyZ");
        go(plane.glides ? "cable" : "roll");
        break;
      case "roll":
        key("KeyD", "KeyA", clamp(-o.hdg * 0.1 - o.right * 0.02, -1, 1));
        if (o.v > plane.lift) go("lift");
        break;
      case "cable": // it flies itself up, and lets go at the top
        headTo(0, 10);
        this.high = Math.max(this.high0 ?? 0, o.up);
        this.high0 = this.high;
        if (o.up > 40 && o.vs < 1) go("glide");
        break;
      /**
       * Without an engine: away from the strip's line and back beside it, all of it by how high it is still. Its glide is about
       * 1 in 20; it turns in when what is left is the way home and a third more.
       */
      case "glide": {
        const back = Math.abs(turnTo(o.hdg - 180)) < 30;
        headTo(
          Math.abs(turnTo(o.hdg - 180)) > 60 && Math.abs(o.hdg) < 120
            ? 178 * this.turn
            : 180,
        );
        climb(clamp((this.slow(o) - o.v) * -0.3, -3, 0.5) - 1);
        // (high up it goes further first: it can only come down as it flies)
        if (
          back &&
          o.way?.turn != null &&
          o.way.away > 0 &&
          o.up < 0.075 * o.way.away + 60
        )
          go("in");
        break;
      }
      case "lift":
        if (o.rolls) hold.KeyS = BEAT;
        else climb(Math.min(6, 0.1 * o.v), 0.2);
        if (o.up > 12 && !o.rolls) {
          if (o.gear) press.push("KeyG");
          go("climb");
        }
        break;
      case "climb": {
        climb(clamp(0.12 * o.v, 3, 10));
        throttle(1);
        if (Math.abs(o.hdg) > 8) headTo(0);
        else bankTo(0); // (wings level: it climbs best so)
        if (o.up > 0.5 * this.high) go("across");
        break;
      }
      case "across":
        // (round to the way back, gently; to a field beside it by eye)
        climb(clamp((this.high - o.up) * 0.1, -4, 8));
        speed(this.cruise);
        if (line) {
          headTo(90 * this.turn);
          if (this.turn * o.right > this.out - 1.15 * this.radius) go("back");
        } else {
          headTo(179 * this.turn);
          if (Math.abs(turnTo(o.hdg - 180)) < 15) go("away");
        }
        break;
      case "away": // back past the runway, till the screen says to turn
        climb(clamp((this.high - o.up) * 0.1, -4, 6));
        speed(this.cruise);
        headTo(180);
        if (o.way?.turn != null && o.way.away > 0) go("in");
        break;
      case "in": {
        // As the screen has it: round to the runway, along its line, and down.
        const w = o.way;
        if (w?.turn != null) this.last = w.turn;
        // (told to turn in later: back out again)
        this.later = w && w.turn === null && w.away > 0 ? this.later + 1 : 0;
        if (this.later > 12) {
          this.later = 0;
          go("away");
          break;
        }
        const wide = style.side && w && w.away > 10 * o.v ? 5 : 0;
        const b = clamp((this.last + wide) * Math.max(1.2, o.v / 40), -30, 30);
        const m = plane.gentle ? 15 : 30;
        bankTo(
          Math.abs(this.last + wide) < 2.5 // (so little puts itself right, or doesn't matter)
            ? 0
            : clamp(Math.sign(b) * Math.max(8, Math.abs(b)), -m, m),
        );
        if (w && w.away < 1800 && o.gear === false) press.push("KeyG");
        const want = plane.land * style.fast;
        const slow = !w || w.away > 2500;
        this.base = 0.25;
        if (!plane.glides)
          speed(
            w?.down == null && !(w && w.away <= 0)
              ? Math.max(want, 1.3 * plane.land)
              : slow
                ? Math.max(want, 1.15 * plane.land)
                : want,
          );
        if (plane.brakes && o.v > want + 3) hold.KeyB = BEAT;
        const down = w?.down ?? null;
        const over = down === null ? 0 : down - (w.away > 700 ? style.high : 0);
        climb(
          w && w.away <= 0
            ? -0.05 * o.v
            : down === null
              ? plane.glides
                ? -1.6
                : clamp((this.high - o.up) * 0.1, -4, 3)
              : clamp(
                  -o.v * 0.052 - over * (over < 0 ? 0.2 : 0.12),
                  -o.v * 0.12,
                  1,
                ),
        );
        if (w && w.away <= 0 && o.up > 60 && !plane.glides) go("climb");
        if (o.up < style.late * Math.max(6, -o.vs * 2.6)) go("flare");
        break;
      }
      case "back": {
        climb(clamp((this.high - o.up) * 0.1, -4, 6));
        speed(this.cruise);
        const e = this.turn * o.right - this.out;
        // round the far way, away from the strip's line last
        headTo(
          Math.abs(turnTo(o.hdg - 180)) > 60 && Math.abs(o.hdg) < 120
            ? 178 * this.turn
            : 180 + clamp((e / (10 * o.v)) * 57, -25, 25) * this.turn,
        );
        const far = this.high / Math.tan(this.slope) + 1.2 * this.radius;
        if (o.along < aim - far) go("base");
        break;
      }
      case "base":
        climb(clamp((this.high - o.up) * 0.1, -4, 6));
        headTo(-90 * this.turn);
        speed(1.15 * plane.land); // slow before it goes down: a clean plane won't on the way
        if (this.turn * (o.right - line) < 1.25 * this.radius) go("final");
        break;
      case "final": {
        const d = aim - o.along;
        if (d < 1800 && o.gear === false) press.push("KeyG");
        const wrong = d > 10 * o.v ? style.side : 0;
        const x = off - wrong;
        const ahead = clamp(7 * o.v, 200, 1200);
        // (a wind from the side carries it off the line: it holds against what it sees of that)
        if (Math.abs(x) < 40) this.lean = clamp(this.lean + x * 0.0015, -6, 6);
        headTo(-Math.atan(x / ahead) / DEG - this.lean, d > 1500 ? 30 : 20);
        const path = d * Math.tan(this.slope);
        const extra = d > 500 ? style.high : 0;
        // (on rough ground the slower the better: it is held off till it has to come down)
        const want = plane.land * style.fast * (line ? 0.93 : 1);
        const vs =
          -o.v * Math.tan(this.slope) +
          clamp((path + extra - o.up) * 0.12, -4, 4);
        climb(Math.min(o.up < path - 30 ? 0 : vs, 1));
        this.base = 0.25;
        speed(d > 2500 ? Math.max(want, 1.15 * plane.land) : want);
        if (plane.brakes && o.v > want + 3) hold.KeyB = BEAT;
        if (o.up < style.late * Math.max(6, -o.vs * 2.6)) go("flare");
        break;
      }
      case "flare":
        throttle(0);
        if (plane.brakes) hold.KeyB = BEAT;
        climb(-clamp(0.35 * o.up, line ? 0.2 : 0.6, 4), 0.3);
        delete hold.KeyW; // (this low nobody pushes the nose down: let go, it settles)
        headTo(
          -Math.atan(off / clamp(5 * o.v, 200, 600)) / DEG - this.lean,
          12,
        );
        if (o.rolls) go("down");
        break;
      case "down":
        throttle(0);
        hold.KeyB = BEAT;
        key(
          "KeyD",
          "KeyA",
          clamp(
            -turnTo(o.hdg - (Math.abs(o.hdg) > 90 ? 180 : 0)) * 0.08 -
              (line ? off * 0.01 : 0),
            -1,
            1,
          ),
        );
        if (!o.rolls && o.up > 3) go("flare");
        if (o.v < 0.3) go("stopped");
        break;
    }
    return { hold, press };
  }
}
