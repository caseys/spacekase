import { onSimEvent } from "../sim/events";
import { cap } from "../ui/bindings";
import { hideCard, showCard } from "../ui/cards";
import { craft, earning, live, snap, vr } from "./ctx";
import { landerOf } from "../vessel/lander";
import { atBody } from "../sim/axis";
import { BODIES, TELLUS, surfaceVelocity } from "../sim/bodies";
import type { Snapshot } from "../sim/protocol";
import { groundHeight } from "../terrain/height";
import { breakName, isGear, plainly } from "../vessel/breaking";
import { partDef } from "../vessel/catalog";
import { factsOf } from "../sim/planeMode";
import { dot, len, norm, scale, sub } from "../sim/vec";
import { fromStrip, wayIn } from "../terrain/sites";
import { landingAsks } from "../ui/navCluster";
import { qRotate } from "../sim/vec";
import type { FlightState } from "../plugins/api";
import {
  baseNow,
  canRecover,
  inStory,
  onTheWay,
  recover,
  safeShip,
} from "./safe";
import { marksOf } from "../world/store";
import { goBack } from "./switching";
import { evaSelect } from "./evaControls";
import { wingsOf } from "./vrSeat";
import { stuckNow } from "./wrecks";
import { lostIn } from "../sim/switches";

/**
 * Down on Tellus, or at a base, and still for a few seconds after a touchdown: a card offers to recover the ship there. Once a
 * touchdown; it waits while the clock runs fast, a cut scene plays or the menu is open. A plane still rolling is told
 * to brake: where things are earned, the landing doesn't count till it stands still.
 */

/** The checkpoints a try at coming down is flown again from (openWorld.ts marks them). */
export const APPROACH = "Final approach";
export const DESCENT = "Descent";
export const isRetry = (label: string) =>
  label === APPROACH || label === DESCENT;
export const retryLabel = (label: string) =>
  label === APPROACH ? "Try that landing again" : "Try that descent again";

const CARD = "landed";
const WAIT = 5000;
const ROLL = "rolling";
/** How long it rolls before it is said, ms: a bounce or a touch-and-go is not a landing yet. */
const ROLLS = 2000;
const brake = () =>
  vr?.on
    ? "Brake until you stand still."
    : document.body.classList.contains("touch")
      ? "Hold Brake until you stand still."
      : `Hold ${cap("brake")} until you stand still.`;
let wait: {
  ship: string;
  water: boolean;
  still: number;
  rolling: number;
} | null = null;
let up: string | null = null;
/** The latest touchdown: how hard, and where. A bounce counts with the one before it. */
let touch: {
  t: number;
  sink: number;
  at: ReturnType<typeof runwayNow>;
} | null = null;

