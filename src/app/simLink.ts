/**
 * simLink.ts: the way to the sim worker, and the line of text that answers the player.
 *
 * What it is for: nearly every part of the page gives the sim an order (`send`) or says something
 * (`showMsg`), so these come out of main.ts first, for the other pieces to import.
 *
 * What it owns: `post` and `send` (orders a plugin has cut off are refused, and the player told),
 * `cutOff`, the message line (`showMsg`, a message held back during the launch camera, the id of
 * the sim's last message), who clears what for a new flight (`onFlight`), and what happens when the
 * game cannot go on: `stopped` asks to reload, `guarded` wraps the frame so that one bad frame passes
 * and a second's worth does not.
 *
 * Who calls it: main.ts makes the worker and calls `wireSimLink` straight after, handing in the
 * worker, the renderer, the message element, VR and `noteFlight`. Everything else imports `send`
 * and `showMsg`, and `onFlight` to say what it clears.
 */
import type {
  AdriftMsg,
  BackMsg,
  ControlInput,
  CutOrder,
  Depot,
  FlightSave,
  SavedMsg,
  Snapshot,
  ToSim,
  Word,
  WordMsg,
} from "../sim/protocol";
import type * as THREE from "three/webgpu";
import type { VrView } from "../render/vr";
import { cap } from "../ui/bindings";
import { isMobile } from "../ui/mobile";
import { ask } from "../ui/worlds";
import { appMode, editor, live, loadScreen, saveWaiting, snap } from "./ctx";
import { savedFirst } from "./applying";
import { stageStep } from "./nextStep";
import { showLoading } from "./inOut";
import { voice } from "../audio/voice";
import { captionShown, initMessages, sayLine } from "../ui/messages";
import { talking } from "./narrator";
import { hidesMessage, saidNews } from "../gate/page";
import { happened } from "../plugins/commands";
import { isOrder } from "../sim/blackout";
import { onSimEvent } from "../sim/events";
import {
  sharedMemory,
  Taker,
  type Block,
  type State,
  type Whole,
} from "../sim/handoff";
import { still } from "../sim/thermals";
/** What this needs of main.ts, handed in by wireSimLink. */
export interface SimLinkHooks {
  sim: Worker;
  renderer: THREE.WebGPURenderer;
  msgEl: HTMLElement;
  vr: VrView | null;
  /** True: it is saved. */
  noteFlight: () => Promise<boolean>;
  /** There is a newer state of the flight. */
  arrived: (is: State) => void;
}
let sim: SimLinkHooks["sim"];
let renderer: SimLinkHooks["renderer"];
let msgEl: SimLinkHooks["msgEl"];
let vr: SimLinkHooks["vr"];
let noteFlight: SimLinkHooks["noteFlight"];

