/** The crew outside (EVA): their keys, who goes out and comes in, what they can do there, and their menu. */
import { RUNS } from "../sim/gait";
import type { Command } from "../plugins/api";
import { stopped } from "../gate/asks";
import { askedAbout } from "../gate/before";
import { register } from "./presence";
import { padSticks } from "../ui/gamepad";
import { type Compiled, RAFT, type CCrew, attachedAt } from "../vessel/craft";
import {
  alike,
  type Vec3,
  type Quat,
  cross,
  len,
  dot,
  qAxisAngle,
  scale,
  qmul,
  norm,
  qRotate,
  sub,
  add,
} from "../sim/vec";
import {
  type EvaAct,
  type EvaInput,
  type EvaSnap,
  type Snapshot,
} from "../sim/protocol";
import * as THREE from "three/webgpu";
import {
  handClimb,
  terrains,
  footmarks,
  keys,
  pod,
  setLastInput,
  snap,
  intro,
  evaId,
  float,
  vr,
  rocket,
  setStayInside,
  menu,
  appMode,
  partMenu,
  scene,
  craft,
  live,
  pad,
  camera,
  crewView,
  fleet,
  control,
  mapMode,
  welder,
  chase,
  cutScenes,
  setIntro,
  targetShip,
  radiation,
  setZoomIn,
  setCutScenes,
  setShots,
  notebook,
  setEvaId,
  setTargetPart,
  setTargetShip,
  setOpening,
} from "./ctx";
import { send, showMsg, releaseMsg, onFlight } from "./simLink";
import { otherSeat } from "./otherSeat";
import { seesSelf } from "./vrSeat";
import {
  inside,
  setWarp,
  camQ,
  camFrame,
  camOrbits,
  gMeter,
} from "./viewState";
import { online } from "./online";
import { theFrame } from "./framePose";
import { crewMember, ableLevel, isGuest, credit } from "../crew/roster";
import { sickOf } from "../crew/warmth";
import { BODIES, surfaceVelocity } from "../sim/bodies";
import { leaveFloat, endFloat, startFloat } from "./afloat";
import { story } from "./story";
import { buildHere, buildHereLabel } from "./builderMap";
import { onSimEvent } from "../sim/events";
import { audio } from "../audio/engine";
import { askPredictor } from "./targeting";
import { type Track, carryOn } from "../sim/idle";
import { partDef } from "../vessel/catalog";
import { fmtDist } from "../ui/hud";
import { surely, outAgain, wayNow } from "./goOut";
import { atBody, atWorld, worldToFixed } from "../sim/axis";
import { type Placed } from "../terrain/sites";
import { surfaceHeight, surfaceNormal } from "../terrain/height";
import { OutsideStance } from "../render/vrOutside";
import { VrSuit, outsideSticks } from "../render/vrSuit";
import { Scenes } from "./scenes";
import { moneyShots } from "./shots";
import { columned } from "../ui/column";
import { EvaUI, climbs } from "../ui/eva";
import { HullGrab } from "./hullGrab";
import { type WayIn } from "../world/boarding";
import type { Idle } from "../world/live";
import { PACK_DV, CLIMB, suitAir, RISE } from "../sim/eva";
import { AIR_DAY } from "../sim/aboard";
import { isBeacon } from "../world/castaways";
import { type Still } from "../render/crewView";
import { inflating } from "../render/raft";
import {
  sitting,
  hanging,
  stand,
  HALF,
  exitOf,
  PACK_ACC,
} from "../sim/evaPose";
import { baseOf } from "../vessel/dock";
import { type CrewAction } from "../plugins/api";
import { footstep } from "../audio/suit";
import { down, keysOf, type ActionId } from "../ui/bindings";
import { radioShack } from "./shack";
import { leaveCockpit } from "./cabin";
import { chooseSite, newSite, addSite, noSiteOn } from "./ownShips";
import { taught } from "./jobs";
import { stuck, resume } from "./switching";
import { buildAt } from "./builderMap";
import { alone, pauseWorld } from "./openWorld";
import { launchShip } from "./controls";
import { toggleMap } from "./keyboard";
import {
  evaField,
  canFound,
  found,
  crewExtras,
  doExtra,
  evaButtons,
  crewMenu,
} from "./evaMenus";
import { ownSites } from "./worldNow";
import { showLoading, toggleInside } from "./inOut";
import { v3 } from "./frameTools";
import { shipsNear } from "./frameShips";
import { underfoot, DUST_COLOR } from "./evaPlace";

/** g felt from which a face shows the strain. */
const STRAINS = 3;

/** Sent out, and to be taken over once the sim has them outside. */
export let evaWant: string | null = null;
export const setEvaWant = (v: typeof evaWant) => (evaWant = v);
export let vrOutside!: OutsideStance;
export let vrSuit!: VrSuit;

/** Come in from outside: if it was by an airlock, they are floating in it. */
export let lockIn: string | null = null;
/** What the sim was last told of the one outside. */
export let evaSent: EvaInput | null = null;
export const setEvaSent = (v: typeof evaSent) => (evaSent = v);
let evaRoll = 0;
let evaLookT = 0;
let evaPuffT = 0;
/** The jump button is down: since when, and when it was last seen so (performance.now(), as the events' own times are). */
let jumpDown: { from: number; seen: number; missed?: true } | null = null;
/** When the key for it went down, by the event: null, it is up. */
let jumpKey: number | null = null;
const jumpsBy = (code: string) =>
  keysOf("jump").some((c) => [c, `${c}Left`, `${c}Right`].includes(code));
/** The jump button is up again, after so many s: that, not when a frame comes to see it, is how far the jump goes. */
function jumpLet(held: number) {
  if (!jumpDown) return;
  jumpDown = null;
  if (!evaId || !evaSent) return;
  evaSent = { ...evaSent, jump: false };
  send({ type: "evaInput", id: evaId, ...evaSent, held });
}

/** In the person's menu, with whatever is lit: the rest is in their palette ("More"). */
export const MENU_KEYS = new Set(["B", "F", "P", "X", "I", "L"]);
let shipCam: { az: number; el: number; dist: number } | null = null;
export function evaSnap(): EvaSnap | null {
  return snap?.crew.out.find((o) => o.id === evaId) ?? null;
}
export let evaUI!: EvaUI;
export let hullGrab!: HullGrab;
export const evaDo = (act: EvaAct, id = evaId) => {
  // (the button is down as they jump: said at once, as in a slow frame the next word comes too late for a held jump)
  if (act === "jump" && id && id === evaId && evaSent) {
    const from = jumpKey ?? performance.now();
    jumpDown = { from, seen: from };
    evaSent = { ...evaSent, jump: true };
    send({ type: "evaInput", id, ...evaSent });
  }
  if (id) send({ type: "eva", id, act });
};

