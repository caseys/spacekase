/**
 * A sequence of shots out in space, framed on the ship and the bodies round it, perhaps closed by a title card. Played
 * by the money shots' director as sequence.ts's are: panels away, its icon held skips it (skip.ts), by the clock.
 */
import * as THREE from "three/webgpu";
import {
  appMode,
  mapMode,
  renderFocus,
  renderT,
  rocket,
  snap,
  vr,
} from "../ctx";
import { camGlide } from "../viewState";
import { BODIES, bodyPos } from "../../sim/bodies";
import { smooth } from "../../render/scene/timeline";
import type { Director, Shot, View } from "./director";

export interface SpaceFrame {
  eye: THREE.Vector3;
  look: THREE.Vector3;
  up?: THREE.Vector3;
  /** Degrees. */
  fov?: number;
}
export interface SpaceShot {
  /** s. */
  length: number;
  /** Where it is at k (0 as it begins, 1 as it ends, eased), in the scene as it is this frame. */
  frame(k: number): SpaceFrame;
  /** Told as it begins. */
  cue?: string;
}
export interface SpaceSequence {
  shots: SpaceShot[];
  /** Over the last shot as it ends, dimmed: a small line of text, and a large one under it. s it shows. */
  card?: {
    title: string;
    sub?: string;
    length: number;
    /** A small light under them that blinks every so many ms; told at each. */
    blink?: { every: number; on?(): void };
  };
  cue?(name: string): void;
  ends?(skipped: boolean): void;
}

/** Where the ship is in the scene now; as a stage goes, that slides to the bottom of what is left. */
export const shipInScene = () =>
  rocket.group.position.clone().add(new THREE.Vector3(...camGlide.root));
/** Where a body's middle is in the scene now. */
export function bodyInScene(id: number) {
  const p = bodyPos(BODIES[id], renderT);
  return new THREE.Vector3(
    p[0] - renderFocus[0],
    p[1] - renderFocus[1],
    p[2] - renderFocus[2],
  );
}

let director: Director | null = null;
export const spaceDirector = (d: Director) => (director = d);

/** Plays it now. False: it can't be (no flight, the map open, not in the game). */
export function playInSpace(seq: SpaceSequence): boolean {
  if (!director || !seq.shots.length || !snap) return false;
  if (appMode !== "flight" || mapMode || snap.mode === "destroyed")
    return false;
  director.play(spaceShot(seq));
  return true;
}

/** s the card takes to come up and to go. */
const FADE = 0.7;

function makeCard({ title, sub, blink }: NonNullable<SpaceSequence["card"]>) {
  const el = document.createElement("div");
  el.dataset.shot = "";
  el.style.cssText =
    "position:fixed;inset:0;z-index:200;display:grid;place-content:center;justify-items:center;text-align:center;gap:14px;" +
    "background:rgba(0,0,0,.67);color:#e9eef5;opacity:0;pointer-events:none;transition:opacity " +
    `${FADE}s ease;font:300 clamp(30px,5vw,52px) system-ui,sans-serif;letter-spacing:.05em`;
  const t = document.createElement("div");
  t.textContent = title;
  el.appendChild(t);
  if (sub) {
    t.style.cssText =
      "font-size:17px;opacity:.65;letter-spacing:.32em;margin-right:-.32em;text-transform:uppercase";
    const s = document.createElement("div");
    s.textContent = sub;
    el.appendChild(s);
  }
  if (blink) {
    const light = document.createElement("div");
    light.style.cssText =
      "width:7px;height:7px;border-radius:50%;margin-top:12px;background:#ffb347;box-shadow:0 0 14px 4px #ffb34788;opacity:.12";
    el.appendChild(light);
    const beat = () => {
      if (!el.isConnected || el.style.opacity === "0") return;
      blink.on?.();
      light.animate([{ opacity: 1 }, { opacity: 1, offset: 0.2 }, {}], 700);
      setTimeout(beat, blink.every);
    };
    setTimeout(beat, FADE * 1000);
  }
  document.body.appendChild(el);
  return el;
}

function spaceShot(seq: SpaceSequence): Shot {
  const { shots, card } = seq;
  let i = 0;
  let into = 0;
  let last: number | null = null;
  let cued = -1;
  let el: HTMLElement | null = null;
  let carded = 0;
  return {
    kind: "sequence",
    length: Infinity,
    cutBack: true,
    apart: true,
    part: () => i,
    view(): View | null {
      const clock = performance.now() / 1000;
      const dt = last === null ? 0 : Math.min(0.5, Math.max(0, clock - last));
      last = clock;
      const x = shots[i];
      if (cued < i) {
        cued = i;
        if (x.cue) seq.cue?.(x.cue);
      }
      into += dt;
      if (into >= x.length && i + 1 < shots.length) {
        i++;
        into = 0;
        return this.view(0, new THREE.Vector3());
      }
      // The last one held under the card while it shows.
      if (into >= x.length) {
        if (!card) return null;
        if (!el) {
          el = makeCard(card);
          // (the page isn't seen in a headset: its words are told there)
          vr?.tell(
            card.sub ? `${card.title}: ${card.sub}` : card.title,
            (card.length + FADE) * 1000,
          );
          requestAnimationFrame(() => el && (el.style.opacity = "1"));
        }
        carded += dt;
        if (carded >= card.length + FADE) return null;
      }
      const f = x.frame(smooth(Math.min(1, into / x.length)));
      const up = f.up ?? new THREE.Vector3(0, 1, 0);
      return { eye: f.eye, look: f.look, up, fov: f.fov ?? 45 };
    },
    end: (skipped) => {
      // Faded back from the card to the game as it was.
      const c = el;
      if (c) {
        c.style.opacity = "0";
        setTimeout(() => c.remove(), skipped ? 50 : FADE * 1000 + 100);
      }
      el = null;
      seq.ends?.(skipped);
    },
  };
}