/** The flight and the world are saved now, together (what changed in one and in the other, such as a thing handed from ship to ship, must not be saved apart). */
export const saveFlight = () => noteFlight().catch(() => false);
/** The ship on the screen is run by another player's game (src/online/rideAlong.ts): orders go there, and it is shown from there. */
let elsewhere: ((m: ToSim) => void) | null = null;
/** The controls as this page's own sim was last given them, everybody's hands mixed in. */
export let lastInput: ControlInput | null = null;
/** And the order to cut its engines that stands (null: none). */
export let lastCut: CutOrder | null = null;
/** The flight this page's own sim was given to go on with, by its gen: it waits to hear what is near (app/solid.ts, meetNear), and stands: all of it. gen -1: a new one, or another's. */
export let loaded = { gen: -1, stands: false };
/** The player has done nothing since a Development-tab move: where it put them is no progress (nothing is noticed meanwhile). */
export let unearned = false;
export const teleported = () => void (unearned = true);
/** Is this the player doing something: steering, going somewhere on foot, or working a thing aboard? */
function does(m: ToSim) {
  if (m.type === "input")
    return [m.throttle, m.pitch, m.yaw, m.roll, m.tx, m.ty, m.tz].some(
      (x) => Math.abs(x ?? 0) > 0.05,
    );
  if (m.type === "evaInput")
    return m.climb !== 0 || !!m.jump || m.move.some((x) => x !== 0);
  return ["stage", "eva", "pad", "gear", "rcs", "module", "press"].includes(
    m.type,
  );
}
/** A flight is loaded: what its sim is to hear if time was missed (openWorld.ts). */
let loadedLate: ((s: FlightSave) => ToSim | null) | null = null;
export const whenLoaded = (f: typeof loadedLate) => (loadedLate = f);
export function post(m: ToSim) {
  if (unearned && does(m)) unearned = false;
  if (elsewhere) elsewhere(m);
  else {
    if (m.type === "input") lastInput = m;
    if (m.type === "cut") lastCut = m.order;
    if (m.type === "reset") lastCut = null;
    if (m.type === "level") depotsSaid = null;
    if (m.type === "reset")
      loaded =
        "save" in m
          ? { gen: m.gen, stands: m.save.mode === "landed" }
          : { gen: -1, stands: false };
    sim.postMessage(m);
    const late =
      m.type === "reset" && "save" in m ? loadedLate?.(m.save) : null;
    if (late) sim.postMessage(late);
  }
  // (run elsewhere, this page's sim may still be given the ship to run ahead with: src/online/ahead.ts)
  if (m.type === "reset" || m.type === "adopt") {
    flightOver();
    sendAllValues();
  }
}
let taker: Taker;
let arrived: SimLinkHooks["arrived"];
const take = (is: State | null) => {
  if (!is) return;
  if (elsewhere) ahead?.(is.s);
  else arrived(is);
};
let frameAt = 0;
let gapWas = 0;
let wants = { gap: 0, looks: true };
let everyTill = -Infinity;
/** Somebody goes by every step of the sim, not by the frames here: to be said again within half a second, for as long as it is so. */
export const everyTick = () => void (everyTill = performance.now() + 500);
/** ms between two frames from which on some steps of the sim (60 a second) are never drawn. */
const SLOW = 27;
/** Tells this page's own sim what there is a use for, when that changes: every step behind another tab, where nothing is drawn, and for whoever goes by them; else those that are drawn. */
function want(next: number) {
  const looks = !document.hidden && performance.now() > everyTill;
  const gap = looks && next > SLOW ? next : 0;
  if (gap || gap !== wants.gap || looks !== wants.looks)
    sim.postMessage({ type: "next", gap, looks } satisfies ToSim);
  wants = { gap, looks };
}
/** A frame begins: the newest state there is, for it to draw. */
export function lookAtSim() {
  take(taker.look());
  const now = performance.now();
  const gap = now - frameAt;
  // (one long frame doesn't make the next one long)
  want(Math.min(gap, gapWas, 100));
  frameAt = now;
  gapWas = gap;
}
let depotsSaid: Record<string, Depot> | null = null; // null: nothing yet, in this world
/** The sim is told what the fuel depots hold whenever that changes by more than a kg. some: only of these sites, the rest as before. */
export function tellDepots(all: Record<string, Depot>, some = false) {
  const next = some ? { ...depotsSaid, ...all } : all;
  const same = (a: Depot, b?: Depot) =>
    !!b &&
    Math.abs(a.fuel - b.fuel) <= 1 &&
    Math.abs(a.room - b.room) <= 1 &&
    a.purse?.credits === b.purse?.credits &&
    a.purse?.back === b.purse?.back;
  const said = depotsSaid;
  if (
    said &&
    Object.keys(next).length === Object.keys(said).length &&
    Object.entries(next).every(([id, d]) => same(d, said[id]))
  )
    return;
  depotsSaid = next;
  post({ type: "depots", depots: next });
}
/** What a mod set that the sim must hold (the gate's physics values): `is` null takes it back. */
export interface ValueMsg {
  type: "value";
  name: string;
  key?: string;
  is: unknown | null;
}
let allValues: () => Iterable<ValueMsg> = () => [];
let flightOver = () => {};
/** The gate says where to get every value in force: they are sent again to each new flight. over: first, what was for the flight before is let go. */
export const valuesFrom = (f: typeof allValues, over: () => void) =>
  void ((allValues = f), (flightOver = over));
