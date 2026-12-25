/**
 * The master alarm as the player meets it (what raises one: sim/alarm.ts): a grid of lights, one for each thing that can
 * go wrong, on the Environment card and on a cabin screen, and the sound until each is silenced. A light stays lit while
 * its fault lasts, silenced or not. In the cabin the airlock's red and yellow sweep round while it sounds.
 */
import { cockpitSound } from "../audio/cockpit";
import { alarmShade } from "../render/alarmShade";
import {
  Alarms,
  type AlarmBoard,
  type AlarmKind,
  type Sounding,
} from "../sim/alarm";
import {
  appMode,
  browsing,
  camera,
  cockpit,
  environment,
  menu,
  mobileUI,
  snap,
  vr,
} from "./ctx";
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

let shade: ReturnType<typeof alarmShade> | null = null;

/** Once a frame. */
export function tickMasterAlarm() {
  const s = appMode === "flight" && !browsing ? snap : null;
  if (s && s.gen !== gen) {
    gen = s.gen; // another ship, or this one anew
    silenced.clear();
    seen.clear();
    own.reset();
  }
  const list = (from: string, alarms: Sounding[] | undefined) =>
    (alarms ?? []).map((a) => ({ ...a, id: `${from}${a.n}` }));
  on =
    s && s.mode !== "destroyed"
      ? [...list("sim", s.alarms), ...list("page", own.snap().alarms)]
      : [];
  const news = on.filter((a) => a.n && !seen.has(a.id));
  for (const a of news) seen.add(a.id);
  const cabin = !!on.length && inside();
  // A headset outside the ship has nothing to press: told once, sounded once.
  const unpressable = !!vr?.on && !inside();
  if (news.length) {
    fresh++;
    rang = -Infinity;
    if (!inside()) mobileUI.unfold(environment.root);
    if (unpressable) vr!.tell(news.map((a) => a.text).join(" · "));
  }
  board = lights();
  const loud = on.some((a) => !quiet(a));
  const now = performance.now();
  if (loud && !menu.open && now - rang > (unpressable ? Infinity : AGAIN)) {
    rang = now;
    cockpitSound("alarm");
  }
  if (loud && cabin) {
    shade ??= alarmShade(0.4); // (light: the lights on the screens must read)
    (vr?.on ? camera : cockpit.camera).getWorldPosition(shade.position);
    cockpit.scene.worldToLocal(shade.position);
    cockpit.scene.add(shade);
  } else shade?.removeFromParent();
}
