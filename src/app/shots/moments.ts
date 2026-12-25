/**
 * The moments money shots are made of, and how each is seen: noticed in what the simulation says (a stage let go, a
 * parachute open, the orbit made), or worked out ahead from the path (sunrise, a moon coming up), and for each a place
 * for the view. All in scene axes, which are the inertial ones about the focus.
 */
import { fallsEmpty, wrecked } from "./wrecked";
import * as THREE from "three/webgpu";
import {
  chase,
  craft,
  evaId,
  mapMode,
  planned,
  rocket,
  snap,
  warpIdx,
} from "../ctx";
import { WARP_LEVELS } from "../../config";
import { BODIES, bodyPos, sunAt, surfaceVelocity } from "../../sim/bodies";
import { orbiting } from "../../sim/orbiting";
import { elements } from "../../sim/kepler";
import type { Snapshot } from "../../sim/protocol";
import type { Patch } from "../../sim/predict";
import type { Vec3 } from "../../sim/vec";
import type { Footing } from "../../render/crewView";
import type { Director, Shot, View } from "./director";
import { skyAhead, type SkyEvent } from "./sky";
import { landing, takeoff } from "./ground";

/** A shot of a mod's own (the plugin API's `shot`): relative to the ship, world axes, m. */
export interface ModShot {
  name: string;
  /** s. */
  length: number;
  /** Asked every frame in flight: true at the moment to show. */
  when(): boolean;
  view(t: number): { eye: Vec3; look: Vec3; fov?: number } | null;
}
const modShots: { id: string; shot: ModShot }[] = [];
export function addShot(id: string, shot: ModShot) {
  const it = { id, shot };
  modShots.push(it);
  return () => {
    const i = modShots.indexOf(it);
    if (i >= 0) modShots.splice(i, 1);
  };
}

interface Host {
  footing(id: string): Footing | null;
  /** m above the ground under the ship. */
  height(): number;
  vr(): { on: boolean } | null;
  /** Looking out of a seat, and out of it or back. */
  inside(): boolean;
  toggleInside(): void;
}
/** s before a moment of the sky the view is there: it comes as one watches. */
const LEAD = 2.5;
/** Warp brought down for a moment of the sky only up to this: faster, and one passes them all the time. */
const MAX_WARP = 100;
/** s of the player's own time a moment of the sky is still away, as warp is brought down for it. */
const SLOW = 8;
/** W/m² on the leading end: the air begins to glow. */
const GLOWS = 60_000;
/** s before an empty ship hits the ground that it is shown, and m from whoever bailed out within which it is. */
const SOON = 2;
const SEEN = 10_000;
/** The same from the ground or the water, once they are down: hills and haze are in between. */
const SEEN_DOWN = 4_000;

const v3 = (a: Vec3) => new THREE.Vector3(a[0], a[1], a[2]);

export class Moments {
  private was: Snapshot | null = null;
  private of: object | null = null;
  private orbit = false;
  private path: readonly Patch[] | null = null;
  /** The orbit last searched along. */
  private shape = "";
  private searched = -Infinity;
  private sky: SkyEvent[] = [];
  private landing = false;
  /** The ship they bailed out of has been shown coming down. */
  private fell = false;

  constructor(
    private readonly director: Director,
    private readonly host: Host,
  ) {}

  /** Each frame, before the director. */
  frame() {
    const s = snap;
    if (!s) return;
    const was = this.was;
    const same =
      !!was && this.of === craft && s.t >= was.t && s.t - was.t < 600;
    if (s !== was) {
      if (same) this.compare(was, s);
      else this.reset(s);
      this.was = s;
      this.of = craft;
    }
    if (!mapMode) this.skyFrame(s); // (scenery is no reason to leave the map)
    for (const { shot } of modShots)
      if (shot.when()) this.director.offer(this.modShot(shot));
  }
  private reset(s: Snapshot) {
    const B = BODIES[s.body];
    this.orbit = orbiting(B, s.r, s.v);
    this.landing = false;
    this.fell = false;
    this.sky = [];
    this.path = null;
  }