/** What the sim has said broke since the ship was last well clear of the ground, and how sound its hull was then. */
let broke: { off: boolean; parts: number[] }[] = [];
let sound = { of: "", strength: 1, came: "" };
/** When it last broke in two: the flight the sim starts for that is the same landing going on. */
let parted = -Infinity;
/** What this landing has broken (null: nothing). cost: off the landing's score; bad: it is one to try again. */
export function hurtNow() {
  if (!snap) return null;
  let off = false;
  let wheels = false;
  let legs = false;
  const inside = new Set<string>();
  const tyres = new Set<number>();
  const dampers = new Set<number>();
  for (const b of broke) {
    if (b.off) off = true;
    else
      for (const i of b.parts) {
        const p = craft.parts[i]; // (just after a split the ship is already the shorter one)
        if (!p) continue;
        const d = partDef(p.def);
        if (snap.broken.includes(i)) {
          if (!isGear(d)) inside.add(plainly(breakName(d)));
          else if (d.tire) wheels = true;
          else legs = true;
        } else if (snap.wheels?.[i]?.flat) tyres.add(i);
        else if (d.kind === "leg" && !d.tire) dampers.add(i);
      }
  }
  const dented = (snap.strength ?? 1) < sound.strength - 0.001;
  const all = [
    { is: off, cost: 60, says: "Parts came off." },
    { is: wheels, cost: 50, says: "The wheels folded." },
    { is: legs, cost: wheels ? 0 : 50, says: "The legs folded." },
    { is: dented, cost: 30, says: "The hull is dented." },
    { is: inside.size, cost: 30, says: `${[...inside].join(", ")} broke.` },
    {
      is: tyres.size,
      cost: 10,
      says: tyres.size > 1 ? `${tyres.size} tyres burst.` : "A tyre burst.",
    },
    {
      is: dampers.size,
      cost: 10,
      says:
        dampers.size > 1
          ? `${dampers.size} legs' dampers are spent.`
          : "A leg's damper is spent.",
    },
  ].filter((x) => x.is);
  if (!all.length) return null;
  const folded = wheels || legs;
  return {
    cost: all.reduce((n, x) => n + x.cost, 0),
    off,
    bad: off || folded,
    more: off || folded || dented || inside.size > 0,
    says: all.map((x) => x.says).join(" "),
  };
}
/** m over the ground. */
export function highAbove(s: Snapshot) {
  const B = BODIES[s.body];
  return (
    len(s.r) -
    B.radius -
    groundHeight(B.id, norm(atBody(B, s.t, s.r)), B.radius)
  );
}
/** What it already had broken under it, for the card: none of this landing's doing. */
function cameOn(s: Snapshot) {
  let wheels = false;
  let legs = false;
  let tyres = false;
  craft.parts.forEach((p, i) => {
    const d = partDef(p.def);
    if (s.broken.includes(i) && isGear(d)) {
      if (d.tire) wheels = true;
      else legs = true;
    } else if (d.tire && s.wheels?.[i]?.flat) tyres = true;
  });
  const on = [
    wheels && "folded wheels",
    legs && "folded legs",
    tyres && "burst tyres",
  ].filter(Boolean);
  return on.length ? ` It came in on ${on.join(" and ")}.` : "";
}
/** Up and clear, or another ship or flight: what broke before is no part of the landing to come. */
function sinceAloft() {
  if (!snap || !live?.active) return;
  const of = `${snap.gen} ${live.active.id}`;
  const aloft = !snap.ground && snap.mode === "flight" && highAbove(snap) > 15;
  if (sound.of === of && !aloft) return;
  const same = sound.of.endsWith(` ${live.active.id}`);
  if (same && !aloft && performance.now() - parted < 10_000) {
    sound.of = of;
    broke = broke.filter((b) => b.off); // (part numbers from before mean nothing in what goes on)
  } else {
    sound = { of, strength: snap.strength ?? 1, came: cameOn(snap) };
    broke = [];
  }
  parted = -Infinity;
}

interface Place {
  right: number;
  along: number;
  half: number;
  wide: number;
}
const onIt = (p: Place) =>
  Math.abs(p.right) <= p.wide && Math.abs(p.along) <= p.half;
const part = (x: number) => Math.max(0, Math.min(1, x));
/** A plane's landing by a runway, of 100: 40 for how soft, 30 for how near the centre line, 30 for stopping on the runway. */
function scored() {
  const stop = runwayNow();
  const at = touch?.at;
  if (!snap?.plane || !at || !stop || Math.hypot(at.right, at.along) > 3000)
    return null;
  const hurt = hurtNow();
  const score = Math.max(
    0,
    Math.round(
      40 * part((6 - touch!.sink) / 5) +
        (onIt(at)
          ? 30 * part(1 - (Math.abs(at.right) - 1) / (at.wide - 1))
          : 0) +
        (onIt(stop) ? 30 : 0) -
        (hurt?.cost ?? 0),
    ),
  );
  const where = onIt(at)
    ? `${Math.round(Math.abs(at.right))} m off the centre line`
    : "off the runway";
  return {
    score,
    good: score >= 60 && onIt(stop) && !hurt?.bad,
    text: `Touched down at ${touch!.sink.toFixed(1)} m/s, ${where}. Stopped ${onIt(stop) ? "on the runway" : "off the runway"}.${hurt ? ` ${hurt.says}` : ""}`,
  };
}
/** Where the latest try at coming down began. (openWorld.ts drops it once the ship is up again.) */
export const retryMark = () =>
  marksOf(live.world.revert)
    .filter((m) => isRetry(m.label))
    .at(-1) ?? null;