/** Somebody aboard goes out, by the way there is now. */
function sendOut(id: string) {
  const way = surely(id);
  // In an airlock they leave from where they float; anywhere else they take a seat first, and go by its hatch.
  if (!(float.id === id && partDef(craft.parts[float.part].def).airlock))
    leaveFloat();
  evaWant = id;
  evaDo(way, id);
}
/** The most real time one move_to takes, ms (as wait_until), and the farthest it sets out for, m. */
const STRIDE = 15_000;
const TOO_FAR = 500;
/** The longest climb_in waits to be over on another ship, ms. */
const BOARDING = 12_000;
/** Whoever move_to is taking somewhere: stepped by evaControls, with the input the keys give. */
let going: { id: string; step(): void } | null = null;

interface Spot {
  r: Vec3;
  v: Vec3;
}
interface Goal {
  /** Where it is now; null: it is gone. */
  at(o: EvaSnap): Spot | null;
  /** d: from them to it. */
  there(o: EvaSnap, d: Vec3): boolean;
  say: string;
}

const WAYS = /^(?:(?:ahead|back|right|left)\s+\d+(?:\.\d+)?\s*m?[\s,]*)+$/;

/** So far ahead and to the right of them, as they face now. */
function offsetGoal(o: EvaSnap, to: string): Goal {
  const s = snap!;
  const up = o.weightless ? qRotate(o.q, [0, 1, 0]) : norm(o.r);
  const face = qRotate(o.q, [0, 0, 1]);
  const fwd = norm(sub(face, scale(up, dot(face, up))));
  const right = cross(fwd, up);
  let d: Vec3 = [0, 0, 0];
  for (const [, way, m] of to.matchAll(/(ahead|back|right|left)\s+([\d.]+)/g)) {
    const by = way === "back" || way === "left" ? -Number(m) : Number(m);
    d = add(d, scale(way === "ahead" || way === "back" ? fwd : right, by));
  }
  const spot = add(o.r, d);
  const name = crewMember(o.id)?.name ?? "They";
  // With no weight it stays put beside the ship; else on the ground, which turns.
  const beside = sub(spot, s.r);
  const pf = atBody(BODIES[o.body], s.t, spot);
  return {
    at: (o) => {
      if (o.weightless) return { r: add(snap!.r, beside), v: snap!.v };
      const r = atWorld(BODIES[o.body], snap!.t, pf);
      // (how high they are is their own affair)
      const n = norm(o.r);
      return {
        r: sub(r, scale(n, dot(sub(r, o.r), n))),
        v: surfaceVelocity(BODIES[o.body], r),
      };
    },
    there: (o, d) => o.mode !== "ladder" && len(d) < 0.7,
    say: `${name} is there`,
  };
}

/** Is a seat of this part of theirs free for them? (An airlock has none to take.) */
function roomIn(i: Idle, part: number, id: string) {
  const p = i.craft?.parts[part];
  const def = p && partDef(p.def);
  const taken = (i.v.state.crew?.aboard ?? []).filter(
    (c) => c.part === part && c.id !== id,
  );
  return !!def && (!def.crew || taken.length < def.crew.seats);
}

/** A hatch of the ship flown (of this part, or the nearest), or the nearest of another of one's own ships. */
function hatchGoal(o: EvaSnap, to: string): Goal {
  const numbered = /^hatch(?:\s+(\d+))?$/.exec(to);
  const flown = live.active?.name.toLowerCase();
  const other =
    numbered || to === flown
      ? null
      : [...live.idle.values()].find((i) => i.v.name.toLowerCase() === to);
  if (other === undefined)
    throw new Error(
      `"${to}" is neither "hatch", a ship of this world, nor metres such as "ahead 10"`,
    );
  if (!other && snap!.mode === "destroyed")
    throw new Error("There is no ship to go to");
  /** The ship as it is now. */
  const ship = () => {
    const s = snap!;
    if (!other) {
      const bottoms = s.gear ? craft.bottom : craft.bottomStowed;
      return {
        c: craft,
        stage: s.stageIdx,
        base: bottoms[s.stageIdx],
        pose: { body: s.body, r: s.r, v: s.v, q: s.q },
      };
    }
    const i = live.idle.get(other.v.id);
    if (!i?.craft) return null;
    return {
      c: i.craft,
      stage: i.v.state.stageIdx,
      base: baseOf(i.craft, i.v.state),
      pose: live.pose(i, s.t),
    };
  };
  /** Just outside the hatch of a part, where their middle goes; null: it has none. */
  const outside = (x: NonNullable<ReturnType<typeof ship>>, part: number) => {
    const p = x.c.parts[part];
    const e = p && attachedAt(x.c, p.seg, x.stage) ? exitOf(p) : null;
    if (!e) return null;
    const at = sub(add(e.at, scale(e.out, 0.7)), [0, x.base, 0]);
    return { r: add(x.pose.r, qRotate(x.pose.q, at)), v: x.pose.v };
  };
  const now = ship();
  if (now?.pose.body !== o.body) throw new Error("That ship is too far away");
  const near = now.c.parts
    .flatMap((_, part) => {
      // (on another ship, only where there is room for them)
      if (other && !roomIn(other, part, o.id)) return [];
      const spot = outside(now, part);
      return spot ? [{ part, d: len(sub(spot.r, o.r)) }] : [];
    })
    .sort((a, b) => a.d - b.d);
  const part = numbered?.[1] ? Number(numbered[1]) : near[0]?.part;
  if (!near.some((x) => x.part === part))
    throw new Error(
      numbered?.[1]
        ? `Part ${numbered[1]} has no hatch`
        : other
          ? `There is no free seat in ${other.v.name}`
          : "That ship has no hatch",
    );
  const name = crewMember(o.id)?.name ?? "They";
  return {
    at: () => {
      const x = ship();
      return x && outside(x, part);
    },
    there: (o, d) =>
      other ? otherSeat(o).i?.v.id === other.v.id : o.hatch && len(d) < 4,
    say: `${name} is at the hatch${other ? ` of ${other.v.name}` : ""}`,
  };
}

