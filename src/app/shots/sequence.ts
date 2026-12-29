/**
 * A sequence of shots framed on the ground of a site, one after another: an opening, a scene of the story. It is played
 * by the money shots' director (director.ts), so it has their ways: the panels slide away, its icon held (skip.ts) skips
 * the whole of it, and in a headset nobody is moved: dark, they stand still at each shot's place and watch, dark again.
 * It can start while the world is still loading: a shot that isn't ready holds the one before until it is.
 */
import * as THREE from "three/webgpu";
import { loadScreen, renderFocus, renderT } from "../ctx";
import { BODIES, bodyPos } from "../../sim/bodies";
import { atWorld } from "../../sim/axis";
import {
  fromPad,
  levelAt,
  placed,
  toPad,
  type Placed,
  type Site,
} from "../../terrain/sites";
import { atRadio, shackOf } from "../../terrain/shack";
import { isRunway, type Built } from "../../terrain/base";
import type { RunwayKind } from "../../terrain/ground";
import type { Vec3 } from "../../sim/vec";
import { smooth } from "../../render/scene/timeline";
import { hush } from "../../ui/messages";
import type { Director, Shot, View } from "./director";

/** m north and east of the site's pad, and up over its level ground. */
export type Spot = [n: number, e: number, h: number];
export interface Framing {
  eye: Spot;
  look: Spot;
  /** Degrees. */
  fov?: number;
}
export interface SeqShot {
  /** s. */
  length: number;
  /** Where it is as it begins, and (if given) where it has got to as it ends, eased between. */
  from: Framing;
  to?: Framing;
  /** Into it from the last one gliding, over this many s of its own; else a cut. */
  glide?: number;
  /** Not yet (its buildings aren't there): the one before holds till it is. */
  ready?: () => boolean;
  /** Told as it begins. */
  cue?: string;
  /** From this shot on, once glided into, under the world's own sky again (Sequence.moment): for one indoors, where the change isn't seen. */
  now?: boolean;
}
export interface Sequence {
  site: Site;
  shots: SeqShot[];
  /** Under the sky there is at this time of the world's clock, and not now's (director.ts Shot). */
  moment?: number;
  /** A second or two on the way to something: straight there, and with no icon to hold (whoever plays it ends it at a press). */
  quick?: boolean;
  /** A shot's cue has come. */
  cue?(name: string): void;
  /** It is over: played to the end, or skipped. */
  ends?(skipped: boolean): void;
}

/** rad/s a held shot turns round what it looks at. */
const DRIFT = 0.04;

let director: Director | null = null;
export const sequenceDirector = (d: Director) => (director = d);

/** Plays it now, whatever the player is doing and whether money shots are on. False: no game to play it in yet. */
export function playSequence(seq: Sequence): boolean {
  if (!director || !seq.shots.length) return false;
  director.play(sequenceShot(seq));
  hush(true);
  return true;
}

/** Whatever plays, a moment of the flight too, is over at once. */
export const cutShot = () => director?.cut();

/** Named places of a site to frame shots on, where it has them: its radio shack, and where one stands at its radio. */
export function spotsOf(site: Site) {
  const s = placed(site);
  const R = BODIES[s.body].radius;
  const L = levelAt(s, R);
  const b = (site.built ?? []).find((x): x is Built & { kind: RunwayKind } =>
    isRunway(x),
  );
  if (!b) return {};
  const m = shackOf(s, b);
  const a = (b.turn * Math.PI) / 2;
  const [c, n] = [Math.cos(a), Math.sin(a)];
  const radio = atRadio(s, b, 1.15);
  const spot = (p: Vec3): Spot => {
    const [up, N, z] = toPad(s, p);
    return [N, -z, up - L];
  };
  /** In the shack: x, z of its own axes (terrain/shack.ts), y over its floor. */
  const inside = (x: number, y: number, z: number): Spot => [
    b.n + (m.x + x) * c + (m.z + z) * n,
    b.e - (m.x + x) * n + (m.z + z) * c,
    m.y + y,
  ];
  return {
    inside,
    shack: inside(0, 0, 0),
    radio: {
      at: spot(radio.at),
      // (on the radio on its desk, below the eyes)
      look: spot(
        radio.at.map((v, i) => v + radio.face[i] - 0.55 * s.up[i]) as Vec3,
      ),
    },
  };
}