/** Harder than this ship takes with room to spare. */
function hard(sink: number) {
  const safe =
    snap && landerOf(craft, snap, lostIn(snap.switches))?.stages[0]?.safe;
  return !!safe && sink > 0.7 * safe;
}
/** The way back to where this try at coming down began, if there is one. */
export function again(id: string) {
  // (none in the story, where there is one way on: back to the radio)
  if (safeShip() || inStory() || live.world.revert?.vessel !== id) return null;
  const mark = retryMark();
  if (!mark) return null;
  return {
    label: retryLabel(mark.label),
    act() {
      up = null;
      void goBack(mark); // (where going back is locked, it says why)
    },
  };
}

/** Where the flown ship is against the nearest runway, and how fast it comes down; null: no runway, or not in flight. */
export function runwayNow() {
  if (!snap) return null;
  const B = BODIES[snap.body];
  const up = norm(snap.r);
  const over = sub(snap.v, surfaceVelocity(B, snap.r));
  const vDown = -dot(over, up);
  const at = fromStrip(
    snap.body,
    norm(atBody(B, snap.t, snap.r)),
    B.radius,
    atBody(B, snap.t, sub(over, scale(up, -vDown))),
  );
  return at && { ...at, vDown, speed: len(over) };
}

/** The same, worked out a few times a second: enough for what is said, and it need not be looked for every frame. */
let seen: { at: number; gen: number; is: ReturnType<typeof runwayNow> } | null =
  null;
export function runwayLately() {
  if (!snap) return null;
  const at = performance.now();
  if (!seen || at - seen.at > 250 || seen.gen !== snap.gen)
    seen = { at, gen: snap.gen, is: runwayNow() };
  return seen.is;
}

/** Further than this, m, or higher, no runway is what a plane is flying to. */
const FAR = 40_000;
const HIGH = 5000;
/** The way in to the nearest runway for the plane flown; null: none near, or it has no wheels to land on. */
export function wayHome() {
  const at = snap && factsOf(craft)?.wheels && runwayLately();
  if (!at) return null;
  const high = len(snap!.r) - BODIES[snap!.body].radius - at.ground;
  return high < HIGH && Math.hypot(at.along, at.right) < FAR
    ? wayIn(at, high, at.speed)
    : null;
}

/** For the flight state: what the panel's RUNWAY and LAND lines say, and how much of a runway is ahead of a plane rolling on one. */
export function fieldNow(
  height: number,
): Pick<FlightState, "runway" | "land" | "runway_left"> {
  const none = { runway: null, land: null, runway_left: null };
  const plane = snap?.plane;
  if (!snap || !plane) return none;
  const B = BODIES[snap.body];
  if (plane.rolls) {
    const nose = qRotate(snap.q, [0, 1, 0]);
    const at = fromStrip(
      snap.body,
      norm(atBody(B, snap.t, snap.r)),
      B.radius,
      atBody(B, snap.t, scale(nose, 100)), // (long enough for its way to be taken)
    );
    // (on it, and pointing along it)
    const on =
      at &&
      Math.abs(at.right) <= at.wide &&
      Math.abs(at.along) <= at.half &&
      at.off < 0.5;
    return { ...none, runway_left: on ? at.half - at.along : null };
  }
  const up = norm(snap.r);
  return {
    ...none,
    runway: snap.ground ? null : wayHome(),
    land: landingAsks({
      plane,
      radar: height,
      verticalSpeed: dot(snap.v, up),
      surfaceSpeed: len(sub(snap.v, surfaceVelocity(B, snap.r))),
    }),
  };
}