/**
 * Takes them there in a straight line, by walking, climbing a ladder in reach or the jetpack, then stops them.
 * Resolves with what happened, after STRIDE at most.
 */
function walkTo(id: string, goal: Goal): Promise<string> {
  const gen = snap!.gen;
  const until = performance.now() + STRIDE;
  return new Promise((done, fail) => {
    let ending: { say: string; ok: boolean; by: number } | null = null;
    let acted = 0;
    let pushed = false;
    let mark: Vec3 | null = null;
    let markT = 0;
    const end = (say: string, ok: boolean) => {
      going = null;
      clearTimeout(late);
      send({
        type: "evaInput",
        id,
        move: [0, 0, 0],
        climb: 0,
        run: false,
        face: null,
      });
      evaSent = null;
      if (ok) done(say);
      else fail(new Error(say));
    };
    // (no snapshots, no steps)
    const late = setTimeout(
      () => end("The game didn't move on: try again", false),
      STRIDE + 3000,
    );
    const stop = (say: string, ok: boolean) =>
      (ending = {
        say,
        ok,
        by: Math.min(performance.now() + 5000, until + 2000),
      });
    /** A key pressed once, not again before the sim has answered. */
    const press = (act: EvaAct) => {
      if (performance.now() < acted) return;
      acted = performance.now() + 600;
      evaDo(act, id);
    };
    const step = () => {
      const s = snap;
      const o = s?.crew.out.find((x) => x.id === id);
      if (s?.gen !== gen || !o) return end("They are no longer outside", false);
      const g = goal.at(o);
      if (!g) return end("The ship they were going to is gone", false);
      if (o.line && !ending) {
        const fast = add(s.r, qRotate(s.q, o.line.at));
        if (len(sub(g.r, fast)) > o.line.long - 1)
          return end(
            `On the line, which reaches ${o.line.long} m: disconnect first (open_menu with their name, then answer_question "Disconnect"; if it offers "Take over" instead, press that and open the menu again)`,
            false,
          );
      }
      const up = o.weightless ? qRotate(o.q, [0, 1, 0]) : norm(o.r);
      const d = sub(g.r, o.r);
      const high = dot(d, up);
      const flat = sub(d, scale(up, high));
      const off = len(flat);
      const rel = sub(o.v, g.v);
      const weight = o.weightless ? 0 : BODIES[o.body].mu / dot(o.r, o.r);
      const jets = o.pack && o.dv > 0 && weight < PACK_ACC;
      if (!ending) {
        const was = sub(o.r, g.r);
        if (!mark || len(sub(was, mark)) > 0.5) {
          mark = was;
          markT = s.t;
        }
        const short = `${len(d).toFixed(0)} m`;
        if (goal.there(o, d))
          stop(
            o.mode === "free" && !o.weightless
              ? `${goal.say}, but in the air: they fall as time passes`
              : goal.say,
            true,
          );
        else if (o.weightless && o.dv <= 0)
          stop(`The jetpack is empty, ${short} short`, false);
        else if (s.t - markT > 6)
          stop(
            `Stuck ${short} short: move_to goes straight, and doesn't go round obstacles or find ladders`,
            false,
          );
        else if (performance.now() > until)
          stop(`${short} still to go: call move_to again`, true);
      }
      let move: Vec3 = [0, 0, 0];
      let climb = 0;
      let run = false;
      if (ending) {
        if (o.mode === "free" && o.weightless && jets)
          move = scale(rel, -2 / PACK_ACC);
        const still =
          o.mode === "ground" || o.mode === "swim"
            ? len(o.gv) < 0.15
            : !(o.mode === "free" && o.weightless && jets) || len(rel) < 0.15;
        if (still || performance.now() > ending.by) {
          // (holding still by the ship, as the key does)
          if (pushed && o.mode === "free" && o.weightless) evaDo("match", id);
          return end(ending.say, ending.ok);
        }
      } else if (o.mode === "ladder") {
        if (o.weightless) press("grab");
        else climb = high > 0.3 && off < 3 ? 1 : -1;
      } else if (o.mode === "ground" || o.mode === "swim") {
        if (off > 0.2) move = scale(norm(flat), Math.min(1, off));
        run = off > 10;
        if (high > 1.5 && o.grab) press("grab");
        else if (high > 1.5 && off < 3 && weight < PACK_ACC) {
          if (!o.pack) press("pack");
          else move = add(move, up);
        }
      } else if (o.mode === "free") {
        if (o.weightless && !o.pack) press("pack");
        else if (jets) {
          const want = scale(norm(d), Math.min(3, len(d) * 0.8));
          move = add(
            scale(sub(want, rel), 2 / PACK_ACC),
            scale(up, weight / PACK_ACC),
          );
          pushed = true;
        }
      }
      if (len(move) > 1) move = norm(move);
      send({ type: "evaInput", id, move, climb, run, face: null });
    };
    // (a grip the keys had would pull them back to it afterwards)
    hullGrab.release(id);
    going = { id, step };
  });
}

