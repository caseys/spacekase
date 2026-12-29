import { groundAt } from "./groundAt";
import { groundHeight, groundUnder } from "../terrain/height";
import {
  PAD,
  besidePad,
  named,
  placeName,
  startAt,
  startsAt,
  type Placed,
  type Spot,
} from "../terrain/sites";
import { partDef } from "../vessel/catalog";
import { padTurn } from "../vessel/craft";
import { runAction } from "../modules";
import { outline } from "./contact";
import { conj } from "./turning";
import {
  add,
  cross,
  dot,
  len,
  norm,
  qFromBasis,
  qRotate,
  qY,
  qmul,
  scale,
  sub,
  type Vec3,
} from "./vec";
import type { Flight } from "./flight";

/** The ship to be stood somewhere: Flight, by its public members. */
type Standee = Pick<
  Flight,
  | "body"
  | "bottomAt"
  | "def"
  | "doubt"
  | "engines"
  | "fitted"
  | "gear"
  | "gearParts"
  | "launch"
  | "leaveRest"
  | "massProps"
  | "meeting"
  | "mode"
  | "mods"
  | "modules"
  | "outline"
  | "pad"
  | "pf"
  | "power"
  | "qpf"
  | "say"
  | "sea"
  | "stageIdx"
  | "stageTo"
  | "syncLanded"
  | "wheels"
  | "winch"
>;
/** A ship set down upright stands if its feet reach this far out for each metre up to its middle (8°). */
const STANDS_ON = 0.14;

/** How a ship is stood where it starts: on the pad or beside it, on its wheels on a runway, or on open ground on any world. */
export class Standing {
  constructor(private readonly s: Standee) {}

  /** On the pad, on its wheels at the start of a runway, or beside the pad. */
  stand(at: Placed, spot?: Spot) {
    const { up, north } = at;
    const strip = startsAt(at, spot);
    this.s.mode = "landed";
    this.s.sea.rest();
    const drives =
      !this.s.engines.engs.length && !!this.s.wheels.driving.wheels?.motor;
    if (this.s.wheels.lies && (strip || (!drives && spot !== PAD))) {
      const way = strip ?? at.strips[0];
      const { d, ahead } = startAt(at, way, this.s.body.radius, [
        -100,
        besidePad(at.pad),
      ]);
      return this.standOnWheels(d, ahead, `${placeName(way)}${named(at)}`);
    }
    if (drives || strip) {
      // Nothing to launch with: it stands on the level ground beside the pad, ready to drive. Or it is wanted on a runway.
      const { d, ahead: n } = startAt(at, strip, this.s.body.radius, [
        0,
        besidePad(at.pad),
      ]);
      this.s.pad = null;
      this.s.pf = scale(
        d,
        this.s.body.radius +
          groundHeight(this.s.body.id, d, this.s.body.radius),
      );
      this.s.qpf = qFromBasis(cross(d, n), d, n);
      this.s.syncLanded();
      // With its wheels folded away it is put down on whatever is lowest instead.
      if (
        this.s.wheels.driving.wheels?.list.some(
          (w) => !this.s.wheels.open(w.part),
        )
      )
        this.s.doubt = 1;
      this.s.say(
        `${this.s.def.name} ${placeName(strip)}${named(at)}${drives ? ". Throttle up to drive, {brake} to stop" : ". {stage} for the engine."}`,
      );
      return;
    }
    this.s.pad = {
      seq: -1,
      held: true,
      deluge: false,
      vent: true,
      armsAway: false,
      heat: 0,
    };
    this.s.launch.holdT = 0;
    this.s.pf = scale(up, this.s.body.radius + at.deck);
    // Nose up, belly (+Z) north, +X west: pitch (W) tips the nose north and yaw (D) east, so seen
    // from the default camera (south of the pad, looking north) D starts the pitch-over to the east.
    // (turned about its axis, if its hatch would not face the crew's walkway else)
    this.s.qpf = qmul(
      qFromBasis(cross(up, north), up, north),
      qY(padTurn(this.s.def.parts)),
    );
    this.s.syncLanded();
    this.s.say(
      `${this.s.def.name} on the pad${named(at)}. {stage} to start the launch sequence.`,
    );
  }