/** A value goes to this page's own sim, whoever runs the ship. Before the sim exists, wireSimLink sends them all. */
export const sendValue = (m: ValueMsg) => void sim?.postMessage(m);
/** Every value in force, for a sim that isn't this page's own (a ship left to itself: main.ts idleRun). The controls a mod wants are the flown ship's alone. */
export const valuesNow = () =>
  [...allValues()].filter((v) => v.name !== "control");
function sendAllValues() {
  for (const m of allValues()) sim.postMessage(m);
}
/** While the ship is run elsewhere this page's sim may run ahead of it: what it says goes here, and nowhere else. */
let ahead: ((s: Snapshot) => void) | null = null;
export const runAhead = (f: typeof ahead) => (ahead = f);
/** The flight went on with nobody at the controls: what goes by the throttle takes it from there. */
let back: ((throttle: number) => void) | null = null;
export const whenBack = (f: typeof back) => (back = f);
/** To the sim of this page, whoever runs the ship. */
export const postHere = (m: ToSim) => sim.postMessage(m);
/** This page shows a ship another player's game runs (riding along): its time is not this page's to change. */
export const ranElsewhere = () => !!elsewhere;
export function runElsewhere(f: typeof elsewhere) {
  elsewhere = f;
  postHere({ type: "freeze", on: !!f || held });
}
/** Something has to be answered before the game goes on: the sim stands still until then, whatever else would let it run. */
export let held = false;
const holders = new Set<string>();
/** by: what for. It goes on once none holds it any more. */
export function hold(on: boolean, by = "asked") {
  if (on) holders.add(by);
  else holders.delete(by);
  held = holders.size > 0;
  postHere({ type: "freeze", on: held || !!elsewhere });
}
/** No air rises, here or in the sim (sim/thermals.ts), until told otherwise: for a lesson. */
export function calmAir(on: boolean) {
  still.on = on;
  postHere({ type: "calm", on });
}
/** As if this page's own sim had said it. */
export const simSays = (data: Snapshot | SavedMsg) =>
  sim.dispatchEvent(new MessageEvent("message", { data }));
/** The orders whose word is waited for, by their tokens. what: for the player, if it takes long. */
const awaited = new Map<number, { what: string; done: (w: Word) => void }>();
let tokens = 0;
/** Why the sim will never answer again; "": it does. */
export let simDead = "";
/** The word on an order: from the sim, from whoever runs the ship (src/online/rideAlong.ts), or that it never got there. */
export function heardWord(token: number, w: Word) {
  const a = awaited.get(token);
  awaited.delete(token);
  a?.done(w);
}
export type Waited = Extract<
  ToSim,
  { type: "stage" | "carry" | "spend" | "grant" }
>;
export const isWaited = (m: ToSim): m is Waited =>
  ["stage", "carry", "spend", "grant"].includes(m.type);
/**
 * Gives an order and waits for what becomes of it. There is no clock: one that isn't done is answered too, by whoever refuses
 * it or finds that it can't be done now. here: to this page's own sim, whatever is cut off (a passenger's order).
 */
export const ordered = (m: Waited, what: string, here = false) =>
  new Promise<Word>((done) => {
    if (simDead) return done({ ok: false, why: simDead });
    if (!here && isOrder(m) && refused())
      return done({ ok: false, why: cutOff ?? "" });
    const token = ++tokens;
    awaited.set(token, { what, done });
    (here ? postHere : post)({ ...m, token });
  });
/** Resolves once this page's sim has had all that was sent before, with the page's state as the sim has it then. */
export const asSimIs = () =>
  new Promise<void>((done) => {
    if (simDead) return done();
    const token = ++tokens;
    awaited.set(token, { what: "", done: () => done() });
    postHere({ type: "ping", token });
  });
/** What is waited for now, in words; "": nothing of the flight. */
export const waitedFor = () =>
  [
    ...new Set([
      ...[...awaited.values()].map((a) => a.what),
      ...(saveWaiting.size ? ["saving the flight"] : []),
    ]),
  ]
    .filter(Boolean)
    .join(", ");