/** The commands go_outside, move_to and climb_in: somebody of the ship flown, by name. */
export function evaCommands(flown: () => Snapshot): Command[] {
  const name = { type: "string", description: "Their name" } as const;
  const find = (list: { id: string; name?: string }[], who: unknown) => {
    const want = (who as string).trim().toLowerCase();
    return list.find(
      (c) => (c.name ?? crewMember(c.id)?.name ?? "").toLowerCase() === want,
    )?.id;
  };
  return [
    {
      name: "go_outside",
      description:
        "Send somebody aboard out through the hatch, as the button in their menu does: onto the ground or a ladder, or into space. In the air of a falling ship they bail out.",
      input: { name },
      run: ({ name }) => {
        const id = find(flown().crew.aboard, name);
        if (!id) throw new Error(`Nobody called "${name as string}" is aboard`);
        if (isGuest(id)) throw new Error("They fly for another agency");
        evaSelect(id);
      },
    },
    {
      name: "move_to",
      rate: "alone",
      description:
        "Move somebody outside, as their keys would: on foot, up or down a ladder in reach, or by jetpack, at the same speed and for the same suit air and fuel. It goes in a straight line: it doesn't go round obstacles or look for a ladder. Time passes while it runs, 15 s at most: if they aren't there yet, call it again. Then \"climb_in\" takes them in.",
      input: {
        name,
        to: {
          type: "string",
          description:
            '"hatch" (the nearest of the ship flown), "hatch 3" (of that part, numbered as in read_parts), another ship\'s name, or metres as they face: "ahead 10", "back 2 left 5"',
        },
      },
      run: ({ name, to }) => {
        if (!snap) throw new Error("No ship is being flown");
        if (going) throw new Error("Somebody is being moved already");
        const id = find(snap.crew.out, name);
        const o = snap.crew.out.find((o) => o.id === id);
        if (!o) throw new Error(`Nobody called "${name as string}" is outside`);
        if (isGuest(o.id)) throw new Error("They fly for another agency");
        const where = (to as string).trim().toLowerCase();
        const goal = WAYS.test(where)
          ? offsetGoal(o, where)
          : hatchGoal(o, where);
        const spot = goal.at(o);
        const far = spot ? len(sub(spot.r, o.r)) : 0;
        if (far > TOO_FAR)
          throw new Error(
            `That is ${fmtDist(far)} away: move_to goes ${TOO_FAR} m at most`,
          );
        return walkTo(o.id, goal);
      },
    },
    {
      name: "climb_in",
      description:
        "Bring somebody outside back in. They have to be at a hatch of the ship, or of another of one's own ships, which is then the one flown.",
      input: { name },
      run: async ({ name }) => {
        // (whoever stands beside it needs no signal to it)
        if (!snap) throw new Error("There is no ship to climb into");
        const out = snap.crew.out;
        const id = find(out, name);
        const o = out.find((o) => o.id === id);
        if (!o) throw new Error(`Nobody called "${name as string}" is outside`);
        if (isGuest(o.id)) throw new Error("They fly for another agency");
        if (o.hatch) return evaDo("board", o.id);
        const to = otherSeat(o).i?.v.id;
        if (!to)
          throw new Error(
            "They aren't at a hatch: bring them to one (move_to)",
          );
        const why = !live.active?.guest && stuck(o.id);
        if (why) throw new Error(why);
        board(o);
        // Answered once they are in and that ship is the one flown.
        const until = performance.now() + BOARDING;
        const aboard = () =>
          live.active?.id === to &&
          !!snap?.crew.aboard.some((c) => c.id === id);
        while (!aboard()) {
          if (performance.now() > until)
            throw new Error(
              `${crewMember(o.id)?.name ?? "They"} isn't aboard yet: see what the game said`,
            );
          await new Promise((r) => setTimeout(r, 100));
        }
      },
    },
  ];
}

/** Take over someone outside, send someone aboard outside, or (null) go back to the ship. */
export function evaSelect(id: string | null) {
  if (!snap || appMode !== "flight" || (id && isGuest(id))) return;
  evaWant = null;
  if (id === null) return evaLeave();
  if (snap.crew.aboard.some((c) => c.id === id)) {
    if (vr?.on && inside() && pod!.toWalkway()) return;
    if (wayNow() === "bail" || !askedAbout("before_eva")) return sendOut(id);
    const who = crewMember(id);
    const args = {
      ship: live.active?.name ?? "",
      who: who?.name ?? "",
      role: who?.role ?? "",
      how: wayNow(),
    };
    void stopped("before_eva", args).then((no) => {
      if (!no && snap?.crew.aboard.some((c) => c.id === id)) sendOut(id);
    });
    return;
  }
  if (!snap.crew.out.some((o) => o.id === id) || id === evaId) return;
  welder.off();
  evaStop();
  if (float.id === id) endFloat();
  else leaveFloat(); // (gone out by the airlock: no seat to take)
  leaveCockpit();
  if (!evaId) shipCam = { az: chase.az, el: chase.el, dist: chase.dist };
  setIntro(null);
  setZoomIn(null);
  releaseMsg();
  setEvaId(id);
  send({ type: "flownEva", id });
  evaRoll = 0;
  if (vr?.on) {
    vrOutside.reset();
    outAgain();
  }
  document.body.classList.add("eva");
  if (mapMode) toggleMap();
  setZoomIn(null);
  chase.dist = 4.5;
  chase.el = 0.22;
  evaBehind();
}

/** Swing the view round behind them, or as near to that as shows them clear of the ship. */
function evaBehind() {
  const o = evaSnap();
  if (!o) return;
  const ahead = v3(qRotate(o.q, [0, 0, 1])).applyQuaternion(
    camQ.clone().invert(),
  ); // camera frame: north −Z, east +X
  chase.az = Math.atan2(-ahead.x, ahead.z);
  chase.el = 0.22;
  hullGrab.anew = !vr?.on;
}

/** Let go of their controls: they stop where they are. */
export function evaStop() {
  if (evaId)
    send({
      type: "evaInput",
      id: evaId,
      move: [0, 0, 0],
      climb: 0,
      run: false,
      face: null,
    });
  evaSent = null;
}
export function evaLeave() {
  if (!evaId) return;
  welder.off();
  evaStop();
  setEvaId(null);
  send({ type: "flownEva", id: null });
  document.body.classList.remove("eva");
  if (shipCam && !mapMode) Object.assign(chase, shipCam);
  shipCam = null;
  setLastInput(null);
}
export function evaCycle(dir: 1 | -1) {
  const ids: (string | null)[] = [
    null,
    ...(snap?.crew.out ?? []).map((o) => o.id).filter((id) => !isGuest(id)),
  ];
  if (ids.length < 2) {
    showMsg("Nobody is outside");
    return;
  }
  evaSelect(ids[(ids.indexOf(evaId) + dir + ids.length) % ids.length]);
}