  /**
   * Placed on the ground at d (planet-fixed, unit): a plane on its wheels; anything else upright if it has the feet for
   * it, and otherwise on its side, as it would come to lie.
   */
  putDown(d: Vec3) {
    this.s.stageTo(this.s.wheels.lies ? 0 : this.stageToStandOn());
    this.openWings(true);
    this.s.power.charge = this.s.power.powerCap();
    this.setDown(d);
  }

  /** The same with the ship as it is: its stages and its battery stay. */
  setDown(d: Vec3) {
    const B = this.s.body;
    const lies = this.s.wheels.lies;
    this.s.sea.rest();
    this.s.pad = null;
    this.gearDown();
    const ref: Vec3 = Math.abs(d[1]) > 0.999 ? [1, 0, 0] : [0, 1, 0];
    const north = norm(sub(ref, scale(d, dot(ref, d))));
    if (groundAt(B, d).water) return this.setAfloat(d, north);
    if (lies) return this.standOnWheels(d, north, `on ${B.name}`);
    const up = groundAt(B, d).n;
    const ahead = norm(sub(north, scale(up, dot(north, up))));
    const points = this.s.outline().map((p) => p.c);
    const com = this.s.massProps().com;
    // How far its feet reach out from under its middle, the narrowest way: it stands if that is enough for its height.
    const low = Math.min(...points.map((p) => p[1]));
    const feet = points.filter((p) => p[1] < low + 0.2);
    const around = Array.from({ length: 16 }, (_, k) => (k * Math.PI) / 8);
    const out = (of: Vec3[], a: number) =>
      Math.max(
        ...of.map(
          (p) => (p[0] - com[0]) * Math.cos(a) + (p[2] - com[2]) * Math.sin(a),
        ),
      );
    const stands =
      Math.min(...around.map((a) => out(feet, a))) > (com[1] - low) * STANDS_ON;
    let q = qFromBasis(cross(up, ahead), up, ahead);
    if (!stands) {
      // The side it rests on: the one that brings its middle lowest.
      const a = around.reduce((m, x) =>
        out(points, x) < out(points, m) ? x : m,
      );
      const own = qFromBasis(
        cross([0, 1, 0], [-Math.cos(a), 0, -Math.sin(a)]),
        [0, 1, 0],
        [-Math.cos(a), 0, -Math.sin(a)],
      );
      q = qmul(qFromBasis(cross(ahead, up), ahead, up), conj(own));
    }
    const R = B.radius + groundHeight(B.id, d, B.radius);
    const bottom = this.s.bottomAt(this.s.stageIdx);
    // Set so that whatever of it is lowest over the ground just meets it.
    const gap = Math.min(
      ...points.map((p) => {
        const x = add(scale(d, R), qRotate(q, [p[0], p[1] - bottom, p[2]]));
        return len(x) - B.radius - groundUnder(B.id, x);
      }),
    );
    this.s.pf = scale(d, R - gap + 0.02);
    this.s.qpf = q;
    this.s.mode = "landed";
    this.s.syncLanded();
    if (!stands) {
      this.s.mode = "flight";
      this.s.leaveRest();
      this.s.meeting.quiet = true; // it settles
    }
    const engines = this.s.engines.engs;
    const how = !stands
      ? ""
      : !engines.length
        ? this.s.wheels.driving.wheels?.motor
          ? ". Throttle up to drive, {brake} to stop"
          : ""
        : engines.some((e) => e.stage < this.s.stageIdx)
          ? ". Throttle up to take off."
          : ". {stage} for the engine.";
    this.s.say(
      `${this.s.def.name} ${stands ? "" : "laid down "}on ${B.name}${how}`,
    );
  }

