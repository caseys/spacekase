/**
 * Where somebody outside (EVA) stands: the ground under their feet, what is near, and what the sim is told of it.
 */
import * as THREE from "three/webgpu";
import { attachedAt, orient, type Compiled } from "../vessel/craft";
import {
  type Vec3,
  len,
  dot,
  scale,
  norm,
  qRotate,
  sub,
  add,
} from "../sim/vec";
import { type Snapshot, type EvaSnap } from "../sim/protocol";
import {
  terrains,
  footmarks,
  snap,
  menu,
  live,
  sunDir,
  mapMode,
  radiation,
  craft,
  padAt,
  padGear,
} from "./ctx";
import { theFrame } from "./framePose";
import { Pad, Town, postHit } from "../sim/surroundings";
import { GRASP } from "../render/vrClimb";
import type { Ground } from "../render/vrOutside";
import { send, onFlight } from "./simLink";
import { BODIES, bodyPos, spin, type Body } from "../sim/bodies";
import { story } from "./story";
import { partDef } from "../vessel/catalog";
import { atBody, qFixedTurn } from "../sim/axis";
import { groundUnder, surfaceHeight, MAX_HEIGHT } from "../terrain/height";
import { HALF } from "../sim/evaPose";
import { baseOf } from "../vessel/dock";
import { breathe } from "../audio/suit";
import { clicks } from "../audio/counter";
import { ticking } from "../science/cabin";
import { evaSnap } from "./evaControls";

// Underfoot: prints, dust, the sound of boots; and what is around to bump into.
export const DUST_COLOR = (B: (typeof BODIES)[number]) =>
  B.atmosphere ? 0xa08c68 : 0xa5a099;

/** What is under a pair of boots: loose ground takes prints, decks and rocks don't. */
export function underfoot(e: EvaSnap) {
  const B = BODIES[e.body];
  const a = spin(B, snap!.t);
  const pf = atBody(B, snap!.t, e.r);
  const d = norm(pf);
  const feet = len(pf) - HALF;
  return {
    B,
    a,
    d,
    feet,
    at: scale(d, feet),
    soft:
      !e.hull &&
      e.mode === "ground" &&
      Math.abs(feet - B.radius - surfaceHeight(B.id, d, B.radius)) < 0.12,
  };
}