/** True if it was theirs to do. */
export function evaAct(id: ActionId): boolean {
  switch (id) {
    case "jump": {
      const o = evaSnap();
      if (o?.mode === "free" && o.pack && !o.hull && !o.puff)
        evaLookT = performance.now() + 600;
      else evaDo("jump");
      return true;
    }
    case "grab": {
      // One key to take hold or let go: the ladder if one is in reach, else the hull.
      const o = evaSnap();
      if (!hullGrab.on && (o?.mode === "ladder" || o?.grab)) evaDo("grab");
      // Facing an edge: up onto it (a seat within reach still has its own key).
      else if (o?.ledge) evaDo("ledge");
      // On the ground by a seat, taking hold is climbing in.
      else if (
        !hullGrab.on &&
        o?.mode === "ground" &&
        (o.hatch || otherSeat(o).i)
      )
        evaBoard();
      else hullGrab.toggle();
      return true;
    }
    case "board":
      evaBoard();
      return true;
    case "pack":
      evaDo("pack");
      return true;
    case "match":
      evaDo("match");
      return true;
    case "lamp":
      evaDo("lamp");
      return true;
    case "chute":
      evaDo("chute");
      return true;
    case "fix":
      evaDo("fix");
      return true;
    case "flag":
      evaField("flag");
      return true;
    case "sample":
      evaField("sample");
      return true;
    case "found":
      if (canFound()) void found();
      else shack.buttons(evaSnap())[0]?.act();
      return true;
    case "report":
      evaField("report");
      return true;
    case "read":
      if (!story?.near()) return false;
      story.readNear();
      return true;
    case "wave":
      crewView.play(evaId!, "wave");
      return true;
    case "camera":
    case "frame":
      evaBehind();
      return true;
    case "weld":
      welder.toggle();
      return true;
    case "weldBack":
      welder.back();
      return true;
    case "weldClick":
      if (welder.on) welder.click();
      return true;
    case "leanLeft":
    case "leanRight":
      welder.turnBy(id === "leanRight" ? 1 : -1);
      return true;
    case "weldPack":
      welder.pack();
      return true;
  }
  return false;
}
/** A key with nothing on it: what a mod or a place here gives them to do by that letter. */
export function evaExtra(code: string): boolean {
  const extra =
    code.startsWith("Key") && crewExtras().find((a) => a.key === code.slice(3));
  if (extra) doExtra(extra);
  return !!extra;
}
/** B in a headset gets them in: at a hatch or a free seat, or holding on to the ship or standing on it. */
export const evaByShip = (o: EvaSnap) =>
  o.hatch ||
  o.grab ||
  o.hull ||
  o.mode === "ladder" ||
  !!(vrOutside.hold && !vrOutside.hold.land) ||
  !!(otherSeat(o).i ?? otherSeat(o).theirs);
export function evaBoard() {
  board(evaSnap());
}
/** The same for whoever it is (climb_in). */
function board(o: EvaSnap | null) {
  const x = o && !o.hatch ? otherSeat(o) : null;
  // (Riding along, the only one is one's own, which one's person never left: the ride is over.)
  if (o && x?.i && live.active?.guest) {
    const go = () => online?.leaves()?.();
    if (!cutScenes.climbs(o.id, x.i.v.id, go)) go();
  } else if (o && x?.i && x.way) {
    const { i, way } = x;
    const go = () => void climbInto(o, i.v.id, way);
    // (seen going in first, when it isn't in the way)
    if (stuck(o.id) || !cutScenes.climbs(o.id, i.v.id, go)) go();
  } else if (o && x?.theirs) online?.climbIn(o, x.theirs.key);
  else evaDo("board", o?.id);
}

/** Whoever is outside takes a seat on another ship, which is then the one being flown. */
function climbInto(o: EvaSnap, id: string, way: WayIn) {
  const why = stuck(o.id);
  const who = crewMember(o.id);
  if (why) return void showMsg(why);
  return alone(async () => {
    await pauseWorld();
    const v = live.active;
    const i = live.idle.get(id);
    const t = live.world.t;
    if (!who || !i?.craft || live.falling(i, t)) return setWarp(0);
    const s = carryOn(
      i.v.state,
      i.track ??
        (i.v.state.mode === "landed"
          ? null
          : await askPredictor<Track>({ kind: "track", save: i.v.state })),
      t,
    );
    if (v) {
      v.state = {
        ...v.state,
        crew: v.state.crew && {
          ...v.state.crew,
          out: v.state.crew.out.filter((x) => x.id !== o.id),
        },
      };
      live.leave();
    }
    // Into a sealed survival pod: they breathe its air, as long as it lasts.
    const days = partDef(i.craft.parts[way.part].def).survival?.days;
    const air =
      days === undefined
        ? undefined
        : Math.min(
            ...(s.crew?.aboard ?? []).flatMap((x) => x.air ?? []),
            t + days * AIR_DAY,
          );
    i.v.state = {
      ...s,
      crew: {
        out: s.crew?.out ?? [],
        aboard: [
          ...(s.crew?.aboard ?? []),
          {
            ...(air !== undefined && { air }),
            id: who.id,
            name: who.name,
            role: who.role,
            level: ableLevel(who.id),
            part: way.part,
            seat: way.seat,
            dv: o.dv * PACK_DV,
            ...(way.open && { o2: o.o2, used: !o.ready }),
            kit: o.kit,
          },
        ],
      },
    };
    if (v) {
      const craft = live.craftOf(v);
      const crew = v.state.crew;
      // From a raft the rest come across with them, as many as there are seats for.
      if (craft?.parts[0]?.part === RAFT && crew) {
        const theirs = i.v.state.crew!;
        const free = i.craft.parts.flatMap((p, part) =>
          Array.from(
            { length: partDef(p.def).crew?.seats ?? 0 },
            (_, seat) => ({ part, seat }),
          ).filter(
            (x) =>
              !theirs.aboard.some(
                (y) => y.part === x.part && y.seat === x.seat,
              ),
          ),
        );
        for (const p of [...crew.aboard, ...crew.out]) {
          const m = crewMember(p.id);
          const seat = m && free.shift();
          if (!m || !seat) continue;
          theirs.aboard.push({
            id: m.id,
            name: m.name,
            role: m.role,
            level: ableLevel(m.id),
            kit: p.kit,
            ...seat,
          });
          crew.aboard = crew.aboard.filter((x) => x.id !== p.id);
          crew.out = crew.out.filter((x) => x.id !== p.id);
        }
      }
      // The last of them away from a beacon: it has done its work.
      if (craft && isBeacon(craft) && !crew?.aboard.length && !crew?.out.length)
        live.drop(v.id);
    }
    // They are a ship of their own no more (also those who walked from their ship's wreck).
    const own = live.world.crew.vessels?.[who.id];
    if (own && live.idle.has(own)) live.drop(own);
    if (targetShip === id) {
      setTargetPart(null);
      setTargetShip(null);
    }
    resume(i.v, `${who.name} climbed into ${i.v.name}`);
    if (way.seat < 0) lockIn = who.id; // by its airlock
    void live.save();
  });
}

