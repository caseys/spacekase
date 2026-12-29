/**
 * Picks the music state from sim events + the per-frame snapshot, and drives score.ts.
 * Orbit is derived (bound, periapsis above the atmosphere); everything else is an event or a snapshot mode.
 * Start-up: nothing loads until the splash Start click unlocks audio.
 */
import { audio } from "../audio/engine";
import { onSimEvent } from "../sim/events";
import type { Snapshot } from "../sim/protocol";
import { BODIES, surfaceVelocity, type Body } from "../sim/bodies";
import { dot, len, qRotate, scale, sub, type Vec3 } from "../sim/vec";
import { elements } from "../sim/kepler";
import { sinLat } from "../sim/axis";
import { G0 } from "../config";
import { onSwitches } from "../plugins/choices";
import { uiHooks } from "../plugins/ui";
import { readLast } from "../gate/page";
import { season } from "../sim/season";
import { score, type MusicState } from "./score";

const COUNTDOWN_S = 7.5; // pad.seq at ignition
const ORBIT_FEATURE_S = 50; // wall seconds of "orbit achieved" before it relaxes into coasting ambient
const REENTRY_ON = 3e4;
const REENTRY_OFF = 1e4; // W/m² (hysteresis)

let cur: MusicState | null = null;
let curTension = -1;
let flown = false;
let lastT = 0;
let reentry = false;
let orbitSince = 0;
let inOrbit = false;
let enabled = false;
let titleUntil = 0;
const idle = (): MusicState =>
  performance.now() < titleUntil ? "title" : "hangar"; // splash theme for ~12 s after Start, then the hangar pad

// Breaks: the calm states play for a while, then rest. Launch, re-entry, landing and the rest always have music.
const RESTS = new Set<MusicState>([
  "hangar",
  "pad",
  "orbit",
  "coast",
  "sky",
  "landed",
]);
const REST = { after: 120, min: 60, max: 180 }; // s
let played = 0;
let restLeft = 0;
function rest(on: boolean) {
  score.setResting(on);
  audio.musicResting = on && !audio.singing;
}
function wake() {
  played = restLeft = 0;
  rest(false);
}
/** Half level while the window is away or the Escape menu is up. */
function level() {
  score.setBackground(
    document.hidden || !document.hasFocus() || audio.isPaused,
  );
}

// Moments of a flight that get a cue of their own.
const MECO_GAP = 1.2;
const MECO_HOLD = 9; // s without thrust before it counts (staging is shorter); s the held chord lasts
const Q_FULL = 25_000;
const Q_MIN = 8_000; // Pa: the swell's ceiling; a peak worth marking
const M = {
  burn: 0,
  off: 0,
  t: NaN,
  mecoUntil: 0,
  q: 0,
  passed: false,
  space: null as boolean | null,
  chute: false,
};
function newFlight() {
  Object.assign(M, {
    burn: 0,
    off: 0,
    t: NaN,
    mecoUntil: 0,
    q: 0,
    passed: false,
    space: null,
    chute: false,
  });
  score.swell(0);
}
function cue(s: "maxq" | "space" | "chute") {
  wake();
  score.play(s);
}
function moments(s: Snapshot, B: Body, inSpace: boolean, climbing: boolean) {
  const dt = s.t > M.t && s.t - M.t < 1 ? s.t - M.t : 0;
  M.t = s.t;
  if (s.thrust > 0) {
    M.burn += dt;
    M.off = 0;
    M.mecoUntil = 0;
  } else if (M.burn > 0) {
    M.off += dt;
    if (M.off >= MECO_GAP) {
      if (M.burn > 5 && climbing && !s.plane)
        M.mecoUntil = performance.now() + MECO_HOLD * 1000;
      M.burn = 0;
    }
  }
  const open = s.chutes.some((c) => c > 0);
  if (open && !M.chute) cue("chute");
  M.chute = open;
  if (B.atmosphere) {
    if (M.space === false && inSpace && climbing) cue("space");
    M.space = inSpace;
  }
  const vs = sub(s.v, surfaceVelocity(B, s.r));
  const q =
    !s.plane && climbing && !inSpace ? 0.5 * s.density * dot(vs, vs) : 0;
  M.q = Math.max(M.q, q);
  if (!M.passed && M.q > Q_MIN && q > 0 && q < 0.92 * M.q) {
    M.passed = true;
    cue("maxq");
  }
  score.swell(Math.min(1, q / Q_FULL));
}
function restTick() {
  level();
  if (cur === "title" && document.body.classList.contains("editing"))
    go(idle()); // no frames in the editor: end the splash theme here
  if (!cur || !RESTS.has(cur) || document.hidden) return;
  if (audio.singing) {
    audio.musicResting = false;
    return;
  }
  if (restLeft > 0) {
    if (--restLeft === 0) wake();
    else audio.musicResting = true;
  } else if (++played >= REST.after) {
    restLeft = Math.round(REST.min + Math.random() * (REST.max - REST.min));
    rest(true);
  }
}