  /** What has happened between two snapshots of one flight. */
  private compare(a: Snapshot, b: Snapshot) {
    const d = this.director;
    if (
      b.mode === "destroyed" &&
      a.mode !== "destroyed" &&
      a.crew.aboard.length
    )
      return d.play(this.wreck(a));
    if (!this.fell && this.fallsNow(b)) {
      const shot = this.empty(b);
      this.fell = !!shot;
      if (shot) return d.play(shot);
    }
    for (const e of b.events) {
      if (e.type === "stage" && e.detaches) this.seeStaging();
      if (e.type === "eva" && e.what === "pack") {
        const o = b.crew.out.find((x) => x.id === e.id);
        if (o?.pack) d.offer(this.jetpack(e.id), 0);
      }
      if (e.type === "eva" && e.what === "chute") d.offer(this.canopy(e.id));
    }
    // The ship's own parachutes begin to open.
    const open = (s: Snapshot) => Math.max(0, ...s.chutes);
    if (open(a) <= 0.02 && open(b) > 0.02) d.offer(this.canopy(null));
    // The orbit made: the low point above the air (above the ground without any).
    const B = BODIES[b.body];
    const orbit = orbiting(B, b.r, b.v);
    if (orbit && !this.orbit && a.body === b.body)
      d.offer(this.orbitMade(), 30);
    this.orbit = orbit;
    if (a.body !== b.body) d.offer(this.arrive(b.body), 10);
    // The first glow of the way back down.
    if (a.heat.flux < GLOWS && b.heat.flux >= GLOWS) d.offer(this.glow(), 20);
    // Coming down under a parachute: out before touchdown, then inside.
    const vUp = v3(b.v).dot(v3(b.r).normalize());
    const left = this.host.height() / Math.max(0.1, -vUp);
    // (off the ground: not shown in play, it took the view away just as one flies; filmed with scene("takeoff"))
    if (a.ground && !b.ground && b.thrust > 0) this.landing = false;
    // Down under power, or a plane gliding in.
    const flies =
      this.grounds().v().projectOnPlane(v3(b.r).normalize()).length() > 15;
    if (
      !this.landing &&
      open(b) <= 0.5 &&
      (b.thrust > 0 || flies) &&
      left < 4 &&
      left > 2 &&
      !b.ground
    ) {
      this.landing = true;
      d.offer(landing(this.grounds()), 0);
    }
    if (
      !this.landing &&
      open(b) > 0.5 &&
      vUp < -1 &&
      left < 4.5 &&
      left > 2.5 &&
      !b.ground
    ) {
      this.landing = true;
      d.offer(this.touchdown(), 0);
    }
  }

  // ---- The sky, from the path ----------------------------------------------------------------------------
  private skyFrame(s: Snapshot) {
    const now = performance.now();
    // The path as the map has it worked out; or, when nobody has asked for that, the orbit as it is.
    const B = BODIES[s.body];
    const el = elements(s.r, s.v, B.mu);
    const orbit = `${s.body} ${el.a.toPrecision(4)} ${el.e.toFixed(3)}`;
    const changed =
      (planned.length > 0 && planned !== this.path) || orbit !== this.shape;
    if (changed && now - this.searched > 2000) {
      this.path = planned;
      this.shape = orbit;
      this.searched = now;
      const path: Patch[] = planned.length
        ? planned
        : [
            {
              body: s.body,
              r0: s.r,
              v0: s.v,
              t0: s.t,
              t1: Infinity,
              el,
              end: "none",
            },
          ];
      this.sky =
        path[0].body === s.body && orbiting(B, s.r, s.v)
          ? skyAhead(path, s.t + LEAD + 0.5)
          : [];
    }
    const e = this.sky[0];
    if (!e) return;
    const to = e.t - s.t;
    if (to < -1) {
      this.sky.shift();
      this.shape = ""; // (the next of its kind is looked for again)
      return;
    }
    // A moment coming at a warp that would miss it: stepped down as it nears, so that it is a few seconds away at 1×.
    let fit = 0;
    WARP_LEVELS.forEach((w, i) => {
      if (to / w > SLOW) fit = i;
    });
    if (
      warpIdx > fit &&
      s.effWarp <= MAX_WARP &&
      this.director.could(e.kind, true)
    )
      this.director.lower(fit);
    if (to > LEAD) return;
    this.sky.shift();
    this.shape = "";
    this.director.offer(this.skyShot(e), 0);
  }