/** Nothing comes of the sim any more: whoever waits for it hears so. */
function died(why: string) {
  simDead = why;
  for (const token of [...awaited.keys()]) heardWord(token, { ok: false, why });
  for (const f of saveWaiting.values()) f(null, why);
  saveWaiting.clear();
}
// What can stop the game for good is said, with a way out, instead of a picture that just stands still.
let broke = false;
/** Saved as it is now; else, where the sim can't say, as it was last noted. */
async function saveWhatThereIs() {
  if (!live) return true; // (no world is open yet)
  if (await saveFlight()) return live.safe();
  const lost = snap ? snap.t - live.world.t : 0;
  console.warn(
    `The flight as last noted is what is saved: ${lost.toFixed(1)} s of it are missing`,
  );
  return (await live.save()) && live.safe();
}
async function stopped(what: string, why: unknown) {
  console.error(`Stopped: ${what}`, why);
  showLoading(false); // it would be left up over the question
  if (broke) return;
  broke = true;
  send({ type: "setWarp", rate: 0 });
  let save = saveWhatThereIs(); // (while they read)
  const n = await ask(
    `${what} stopped`,
    `Something went wrong (${String((why as Error)?.message ?? why).slice(0, 160)}). Reload to go on from a moment ago.`,
    ["Reload", "Title"],
    { player: true },
  );
  // (No way back to the game here: there is none to go back to.)
  while (!(await savedFirst(() => save, "Reload anyway", "Try again")))
    save = saveWhatThereIs();
  if (n === 1) location.href = location.pathname;
  else location.reload(); // (at the screen one was on: screens.ts)
}
/** Not all the game needs could be loaded: it isn't opened without. True from then on: nothing is drawn any more. */
export let notLoaded = false;
export function loadFailed(why: string) {
  if (notLoaded) return;
  notLoaded = true;
  void stopped("Loading", why);
}
/** Draws a frame; the odd one may fail, but not a second's worth on end. */
export function guarded(frame: () => void) {
  let bad = 0;
  return () => {
    try {
      frame();
      bad = 0;
    } catch (e) {
      if (!bad) console.error("A frame failed", e);
      if (++bad === 60) void stopped("The picture", e);
    }
  };
}
/** Why the ship can't be given orders now (a plugin says so: no signal), or null. It goes on with what it was told before. */
export let cutOff: string | null = null;
export const setCutOff = (v: typeof cutOff) => (cutOff = v);
let refusedAt = -Infinity;
let brokeAt = -Infinity;
/** True, and the player is told, when orders don't get through. */
export function refused() {
  if (cutOff === null) return false;
  const now = performance.now();
  // (the line about what has just broken is not to be covered)
  if (now - brokeAt > 5000 && now - refusedAt > 1500) {
    refusedAt = now;
    showMsg(cutOff);
  }
  return true;
}
export function send(m: ToSim) {
  if (isOrder(m) && refused()) return;
  post(m);
}
export let lastMsgId = -1;
export const setLastMsgId = (v: typeof lastMsgId) => (lastMsgId = v);
export let heldMsg: string | null = null;
export const setHeldMsg = (v: typeof heldMsg) => (heldMsg = v);
export function releaseMsg() {
  if (heldMsg !== null) {
    showMsg(heldMsg);
    heldMsg = null;
  }
}
export function showModMsg(text: string) {
  showMsg(text, true);
}
/** Is a message on the line now? */
export const messageShown = () => msgEl.style.opacity === "1";
/** What the player does it with: on a phone the button as it is marked there, else the key it has now. */
const DOES: Record<string, [touch: () => string, key: () => string]> = {
  stage: [
    () => (snap && stageStep(snap)?.word) ?? "The button",
    () => cap("stage"),
  ],
  brake: [() => "BRAKE", () => cap("brake")],
  pitchUp: [() => "the ball", () => cap("pitchUp")],
  turn: [() => "the ball", () => `${cap("yawLeft")} and ${cap("yawRight")}`],
};
const HINT = /\{(stage|brake|pitchUp|turn)\}/;
/** In a headset a sentence about what to press is left out. */
const withKeys = (said: string) =>
  vr?.on
    ? said
        .split(/(?<=\.) /)
        .filter((s) => !HINT.test(s))
        .join(" ")
    : said.replace(new RegExp(HINT, "g"), (_, id: string) => {
        const [touch, key] = DOES[id];
        return (!isMobile() && key()) || touch();
      });
