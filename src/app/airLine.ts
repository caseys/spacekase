/** The map's path where it goes through air: red, and on to the orbit the ship comes out with, or to where it ends (sim/airPass.ts). */
import * as THREE from "three/webgpu";
import {
  control,
  craft,
  flown,
  idleRun,
  LINE_PTS,
  lines,
  patches,
  planned,
  queue,
  simGen,
  snap,
} from "./ctx";
import { onWings } from "./controls";
import { queueView } from "./nodePanel";
import { lineNow, picked, refreshLines } from "./targeting";
import { saveOf } from "./worldNow";
import type { Ribbon } from "../render/ribbon";
import {
  meetsAir,
  type Pass,
  type PassOrder,
  type Sample,
} from "../sim/airPass";
import type { IdleDone } from "../sim/idleWorker";
import { turnedAbout } from "../sim/axis";
import { BODIES, type Body } from "../sim/bodies";
import type { Patch } from "../sim/predict";
import type { FlightSave, Snapshot } from "../sim/protocol";
import { len, norm, qRotate, sub, type Vec3 } from "../sim/vec";
import { lostIn } from "../sim/switches";

/** A stretch of a path. lands: past its end it comes down through the air, then. */
export type Stretch = Patch & { lands?: number };
export interface Got extends Pass {
  /** Which stretch of the path it is on, and that one as far as the air (null: the ship is in it already). */
  i: number;
  cut: Stretch | null;
  /** When the stretch it is on begins. */
  t0: number;
  key: string;
}
const got: Record<"now" | "plan", Got | null> = { now: null, plan: null };
const askedAt = { now: 0, plan: 0 };
/** ms the last look took, all of it. */
const took = { now: 0, plan: 0 };
const busy = { now: false, plan: false };
/** What is wanted now: a look that takes long is given up for a newer one. */
const wanted = { now: "", plan: "" };
const MOST = 6 * 3600; // s of flight: after that it is left open

/** What the air makes of this path, if it is one of the two that are looked at. */
export const passOf = (ps: Patch[]): Got | null =>
  ps === patches ? got.now : ps === planned ? got.plan : null;

let faces = "";
/** How the ship is held, as far as it matters: what its steering holds, or the way it faces, to 10 degrees or so. While it turns, that is the way it last faced. */
function held(s: Snapshot): string {
  const by = /^(pro|retro)grade$|normal$|^radial/.test(control.sas);
  if (by && !s.noHolds?.includes(control.sas)) return control.sas;
  if (len(s.w ?? [0, 0, 0]) < STILL || !faces) {
    const nose = qRotate(s.q, [0, 1, 0]);
    faces = nose.map((x) => Math.round(x * 6)).join();
  }
  return `${control.sas} ${faces}`;
}
const STILL = 0.01; // rad/s

/** Has a copy of the ship flown through what air its path meets, one at a time, whenever that has changed. */
export function seeAir() {
  const s = snap;
  const now = performance.now();
  const flies = s && !s.ground && s.mode !== "destroyed" && !onWings(s);
  let redraw = false;
  for (const which of ["now", "plan"] as const) {
    const ps = which === "now" ? patches : planned;
    const m = flies ? meetsAir(ps, s.t) : null;
    // (under power in the air it goes where it is steered)
    if (!m || (m.now && s!.thrust > 0)) {
      redraw ||= !!got[which];
      got[which] = null;
      wanted[which] = "";
      continue;
    }
    const { el } = ps[m.i];
    const k = queue.indexOf(picked()!);
    const dv =
      which === "now"
        ? 0
        : queueView()
            .list.slice(0, k + 1)
            .reduce((a, x) => a + x.dv, 0);
    const path = m.now
      ? "in it"
      : [el.a, el.e, ...el.P, ...el.Q].map((x) => x.toPrecision(5)).join();
    const key = `${simGen} ${m.at.body} ${path} ${dv.toFixed(0)} ${s!.stageIdx} ${craft.parts.length} ${lostIn(s!.switches).size} ${held(s!)}`;
    wanted[which] = key;
    const is = got[which];
    if (is?.key === key && !is.rest && !m.now) continue;
    // (in the air it is asked for again and again: at most an eighth of the time)
    const wait = m.now ? Math.max(3_000, 8 * took[which]) : 250;
    if (busy[which] || now - askedAt[which] < wait) continue;
    busy[which] = true;
    askedAt[which] = now;
    void fly(which, ps[m.i], m, dv, key)
      .catch(() => (askedAt[which] = now + 5_000)) // (its worker is gone: not at once again)
      .finally(() => {
        took[which] = performance.now() - now;
        busy[which] = false;
        seeAir(); // (what has changed meanwhile)
      });
  }
  if (redraw) refreshLines(true);
}
async function fly(
  which: "now" | "plan",
  p: Patch,
  m: NonNullable<ReturnType<typeof meetsAir>>,
  dv: number,
  key: string,
) {
  const gen = simGen;
  const D = which === "plan" ? picked()?.D : undefined;
  const burnt = D && len(D) > 0.01 ? norm(D) : null;
  const now = await saveOf();
  if (!now) return;
  let save: FlightSave = now;
  let c = craft;
  let order: PassOrder = { at: m.at, now: m.now, dv, burnt, craft: flown };
  let sofar: Pass | null = null;
  // One look has only so much time: a long way is flown in several, and drawn as far as it is known.
  for (;;) {
    const done: IdleDone = await idleRun({ craft: c, save, pass: order });
    const { pass } = done;
    if (!pass || gen !== simGen || !snap || snap.ground || !wanted[which])
      return;
    const all: Pass = sofar
      ? {
          ...pass,
          pts: [...sofar.pts, ...pass.pts.slice(1)],
          torn: sofar.torn ?? pass.torn,
        }
      : pass;
    const rest: Pass["rest"] = pass.rest;
    const [first] = all.pts;
    const last = all.pts[all.pts.length - 1];
    if (rest && last.t - first.t > MOST) all.rest = null;
    // (in the air the whole answer from a moment ago says more than the beginning of a new one)
    if (!(all.rest && m.now && got[which] && !got[which].rest)) {
      got[which] = {
        ...all,
        key,
        i: m.i,
        t0: p.t0,
        cut: m.now
          ? null
          : {
              ...p,
              t1: m.at.t,
              end: "soi",
              ...(all.down !== null && { lands: all.down }),
            },
      };
      refreshLines(true);
    }
    if (!all.rest || !rest || wanted[which] !== key) return;
    sofar = all;
    ({ save, c } = rest);
    order = {
      at: { ...m.at, ...last },
      now: true,
      dv: 0,
      burnt: null,
      craft: rest.craft,
      on: rest.id,
    };
  }
}
/** Said where a path through air ends without an end: it is still being worked out, or it goes on for too long. */
export const openEnd = (g: Got): string | null =>
  g.lost || g.down !== null || g.after.length
    ? null
    : g.rest
      ? "Working it out"
      : "Not known from here";