// How hard the flight is pulling, for the ascent and landing drama.
const G = { t: NaN, v: [0, 0, 0] as Vec3, g: 1 };
/** Felt acceleration (g): Δv/Δt minus gravity, smoothed. */
function feltG(s: Snapshot, B: Body): number {
  if (s.mode !== "flight") {
    G.t = NaN;
    return (G.g = 1);
  }
  if (s.t !== G.t) {
    const dt = s.t - G.t;
    if (dt > 1e-4 && dt < 1) {
      const rm = len(s.r);
      const a = sub(
        scale(sub(s.v, G.v), 1 / dt),
        scale(s.r, -B.mu / (rm * rm * rm)),
      );
      G.g += (len(a) / G0 - G.g) * Math.min(1, dt * 2);
    }
    G.t = s.t;
    G.v = [...s.v] as Vec3;
  }
  return G.g;
}
const drama = (g: number) =>
  Math.round(Math.max(0, Math.min(1, (g - 1) / 2.5)) * 10) / 10;
let landingUntil = 0;
let gen: number | null = null;
let aloft = false; // aloft: this ship has left the ground while we watched
function inStableOrbit(s: Snapshot, B: Body) {
  const el = elements(s.r, s.v, B.mu);
  return (
    len(s.r) > B.radius + (B.atmosphere?.top ?? 0) &&
    el.e < 1 &&
    el.periapsis > B.radius + (B.atmosphere?.top ?? 0) &&
    s.thrust === 0
  );
}

function go(s: MusicState, tension = 0) {
  const q = Math.round(tension * 20) / 20;
  if (s === cur && q === curTension) return;
  if (!RESTS.has(s) || (s !== cur && (s === "orbit" || s === "landed"))) wake();
  if (s !== cur) {
    if (s === "orbit") score.play("orbit");
    if (s === "landed" && aloft) score.play("landed"); // not for a ship that was found down
    if (s === "meco") score.play("meco");
  }
  const was = cur;
  cur = s;
  curTension = q;
  score.set(s, q);
  if (was !== s) {
    uiHooks.emit("mood", { state: s });
    score.setSongs(readLast("music")?.songs ?? null);
  }
}

export function initMusic() {
  onSwitches(() => {
    if (cur) {
      uiHooks.emit("mood", { state: cur });
      score.setSongs(readLast("music")?.songs ?? null);
    }
  }); // a mod's tunes were switched on or off
  addEventListener("blur", level);
  addEventListener("focus", level);
  document.addEventListener("visibilitychange", level);
  level();
  // Hangar <-> flight: the frame loop has no snapshot in the editor, so watch the body class.
  new MutationObserver(() => {
    if (enabled && document.body.classList.contains("editing")) {
      score.setPlace(null);
      score.swell(0);
      go(idle());
    }
  }).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  audio.onSong = (on) => score.hush(on);
  audio.onLevels = () => score.heed();
  audio.onUnlock(() => {
    setInterval(restTick, 1000);
    enabled = true;
    titleUntil = performance.now() + 12000;
    void score.build().then(() => {
      if (!cur) go(idle());
    });
  });
  onSimEvent((e) => {
    if (!enabled) return;
    switch (e.type) {
      case "stage":
        if (e.detaches) score.dip();
        break;
      case "broken":
      case "tornOff":
      case "chuteTorn":
        score.dip();
        break;
      case "liftoff":
        flown = true;
        score.play("liftoff");
        break;
      case "overheat":
        reentry = true;
        break;
      case "touchdown":
        flown = true;
        reentry = false;
        score.dip();
        break;
      case "destroyed":
        score.play("crash");
        go("silence");
        break;
    }
  });
}