  /** Set on the sea at d, upright or on its belly as it would be on land; how it then floats is the water's to say (atSea.ts). */
  private setAfloat(d: Vec3, north: Vec3) {
    const B = this.s.body;
    const W = this.s.wheels.lies ? this.s.wheels.driving.wheels : null;
    const q = W
      ? qmul(
          qFromBasis(cross(north, d), north, d),
          conj(qFromBasis(cross(W.fwd, W.up), W.fwd, W.up)),
        )
      : qFromBasis(cross(d, north), d, north);
    const bottom = this.s.bottomAt(this.s.stageIdx);
    // Whatever of it is lowest at the waterline.
    const low = Math.min(
      ...this.s
        .outline()
        .map((p) => dot(qRotate(q, [p.c[0], p.c[1] - bottom, p.c[2]]), d)),
    );
    this.s.pf = scale(d, B.radius - low);
    this.s.qpf = q;
    this.s.mode = "landed";
    this.s.syncLanded();
    this.s.sea.plunge([0, 0, 0], [0, 0, 0], d);
    this.s.say(`${this.s.def.name} afloat on ${B.name}`);
  }

  /** The stage to stand it at: on its legs, if it has any to stand on; otherwise with only the last engine's stage left, as in orbit. */
  private stageToStandOn() {
    const last =
      this.s.engines.engs.reduce((m, e) => Math.max(m, e.stage), -1) + 1;
    const on: number[] = [];
    for (let k = 0; k <= this.s.def.nStages; k++) {
      this.s.stageIdx = k;
      const points = outline(this.s.def, k, true, (i) => this.s.fitted(i));
      const low = Math.min(...points.map((p) => p.c[1]));
      if (points.some((p) => p.leg && p.c[1] < low + 0.05)) on.push(k);
    }
    this.s.stageIdx = 0;
    return on.length && !on.includes(last) ? on[0] : last;
  }

  private gearDown() {
    if (this.s.gearParts.length && !this.s.gear)
      runAction(
        this.s.modules.acting(this.s.gearParts),
        "deploy",
        "toggle",
        true,
      );
    for (const i of this.s.gearParts) {
      const g = this.s.mods.get(i)!.deploy;
      if (g.open) g.at = 1;
    }
  }

  /**
   * Its solar panels already open: it was placed there, and has been there a while. On the ground only those made to
   * stand in the wind there.
   */
  openWings(ground = false) {
    for (const [i, s] of this.s.mods) {
      const d = partDef(this.s.def.parts[i].def);
      const deploy = d.modules!.deploy;
      const may = ground
        ? deploy?.grounded || deploy?.sturdy
        : !deploy?.grounded;
      if (d.power?.source === "sun" && may && s.deploy)
        s.deploy = { ...s.deploy, open: true, at: 1 };
    }
  }

  /** On its wheels at d, its nose toward fwd (both planet-fixed). where: in words. */
  private standOnWheels(d: Vec3, fwd: Vec3, where: string) {
    const B = this.s.body;
    const W = this.s.wheels.driving.wheels!;
    this.gearDown();
    // Its wheels' up and forward onto the ground's.
    const own = qFromBasis(cross(W.fwd, W.up), W.fwd, W.up);
    const q = qmul(qFromBasis(cross(fwd, d), fwd, d), conj(own));
    const low = Math.min(
      ...W.list.map((w) => dot(sub(w.hub, scale(w.up, w.tire.radius)), W.up)),
    );
    const mid = scale(
      W.list.reduce<Vec3>((s, w) => add(s, w.hub), [0, 0, 0]),
      1 / W.list.length,
    );
    const foot = add(sub(mid, scale(W.up, dot(mid, W.up))), scale(W.up, low));
    const R = B.radius + groundHeight(B.id, d, B.radius) + 0.02;
    this.s.pad = null;
    this.s.pf = sub(
      scale(d, R),
      qRotate(q, [
        foot[0],
        foot[1] - this.s.bottomAt(this.s.stageIdx),
        foot[2],
      ]),
    );
    this.s.qpf = q;
    this.s.syncLanded();
    this.s.mode = "flight";
    this.s.leaveRest();
    this.s.meeting.quiet = true; // it settles on its wheels
    this.s.say(
      `${this.s.def.name} ${where}. ${this.s.winch.glider && this.s.winch.winchNear() ? "{stage}: the winch pulls you up." : this.s.engines.engs.length ? "{stage} for the engine, {brake} to stop." : "It has no engine, and there is no winch here to pull it up."}`,
    );
  }
}
