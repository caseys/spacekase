import type { Waves } from "../sim/float";
import { LOOP } from "../render/oceanSpectrum";
import { BODIES } from "../sim/bodies";
import { shoreOf } from "../sim/atSea";
import { atBody, atWorld } from "../sim/axis";
import { swayAt, wavesAt } from "../sim/float";
import type { Pose } from "../sim/idle";
import type { Vec3 } from "../sim/vec";
import {
  add,
  cross,
  len,
  norm,
  qAxisAngle,
  qmul,
  scale,
  sub,
} from "../sim/vec";
import { live, snap } from "./ctx";
import { send } from "./simLink";

/** s the sea and the game may drift apart before the sim is told again. */
const OFF = 0.08;
let told: Waves | null = null;
let toldFor = "";
let asked = 0;
/** What is drawn now. */
let drawn: Waves | null = null;

/**
 * Tells the sim which waves are drawn, so that a ship on the water rides those. The sea runs by the clock of the page and the
 * game by its own: only when the two have drifted apart, another sea is drawn or none, is there anything to tell.
 */
export function tellSea(sea: { waves(t: number): Waves | null }, t: number) {
  live.onWaves = onWaves;
  const w = sea.waves(t);
  drawn = snap && !(snap.effWarp > 1) ? w : null;
  const now = performance.now();
  if (now - asked < 250) return;
  asked = now;
  // (While time goes fast or stands still the two drift apart all the time, and the sim leaves the waves out.)
  if (snap?.mode !== "landed" || snap.effWarp !== 1) return;
  if (!w && !told) return;
  // (A new flight has not been told yet.)
  const flight = `${snap.gen}/${live.active?.id}`;
  const off = Math.abs((w?.at ?? 0) - (told?.at ?? 0)) % LOOP;
  if (
    w &&
    flight === toldFor &&
    w.O === told?.O &&
    w.list === told.list &&
    Math.abs(w.rough - told.rough) < 0.03 &&
    Math.min(off, LOOP - off) < OFF
  )
    return;
  told = w;
  toldFor = flight;
  send({ type: "sea", waves: w });
}

/** m from where the drawn sea has its middle that ships nobody flies ride it, and about how long they are taken to be. */
const FAR = 2500;
const SIZE = 5;
/** A ship nobody flies that lies in the water, on the waves that are drawn: it rides them without any weight of its own. */
export function onWaves(p: Pose, t: number): Pose {
  const w = drawn;
  if (w?.body !== p.body) return p;
  const B = BODIES[p.body];
  const pf = atBody(B, t, p.r);
  if (len(sub(pf, scale(w.O, B.radius))) > FAR) return p;
  const { h, slope } = wavesAt(w, pf, B.radius, shoreOf(B, pf).calm, t, SIZE);
  const up = norm(pf);
  const lean = atWorld(B, t, cross(slope, up));
  const by = len(lean);
  return {
    ...p,
    r: add(p.r, atWorld(B, t, scale(up, h))),
    q:
      by > 1e-5
        ? qmul(qAxisAngle(scale(lean, 1 / by), Math.atan(by)), p.q)
        : p.q,
  };
}

/** The drawn sea's own sway at a place in a planet's turning frame (float.ts), for foam and spray to go along with it. */
export function sway(body: number, at: Vec3, t: number): Vec3 {
  if (drawn?.body !== body) return [0, 0, 0];
  const B = BODIES[body];
  return scale(swayAt(drawn, at, B.radius, t, SIZE), shoreOf(B, at).calm);
}
