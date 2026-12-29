/**
 * The master alarm as the player meets it (what raises one: sim/alarm.ts): a grid of lights, one for each thing that can
 * go wrong, on the Environment card and on a cabin screen, and the sound until each is silenced. A light stays lit while
 * its fault lasts, silenced or not. In the cabin the airlock's red and yellow sweep round while it sounds.
 */
import * as THREE from "three/webgpu";
import { cabinPanel, cockpitSound } from "../audio/cockpit";
import { alarmShade } from "../render/alarmShade";
import {
  Alarms,
  type AlarmBoard,
  type AlarmKind,
  type Sounding,
} from "../sim/alarm";
import { appMode, browsing, camera, cockpit, menu, snap, vr } from "./ctx";
import { inside } from "./viewState";

/** ms between soundings while something is not silenced. */
const AGAIN = 3000;

const LIGHTS: { id: string; label: string; kinds: AlarmKind[] }[] = [
  { id: "power", label: "Power", kinds: ["power"] },
  { id: "heat", label: "Heat", kinds: ["heat"] },
  { id: "fuel", label: "Fuel", kinds: ["leak"] },
  { id: "air", label: "Cabin air", kinds: ["air"] },
  { id: "damage", label: "Damage", kinds: ["damage", "implosion"] },
  { id: "radiation", label: "Radiation", kinds: ["radiation"] },
];

/** The alarms the page raises itself (radiation is counted here, not in the sim). */
const own = new Alarms();
const unwarped = { warp: 1, warpTarget: null, stopped: "" }; // (whoever raises one stops warp)
export const pageAlarm = (kind: AlarmKind, key: string, text: string) =>
  void own.raise(unwarped, kind, key, text);
export const pageAlarmOver = (key: string) => own.clear(key);

interface On extends Sounding {
  /** Which of the two counted it: their numbers are their own. */
  id: string;
}
let on: On[] = [];
const silenced = new Set<string>();
const seen = new Set<string>();
let gen = -1;
let fresh = 0;
let rang = -Infinity;

/** (n 0: it was so already when the ship was loaded, and doesn't sound again.) */
const quiet = (a: On) => !a.n || silenced.has(a.id);

function lights(): AlarmBoard {
  const cells = LIGHTS.map(({ id, label, kinds }) => {
    const mine = on.filter((a) => kinds.includes(a.kind));
    const loud = mine.filter((a) => !quiet(a));
    const a = loud.at(-1) ?? mine.at(-1);
    return { id, label, text: a?.text ?? null, muted: !!a && !loud.length };
  });
  return { cells, fresh, silence };
}
function silence(light: string) {
  const kinds = LIGHTS.find((l) => l.id === light)?.kinds;
  for (const a of on) if (kinds?.includes(a.kind)) silenced.add(a.id);
  board = lights();
}
/** All that sounds now, silenced. */
export const hush = () => LIGHTS.forEach((l) => silence(l.id));
let board = lights();
/** The lights as of this frame. */
export const alarmBoard = () => board;

const panel = new THREE.Vector3();
let shade: ReturnType<typeof alarmShade> | null = null;
/** Its light in the cabin. (Light: the lights on the screens must read.) */
const light = () => (shade ??= alarmShade(0.4));
/** With that light on, for what draws the cabin to have its shaders built. */
export function withAlarm(draw: () => void) {
  const on = !!light().parent;
  if (!on) cockpit.scene.add(light());
  draw();
  if (!on) light().removeFromParent();
}
const NONE: Sounding[] = [];
/** How many of `on` are the sim's: they come first. */
let sims = 0;
/** Are these what `on` was made from? */
function same(sim: Sounding[], page: Sounding[]) {
  if (sims !== sim.length || on.length !== sim.length + page.length)
    return false;
  for (let i = 0; i < on.length; i++) {
    const a = i < sims ? sim[i] : page[i - sims];
    const b = on[i];
    if (a.n !== b.n || a.kind !== b.kind || a.text !== b.text) return false;
  }
  return true;
}

/** These from now on; which of them are new. */
function taken(sim: Sounding[], page: Sounding[]): Sounding[] {
  const list = (from: string, alarms: Sounding[]) =>
    alarms.map((a) => ({ ...a, id: `${from}${a.n}` }));
  sims = sim.length;
  on = [...list("sim", sim), ...list("page", page)];
  const news = on.filter((a) => a.n && !seen.has(a.id));
  for (const a of news) seen.add(a.id);
  board = lights();
  return news;
}

/** Once a frame: the lights are worked out when an alarm comes or goes, and nothing is done while there is none. */
export function tickMasterAlarm() {
  // (every frame, alarm or none: all that is heard from the panel goes by this)
  cabinPanel(inside() ? cockpit.panelPlace(panel) : null);
  const s = appMode === "flight" && !browsing ? snap : null;
  if (s && s.gen !== gen) {
    gen = s.gen; // another ship, or this one anew
    silenced.clear();
    seen.clear();
    own.reset();
    sims = -1; // (looked at anew)
  }
  const there = s && s.mode !== "destroyed" ? s : null;
  const sim = there?.alarms ?? NONE;
  const page = there && own.size ? own.snap().alarms! : NONE;
  const news = same(sim, page) ? NONE : taken(sim, page);
  if (!on.length) return void shade?.removeFromParent();
  const cabin = !!on.length && inside();
  // A headset outside the ship has nothing to press: told once, sounded once.
  const unpressable = !!vr?.on && !inside();
  if (news.length) {
    fresh++;
    rang = -Infinity;
    if (unpressable) vr!.tell(news.map((a) => a.text).join(" · "));
    board = lights();
  }
  const loud = on.some((a) => !quiet(a));
  const now = performance.now();
  if (loud && !menu.open && now - rang > (unpressable ? Infinity : AGAIN)) {
    rang = now;
    cockpitSound("alarm");
  }
  if (loud && cabin) {
    const { position } = light();
    (vr?.on ? camera : cockpit.camera).getWorldPosition(position);
    cockpit.scene.worldToLocal(position);
    cockpit.scene.add(light());
  } else shade?.removeFromParent();
}
