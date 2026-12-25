/** The crew outside (EVA): their keys as in KSP, who goes out and comes in, what they can do there, and their menu. */
import type { Command } from "../plugins/api";
import { stopped } from "../gate/asks";
import { askedAbout } from "../gate/before";
import { register } from "./presence";
import { padSticks } from "../ui/gamepad";
import { type Compiled, RAFT, type CCrew } from "../vessel/craft";
import {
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
import { type EvaAct, type Snapshot, type EvaSnap } from "../sim/protocol";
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
  setCamTween,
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
import { inside, setWarp, camQ, camFrame, gMeter } from "./viewState";
import { online } from "./online";
import { theFrame } from "./framePose";
import { crewMember, ableLevel, isGuest, credit } from "../crew/roster";
import { sickOf } from "../crew/warmth";
import { BODIES, surfaceVelocity } from "../sim/bodies";
import { leaveFloat, endFloat, startFloat } from "./afloat";
import { story } from "./story";
import { onSimEvent } from "../sim/events";
import { audio } from "../audio/engine";
import { askPredictor } from "./targeting";
import { type Track, carryOn } from "../sim/idle";
import { partDef } from "../vessel/catalog";
import { fmtDist } from "../ui/hud";
import { surely, outAgain, outHint, wayNow } from "./goOut";
import { atBody, atWorld, worldToFixed } from "../sim/axis";
import { type Placed } from "../terrain/sites";
import { surfaceHeight, surfaceNormal } from "../terrain/height";
import { OutsideStance } from "../render/vrOutside";
import { VrSuit, outsideSticks } from "../render/vrSuit";
import { Scenes } from "./scenes";
import { moneyShots } from "./shots";
import { EvaUI, climbs } from "../ui/eva";
import { HullGrab } from "./hullGrab";
import { type WayIn } from "../world/boarding";
import { AIR_DAY, PACK_DV, CLIMB, O2_FULL } from "../sim/eva";
import { isBeacon } from "../world/castaways";
import { type Still } from "../render/crewView";
import { inflating } from "../render/raft";
import { sitting, hanging, stand, HALF } from "../sim/evaPose";
import { baseOf } from "../vessel/dock";
import { type CrewAction } from "../plugins/api";
import { footstep } from "../audio/suit";
import { down, type ActionId } from "../ui/bindings";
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
export let evaSent = "";
export const setEvaSent = (v: typeof evaSent) => (evaSent = v);
let evaRoll = 0;
let evaLookT = 0;
let evaPuffT = 0;

/** In the person's menu, with whatever is lit: the rest is in their palette ("More"). */
export const MENU_KEYS = new Set(["B", "F", "P", "X", "I", "L"]);
let shipCam: { az: number; el: number; dist: number } | null = null;
export function evaSnap(): EvaSnap | null {
  return snap?.crew.out.find((o) => o.id === evaId) ?? null;
}
export let evaUI!: EvaUI;
export let hullGrab!: HullGrab;
export const evaDo = (act: EvaAct, id = evaId) => {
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
/** The commands go_outside and climb_in: somebody of the ship flown, by name. */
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
      name: "climb_in",
      description:
        "Bring somebody outside back in. They have to be at a hatch of the ship.",
      input: { name },
      run: ({ name }) => {
        // (whoever stands beside it needs no signal to it)
        if (!snap || snap.mode === "destroyed")
          throw new Error("There is no ship to climb into");
        const out = snap.crew.out;
        const id = find(out, name);
        if (!id)
          throw new Error(`Nobody called "${name as string}" is outside`);
        if (!out.find((o) => o.id === id)!.hatch)
          throw new Error("They aren't at a hatch: bring them to the ship");
        evaDo("board", id);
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
  setCamTween(null);
  setEvaId(id);
  evaRoll = 0;
  if (vr?.on) {
    vrOutside.reset();
    outAgain();
    vr.tell(outHint(evaSnap()!), 10_000);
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
  evaSent = "";
}
export function evaLeave() {
  if (!evaId) return;
  welder.off();
  evaStop();
  setEvaId(null);
  document.body.classList.remove("eva");
  if (shipCam && !mapMode) Object.assign(chase, shipCam);
  shipCam = null;
  setLastInput("");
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
    case "jump":
      if (evaSnap()?.mode === "free" && evaSnap()?.pack && !evaSnap()?.hull)
        evaLookT = performance.now() + 600;
      else evaDo("jump");
      return true;
    case "grab": {
      // One key to take hold or let go, as in KSP: the ladder if one is in reach, else the hull.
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
export function evaBoard() {
  const o = evaSnap();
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
  else evaDo("board");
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
  const o = evaSnap();
  if (!o || !evaId) {
    if (evaId && snap) evaLeave();
    return;
  }
  if (menu.open || mapMode) return;
  const k = (id: ActionId) => down(keys, id);
  const held = vr?.on ? vr.sticks : null;
  const st = held
    ? outsideSticks(held, o.mode)
    : padSticks.moveX || padSticks.moveY
      ? { x: padSticks.moveX, y: padSticks.moveY, up: 0 }
      : evaUI.stick;
  if (!held) evaUI.touchActs(o, (a) => evaDo(a));
  const ahead = Math.max(-1, Math.min(1, k("forward") - k("back") + st.y));
  const side = Math.max(-1, Math.min(1, k("right") - k("left") + st.x));
  const shift = k("up");
  const climb = Math.max(-1, Math.min(1, shift - k("down") + st.up));
  const rungs = o.mode === "ladder" ? handClimb / CLIMB : 0;
  const flying = o.mode === "free" && o.pack && !o.hull;
  const level = camFrame === "surface" && !(held && vrOutside.loose(o));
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
  if (flying || (o.pack && climb > 0)) move = add(move, scale(up, climb)); // on the ground too: lifting off
  if (len(move) > 1) move = norm(move);
  const turning = welder.holding ? 0 : k("leanRight") - k("leanLeft"); // then they turn what is in the beam
  if (flying) evaRoll += turning * dt * 1.4;
  else evaRoll = 0;
  if (evaRoll) up = qRotate(qAxisAngle(fwd, evaRoll), up);
  if (crewView.firing(o.id) && performance.now() > evaPuffT) {
    evaPuffT = performance.now() + 130;
    audio.play("rcs_puff", {
      bus: "effects",
      route: "hull",
      gain: 0.25,
      rate: 1.2 + Math.random() * 0.2,
    });
  }
  const face = held
    ? vrOutside.face(o)
    : flying && (len(move) > 0 || turning || performance.now() < evaLookT)
      ? stand(up, fwd)
      : null;
  const round = (v: number) => Math.round(v * 1000) / 1000;
  hullGrab.space = !(snap!.density > 1e-6);
  const input = {
    move: move.map(round) as Vec3,
    climb:
      o.mode === "ladder"
        ? round(Math.max(-1, Math.min(1, ahead + st.up + rungs)))
        : 0,
    run: !!shift || Math.hypot(st.x, st.y) > 0.92,
    face: face && (face.map(round) as Quat),
    vr: !!vr?.on,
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
  const sig = JSON.stringify(input);
  if (sig !== evaSent) {
    evaSent = sig;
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

/** The strip of faces, and the panel of whoever is being controlled. */
export function drawEva(s: Snapshot) {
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
    !mapMode && !menu.open,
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
    if (!evaId && !mapMode && !menu.open) evaUI.prompt(wayOut(s));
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
    o2: o.air ? null : o.o2 / O2_FULL,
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
