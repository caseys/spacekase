/**
 * deviceTest.ts: how the graphics run on a device, and what the player is told of it. Nothing is measured by itself:
 * in a headset the button in the settings does it (graphicsCheck.ts), behind the waiting room, in about 15 s. While they
 * play nothing is said, asked or changed: steady play is only counted, for the log and the reports. What that comes to and what is remembered: graphicsFit.ts.
 *
 * Nothing here goes by a clock in silence: every measure, question, answer and change is in the headset's log, or a screen's
 * console, with its numbers.
 */
import type * as THREE from "three/webgpu";
import {
  LEVELS,
  frameLimit,
  inUse,
  levelName,
  settings,
  type Preset,
} from "../quality";
import type { VrView } from "../render/vr";
import { vrStep } from "../render/vrLog";
import {
  VR_LOOKS,
  MULTIPASS,
  VR_SAFE,
  keepVr,
  vrLook,
  vrShadows,
  type VrLook,
} from "../render/vrPrefs";
import { sharpness } from "../render/vrSharp";
import { onOff, settingsChanged, type Setting } from "../ui/quickSettings";
import { ask } from "../ui/worlds";
import game from "../../game.json";
import { frames } from "./frames";
import { Check, Stopped, type Stage } from "./graphicsCheck";
import {
  KEPT,
  SETTLED,
  Steady,
  foundWords,
  judge,
  keepFit,
  lastMinute,
  named,
  notCounted,
  ofRate,
  ownOf,
  remembered,
  type Found,
  type Place,
  type Verdict,
} from "./graphicsFit";
import {
  BUILD,
  SHARED,
  SHARE_TO,
  canShare,
  sendReport,
  sharing,
} from "./deviceReport";

/** What is needed of the game. */
interface Hooks {
  vr: VrView | null;
  renderer: THREE.WebGPURenderer;
  /** Pictures a second the player's limit comes to on this screen. */
  hz(): number;
  /** Why the game isn't at rest (frames.ts). null: it is. */
  unsettled(): string | null;
  /** Why play doesn't count even so. */
  not(): string | null;
  /** On the ground with nothing going on: they can wait there for a while. */
  calm(): boolean;
  /** In a flight, or on the way into one. */
  flying(): boolean;
  /** A flight is being loaded, or another level built: the waiting room is up. */
  building(): boolean;
  /** The ground and all that comes later are there too. */
  complete(): boolean;
  /** For the check, and done with it. */
  stage(): Stage & { done(): void };
  /** Another level is in use: what is worked out ahead follows. */
  follow(): void;
  /** The world. false: it could not be. */
  save(): Promise<boolean | void>;
  /** A message to the player, wherever messages come. */
  say(text: string): void;
}
/** Till the game is wired (wireFit). The title's settings are there long before: they ask how it runs, and may be pressed. */
let h: Hooks = {
  vr: null,
  building: () => false,
  flying: () => false,
  calm: () => false,
  follow: () => {},
  save: () => Promise.resolve(),
  say: () => {},
} as Partial<Hooks> as Hooks;

/** Where it is played, and what there is to choose there. */
interface Side {
  place: Place;
  /** What the player calls it. */
  name: "headset" | "device";
  /** The lowest first. */
  levels: string[];
  level(): string;
  /** All that a verdict is of. */
  of(): string;
  /** The same in words. */
  words(): string;
}
const HEADSET: Side = {
  place: "headset",
  name: "headset",
  levels: VR_SAFE ? ["low"] : Object.keys(VR_LOOKS),
  // (in there, one that was chosen is not the one drawn till Apply)
  level: () => (h.vr?.on ? h.vr.taken : vrLook()),
  of: () =>
    JSON.stringify([
      HEADSET.level(),
      sharp(),
      vrShadows(HEADSET.level() as VrLook),
      !MULTIPASS,
    ]),
  words: () => `${named(HEADSET.level())}, ${Math.round(sharp() * 100)}% sharp`,
};
/** Another level in the headset. */
function use(level: string) {
  keepVr({ level: level as VrLook });
  if (h.vr?.busy) h.vr.relook(); // (else it is taken up on the way in)
  h.follow();
}
/** What is drawn now: a higher one that was chosen comes with the next session. */
const sharp = () =>
  h.vr?.on ? Math.min(h.vr.sharp, sharpness()) : sharpness();
const SCREEN: Side = {
  place: "screen",
  name: "device",
  levels: LEVELS,
  level: () => inUse().mode,
  of: () => {
    const { res, aa } = settings;
    const { mode, parts } = inUse();
    return JSON.stringify([mode, parts, res, aa, frameLimit()]);
  },
  words: () => levelName(inUse().mode),
};