/** A path as it is drawn: in stretches, one of them maybe through air. c: which one it is, the air not counted, for its colour. */
export function stretches(
  ps: Patch[],
): { p: Stretch | null; air: Got | null; c: number }[] {
  const g = passOf(ps);
  const plain = (x: Stretch[], from: number) =>
    x.map((p, k) => ({ p, air: null, c: from + k }));
  if (!g) return plain(ps, 0);
  if (ps.at(g.i)?.body !== g.body) return plain(ps, 0);
  return [
    ...plain(ps.slice(0, g.i), 0),
    ...(g.cut ? plain([g.cut], g.i) : []),
    { p: null, air: g, c: g.i },
    ...plain(g.after, g.i + 1),
  ];
}

const LIGHT = new THREE.Color(0xff5a48);
const DEEP = new THREE.Color(0xff0a0a);
const mixed = new THREE.Color();
/** The colour of a path at a height: red from the top of the air on, deep red from half way down. */
export function tint(B: Body, alt: number, base: THREE.Color): THREE.Color {
  const top = B.atmosphere?.top ?? 0;
  if (alt >= top) return mixed.copy(base);
  return mixed.copy(LIGHT).lerp(DEEP, Math.min(1, (1 - alt / top) * 2));
}

/** A place on the way through the air as it is drawn now. One that comes down is drawn over the turning ground, as fillLine does. */
export function spotIn(g: Got, s: Pick<Sample, "t" | "r">): Vec3 {
  if (g.down === null) return s.r;
  const B = BODIES[g.body];
  const near = g === got.now && g.i === 0;
  const by = near
    ? s.t - lineNow
    : ((s.t - g.t0) * (g.down - lineNow)) / Math.max(1, g.down - g.t0);
  return turnedAbout(B, s.r, (-2 * Math.PI * by) / B.rotationPeriod);
}

export function fillAir(line: Ribbon, g: Got) {
  const B = BODIES[g.body];
  const { pts } = g;
  const end = pts[pts.length - 1].t;
  const from = g.cut ? pts[0].t : Math.min(end, Math.max(pts[0].t, lineNow));
  const origin: Vec3 = g.body === snap?.body ? [...snap.r] : [0, 0, 0];
  let k = 0;
  for (let i = 0; i <= LINE_PTS; i++) {
    const t = from + ((end - from) * i) / LINE_PTS;
    while (k < pts.length - 2 && pts[k + 1].t < t) k++;
    const a = pts[k];
    const b = pts[Math.min(k + 1, pts.length - 1)];
    const u = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
    // (as a curve through both, or its corners show)
    const h = b.t - a.t;
    const r = [0, 1, 2].map((c) => {
      const w = u * u * (3 - 2 * u);
      return (
        a.r[c] * (1 - w) +
        b.r[c] * w +
        h * u * (1 - u) * (a.v[c] * (1 - u) - b.v[c] * u)
      );
    }) as Vec3;
    const at = sub(spotIn(g, { t, r }), origin);
    line.pts.set(at, i * 3);
    tint(B, len(r) - B.radius, LIGHT).toArray(line.cols, i * 3);
  }
  line.userData.origin = origin;
  line.userData.body = g.body;
  line.userData.air = g;
  line.material.color.setHex(0xffffff);
  line.commitColors();
  line.commitPoints();
  line.visible = true;
}
/** Each frame: what starts at the ship, or turns with the ground, moves. */
export function keepAir() {
  for (const l of lines) {
    const g = l.userData.air as Got | undefined;
    if (l.visible && g && g === got.now && (!g.cut || g.down !== null))
      fillAir(l, g);
  }
}