  /** One of the scenes by name, now (for filming): takeoff or landing. */
  scene(name: string) {
    const shot = { takeoff, landing }[name];
    if (!shot) throw new Error(`No scene "${name}": takeoff, landing`);
    this.director.play(shot(this.grounds()));
  }
  private grounds() {
    return {
      body: snap!.body,
      ship: () => this.ship(),
      height: () => this.host.height(),
      sunny: (up: THREE.Vector3) => this.sunny(up),
      v: () => {
        const s = snap!;
        const w = surfaceVelocity(BODIES[s.body], s.r);
        return v3(s.v).sub(v3(w));
      },
    };
  }

  // ---- Where each is seen from ---------------------------------------------------------------------------
  /** The ship's middle, its length, the way up there, and its nose. */
  private ship() {
    const s = snap!;
    const k = s.stageIdx;
    const long = Math.max(2, craft.top[k] - craft.bottom[k]);
    const nose = new THREE.Vector3(0, 1, 0).applyQuaternion(
      rocket.group.quaternion,
    );
    const mid = rocket.group.position.clone().addScaledVector(nose, long / 2);
    const up = v3(s.r).normalize();
    return { mid, long, up, nose, far: Math.max(14, long * 2.6) };
  }
  private sunWay() {
    const s = snap!;
    const sun = sunAt(BODIES[s.body], s.r, s.t);
    return v3(sun.to).normalize();
  }
  /** The sunny side, across an axis: where to stand for what is seen to be lit. */
  private sunny(axis: THREE.Vector3) {
    const w = this.sunWay().projectOnPlane(axis);
    return w.lengthSq() > 1e-4
      ? w.normalize()
      : this.side(axis, this.ship().up);
  }
  /** Across the way up and the given one: a side to stand at. */
  private side(up: THREE.Vector3, way: THREE.Vector3) {
    const x = new THREE.Vector3().crossVectors(up, way);
    return x.lengthSq() > 1e-6
      ? x.normalize()
      : new THREE.Vector3(1, 0, 0).projectOnPlane(up).normalize();
  }