export function watchLandings(busy: () => boolean) {
  onSimEvent((e) => {
    if (e.type === "split") parted = performance.now();
    if (e.type === "tornOff" || e.type === "split")
      broke.push({ off: true, parts: [] });
    else if (e.type === "broken") broke.push({ off: false, parts: e.parts });
    if (e.type === "touchdown" && live?.active) {
      wait = { ship: live.active.id, water: e.water, still: 0, rolling: 0 };
      const t = performance.now();
      const bounce = touch && t - touch.t < 6000 ? touch : null;
      touch = {
        t,
        sink: Math.max(e.speed, bounce?.sink ?? 0),
        at: bounce ? bounce.at : runwayNow(),
      };
    } else if (e.type === "liftoff" || e.type === "destroyed") {
      wait = touch = null;
      hideCard(CARD);
      hideCard(ROLL);
    }
  });
  setInterval(() => {
    sinceAloft();
    const id = live?.active?.id;
    if (up && (up !== id || !canRecover() || stuckNow() || onTheWay())) {
      up = null;
      hideCard(CARD);
    }
    if (!wait) return hideCard(ROLL);
    if (wait.ship !== id || (snap && snap.body !== TELLUS.id && !baseNow())) {
      wait = null;
      return;
    }
    if (!canRecover()) {
      wait.still = 0; // still bouncing or sliding
      if (!snap?.ground || !earning.on || !wingsOf(craft)) {
        wait.rolling = 0;
        return hideCard(ROLL);
      }
      wait.rolling ||= performance.now();
      if (performance.now() - wait.rolling >= ROLLS && wait.rolling > 0) {
        wait.rolling = -1; // (said once a roll)
        showCard(ROLL, { title: "Down", text: brake(), buttons: [] });
      }
      return;
    }
    hideCard(ROLL);
    const now = performance.now();
    wait.still ||= now;
    if (now - wait.still < WAIT || busy() || (snap?.effWarp ?? 1) > 1) return;
    if (onTheWay()) return; // (recovery was chosen: not asked again)
    // One that can't go on has its own card (wrecks.ts): one question is enough.
    if (stuckNow()) {
      wait = null;
      return;
    }
    const water = wait.water;
    wait = null;
    up = id!;
    const marks = water ? null : scored();
    // In the story each says where it leads: back to the Radio Shack, or on foot from here.
    const told = inStory();
    const aboard = snap?.crew.aboard[0]?.id;
    const hurt = hurtNow();
    const lost = !!live.active?.state.lost?.length;
    // Offered after a landing that could be done better.
    const bad = marks ? !marks.good : !!hurt?.more || hard(touch?.sink ?? 0);
    const retry = bad ? again(id) : null;
    showCard(CARD, {
      title: marks
        ? `Landed: ${marks.score} of 100`
        : lost
          ? "Rough landing"
          : water
            ? "Splashed down"
            : "Landed",
      text:
        (marks
          ? marks.text
          : hurt
            ? hurt.says
            : lost
              ? "It has lost parts."
              : retry
                ? "A hard one."
                : "Well done!") +
        // (lost in the air, say: no part of this landing's damage)
        (lost && !hurt?.off && (marks || hurt) ? " It has lost parts." : "") +
        sound.came +
        " Recover it here?" +
        (told ? " It costs nothing." : ""),
      buttons: [
        ...(retry ? [retry] : []),
        {
          label: told ? "Recover, back to the Radio Shack" : "Recover",
          act: () => void recover(),
        },
        told && aboard
          ? { label: "Get out here", act: () => evaSelect(aboard) }
          : { label: "Keep flying", act: () => (up = null) },
      ],
    });
  }, 250);
}