/** Where a spot of the site is in the scene now. */
function inScene(s: Placed, L: number, [n, e, h]: Spot) {
  const B = BODIES[s.body];
  const fixed = fromPad(s, [L + h, n, -e]);
  const w = atWorld(B, renderT, fixed);
  const at = bodyPos(B, renderT);
  return new THREE.Vector3(
    at[0] + w[0] - renderFocus[0],
    at[1] + w[1] - renderFocus[1],
    at[2] + w[2] - renderFocus[2],
  );
}

export const placeOf = (site: Site, spot: Spot) => {
  const s = placed(site);
  return inScene(s, levelAt(s, BODIES[s.body].radius), spot);
};

function sequenceShot(seq: Sequence): Shot {
  const s = placed(seq.site);
  const L = levelAt(s, BODIES[s.body].radius);
  const { shots } = seq;
  /** Which shot, how far into it (past its length while the next isn't ready), and when it was last seen (real time, s). */
  let i = 0;
  let into = 0;
  let last: number | null = null;
  let cued = -1;
  let was: { eye: THREE.Vector3; look: THREE.Vector3; fov: number } | null =
    null;
  const frame = (x: SeqShot, k: number) => {
    const f = x.from;
    const t = x.to ?? f;
    const e = smooth(k);
    const mix = (a: Spot, b: Spot) =>
      inScene(s, L, a).lerp(inScene(s, L, b), e);
    return {
      eye: mix(f.eye, t.eye),
      look: mix(f.look, t.look),
      fov: THREE.MathUtils.lerp(f.fov ?? 50, t.fov ?? f.fov ?? 50, e),
    };
  };
  /** Where a shot is, `over` s past its end while the next one isn't ready: not frozen (that looks like the game has
   * hung) but turning slowly on round what it looks at, setting off gently. */
  const held = (x: SeqShot, over: number) => {
    const at = frame(x, Math.min(1, into / x.length));
    if (over <= 0) return at;
    const up = at.look
      .clone()
      .sub(inScene(s, L, [0, 0, -L]))
      .normalize();
    const turn = (DRIFT * over * over) / (over + 1);
    at.eye.sub(at.look).applyAxisAngle(up, turn).add(at.look);
    return at;
  };
  return {
    kind: "sequence",
    // (it ends itself: a shot that isn't ready holds the one before)
    length: Infinity,
    cutBack: true,
    cutIn: seq.quick,
    apart: !seq.quick,
    get moment() {
      const back = shots.findIndex((x) => x.now);
      const there = i > back || into >= (shots[i].glide ?? 0);
      return back >= 0 && i >= back && there ? undefined : seq.moment;
    },
    part: () => i,
    view(): View | null {
      // By the clock, not by frames: on a slow computer it takes as long as on a fast one. (A long stall, such as a
      // hidden tab, is not made up for.)
      const clock = performance.now() / 1000;
      // Nor does it run on behind the loading screen, where nobody sees it.
      const unseen = last === null || loadScreen.style.opacity === "1";
      const dt = unseen ? 0 : Math.min(0.5, Math.max(0, clock - last!));
      last = clock;
      const x = shots[i];
      if (cued < i) {
        cued = i;
        if (x.cue) seq.cue?.(x.cue);
      }
      // On to the next once this one is done, if that one is ready; else this one holds where it ended.
      into += dt;
      const next = shots[i + 1];
      if (into >= x.length && !next) return null;
      if (into >= x.length && next && (next.ready?.() ?? true)) {
        was = held(x, into - x.length);
        i++;
        into = 0;
        return this.view(0, new THREE.Vector3());
      }
      const now = held(x, Math.max(0, into - x.length));
      if (was && x.glide && into < x.glide) {
        const k = smooth(into / x.glide);
        now.eye.lerp(was.eye, 1 - k);
        now.look.lerp(was.look, 1 - k);
        now.fov = THREE.MathUtils.lerp(was.fov, now.fov, k);
      }
      const up = now.eye
        .clone()
        .sub(inScene(s, L, [0, 0, -L]))
        .normalize();
      return { eye: now.eye, look: now.look, up, fov: now.fov };
    },
    end: (skipped) => {
      hush(false);
      seq.ends?.(skipped);
    },
  };
}