export function showMsg(text: string, mod = false) {
  const said = mod ? text : withKeys(text);
  voice.heard(said);
  happened("message", said);
  if (hidesMessage(said)) return;
  sayLine(said, mod);
  if (!mod) saidNews(said);
}
/** showMsg for what the player may do from the builder too: the message line is hidden there, so its own line says it. */
export function tellHere(said: string) {
  showMsg(said);
  if (appMode === "editor") editor.say(said);
}
/** Where a new flight begins: "here", a ship in sight is taken in place; "elsewhere", in a new place. */
export type Begins = "here" | "elsewhere";
const clears: { clear: (t: number) => void; on: Begins }[] = [];
/**
 * A piece says what it clears when a flight begins, from the function that starts it. "here": for every new flight.
 * "elsewhere": only for one that begins elsewhere. t: the world's time the flight starts from.
 */
export function onFlight(clear: (t: number) => void, on: Begins) {
  clears.push({ clear, on });
}
/** launch() says so before it sets anything of the new flight: each clears in the order it registered. */
export function newFlight(begins: Begins, t: number) {
  if (still.on) calmAir(false);
  for (const c of clears)
    if (c.on === "here" || begins === "elsewhere") c.clear(t);
  cutOff = null;
  lastMsgId = -1; // a new Flight counts its messages from the start
}
/** Called once by main.ts, where this code used to stand. */
export function wireSimLink(hooks: SimLinkHooks) {
  ({ sim, renderer, msgEl, vr, noteFlight, arrived } = hooks);
  // A page has such memory only where it is cross-origin isolated (deploy/worker.js), which not every app's web view can be.
  const share = (memory: SharedArrayBuffer | null) => {
    sim.postMessage({ type: "share", memory } satisfies ToSim);
    taker = new Taker(memory);
    console.debug(
      `The flight's state comes ${memory ? "in shared memory" : "by messages"}`,
    );
  };
  try {
    share(window.crossOriginIsolated ? sharedMemory() : null);
  } catch (e) {
    console.warn("No shared memory", e);
    share(null);
  }
  want(0); // (a tab may be opened behind another)
  document.addEventListener("visibilitychange", () => want(0));
  // Where no frames are drawn (a menu, a page still loading), what waits for something goes by states all the same.
  setInterval(() => {
    if (performance.now() - frameAt > 100) take(taker.look());
  }, 100);
  sendAllValues();
  onSimEvent((e) => {
    if (["broken", "tornOff", "split", "destroyed"].includes(e.type))
      brokeAt = performance.now();
  });
  initMessages({
    line: msgEl,
    tell: (text, ms, how) => vr?.tell(text, ms, how),
    busy: () => talking() || captionShown(),
  });
  // A flight the sim can't start never says anything: don't wait behind the loading screen for it.
  sim.addEventListener("error", (e) => {
    if (loadScreen.style.visibility === "visible")
      void stopped("The flight", e.message);
  });
  let up = false;
  // Before main.ts listens: what this page's own sim says of a ship run elsewhere isn't for it.
  sim.addEventListener("message", function simSaid(e) {
    if (!e.isTrusted) return;
    up = true;
    const m = e.data as
      Whole | Block | SavedMsg | AdriftMsg | WordMsg | BackMsg;
    const state = m.type === "whole" || m.type === "block";
    // What is in the memory came before it, and before anything else it says.
    take(taker.look());
    if (state) take(taker.heard(m));
    const word = m.type === "word";
    if (m.type === "back") {
      if (!elsewhere) back?.(m.throttle);
      return e.stopImmediatePropagation();
    }
    // (also of an order from before the ship was run elsewhere, as of a save: nobody else will answer that)
    if (word) heardWord(m.token, m);
    if (word || state || (elsewhere && m.type !== "saved"))
      e.stopImmediatePropagation();
  });
  {
    const lost = renderer.onDeviceLost.bind(renderer);
    renderer.onDeviceLost = (info) => {
      lost(info);
      void stopped("The graphics", info.message || "the device took them away");
    };
    let n = 0; // one error in flight may pass; without a start, or over and over, it won't
    sim.addEventListener("error", (e) => {
      if (up && ++n <= 30) return;
      if (!up) died("The flight could not be loaded");
      void stopped("The flight", e.message || "it could not be loaded");
    });
  }
}