  /** Behind the ship, looking past it at something far away in that direction: the sun on the horizon, a moon. */
  private past(
    way: () => THREE.Vector3,
    fov: () => number,
  ): (t: number) => View {
    return () => {
      const { mid, up, long, far } = this.ship();
      const w = way();
      const f = fov();
      // The narrower the lens, the farther back, for the ship to stay as big.
      const back = Math.max(far, (long * 1.6) / Math.tan((f * Math.PI) / 360));
      const eye = mid
        .clone()
        .addScaledVector(w, -back)
        .addScaledVector(up, back * 0.08)
        .addScaledVector(this.side(up, w), back * 0.12);
      return { eye, look: mid.clone().addScaledVector(w, back), up, fov: f };
    };
  }
  private skyShot(e: SkyEvent): Shot {
    const moon = e.body !== undefined ? BODIES[e.body] : null;
    const toMoon = () => {
      const s = snap!;
      const B = BODIES[s.body];
      const d = v3(bodyPos(moon!, s.t))
        .sub(v3(bodyPos(B, s.t)))
        .sub(v3(s.r));
      return d;
    };
    // A moon small in the sky is brought near: a lens that has it a tenth of the view across.
    const zoom = () => {
      const d = toMoon();
      const wide = (2 * Math.atan(moon!.radius / d.length()) * 180) / Math.PI;
      return THREE.MathUtils.clamp(wide * 10, 4, 50);
    };
    const view =
      e.kind === "moonrise" || e.kind === "eclipse"
        ? this.past(() => toMoon().normalize(), zoom)
        : this.past(
            () => this.sunWay(),
            () => 50,
          );
    return {
      kind: e.kind === "sunset" ? "sunrise" : e.kind,
      length: 6,
      scenery: true,
      view,
    };
  }
  private orbitMade(): Shot {
    return {
      kind: "orbit",
      length: 5,
      view: (t) => {
        const { mid, up, far } = this.ship();
        const ahead = v3(snap!.v).projectOnPlane(up).normalize();
        const side = this.side(up, ahead);
        // Behind and above, the planet's curve below; it swings slowly round.
        const a = 0.35 + t * 0.06;
        const eye = mid
          .clone()
          .addScaledVector(ahead, -far * Math.cos(a))
          .addScaledVector(side, far * Math.sin(a))
          .addScaledVector(up, far * 0.45);
        return { eye, look: mid.clone().addScaledVector(up, -far * 0.25), up };
      },
    };
  }
  private arrive(body: number): Shot {
    const M = BODIES[body];
    return {
      kind: "arrive",
      length: 6,
      view: (t) => {
        const s = snap!;
        const { mid, up, far } = this.ship();
        // (the body this one has come to is where the ship now is relative to)
        const d = v3(s.r).negate();
        const way = d.clone().normalize();
        const wide = (2 * Math.atan(M.radius / d.length()) * 180) / Math.PI;
        const fov = THREE.MathUtils.clamp(wide * 4, 6, 55);
        const back = Math.max(far, far / Math.tan((fov * Math.PI) / 360) / 3);
        const side = this.side(up, way);
        const eye = mid
          .clone()
          .addScaledVector(way, -back)
          .addScaledVector(side, back * 0.25);
        // It looks at the ship, then turns till the world comes into view beside it.
        const k = smooth01((t - 0.8) / 2.2);
        const look = mid
          .clone()
          .lerp(mid.clone().addScaledVector(way, back), k);
        return { eye, look, up: Math.abs(up.dot(way)) > 0.95 ? side : up, fov };
      },
    };
  }
  /** The ship went up with them aboard: whoever was in it and is now thrown clear is followed. */
  private wreck(a: Snapshot): Shot {
    const { mid, long, up } = this.ship();
    const ids = a.crew.aboard.map((c) => c.id);
    const thrown = () => {
      const o = snap?.crew.out.find((x) => ids.includes(x.id));
      return (o && this.host.footing(o.id)?.p) ?? null;
    };
    const going = v3(a.v).projectOnPlane(up);
    const across =
      going.lengthSq() > 1 ? going.normalize().cross(up) : this.sunny(up);
    // (on the lit side of it)
    if (across.dot(this.sunWay()) < 0) across.negate();
    return wrecked(a.body, mid, up, across, long, thrown);
  }
  /** Nobody is left in it, and it is about to hit the ground, or just has. */
  private fallsNow(s: Snapshot) {
    if (s.crew.aboard.length) return false;
    const h = this.host.height();
    if (s.mode === "destroyed") return h < 100;
    const down = -v3(s.v).dot(v3(s.r).normalize());
    return s.mode === "flight" && !s.ground && down > 15 && h / down < SOON;
  }
  /** The empty ship hits the ground: past whoever bailed out of it (in the air still, or down by parachute), the player's own first. */
  private empty(s: Snapshot): Shot | null {
    const at = () => rocket.group.position.clone();
    const [who] = s.crew.out
      .flatMap((o) => {
        const p = this.host.footing(o.id)?.p;
        const to = p ? p.distanceTo(at()) : Infinity;
        const down = o.mode === "ground" || o.mode === "swim";
        const sees = down
          ? !o.ready && to < SEEN_DOWN
          : o.mode === "free" && !o.hull && to < SEEN;
        return sees ? [{ id: o.id, to }] : [];
      })
      .sort((a, b) => +(b.id === evaId) - +(a.id === evaId) || a.to - b.to);
    if (!who) return null;
    return fallsEmpty(
      v3(s.r).normalize(),
      at,
      () => this.host.footing(who.id)?.p ?? null,
      s.mode === "destroyed" ? 3.5 : 3.5 + SOON,
    );
  }
  /**
   * A stage let go: no shot, but it is seen. From a seat (on a flat screen) the view goes out to the ship; from
   * outside it stays as it is, only brought in if it is so far out the ship can hardly be made out.
   */
  private seeStaging() {
    if (mapMode || evaId || this.host.vr()?.on) return;
    if (this.host.inside()) return this.host.toggleInside();
    const { far } = this.ship();
    if (chase.dist > far * 8) chase.dist = far * 2;
  }
  /** A parachute opens: from 45° above and to the side, on the sunny side, at what hangs under it. */
  private canopy(id: string | null): Shot {
    return {
      kind: id ? `chute ${id}` : "chute",
      length: 4,
      committed: true,
      view: () => {
        const ship = this.ship();
        const f = id ? this.host.footing(id) : null;
        if (id && !f) return null;
        const mid = f ? f.p.clone().addScaledVector(ship.up, 1) : ship.mid;
        const far = f ? 9 : ship.far * 1.2;
        const side = this.sunny(ship.up);
        const eye = mid
          .clone()
          .addScaledVector(side, far * 0.71)
          .addScaledVector(ship.up, far * 0.71);
        return {
          eye,
          look: mid.clone().addScaledVector(ship.up, far * 0.15),
          up: ship.up,
        };
      },
    };
  }
  /** The pack lights: from a little above and behind them. */
  private jetpack(id: string): Shot {
    return {
      kind: `jetpack ${id}`,
      length: 1.5,
      committed: true,
      view: () => {
        const f = this.host.footing(id);
        if (!f) return null;
        const up = new THREE.Vector3(0, 1, 0).applyQuaternion(f.q);
        const ahead = new THREE.Vector3(0, 0, 1).applyQuaternion(f.q);
        const side = new THREE.Vector3(1, 0, 0).applyQuaternion(f.q);
        const chest = f.p.clone().addScaledVector(up, 1);
        return {
          eye: chest
            .clone()
            .addScaledVector(ahead, -2.6)
            .addScaledVector(up, 0.8)
            .addScaledVector(side, 0.6),
          look: chest.clone().addScaledVector(ahead, 3),
          up,
        };
      },
    };
  }
  /** The first glow of re-entry: from ahead and to the side, at the glowing end, with a shower of sparks. */
  private glow(): Shot {
    return {
      kind: "glow",
      length: 5,
      begin: () => (rocket.plasma.burst = 5.5),
      view: () => {
        const { mid, up, long, far } = this.ship();
        const going = v3(snap!.v).normalize();
        const side = this.side(up, going);
        const eye = mid
          .clone()
          .addScaledVector(going, far * 0.55)
          .addScaledVector(side, far * 0.8)
          .addScaledVector(up, far * 0.2);
        return {
          eye,
          look: mid.clone().addScaledVector(going, long * 0.4),
          up,
        };
      },
    };
  }
  /** Just before touchdown under a parachute: from the ground beside where it comes down, looking up; then inside. */
  private touchdown(): Shot {
    return {
      kind: "touchdown",
      length: 4,
      then: "inside",
      view: () => {
        const { mid, up, far } = this.ship();
        const h = this.host.height();
        const side = this.sunny(up);
        const eye = mid
          .clone()
          .addScaledVector(up, 1.7 - h)
          .addScaledVector(side, far * 0.9);
        return { eye, look: mid, up, fov: 55 };
      },
    };
  }
  /** Ports caught by their magnets: from beside the joint, short, and on while the two ships settle. */
  caught(joint: THREE.Vector3, axis: THREE.Vector3) {
    let at: { eye: THREE.Vector3; look: THREE.Vector3 } | null = null;
    this.director.offer(
      {
        kind: "dock",
        length: 3.5,
        committed: true,
        view: (_t, slip) => {
          const { up, far } = this.ship();
          if (!at) {
            const side = this.sunny(axis);
            at = {
              eye: joint
                .clone()
                .addScaledVector(side, far * 0.8)
                .addScaledVector(up, far * 0.15),
              look: joint.clone(),
            };
          }
          return {
            eye: at.eye.clone().add(slip),
            look: at.look.clone().add(slip),
            up,
          };
        },
      },
      0,
    );
  }
  private modShot(m: ModShot): Shot {
    return {
      kind: `mod ${m.name}`,
      length: m.length,
      view: (t) => {
        const v = m.view(t);
        if (!v) return null;
        const { mid, up } = this.ship();
        return {
          eye: mid.clone().add(v3(v.eye)),
          look: mid.clone().add(v3(v.look)),
          up,
          fov: v.fov,
        };
      },
    };
  }
}
const smooth01 = (x: number) => {
  const k = Math.min(1, Math.max(0, x));
  return k * k * (3 - 2 * k);
};
