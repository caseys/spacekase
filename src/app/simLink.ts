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
  ControlInput,
  Depot,
  SavedMsg,
  Snapshot,
  ToSim,
} from "../sim/protocol";
import type * as THREE from "three/webgpu";
import type { VrView } from "../render/vr";
import { cap } from "../ui/bindings";
import { isMobile } from "../ui/mobile";
import { ask } from "../ui/worlds";
import { appMode, editor, loadScreen, snap } from "./ctx";
import { stageStep } from "./nextStep";
import { showLoading } from "./inOut";
import { voice } from "../audio/voice";
import { captionShown, initMessages, sayLine } from "../ui/messages";
import { talking } from "./narrator";
import { hidesMessage, saidNews } from "../gate/page";
import { happened } from "../plugins/commands";
import { isOrder } from "../sim/blackout";
import { onSimEvent } from "../sim/events";
/** What this needs of main.ts, handed in by wireSimLink. */
export interface SimLinkHooks {
  sim: Worker;
  renderer: THREE.WebGPURenderer;
  msgEl: HTMLElement;
  vr: VrView | null;
  noteFlight: () => Promise<void>;
}
let sim: SimLinkHooks["sim"];
let renderer: SimLinkHooks["renderer"];
let msgEl: SimLinkHooks["msgEl"];
let vr: SimLinkHooks["vr"];
let noteFlight: SimLinkHooks["noteFlight"];

/** The flight and the world are saved now, together (what changed in one and in the other, such as a thing handed from ship to ship, must not be saved apart). */
export const saveFlight = () => noteFlight().catch(() => {});
/** The ship on the screen is run by another player's game (src/online/rideAlong.ts): orders go there, and it is shown from there. */
let elsewhere: ((m: ToSim) => void) | null = null;
/** The controls as this page's own sim was last given them, everybody's hands mixed in. */
export let lastInput: ControlInput | null = null;
export function post(m: ToSim) {
  if (elsewhere) elsewhere(m);
  else {
    if (m.type === "input") lastInput = m;
    sim.postMessage(m);
  }
  // (run elsewhere, this page's sim may still be given the ship to run ahead with: src/online/ahead.ts)
  if (m.type === "reset" || m.type === "adopt") {
    flightOver();
    sendAllValues();
  }
}
let depotsSaid: Record<string, Depot> = {};
/** The sim is told what the fuel depots hold whenever that changes by more than a kg. some: only of these sites, the rest as before. */
export function tellDepots(all: Record<string, Depot>, some = false) {
  const next = some ? { ...depotsSaid, ...all } : all;
  const same = (a: Depot, b?: Depot) =>
    !!b && Math.abs(a.fuel - b.fuel) <= 1 && Math.abs(a.room - b.room) <= 1;
  if (
    Object.keys(next).length === Object.keys(depotsSaid).length &&
    Object.entries(next).every(([id, d]) => same(d, depotsSaid[id]))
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
export function hold(on: boolean) {
  held = on;
  postHere({ type: "freeze", on: on || !!elsewhere });
}
/** As if this page's own sim had said it. */
export const simSays = (data: Snapshot | SavedMsg) =>
  sim.dispatchEvent(new MessageEvent("message", { data }));
// What can stop the game for good is said, with a way out, instead of a picture that just stands still.
let broke = false;
async function stopped(what: string, why: unknown) {
  console.error(`Stopped: ${what}`, why);
  showLoading(false); // it would be left up over the question
  if (broke) return;
  broke = true;
  send({ type: "setWarp", rate: 0 });
  const n = await ask(
    `${what} stopped`,
    `Something went wrong (${String((why as Error)?.message ?? why).slice(0, 160)}). Reload to go on from a moment ago.`,
    ["Reload", "Title"],
  );
  await Promise.race([
    noteFlight().catch(() => {}),
    new Promise((r) => setTimeout(r, 2000)),
  ]);
  if (n === 1) location.href = location.pathname;
  else location.reload(); // (at the screen one was on: screens.ts)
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
const withKeys = (said: string) =>
  said.replace(/\{(stage|brake|pitchUp|turn)\}/g, (_, id: string) => {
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
  for (const c of clears)
    if (c.on === "here" || begins === "elsewhere") c.clear(t);
  cutOff = null;
  lastMsgId = -1; // a new Flight counts its messages from the start
}
/** Called once by main.ts, where this code used to stand. */
export function wireSimLink(hooks: SimLinkHooks) {
  ({ sim, renderer, msgEl, vr, noteFlight } = hooks);
  sendAllValues();
  onSimEvent((e) => {
    if (["broken", "tornOff", "split", "destroyed"].includes(e.type))
      brokeAt = performance.now();
  });
  initMessages({
    line: msgEl,
    tell: (text, ms, saying) => vr?.tell(text, ms, saying),
    busy: () => talking() || captionShown(),
  });
  // A flight the sim can't start never says anything: don't wait behind the loading screen for it.
  sim.addEventListener("error", (e) => {
    if (loadScreen.style.visibility === "visible")
      void stopped("The flight", e.message);
  });
  // Before main.ts listens: what this page's own sim still says of a ship run elsewhere isn't for it.
  sim.addEventListener("message", (e) => {
    if (!elsewhere || !e.isTrusted) return;
    e.stopImmediatePropagation();
    if ((e.data as { type?: string })?.type === "snapshot")
      ahead?.(e.data as Snapshot);
  });
  {
    const lost = renderer.onDeviceLost.bind(renderer);
    renderer.onDeviceLost = (info) => {
      lost(info);
      void stopped("The graphics", info.message || "the device took them away");
    };
    let up = false;
    let n = 0; // one error in flight may pass; without a start, or over and over, it won't
    sim.addEventListener("message", () => {
      up = true;
    });
    sim.addEventListener("error", (e) => {
      if (!up || ++n > 30)
        void stopped("The flight", e.message || "it could not be loaded");
    });
  }
}