/** Everyone in an open seat, and whoever stands by or hangs on to a ship nobody is flying. ship: where the one being flown is drawn. */
export function stillCrew(
  t: number,
  ship: { body: number; r: Vec3; q: Quat },
  to: (body: number, r: Vec3) => Vec3,
): Map<string, Still> {
  const out = new Map<string, Still>();
  const sat = inside() ? rocket.cabinPart() : -1;
  const sit = (
    c: Compiled,
    aboard: CCrew[],
    base: number,
    at: { body: number; r: Vec3; q: Quat },
    flown: boolean,
  ) => {
    for (const x of aboard) {
      if (flown && x.part === sat) continue; // (drawn in the cabin, in whose seat we look out)
      if (c.parts[x.part]?.def === RAFT && inflating()) continue; // not clambered in yet
      const s = c.parts[x.part] && sitting(c.parts[x.part], x.seat);
      if (s) {
        out.set(x.id, {
          p: to(at.body, add(at.r, qRotate(at.q, sub(s.p, [0, base, 0])))),
          q: qmul(at.q, s.q),
          as: "sit",
          ...(flown && {
            stick: [control.pitch, control.yaw, control.roll] as Vec3,
            throttle: control.throttle,
          }),
        });
      }
    }
  };
  if (snap!.mode !== "destroyed") {
    sit(
      craft,
      snap!.crew.aboard,
      (snap!.gear ? craft.bottom : craft.bottomStowed)[snap!.stageIdx],
      ship,
      true,
    );
  }
  for (const { i, near } of fleet.inSight()) {
    const s = i.v.state;
    if (!near || !i.craft || !s.crew) continue;
    const p = live.pose(i, t);
    sit(i.craft, s.crew.aboard, baseOf(i.craft, s), p, false);
    for (const o of s.crew.out) {
      // Somebody on their own is where their ship is, however they are (on the ground: as below).
      if (i.v.person && o.mode !== "ground")
        out.set(o.id, { p: to(p.body, p.r), q: p.q, as: "stand" });
      const l =
        o.mode === "ladder" && i.craft.parts[o.ladder]
          ? hanging(i.craft.parts[o.ladder], o.s)
          : null;
      if (l) {
        out.set(o.id, {
          p: to(
            p.body,
            add(p.r, qRotate(p.q, sub(l.p, [0, baseOf(i.craft, s), 0]))),
          ),
          q: qmul(p.q, l.q),
          as: "ladder",
        });
      }
      if (o.mode !== "ground") continue;
      const r = atWorld(BODIES[o.body], t, o.pf);
      out.set(o.id, {
        p: to(o.body, r),
        q: stand(norm(r), atWorld(BODIES[o.body], t, o.face)),
        as: "stand",
      });
    }
  }
  for (const [id, s] of online?.seatedTheirs(t, to) ?? []) out.set(id, s);
  return out;
}

/** Was one of ours aboard the ship flown, and have they all been thrown out of it since, with nobody taken over yet? */
let manned = false;
let thrown = false;
/**
 * The ship went to pieces round its crew, or its cabin did: there is nobody left at its controls, so the player goes on
 * as one of those outside, once they have stopped tumbling. Only then, and once: afterwards the ship can be looked at.
 */
function afterCrash() {
  const { aboard, out } = snap!.crew;
  const own = (c: { id: string }) => !isGuest(c.id);
  if (aboard.some(own)) {
    manned = true;
    thrown = false;
    return;
  }
  if (manned) thrown = out.some(own) || snap!.mode === "destroyed";
  manned = false;
  if (evaId || evaWant) thrown = false;
  if (!thrown || intro?.phase === "loading") return;
  const who = out.find((o) => own(o) && o.mode !== "tumble");
  if (!who) return;
  thrown = false;
  evaSelect(who.id);
}

/** Their movement, from the keys (or the touch stick) and the way the view looks. */
export function evaControls(dt: number) {
  const back = lockIn && snap?.crew.aboard.find((c) => c.id === lockIn);
  if (back) {
    lockIn = null;
    if (back.seat < 0) startFloat(back.id, true);
  }
  if (
    evaWant &&
    intro?.phase !== "loading" &&
    snap?.crew.out.some((o) => o.id === evaWant)
  ) {
    const id = evaWant;
    evaWant = null;
    evaSelect(id);
  }
  if (snap && appMode === "flight") afterCrash();
  going?.step();
  const o = evaSnap();
  if (!o || !evaId) {
    if (evaId && snap) evaLeave();
    return;
  }
  // (moved by move_to: the keys wait)
  if (going?.id === evaId || menu.open || mapMode) return;
  const k = (id: ActionId) => down(keys, id);
  const held = vr?.on ? vr.sticks : null;
  const st = held
    ? outsideSticks(held, o.mode)
    : padSticks.moveX || padSticks.moveY
      ? { x: padSticks.moveX, y: padSticks.moveY, up: 0 }
      : evaUI.stick;
  if (!held)
    evaUI.touchActs(o, (a) => {
      // (a flick has no length of its own: the whole jump)
      evaDo(a);
      if (a === "jump") jumpLet(RISE);
    });
  const ahead = Math.max(-1, Math.min(1, k("forward") - k("back") + st.y));
  const side = Math.max(-1, Math.min(1, k("right") - k("left") + st.x));
  const shift = k("up");
  const climb = Math.max(-1, Math.min(1, shift - k("down") + st.up));
  const rungs = o.mode === "ladder" ? handClimb / CLIMB : 0;
  const flying = o.mode === "free" && o.pack && !o.hull;
  const level =
    camFrame === "auto" && !camOrbits && !(held && vrOutside.loose(o));
  const c3 = (v: THREE.Vector3): Vec3 => [v.x, v.y, v.z];
  let fwd = c3(camera.getWorldDirection(new THREE.Vector3()));
  let up = level
    ? norm(o.r)
    : c3(new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion));
  if (level) {
    fwd = sub(fwd, scale(up, dot(fwd, up)));
    fwd =
      len(fwd) > 1e-4
        ? norm(fwd)
        : c3(new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion));
  }
  const right = cross(fwd, up);
  let move = add(scale(fwd, ahead), scale(right, side));
  // On the ground too: lifting off. And in a jump, down: the suit's jets end it sooner.
  const jumps = o.mode === "free" && !o.hull && !o.weightless;
  if (flying || (o.pack && climb > 0) || (jumps && climb < 0))
    move = add(move, scale(up, climb));
  if (len(move) > 1) move = norm(move);
  const turning = welder.holding ? 0 : k("leanRight") - k("leanLeft"); // then they turn what is in the beam
  if (flying) evaRoll += turning * dt * 1.4;
  else evaRoll = 0;
  if (evaRoll) up = qRotate(qAxisAngle(fwd, evaRoll), up);
  if (crewView.firing(o.id) && performance.now() > evaPuffT) {
    evaPuffT = performance.now() + 130;
    if (held) vr!.rumble(0.25, 220); // (felt in both hands, for as long as it fires)
    // (from the side the gas leaves by; turning alone has none)
    const push = crewView.pushOf(o.id)!.push;
    audio.play("rcs_puff", {
      at:
        push.lengthSq() > 1e-4
          ? audio.heading(push.clone().normalize().negate())
          : undefined,
      bus: "effects",
      route: "hull",
      gain: 0.25,
      rate: 1.2 + Math.random() * 0.2,
    });
  }
  const face =
    held && !seesSelf()
      ? vrOutside.face(o)
      : flying && (len(move) > 0 || turning || performance.now() < evaLookT)
        ? stand(up, fwd)
        : null;
  const round = (v: number) => Math.round(v * 1000) / 1000;
  const jump = !!k("jump") || !!held?.jump;
  if (jumpDown) {
    if (jump) jumpDown.seen = performance.now();
    // (a headset's or a pad's may be told of a look before it is seen down)
    else if (jumpDown.seen === jumpDown.from && !jumpDown.missed)
      jumpDown.missed = true;
    // (a button that is only looked at each frame: from when to when it was seen down)
    else jumpLet((jumpDown.seen - jumpDown.from) / 1000);
  }
  hullGrab.space = !(snap!.density > 1e-6);
  const input = {
    move: move.map(round) as Vec3,
    climb:
      o.mode === "ladder"
        ? round(Math.max(-1, Math.min(1, ahead + st.up + rungs)))
        : 0,
    run: !!shift || (held ? !!held.run : Math.hypot(st.x, st.y) > RUNS),
    face: face && (face.map(round) as Quat),
    vr: !!vr?.on,
    // (not yet seen down is not yet let go: said as up, the push would be cut short)
    jump: jump || !!jumpDown?.missed,
    hold: held
      ? vrOutside.hold
      : hullGrab.step(
          dt,
          o,
          add(move, scale(up, climb)),
          side,
          right,
          theFrame,
          rocket.group,
        ),
  };
  if (!alike(input, evaSent)) {
    evaSent = structuredClone(input); // (what they hold on to is written on)
    send({ type: "evaInput", id: evaId, ...input });
  }
}
export let shack!: {
  inside: boolean;
  atRadio: () => boolean;
  door: (o: EvaSnap) => void;
  radio: () => void;
} & {
  indoors(o: EvaSnap, t: number, r: Vec3, cam: THREE.Vector3): void;
  begin(site: () => Placed): Promise<string | null>;
  buttons(o: EvaSnap | null): CrewAction[];
};