/** Into the headset's log, where there is one on this page. */
const log = (more: string) =>
  h.vr ? vrStep("graphics", more, true) : console.info(`graphics: ${more}`);

// ---- While they play ----

const steady = new Steady();
let side: Side = SCREEN;
/** The last picture was no steady play: the settings may be others by now. */
let was: string | null = "not begun";
/** A question is up. */
let asking = false;
/** The check that is under way. */
let run: Check | null = null;
/** When a level was changed, ms: how long it took is told once there is steady play again. */
let changedAt = 0;
/** Pictures until the game itself knows of a change. */
let fresh = 0;
let levelWas = "";
/** s at rest before anything is measured. */
const QUIET = 1;
/** And how long that is waited for. */
const PATIENCE = 4;
const NOT_BUILT = "Not everything is built yet, so it can't be measured now.";

/** Called by main.ts at the start of every picture that is drawn, or could be. */
export function watchPlay(at: number) {
  const { vr } = h;
  const here = vr?.on ? HEADSET : SCREEN;
  if (here !== side) {
    side = here;
    steady.reset();
    frames.cut();
    was = "not begun";
  }
  // (a picture is drawn and somebody looks at it: they are back, whether or not anything said so)
  if (put && !gone()) aside(false);
  run?.picture(at, !!vr?.on && !vr.away);
  if (run && !vr?.on) run.stop(new Stopped("VR was left"));
  const level = side.level();
  const loading =
    fresh-- > 0 || h.building() || !h.complete() || level !== levelWas
      ? "being built or loaded"
      : null;
  levelWas = level;
  // (while it is measured, what stands before them is the check's own: only loading is in its way)
  frames.frame(
    at,
    run ? loading : (loading ?? h.unsettled()),
    vr?.on ? vr.due : h.hz(),
    h.renderer.info.memory.programs,
    !run,
  );
  const out = h.not() ?? (run ? "being measured" : null);
  const not = out ?? (frames.settled(SETTLED) ? null : frames.why);
  if (was && !not) begins();
  was = not;
  const eased = !!vr?.on && vr.ease.share < 1;
  const span = steady.frame(frames, out, side.place, eased);
  if (span) {
    const { spans } = ownOf(side.place);
    spans.push(span);
    if (spans.length > KEPT) spans.shift();
    look();
  }
}
/** Steady play goes on, after something else: are the graphics still the same? */
function begins() {
  if (changedAt) {
    const s = (performance.now() - changedAt) / 1000;
    log(
      `${side.words()}: the first steady play ${s.toFixed(0)} s after the change`,
    );
    changedAt = 0;
  }
  const own = ownOf(side.place);
  const of = side.of();
  if (own.of === of) return;
  own.of = of;
  own.spans = [];
  steady.reset();
  log(`counting steady play of ${side.words()} from here`);
  keepFit();
}
const numbers = (at: Side, v: Verdict) =>
  `${at.words()}: worst minute ${ofRate(v)}, ${Math.round(v.good * 100)}% on time, ${(v.late * 100).toFixed(1)}% late, of ${v.minutes.toFixed(1)} minutes: ${v.is}`;
/** What the check said, beside what play shows. */
function beside(at: Side) {
  const f = ownOf(at.place).levels[at.level()]?.found;
  if (!f) return "not measured";
  return `the check: ${f.holds ? "holds" : "does not hold"} at ${f.picked ?? f.sharp}, ${f.ms.toFixed(1)} of ${f.due.toFixed(1)} ms in its heaviest view, ${f.pace.toFixed(0)} a second counted`;
}

/** Another span is there: what does it come to? */
function look() {
  const own = ownOf(side.place);
  const { spans } = own;
  const level = side.level();
  const last = lastMinute(spans);
  if (last && spans.length % 4 === 0)
    log(
      `play against the check, ${side.words()}: ${ofRate(last)} in the last steady minute, ${Math.round(last.good * 100)}% on time, ${last.is}; ${beside(side)}. ${notCounted(steady.lost)}`,
    );
  const v = judge(spans);
  if (v) {
    const known = (own.levels[level] ??= { pace: 0, of: 0 });
    if (known.is !== v.is) log(numbers(side, v));
    Object.assign(known, { is: v.is, pace: v.pace, of: v.of });
    report(side, v);
  }
  keepFit();
}
const asks = async (title: string, text: string, buttons: string[]) => {
  asking = true;
  try {
    const n = await ask(title, text, buttons, { player: true });
    log(`asked "${title}": ${buttons[n] ?? "closed"}`);
    return n;
  } finally {
    asking = false;
  }
};
function change(how: () => void) {
  changedAt = performance.now();
  fresh = 3;
  how();
  settingsChanged();
}
const CHOOSE = "Choose your graphics";
async function choose() {
  const at = HEADSET;
  const now = at.level();
  const others = at.levels.filter((l) => l !== now).reverse();
  const k = await asks(
    CHOOSE,
    "The higher the level, the more there is to see and the slower it runs.",
    [`Stay on ${named(now)}`, ...others.map(named)],
  );
  if (k <= 0) return;
  byHand();
  change(() => use(others[k - 1]));
}

