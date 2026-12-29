/**
 * Somebody comes for a ship that is down on Tellus: played when the player chooses to recover the one they fly, and only
 * then (app/safe.ts). Two shots, then black: help on its way in the distance, and the helicopter over the ship. Nothing of
 * it is in the simulation: it is only drawn.
 */
import * as THREE from "three/webgpu";
import {
  camera,
  craft,
  renderer,
  renderFocus,
  renderT,
  scene,
  snap,
  terrains,
} from "../ctx";
import { audio } from "../../audio/engine";
import { Voice } from "../../audio/aircraft";
import { Dust, dustColor } from "../../render/dust";
import {
  craneTruck,
  helicopter,
  jeep,
  recoveryShip,
} from "../../render/recovery";
import { atBody, atWorld } from "../../sim/axis";
import { bodyPos, spin, sunAt, TELLUS } from "../../sim/bodies";
import { groundAt } from "../../sim/groundAt";
import { add, cross, dot, norm, scale, sub, type Vec3 } from "../../sim/vec";
import { sitesOn } from "../../terrain/sites";
import { moneyShotsOn } from "./index";
import { playInSpace } from "./space";

/** s each shot lasts, and the last of the second in which it goes dark. */
const LASTS = 4;
const DARK = 0.6;
/** m round a base in which nobody has to come: it is home. */
const HOME = 1500;
/** Down here, m/s². */
const G = TELLUS.mu / TELLUS.radius ** 2;
/** What drives or hovers here throws up this much, as a thrust, N. */
const WASH = 4e4;
/** Ways to look that are tried. */
const WAYS = 48;
/** m/s. */
const STEAMS = 7;
const DRIVES = 13;

/** Who comes over the ground or the water: m ahead as the scene begins, and to the side. */
interface Comes {
  o: THREE.Object3D;
  ahead: number;
  side: number;
  speed: number;
  /** rad off straight toward the ship. */
  turn: number;
  dusty: boolean;
}

let made: {
  ship: THREE.Object3D;
  truck: THREE.Object3D;
  jeep: THREE.Object3D;
  heli: ReturnType<typeof helicopter>;
} | null = null;
const models = () =>
  (made ??= {
    ship: recoveryShip(),
    truck: craneTruck(),
    jeep: jeep(),
    heli: helicopter(),
  });