/** Aboard, standing still on the ground away from a pad and with no winch waiting: the way out, to be said. */
function wayOut(s: Snapshot) {
  const c = s.crew.aboard.find((c) => !isGuest(c.id));
  if (!c || appMode !== "flight" || s.mode !== "landed") return;
  if (s.pad || s.cable === "ready") return;
  return { label: "Get out", act: () => evaSelect(c.id) };
}

/** ms between two drawings of what is only read. */
const DRAWN_EVERY = 95;
/** What was drawn last, and when. */
const drawn = {
  at: -Infinity,
  who: null as string | null,
  gen: -1,
  aboard: 0,
  out: 0,
  away: false,
  mode: "",
  does: 0,
};
/** Another person, or another thing to be done by them: drawn at once, and all else about 10 times a second. */
function drawnLately(s: Snapshot) {
  const o = evaSnap();
  const now = performance.now();
  const aboard = s.crew.aboard.length;
  const out = s.crew.out.length;
  const away = mapMode || menu.open;
  const mode = o?.mode ?? "";
  const does = !o
    ? 0
    : +!!o.pack +
      2 * +!!o.hull +
      4 * +!!o.hatch +
      8 * +!!o.grab +
      16 * +!!o.ledge +
      32 * +!!o.fix +
      64 * +hullGrab.on +
      128 * +welder.on +
      256 * +welder.holding;
  if (
    now - drawn.at < DRAWN_EVERY &&
    drawn.who === evaId &&
    drawn.gen === s.gen &&
    drawn.aboard === aboard &&
    drawn.out === out &&
    drawn.away === away &&
    drawn.mode === mode &&
    drawn.does === does
  )
    return true;
  drawn.at = now;
  drawn.who = evaId;
  drawn.gen = s.gen;
  drawn.aboard = aboard;
  drawn.out = out;
  drawn.away = away;
  drawn.mode = mode;
  drawn.does = does;
  return false;
}
/** The strip of faces, and the panel of whoever is being controlled. */
export function drawEva(s: Snapshot) {
  if (drawnLately(s)) return;
  const all = [
    ...s.crew.aboard.map((c) => ({ id: c.id, out: false })),
    ...s.crew.out.map((o) => ({ id: o.id, out: true })),
  ]
    .filter((c) => !isGuest(c.id))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  evaUI.crew(
    all.flatMap((c) => {
      const who = crewMember(c.id);
      return who ? [{ who, out: c.out }] : [];
    }),
    evaId,
    columned() || (!mapMode && !menu.open),
  );
  evaUI.radiation(
    radiation.now?.each ?? new Map(),
    radiation.now?.counter ? radiation.now.open : null,
  );
  // Their faces show it: fright, then hard g, then what ails them.
  for (const c of s.crew.aboard) {
    evaUI.feel(
      c.id,
      s.stress > 0.6
        ? "panic"
        : gMeter.g > STRAINS
          ? "strain"
          : (sickOf(c.id)?.why ??
            (s.thrust > 0 ? (c.seat === 0 ? "focus" : "happy") : "calm")),
    );
  }
  for (const c of s.crew.out) {
    const mood = crewView.moods.get(c.id) ?? "calm";
    evaUI.feel(c.id, mood === "panic" ? mood : (sickOf(c.id)?.why ?? mood));
  }
  const o = evaSnap();
  const who = evaId ? crewMember(evaId) : undefined;
  if (!o || !who || mapMode || menu.open) {
    evaUI.update(null);
    if (!evaId && !mapMode && !menu.open) {
      const build = appMode === "flight" ? buildHereLabel() : null;
      evaUI.prompt(
        wayOut(s),
        build ? { label: build, act: () => void buildHere() } : undefined,
      );
    }
    return;
  }
  const B = BODIES[o.body];
  const alt = len(o.r) - HALF - B.radius;
  const over = alt - surfaceHeight(B.id, norm(atBody(B, s.t, o.r)), B.radius);
  const high = alt > B.railsFloor;
  const byShip =
    o.drift !== null &&
    o.apart !== null &&
    o.apart < 2000 &&
    (high || o.hull || o.mode === "ladder");
  const speed =
    o.mode === "ground" || o.mode === "swim"
      ? len(o.gv)
      : byShip
        ? o.drift!
        : len(sub(o.v, surfaceVelocity(B, o.r)));
  const state = {
    ground: "On foot",
    ladder: "On a ladder",
    swim: "Swimming",
    tumble: "Tumbling!",
    free: o.hull
      ? "On the ship"
      : o.chute > 0
        ? "Under parachute"
        : o.pack
          ? "Flying"
          : high
            ? "Adrift"
            : "In the air",
  }[o.mode];
  evaUI.update({
    who,
    state: `${state} · ${B.name}`,
    fuel: o.dv,
    kit: o.kit,
    o2: o.air ? null : Math.min(1, o.o2 / suitAir()),
    o2Left: o.air
      ? "Open air"
      : o.o2 >= 3600
        ? `${Math.floor(o.o2 / 3600)} h ${Math.floor((o.o2 % 3600) / 60)} m`
        : `${Math.ceil(o.o2 / 60)} min`,
    pack: o.pack,
    speed: `${speed.toFixed(1)} m/s`,
    speedOf: byShip ? "REL. SPEED" : "SPEED",
    alt: fmtDist(Math.max(0, high ? alt : over)),
    apart: o.apart === null ? null : fmtDist(o.apart),
    buttons: evaButtons(o),
    climb: climbs(o),
  });
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startEvaControls() {
  onFlight(evaLeave, "here");
  onFlight(() => {
    manned = thrown = false;
  }, "here");
  register({
    name: "outside",
    is: () => !!evaId,
    leave: evaLeave,
    not: ["afloat", "cockpit", "flightMap"],
  });
  vrOutside = new OutsideStance();
  vrSuit = new VrSuit();
  setCutScenes(
    new Scenes({
      view: crewView,
      scene,
      camera,
      chase,
      vr: () => !!vr?.on,
      inside,
      wanted: () => evaWant,
      solids: () => [pad, ...shipsNear().map((s) => s.group)],
      sit: () => !inside() && toggleInside(),
    }),
  );
  setShots(
    moneyShots({
      camera,
      scene,
      vr: () => vr,
      inside,
      toggleInside: toggleInside,
      leaveCockpit: leaveCockpit,
      toggleMap: toggleMap,
      occupied: () => menu.open || cutScenes.busy,
      setWarp,
      height: () => theFrame.alt - theFrame.hUnder(),
      crew: crewView,
    }),
  );
  evaUI = new EvaUI(
    (id) => evaSelect(id === evaId ? null : id),
    () => notebook.show(snap?.body),
    (id, x, y) => partMenu.show(x, y, () => crewMenu(id)),
  );
  hullGrab = new HullGrab(showMsg);
  // (before the game's own, which jumps by them)
  addEventListener(
    "keydown",
    (e: KeyboardEvent) => {
      if (!e.repeat && jumpsBy(e.code)) jumpKey = e.timeStamp;
    },
    true,
  );
  addEventListener(
    "keyup",
    (e: KeyboardEvent) => {
      if (!jumpsBy(e.code)) return;
      if (jumpKey !== null) jumpLet((e.timeStamp - jumpKey) / 1000);
      jumpKey = null;
    },
    true,
  );
  addEventListener("blur", () => (jumpKey = null));
  onSimEvent((e) => {
    if (e.type !== "eva") return;
    if (e.what === "out") credit(e.id, "evas");
    if (e.what === "board" && e.id === evaId) {
      lockIn = e.id;
      if (vr?.on) setStayInside(true);
    }
    if ((e.what === "board" || e.what === "lost") && e.id === evaId) evaLeave();
    if (e.what === "fix") {
      if (e.id === evaId) crewView.play(e.id, "work");
      if (snap)
        taught(
          [e.id],
          "mend",
          snap.crew.out.find((o) => o.id === e.id)?.body ?? snap.body,
        );
    }
  });
  crewView.onStep = (e, side, v) => {
    const { B, a, d, at, soft } = underfoot(e);
    const hard = Math.min(1, v / 3.5);
    if (e.id === evaId)
      footstep(e.hull ? "hull" : soft ? "soft" : "hard", hard);
    if (!soft) return;
    const ahead = worldToFixed(B, qRotate(e.q, [0, 0, 1]), a);
    const left = worldToFixed(B, qRotate(e.q, [1, 0, 0]), a);
    const n = surfaceNormal(B.id, d, B.radius, 1.5);
    const p = add(at, add(scale(left, 0.085 * side), scale(ahead, 0.1)));
    footmarks.print(B.id, p, n, ahead, B.atmosphere ? 0.4 : 0.75);
    footmarks.puff(
      B.id,
      p,
      d,
      B.atmosphere ? Math.round(1 + 3 * hard) : Math.round(3 + 6 * hard),
      0.25 + 0.7 * hard,
      DUST_COLOR(B),
      scale(ahead, v * 0.35),
    );
  };
  onSimEvent((e) => {
    if (
      e.type !== "eva" ||
      (e.what !== "land" && e.what !== "tumble" && e.what !== "jump")
    )
      return;
    const o = snap?.crew.out.find((x) => x.id === e.id);
    if (!o) return;
    const B = BODIES[o.body];
    const pf = atBody(B, snap!.t, o.r);
    const d = norm(pf);
    const g = B.radius + surfaceHeight(B.id, d, B.radius);
    if (Math.abs(len(pf) - HALF - g) < 0.8) {
      footmarks.puff(
        B.id,
        scale(d, g),
        d,
        e.what === "jump" ? 10 : 26,
        e.what === "jump" ? 0.7 : 1.3,
        DUST_COLOR(B),
      );
    }
  });
  shack = radioShack({
    sites: () => live.world.sites,
    own: () => ownSites(),
    buildAt: buildAt,
    eva: evaSnap,
    online: () => online,
    say: (t) => showMsg(t),
  });
  setOpening(
    online?.firstPlay({
      shack,
      headset: () => !!vr?.wanted,
      friendBase: () => online!.friendBase(noSiteOn),
      newSite: newSite,
      addSite: addSite,
      chooseSite: (id) => chooseSite(id),
      launch: (c, when) => launchShip(c, when),
      be: (id) => {
        evaWant = id;
      },
      cover: showLoading,
      terrains,
    }),
  );
}