// ---- The check, when they ask for it ----

/** A quality setting was changed by hand. */
export function byHand() {
  ownOf("headset").hand = true;
  keepFit();
}
/** Checks that aren't done with: also while they are asked something after one, or what they chose then is built. */
let open = 0;
/** The check is to come or under way: nothing that is to be seen may go on. */
export const checking = () => open > 0;
/** A change that was just made is still to be taken up, or built. */
const changes = () => fresh > 0 || h.building();
/** Why it can't be measured now. "": it can. */
function cannot() {
  const { vr } = h;
  if (vr && !vr.partial)
    return "It can't be measured while VR is drawn with WebGPU.";
  if (!vr?.on) return "Enter VR first: it is measured in the headset.";
  if (!h.flying() || !h.calm())
    return "It is measured on the ground: stand there first, by a ship or on your base, with its engine off.";
  if (h.building()) return NOT_BUILT;
  return "";
}
/** Its result is kept as it comes. */
async function measureLevel(c: Check) {
  const own = ownOf("headset");
  const level = HEADSET.level();
  // (a lighter scene than the flight's gives too high an answer)
  const all = h.complete();
  if (!all) log("not all of the ground is there");
  const stage = h.stage();
  let got: Found;
  try {
    got = {
      ...(await c.measure(stage, named(level))),
      build: all ? BUILD : "",
      at: new Date().toISOString().slice(0, 10),
      asked: true,
    };
  } finally {
    stage.done();
  }
  const p = (own.levels[level] ??= { pace: 0, of: 0 });
  p.found = got;
  log(
    `measured ${named(level)}: ${got.holds ? "holds" : "does not hold"} at ${got.picked ?? got.sharp}${got.holds ? "" : ` (the ${got.by})`}, ${got.ms.toFixed(1)} of ${got.due.toFixed(1)} ms${got.ranOut ? ", cut short" : ""}`,
  );
  // (in pieces: the log keeps the start of a line)
  for (let i = 0; i < got.said.length; i += 300)
    log(got.said.slice(i, i + 300));
  return got;
}
/** All of it, and what they are asked after it, until what they chose then is there. */
async function measure() {
  open++;
  try {
    await measureAll();
    while (h.vr?.busy && changes())
      await new Promise((ok) => setTimeout(ok, 200));
  } finally {
    open--;
  }
}
/** It says whether the level holds. */
async function measureAll() {
  const vr = h.vr!;
  const own = ownOf("headset");
  const c = new Check([
    ["Choose myself", () => c.stop(new Stopped("choose"))],
    ["Skip", () => c.stop(new Stopped("skip"))],
  ]);
  run = vr.check = c;
  vr.pauseWarp(true); // (pictures the headset makes up can't be measured)
  own.checking = true;
  keepFit();
  const before = new Map(HEADSET.levels.map((l) => [l, own.levels[l]?.found]));
  let why = "";
  c.say("Finding your sharpness", "The ground is still coming", 0);
  try {
    // (loading and what pops in after it would be blamed on the level)
    const quiet = () => frames.settled(QUIET);
    await c.until(() => quiet() || c.took > PATIENCE);
    if (!quiet()) throw new Stopped(NOT_BUILT);
    await measureLevel(c);
  } catch (e) {
    why = e instanceof Stopped ? e.message : "something went wrong";
    if (!(e instanceof Stopped)) {
      console.error("The check failed", e);
      log(`the check failed: ${(e as Error).message}`);
    }
  } finally {
    c.end();
    run = vr.check = null;
    vr.pauseWarp(false);
    delete own.checking;
    frames.cut();
  }
  const level = HEADSET.level();
  const now = own.levels[level]?.found;
  // (one from another time is no answer of this one)
  const found = now === before.get(level) ? undefined : now;
  if (why) {
    log(`the check ended early after ${c.took.toFixed(0)} s: ${why}`);
  } else log(`the check took ${c.took.toFixed(0)} s`);
  keepFit();
  settingsChanged();
  if (found) {
    h.say(
      `${foundWords(level, found, HEADSET.levels.indexOf(level) > 0, vr.sharp)} Measured just now`,
    );
  } else if (why === NOT_BUILT) h.say(why);
  else if (why && why !== "skip" && why !== "choose" && vr.on)
    h.say(`${HEADSET.words()}. It could not be measured: ${why}`);
  if (why === "choose") return choose();
}