/** The parts of other ships, and loose ones, standing on the ground near somebody: as posts for Crew.setPosts. */
function standingNear(body: number, at: Vec3, reach: number): number[] {
  const out: number[] = [];
  for (const i of live.idle.values()) {
    const s = i.v.state;
    if (
      !i.craft ||
      s.mode !== "landed" ||
      s.body !== body ||
      len(sub(s.pf!, at)) > reach + 60
    )
      continue;
    const base = baseOf(i.craft, s);
    i.craft.parts.forEach((p, k) => {
      const d = partDef(p.def);
      const r = Math.max(d.rTop, d.rBot);
      if (
        (r < 0.15 && !d.fin) ||
        d.h < 0.2 ||
        out.length >= 600 ||
        !attachedAt(i.craft!, p.seg, s.stageIdx) ||
        s.lost.includes(k)
      ) {
        return;
      }
      // A fin is a fence of posts, out along its span.
      for (
        let out1 = d.fin ? 0.15 : 0;
        out1 <= (d.fin?.span ?? 0);
        out1 += 0.35
      ) {
        const foot = add(
          s.pf!,
          qRotate(
            s.qpf!,
            sub(add(p.pos, orient(p, [out1, 0, 0])), [0, base, 0]),
          ),
        );
        if (len(sub(foot, at)) < reach + d.h)
          out.push(...foot, Math.max(r, 0.12), d.h, d.fin ? 0 : 1);
      }
    });
  }
  return out;
}
let postsT = 0;
/** Those the sim was told of last. */
let posts: number[] = [];
export let postsSent = "";
export const setPostsSent = (v: typeof postsSent) => (postsSent = v);
/** What of it runs once, as the page loads: main.ts calls it. */
export function startEvaPlace() {
  onFlight(() => void setPostsSent(""), "here");
}
export function evaSurroundings(dt: number, s: Snapshot) {
  const me = evaSnap();
  const B = BODIES[(me ?? s).body];
  const up = norm((me ?? s).r);
  footmarks.update(
    dt,
    !!B.atmosphere,
    B.mu / (B.radius * B.radius),
    Math.max(0, Math.min(1, dot(up, [sunDir.x, sunDir.y, sunDir.z]) * 3 + 0.3)),
  );
  clicks(
    dt,
    !menu.open && s.effWarp <= 10,
    // The crew hear what gets to them through the walls; a counter alone, what is outside.
    ticking(radiation.now),
  );
  breathe(
    dt,
    !!me && !mapMode && !menu.open && s.effWarp <= 4,
    !me
      ? 0
      : me.mode === "tumble"
        ? 1
        : me.mode === "ground" || me.mode === "swim" || me.hull
          ? Math.min(1, len(me.gv) / 4)
          : me.mode === "ladder"
            ? 0.35
            : me.mode === "free" && !me.pack
              ? 0.5
              : 0.1,
  );
  for (const o of s.crew.out) {
    // a jetpack close over the ground blows it about
    if (len(o.jet) < 0.2 || o.mode !== "free") continue;
    const Bo = BODIES[o.body];
    const pf = atBody(Bo, s.t, o.r);
    const d = norm(pf);
    const h = len(pf) - HALF - Bo.radius;
    if (h > 9_000) continue;
    const g = surfaceHeight(Bo.id, d, Bo.radius);
    if (h - g < 3 && Math.random() < dt * 40) {
      footmarks.puff(
        Bo.id,
        scale(d, Bo.radius + g),
        d,
        2,
        2.2 * (1 - (h - g) / 4),
        DUST_COLOR(Bo),
      );
    }
  }
  if ((postsT += dt) < 0.4) return;
  postsT = 0;
  const near = s.crew.out.filter(
    (o) => o.body === B.id && len(o.r) < B.radius + MAX_HEIGHT[B.id] + 100,
  );
  const list =
    near.length && terrains.get(B.id)
      ? near.flatMap((o) =>
          terrains.get(B.id)!.postsNear(atBody(B, s.t, o.r), 14),
        )
      : [];
  for (const o of near) {
    const at = atBody(B, s.t, o.r);
    list.push(
      ...standingNear(B.id, at, 14),
      ...(story?.posts(B.id, at, 14) ?? []),
    );
  }
  const sig = `${B.id}|${list.length}|${list[0]}|${list[list.length - 6]}`;
  if (sig !== postsSent) {
    postsSent = sig;
    posts = list;
    send({ type: "posts", body: B.id, list });
  }
}

let stood: { craft: Compiled; pad: Pad } | null = null;
const town = new Town();
/** What a hand in VR can hold on to that is not the ship: towers, buildings, rocks, other ships, the ground. */
export function groundByHand(): Ground {
  const { evaB: B, t, focus, rel } = theFrame;
  if (stood?.craft !== craft) stood = { craft, pad: new Pad(craft) };
  const { pad } = stood;
  const reach = (pf: Vec3) => {
    const site = Pad.near(B.id, pf);
    const up = norm(pf);
    const post = (k: number) => {
      const [x, y, z, r, h] = posts.slice(k, k + 5);
      const q = { p: [x, y, z] as Vec3, r, h, stand: false };
      return !!postHit(q, pf, up, GRASP, -Infinity);
    };
    return (
      !!(site && pad.hit(site, pf, GRASP, padGear.inPlace ? padAt : null)) ||
      (B.id === 0 && !!town.hit(pf, GRASP)) ||
      Math.abs(len(pf) - B.radius - groundUnder(B.id, pf)) < GRASP ||
      posts.some((_, k) => k % 6 === 0 && post(k))
    );
  };
  return {
    frame: planetFrame(B, t, rel),
    drawn: [padGear.group],
    solid: (p) =>
      reach(atBody(B, t, sub(add([p.x, p.y, p.z], focus), bodyPos(B, t)))),
  };
}
/** The axes that turn with a planet, from its middle, in the scene. */
export const planetFrame = (B: Body, t: number, rel: (world: Vec3) => Vec3) =>
  new THREE.Matrix4().compose(
    new THREE.Vector3(...rel(bodyPos(B, t))),
    new THREE.Quaternion(...qFixedTurn(B, spin(B, t))),
    new THREE.Vector3(1, 1, 1),
  );