/** ms between two looks at the flight: moods and cues go by whole beats. */
const LOOKS = 95;
let looked = -Infinity;
/** Call once per rendered frame with the latest snapshot: it looks at it about 10 times a second, and at another flight at once. */
export function updateMusic(snap: Snapshot, editing: boolean) {
  if (!enabled) return;
  const now = performance.now();
  if (now - looked < LOOKS && snap.gen === gen) return;
  looked = now;
  score.setWarp(snap.effWarp > 1.5);
  level();
  if (editing) {
    score.setPlace(null);
    score.swell(0);
    go(idle());
    return;
  }
  if (snap.t < lastT - 1 || snap.pad) {
    flown = false;
    reentry = false;
    inOrbit = false;
    newFlight();
  } // new flight / back on the pad
  lastT = snap.t;
  if (snap.gen !== gen) {
    // another ship, or another moment: what the last one was doing isn't this one's history
    gen = snap.gen;
    reentry = false;
    landingUntil = 0;
    G.t = NaN;
    G.g = 1;
    flown = !snap.pad;
    aloft = false; // off the pad, it has been somewhere
    inOrbit = snap.mode !== "landed" && inStableOrbit(snap, BODIES[snap.body]);
    orbitSince = -Infinity; // there already: no arrival
    newFlight();
    M.chute = snap.chutes.some((c) => c > 0); // a canopy already open didn't just open
  }
  if (snap.mode !== "landed") flown = aloft = true;
  if (snap.mode === "destroyed") {
    score.swell(0);
    go("silence");
    return;
  }

  const g = feltG(snap, BODIES[snap.body]);
  const B = BODIES[snap.body];
  const r = snap.r;
  const v = snap.v;
  const alt = Math.hypot(r[0], r[1], r[2]) - B.radius;
  const top = B.atmosphere?.top ?? 0;
  const inSpace = alt > top;
  // Set before the state, so a state's opening chime is already in this world's key. The splash keeps its own.
  score.setPlace(
    document.getElementById("splash")
      ? null
      : {
          world: B.name,
          look: B.hole ? "hole" : B.look,
          season: season(snap.t, B.name, sinLat(B, r))?.name ?? null,
        },
  );

  if (snap.mode === "landed") {
    reentry = false;
    inOrbit = false;
    landingUntil = 0;
    score.swell(0);
    if (snap.pad && snap.pad.seq >= 0)
      return go("countdown", Math.min(1, snap.pad.seq / COUNTDOWN_S));
    if (flown && idle() !== "title") return go("landed"); // the splash theme keeps its first seconds
    return go(snap.pad && idle() === "hangar" ? "pad" : idle());
  }
  const descending = r[0] * v[0] + r[1] * v[1] + r[2] * v[2] < 0;
  if (B.atmosphere && !inSpace && descending && snap.heat.flux > REENTRY_ON)
    reentry = true;
  else if (snap.heat.flux < REENTRY_OFF && (!descending || inSpace))
    reentry = false;
  moments(snap, B, inSpace, !descending);
  if (reentry && B.atmosphere && alt < top * 1.2) return go("reentry");

  // Landing: braking near the ground (engines retrograde, a parachute open, or a hard pull on the way down).
  // Airless bodies are all "space", so this comes before the orbit and coast states.
  const vs = sub(v, surfaceVelocity(B, r));
  const near = alt < (B.atmosphere ? 15_000 : 30_000);
  const retro = snap.thrust > 0 && dot(qRotate(snap.q, [0, 1, 0]), vs) < 0;
  const chute = snap.chutes.some((c) => c > 0);
  // Just let go of, the speed is near zero and can point anywhere, down too: it takes more than that to be coming down.
  if (near && descending && len(vs) > 2 && (retro || chute || g > 1.5))
    landingUntil = performance.now() + 6000; // held over gaps between burns
  if (near && performance.now() < landingUntil) return go("landing", drama(g));
  if (near && !B.atmosphere && snap.thrust > 0) return go("ascent", drama(g)); // lifting off an airless body

  if (performance.now() < M.mecoUntil) return go("meco");

  if (inSpace) {
    const orbiting = inStableOrbit(snap, B);
    if (orbiting && !inOrbit) {
      inOrbit = true;
      orbitSince = performance.now();
    }
    if (!orbiting) inOrbit = false;
    if (orbiting && performance.now() - orbitSince < ORBIT_FEATURE_S * 1000)
      return go("orbit");
    return go("coast");
  }
  // A plane cruising or on approach isn't launching: the calm score, with its breaks, unless it's pulling hard.
  const climb = (r[0] * v[0] + r[1] * v[1] + r[2] * v[2]) / (alt + B.radius);
  if (snap.plane && !snap.ground && g < 1.5 && climb < (cur === "sky" ? 8 : 3))
    return go("sky");
  if (snap.thrust > 0 || M.burn > 0) go("ascent", drama(g));
  else go("sky"); // M.burn: still within a staging gap
}
if (import.meta.env.DEV) {
  Object.assign(window, {
    music: {
      score,
      update: updateMusic,
      REST,
      state: () => ({ cur, curTension, restLeft, resting: audio.musicResting }),
    },
  });
}