// ---- The page was put aside ----

/** It is put aside now, as was last told. */
let put = false;
const gone = () => (h.vr?.on ? h.vr.away : document.hidden);
/** The page is put aside, or comes back: a check it dies in meanwhile didn't bring that on. */
function aside(away: boolean) {
  put = away;
  frames.cut();
  if (!run) return;
  const own = ownOf("headset");
  if (away) delete own.checking;
  else own.checking = true;
  keepFit();
}
export function wireFit(hooks: Hooks) {
  h = hooks;
  const { vr } = h;
  // (the page died in a check they started: their level stays, and nothing is said)
  const died = remembered().headset;
  if (died?.checking) {
    delete died.checking;
    keepFit();
    log("the page died in the check");
  }
  const now = () => aside(gone());
  addEventListener("pagehide", () => aside(true));
  addEventListener("pageshow", now);
  document.addEventListener("visibilitychange", now);
  if (vr) vr.onAway = now;
}

// ---- In the settings ----

/** The button: the check starts at once, or they are told why it can't. While one runs, nothing. */
function pressed() {
  if (asking || run) return;
  const no = cannot();
  if (no) return refuse(no);
  delete ownOf("headset").hand; // (they ask)
  keepFit();
  void measure();
}
const refuse = (why: string) => void asks("Not now", why, ["OK"]);
export const fitSetting = (group: string): Setting => ({
  id: "fit-headset",
  group,
  name: "Measure now",
  button: true,
  row: true,
  value: () => "",
  step: pressed,
});
/** The box: whether how it runs is shared. */
export const shareSetting = (group: string): Setting => ({
  ...onOff("fit-share", group, "Share how it runs", sharing.on, sharing.set),
  shown: () => canShare,
  about: [
    `${SHARES}.`,
    ...SHARED.map(([what, is]) => `${what}: ${is}.`),
    `Goes to ${SHARE_TO}.`,
  ],
});

// ---- Shared, if the box is ticked ----

const SHARES = `Share the results with ${game.name} Online to improve future updates. They're anonymous`;
/** Once for each level on a device: how it ran, and what they chose. */
function report(at: Side, v: Verdict) {
  const own = ownOf(at.place);
  const known = own.levels[at.level()];
  if (!known || known.sent || !sharing.on()) return;
  known.sent = true;
  const { vr, renderer } = h;
  const { width, height } = renderer.domElement;
  const best = [...at.levels]
    .reverse()
    .find((l) => own.levels[l]?.is === "smooth");
  void sendReport({
    kind: at.place,
    chip: chipOf(renderer),
    screen:
      at.place === "headset"
        ? `${vr?.dots} high at ${sharp()}`
        : `${width}x${height}`,
    rate: v.of,
    suits: best
      ? at === SCREEN
        ? levelName(best as Preset)
        : named(best)
      : `none smooth yet, ${at.words()} ${v.is}`,
    chose: "as it was",
    found: [
      ["Steady play", numbers(at, v)],
      ...(known.found
        ? (known.found.said.match(/.{1,290}/g) ?? []).map(
            (said): [string, string] => ["Measured", said],
          )
        : []),
      ...at.levels.flatMap((l): [string, string][] => {
        const p = own.levels[l];
        const is = p?.is
          ? `${p.is}, ${ofRate(p)}`
          : p?.found &&
            `measured only: ${p.found.holds ? "holds" : "too much"}`;
        return is ? [[`Level ${l}`, is]] : [];
      }),
    ],
  }).then((ok) => log(`report ${ok ? "sent" : "not sent"}`));
}
const chipOf = (r: THREE.WebGPURenderer) => {
  const { gl, device } = r.backend as unknown as {
    gl?: WebGL2RenderingContext;
    device: GPUDevice & { adapterInfo?: GPUAdapterInfo };
  };
  if (gl) {
    const more = gl.getExtension("WEBGL_debug_renderer_info");
    return String(
      gl.getParameter(more ? more.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
    );
  }
  const i = device.adapterInfo;
  return (
    [i?.vendor, i?.architecture, i?.description].filter(Boolean).join(" ") ||
    "unknown chip"
  );
};