/** The ground round the ship, turning with the body: up there, a way ahead over it, and the side to its right. */
class Place {
  readonly up: Vec3;
  readonly water: boolean;
  readonly R: number;
  ahead: Vec3 = [1, 0, 0];
  right: Vec3 = [0, 1, 0];
  constructor(r: Vec3, t: number) {
    this.up = norm(atBody(TELLUS, t, r));
    const g = groundAt(TELLUS, this.up);
    this.water = g.water;
    this.R = g.R;
  }
  /** Looks that way: rad round from an arbitrary one. */
  face(a: number) {
    const ref: Vec3 = Math.abs(this.up[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const e = norm(cross(ref, this.up));
    this.ahead = add(
      scale(e, Math.cos(a)),
      scale(cross(this.up, e), Math.sin(a)),
    );
    this.right = cross(this.ahead, this.up);
  }
  /** Planet-fixed, h m over the level the ship is at. */
  at(ahead: number, side: number, h: number): Vec3 {
    const flat = add(
      scale(this.up, this.R),
      add(scale(this.ahead, ahead), scale(this.right, side)),
    );
    return scale(norm(flat), this.R + h);
  }
  ground(ahead: number, side: number) {
    const g = groundAt(TELLUS, norm(this.at(ahead, side, 0)));
    return { h: g.R - this.R, water: g.water };
  }
}

/** In the scene as it is this frame. */
function shown(p: Vec3) {
  const c = bodyPos(TELLUS, renderT);
  const w = add(atWorld(TELLUS, renderT, p), sub(c, renderFocus));
  return new THREE.Vector3(...w);
}

/**
 * The way to look: the sun behind one, nothing in between, and room for those who come. clear: they have it; where they
 * don't (a pond, a shore, a cliff) only the helicopter comes.
 */
function lookOut(p: Place, back: number, to: Vec3) {
  const posts = p.water
    ? []
    : (terrains.get(TELLUS.id)?.postsNear(scale(p.up, p.R), 170) ?? []);
  let best = { a: 0, bad: Infinity, clear: false };
  for (let i = 0; i < WAYS; i++) {
    const a = (i / WAYS) * 2 * Math.PI;
    p.face(a);
    let bad = 2 * dot(p.ahead, to);
    let clear = true;
    if (p.water) {
      for (const [m, s] of [
        [100, 15],
        [200, 30],
        [280, 0],
        [330, 50],
        [380, 90],
      ])
        clear &&= p.ground(m, s).water;
    } else {
      for (const m of [40, 70, 100, 130, 160]) {
        const g = p.ground(m, 10);
        clear &&= !g.water && Math.abs(g.h) < 0.12 * m;
        bad += Math.abs(g.h) / m;
      }
      for (let k = 0; k < posts.length; k += 6) {
        if (posts[k + 5]) continue; // (a rock is low)
        const d = sub([posts[k], posts[k + 1], posts[k + 2]], scale(p.up, p.R));
        // From where one stands: a tree is in the way as wide as it looks.
        const m = dot(d, p.ahead) + back;
        const x = dot(d, p.right) + back * 0.25;
        const off = Math.hypot(m, x);
        if (off < 8) bad += 5;
        else if (off < 110 && Math.abs(Math.atan2(x, m) - 0.1) < 0.45)
          bad += 9 / off;
      }
    }
    if (!clear) bad += 5;
    if (bad < best.bad) best = { a, bad, clear };
  }
  p.face(best.a);
  return best.clear;
}

/** Comes down over the page and stays till it is told to go. */
function curtain() {
  const el = document.createElement("div");
  el.dataset.shot = "";
  el.style.cssText =
    "position:fixed;inset:0;z-index:190;background:#000;opacity:0;pointer-events:none;transition:opacity .3s";
  document.body.appendChild(el);
  return {
    dark: (x: number) => (el.style.opacity = String(x)),
    lift() {
      el.style.opacity = "0";
      setTimeout(() => el.remove(), 350);
    },
  };
}

/** Is there anybody to come? Not to a base, nor to a ship that never left the pad. */
function wanted() {
  const s = snap;
  if (!moneyShotsOn() || s?.mode !== "landed" || s.body !== TELLUS.id || s.pad)
    return false;
  const d = norm(atBody(TELLUS, s.t, s.r));
  return sitesOn(TELLUS.id).every(
    (x) => Math.acos(Math.min(1, dot(d, x.up))) * TELLUS.radius > HOME,
  );
}

/** Plays it, and comes back when it is over or skipped, the page dark: call what it returns to lift that. */
export async function fetched(): Promise<() => void> {
  if (!wanted()) return () => {};
  const s = snap!;
  const place = new Place(s.r, s.t);
  const long = Math.max(2, craft.top[s.stageIdx] - craft.bottom[s.stageIdx]);
  const back = Math.max(18, long * 3);
  const sun = atBody(TELLUS, s.t, sunAt(TELLUS, s.r, s.t).to);
  const clear = lookOut(place, back, norm(sun));
  const light = Math.max(0, Math.min(1, dot(norm(sun), place.up) * 4 + 0.3));

  const m = models();
  const { group: heli, rotor } = m.heli;
  const come: Comes[] = !clear
    ? []
    : place.water
      ? [
          {
            o: m.ship,
            ahead: 330,
            side: 48,
            speed: STEAMS,
            turn: 0.6,
            dusty: false,
          },
        ]
      : [
          {
            o: m.jeep,
            ahead: 125,
            side: 9,
            speed: DRIVES,
            turn: 0,
            dusty: true,
          },
          {
            o: m.truck,
            ahead: 150,
            side: 16,
            speed: DRIVES,
            turn: 0,
            dusty: true,
          },
        ];
  const all = new THREE.Group();
  const dust = new Dust();
  all.add(heli, ...come.map((c) => c.o));
  all.visible = false;
  scene.add(all, dust.mesh);
  // (what it is drawn with is made ready first, or the first shot would stutter)
  all.visible = true;
  await Promise.race([
    renderer.compileAsync(all, camera, scene).catch(() => {}),
    new Promise((r) => setTimeout(r, 1500)),
  ]);

  let voice: Voice | null = null;
  let rotorAt: ReturnType<typeof audio.source> | null = null;
  // Where it is heard from: a metre from the eye towards it (how loud for the distance is the voice's).
  const eye = new THREE.Vector3();
  const heard = new THREE.Vector3();
  let began = performance.now();
  let last = began;
  let second = false;
  const black = curtain();
  const kind = place.water ? "water" : "soil";
  const basis = new THREE.Matrix4();
  const dir = (d: Vec3) => new THREE.Vector3(...atWorld(TELLUS, renderT, d));
  /** Stands or flies there, its nose toward the ship but for turn; dips: its nose down, rad. */
  const stand = (o: THREE.Object3D, p: Vec3, turn: number, dips = 0) => {
    o.position.copy(shown(p));
    basis.makeBasis(
      dir(place.right),
      dir(place.up),
      dir(scale(place.ahead, -1)),
    );
    o.quaternion
      .setFromRotationMatrix(basis)
      .multiply(
        new THREE.Quaternion().setFromEuler(
          new THREE.Euler(dips, turn, 0, "YXZ"),
        ),
      );
  };
  /** Everybody where they are by now. Returns the helicopter's place. */
  const move = () => {
    const now = performance.now();
    const t = Math.min(LASTS, (now - began) / 1000);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const whole = t + (second ? LASTS : 0);
    come.forEach((c, i) => {
      const gone = c.speed * whole;
      const ahead = c.ahead - gone * Math.cos(c.turn);
      const side = c.side - gone * Math.sin(c.turn);
      const h = place.water ? 0 : place.ground(ahead, side).h;
      const p = place.at(ahead, side, h);
      stand(c.o, p, -c.turn);
      if (c.dusty)
        dust.update(
          i ? 0 : dt,
          p,
          place.up,
          0.3,
          WASH / 2,
          kind,
          light,
          G,
          true,
          dustColor(TELLUS, kind),
        );
    });
    // It comes on in the first, and slows over the ship in the second, its nose up.
    const u = t / LASTS;
    const over = long + 9;
    const e = 1 - (1 - u) ** 2;
    const [ahead, side, h, dips] = second
      ? [
          130 + (back * 0.45 - 130) * e,
          -14 + 9 * e,
          over + 24 * (1 - e),
          0.2 - 0.32 * u,
        ]
      : [420 - 150 * u, -70 + 25 * u, over + 34 - 6 * u, 0.2];
    const p = place.at(ahead, side, h);
    stand(heli, p, 0, dips);
    rotor.rotation.y += dt * 24;
    const below = place.ground(ahead, side).h;
    // (thrown up in a ring under the blades' tips, here and there on it from frame to frame)
    const round = Math.random() * 2 * Math.PI;
    const near = Math.max(0, 1 - (h - below) / 24);
    dust.update(
      come.some((c) => c.dusty) && !second ? 0 : dt,
      second && near > 0
        ? place.at(
            ahead + 9 * Math.cos(round),
            side + 9 * Math.sin(round),
            below,
          )
        : null,
      place.up,
      near,
      place.water ? WASH / 12 : WASH,
      kind,
      light,
      G,
      true,
      dustColor(TELLUS, kind),
    );
    dust.place(
      sub(bodyPos(TELLUS, renderT), renderFocus),
      TELLUS,
      spin(TELLUS, renderT),
    );
    const far = Math.hypot(ahead + back, side, h);
    voice?.set(0.6, 0.5 * Math.min(1, 25 / far), 0.1);
    eye.setFromMatrixPosition(camera.matrixWorld);
    heard.copy(heli.position).sub(eye).normalize().add(eye);
    rotorAt?.move(heard);
    black.dark(second && t > LASTS - DARK ? 1 : 0);
    return { ahead, side, h };
  };
  const from = (k: number, near: number) => {
    const [ahead, side] = [-back * near * (1 - 0.08 * k), -back * 0.25 * near];
    const floor = place.water ? 0 : place.ground(ahead, side).h;
    return shown(place.at(ahead, side, Math.max(floor + 1.7, 3 + 0.3 * long)));
  };
  const next = (isSecond: boolean) => () => {
    second = isSecond;
    began = last = performance.now();
  };
  const cues: Record<string, () => void> = {
    far: next(false),
    over: next(true),
  };

  const played = await new Promise<boolean>((done) => {
    const on = playInSpace({
      cue: (name) => cues[name](),
      ends: () => done(true),
      shots: [
        {
          length: LASTS,
          cue: "far",
          frame(k) {
            move();
            return {
              eye: from(k, 1),
              look: shown(place.at(45, 4, 2.6 + long * 0.3)),
              up: dir(place.up),
              fov: 40 - 3 * k,
            };
          },
        },
        {
          length: LASTS,
          cue: "over",
          frame(k) {
            const at = move();
            // Between it and the ship, more of it as it comes over.
            const look = shown(place.at(at.ahead, at.side, at.h + 2)).lerp(
              shown(place.at(0, 0, long * 0.5)),
              0.58,
            );
            return { eye: from(k, 1.1), look, up: dir(place.up), fov: 52 };
          },
        },
      ],
    });
    if (!on) return done(false);
    if (!audio.ctx) return;
    rotorAt = audio.source(heard, "thing", "ship", "ext");
    voice = new Voice(audio.ctx, "rotor", [[rotorAt.input, 1]]);
  });
  (voice as Voice | null)?.end(0.8);
  const gone = rotorAt as ReturnType<typeof audio.source> | null;
  setTimeout(() => gone?.stop(), 1500); // (after it has faded)
  scene.remove(all, dust.mesh);
  all.clear();
  dust.mesh.material.dispose();
  if (played) black.dark(1);
  return () => black.lift();
}
