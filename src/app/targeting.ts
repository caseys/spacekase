/** The target, the map's trajectory tools and the maneuver presets. */
import {
  type BurnKind,
  type Recipe,
  type Step,
  type StepResult,
  GAP,
  burnTimes,
  timedStages,
  endOrbit,
  roundAt,
} from "../sim/queue";
import { type Snapshot } from "../sim/protocol";
import { goesRound, type Patch, stateAt } from "../sim/predict";
import {
  LINE_PTS,
  lines,
  CURRENT_COLORS,
  nodeTab,
  setNodeTab,
  menu,
  snap,
  craft,
  mapMode,
  mapFocus,
  showTrajectory,
  renderT,
  hopping,
  chase,
  setPatches,
  simGen,
  type ManeuverNode,
  queue,
  pickedId,
  setQueue,
  setQueueVer,
  queueVer,
  setPlanned,
  setPickedId,
  setAdding,
  autoBurn,
  setAutoBurn,
  setThrottleTarget,
  control,
  target,
  targetShip,
  patches,
  setCaCur,
  setCaPlan,
  planned,
  setTarget,
  setTargetPart,
  setTargetAgency,
  setTargetShip,
  setMapFocus,
  setMapHome,
  setMapTween,
  setVerdict,
  setVerdictPlan,
  verdict,
  setSentTarget,
} from "./ctx";
import * as THREE from "three/webgpu";
import {
  fillAir,
  passOf,
  seeAir,
  spotIn,
  stretches,
  tint,
  type Got,
  type Stretch,
} from "./airLine";
import { online } from "./online";
import {
  able,
  attachedAt,
  inTanks,
  type Compiled,
  type Phase,
} from "../vessel/craft";
import { BODIES, bodyPos, type Body } from "../sim/bodies";
import { showMsg, refused, onFlight } from "./simLink";
import { type Ribbon } from "../render/ribbon";
import {
  cross,
  len,
  dot,
  scale,
  type Vec3,
  sub,
  add,
  norm,
  qRotate,
} from "../sim/vec";
import { conj, turnTime } from "../sim/turning";
import { sendPictures } from "../terrain/pictures";
import { setWarp } from "./viewState";
import { type PlanNode } from "../sim/plan";
import { type Approach } from "../sim/mapTools";
import { tooFar } from "./targets";
import { numbered, viewFrom } from "../render/bodyOrbits";
import { HOME } from "../terrain/sites";
import { groundName } from "../plugins/choices";
import { type PredictRequest } from "../sim/predictWorker";
import { groundEnd, type Landing, spent } from "../sim/landing";
import { landerOf } from "../vessel/lander";
import { willBurn } from "../vessel/staging";
import { fmtTime } from "../ui/hud";
import { elements, propagate, timeToAnomaly } from "../sim/kepler";
import { isRadial } from "../sim/radial";
import { poleOf, turnedAbout } from "../sim/axis";
import { homeHeight } from "../sim/goHome";
import { queueView, relW } from "./nodePanel";
import { pressLand, subOrder } from "./autoBurn";
import { shipPath } from "./othersView";
import { onWings } from "./controls";
import { homeOnly } from "./worldNow";
import { flownAs, lostIn } from "../sim/switches";

const PLANNED_COLORS = [0xffa040, 0xffe066, 0xff7050];

// ---- Trajectory prediction & maneuver node ----------------------------------

let nodeIds = 0;
export const picked = (): ManeuverNode | null =>
  queue.find((n) => n.id === pickedId) ?? queue[0] ?? null;
export const dvOf = (n: PlanNode) => Math.hypot(n.pg, n.nm, n.rd);
export const newNode = (
  n: PlanNode,
  kind: BurnKind,
  recipe: Recipe | null,
): ManeuverNode => ({
  t: n.t,
  pg: n.pg,
  nm: n.nm,
  rd: n.rd,
  id: ++nodeIds,
  kind,
  recipe,
  hand: !recipe,
  D: [0, 0, 0],
  base: [0, 0, 0],
  pre: null,
  post: null,
  path: [],
  err: null,
  begun: false,
  ver: 0,
  fresh: true,
  keep: true,
});

/** The ship has gone by where the next burn is without lighting it: it stays there to be moved on or deleted, not changed. */
export const passed = (n: ManeuverNode | undefined): boolean =>
  !!n &&
  !!snap &&
  n === queue[0] &&
  !n.begun &&
  !n.fresh &&
  !n.err &&
  snap.t > n.t;

/** Its time came and went without the engine being lit. Not while Auto burn is at it: late is better than never. */
export function missed(n: ManeuverNode | undefined): boolean {
  return (
    passed(n) &&
    !autoBurn &&
    snap!.t > n!.t + (n!.pre ? Math.max(20, burnTime(dvOf(n!))) : 0)
  ); // (none: it was already past when the world was opened)
}

/** The burn to fly next, if it can be flown: what Warp, Auto burn and the navball go by. */
export const nextBurn = (): ManeuverNode | null =>
  queue[0] && !queue[0].err && !missed(queue[0]) ? queue[0] : null;

/** The burns from this one on are to be worked out again. */
export let dirtyFrom = Infinity;
export const unsettle = (i: number) => {
  dirtyFrom = Math.min(dirtyFrom, i);
};
export function clearQueue() {
  setQueue([]);
  setQueueVer(queueVer + 1);
  setPlanned([]);
  dirtyFrom = Infinity;
  setPickedId(0);
  setAdding(false);
  setAutoBurn(null);
}
export let lastPredict = 0;

// ---- Target (a body, set from the map) and the map's trajectory tools --------

/** The same on the path all the burns planned lead to. */
export let caEnd: Approach | null = null;
let approachFor = 0;
export function updateApproaches() {
  const to =
    target ??
    (targetShip !== null ? shipPath(targetShip, snap?.t ?? 0) : null) ??
    null;
  if (to === null || !snap || !patches.length) {
    approachFor++;
    setCaCur(setCaPlan((caEnd = null)));
    return;
  }
  // Worked out in the predict worker; only the latest request's answer counts.
  const mine = ++approachFor;
  const last = queue[queue.length - 1];
  void askPredictor<(Approach | null)[]>({
    kind: "approach",
    paths: [
      patches,
      planned,
      ...(last && last !== picked() ? [last.path] : []),
    ],
    target: to,
    t: snap.t,
  }).then(([cur, plan, end]) => {
    if (mine === approachFor) {
      setCaCur(cur);
      setCaPlan(plan);
      caEnd = !last ? cur : last === picked() ? plan : end;
    }
  });
}
export function toggleTarget(i: number) {
  if (!snap) return;
  if (target === i) setTarget(null);
  else if (tooFar(i, snap.body, !!online?.playing())) return;
  else if (i === snap.body)
    return showMsg(`Already in ${BODIES[i].name}'s sphere of influence`);
  else {
    setTarget(i);
    setTargetPart(null);
    setTargetAgency(null);
    setTargetShip(null);
  }
  updateApproaches();
  showMsg(target === null ? "Target cleared" : `Target: ${BODIES[i].name}`);
}
export function mapPick(n: number, shift: boolean) {
  const b = numbered(n, shift, BODIES[mapFocus]);
  if (b) focusBody(b.id);
}
export function focusBody(i: number) {
  if (homeOnly() && i !== HOME.body) return;
  setMapFocus(i);
  setMapHome(false);
  setMapTween(false);
  chase.dist = viewFrom(BODIES[i]);
}

/** Double-tap in the map: centre on a body and target it (the one you're in is only centred on). */
export function focusAndTarget(i: number) {
  focusBody(i);
  if (snap && i !== snap.body && target !== i) toggleTarget(i);
}
export const deg = (rad: number) => `${((rad * 180) / Math.PI).toFixed(1)}°`;
/** Made when first asked something: at the title and in the builder there is nothing to predict. */
let predictor: Worker | null = null;
/** Another of them for the flights by themselves and the launch to a target: one takes seconds to plan, and the path of the ship being flown must not wait for it. */
let planner: Worker | null = null;
/** What it has to know before it is asked anything, as last said: the level, then the sites and the holes. */
const toldFirst = new Map<string, WithoutId<PredictRequest>>();

const predictWaiting = new Map<
  number,
  { done: (result: any) => void; no: (e: Error) => void; by: Worker }
>();
let predictId = 0;
type WithoutId<T> = T extends unknown ? Omit<T, "id"> : never;
/** give: what of it is handed over, not copied. */
export function askPredictor<R>(
  req: WithoutId<PredictRequest>,
  give: Transferable[] = [],
): Promise<R> {
  const id = ++predictId;
  if (req.kind === "track") {
    const { body, r, v, t, dock } = req.save; // (callers have the whole save)
    req = { kind: "track", save: { body, r, v, t, dock } };
  }
  if (req.kind === "level" || req.kind === "sites" || req.kind === "impacts") {
    toldFirst.set(req.kind, req);
    planner?.postMessage({ ...req, id: 0 });
    if (!predictor) return Promise.resolve(null as R); // (they have no answer)
  }
  return new Promise((done, no) => {
    const by =
      req.kind === "auto" || req.kind === "prove" || req.kind === "launch"
        ? (planner ??= makePredictor())
        : (predictor ??= makePredictor());
    predictWaiting.set(id, { done, no, by });
    by.postMessage({ ...req, id }, give);
  });
}
function makePredictor() {
  const w = new Worker(new URL("../sim/predictWorker.ts", import.meta.url), {
    type: "module",
    name: groundName(),
  });
  sendPictures(w);
  for (const kind of ["level", "sites", "impacts"]) {
    const m = toldFirst.get(kind);
    if (m) w.postMessage({ ...m, id: 0 }); // (nobody waits for 0)
  }
  let works = false;
  w.onmessage = (ev: MessageEvent<{ id: number; result: unknown }>) => {
    works = true;
    predictWaiting.get(ev.data.id)?.done(ev.data.result);
    predictWaiting.delete(ev.data.id);
  };

  // Nobody may wait for ever on an answer that won't come: the world's clock can be among them.
  w.onerror = (e) => {
    const all = [...predictWaiting].filter(([, x]) => x.by === w);
    for (const [id] of all) predictWaiting.delete(id);
    // It never loaded (no connection just then): the next to ask has it made again.
    if (!works) {
      w.terminate();
      if (planner === w) planner = null;
      else predictor = null;
    }
    for (const [, x] of all)
      x.no(new Error(e.message || "The predictor could not be loaded"));
  };
  return w;
}
const predictAsync = (body: number, r: Vec3, v: Vec3, t: number) =>
  askPredictor<Patch[]>({ kind: "path", body, r, v, t });

/**
 * Re-predict the trajectory (and the planned one after a node) in the worker, then redraw the
 * lines. One request at a time; a call while one is running is queued as a single rerun.
 */
let predictBusy = false;
let predictAgain = false;
/** The states the path was last asked for from, and the one shown was made from. */
let askedFrom: Snapshot | null = null;
let madeFrom: Snapshot | null = null;
/** The engine has stopped, or something has pushed the ship (RCS, a leak), since `from`: its path is another now. */
const pushedSince = (from: Snapshot | null) =>
  !!from &&
  !!snap &&
  snap.thrust === 0 &&
  (from.thrust > 0 || len(sub(snap.thrustDv, from.thrustDv)) > 0.1);
export const pathBehind = () => pushedSince(madeFrom);
/** With each snapshot: a burn that has ended has its path worked out at once, not when a frame next gets to it. */
export function followPush() {
  if (pushedSince(askedFrom)) recompute();
}
export function recompute(forceLines = false) {
  lastPredict = performance.now();
  if (!snap || snap.ground || snap.mode === "destroyed") {
    askedFrom = madeFrom = snap;
    setPatches([]);
    setPlanned([]);
    setVerdict(setVerdictPlan(null));
    seeAir();
    updateApproaches();
    refreshLines(forceLines);
    return;
  }
  if (predictBusy) {
    predictAgain = true;
    return;
  }
  predictBusy = true;
  const s0 = (askedFrom = snap);
  const gen = simGen;
  void (async () => {
    const ps = await predictAsync(s0.body, s0.r, s0.v, s0.t);
    if (gen === simGen) await workOut(ps, s0);
    // Dropped if the vessel was reset meanwhile (revert / new launch cleared the lines).
    if (snap && gen === simGen && !snap.ground && snap.mode !== "destroyed") {
      madeFrom = s0;
      setPatches(ps);
      showPlanned(forceLines);
      judge();
      seeAir();
    }
  })().finally(() => {
    predictBusy = false;
    if (predictAgain) {
      predictAgain = false;
      recompute(forceLines);
    }
  });
}
let judging = false;
let judgedAt = 0;
let changeOf = "";
let judgedGen = -1;
function judge() {
  const now = performance.now();
  const s = snap;
  if (judgedGen !== simGen) {
    setVerdict(setVerdictPlan(null));
    changeOf = "";
    judgedGen = simGen;
  }
  if (!s || judging || now - judgedAt < 450) return;
  const end = groundEnd(patches);
  const n = picked();
  const to = n && planned.length ? groundEnd(planned) : null;
  const ship = end || to ? landerOf(craft, s, lostIn(s.switches)) : null;
  if (!ship || onWings(s)) {
    setVerdict(setVerdictPlan(null));
    return;
  }
  judging = true;
  judgedAt = now;
  const gen = simGen;
  const dv = to
    ? queueView()
        .list.slice(0, queue.indexOf(n!) + 1)
        .reduce((a, m) => a + m.dv, 0)
    : 0;
  void askPredictor<(Landing | null)[]>({
    kind: "landing",
    t: s.t,
    ways: [
      end && { ship, path: end },
      to && { ship: spent(ship, dv), path: to },
    ],
  })
    .then(([a, b]) => {
      if (gen !== simGen) return;
      // Another word only once it has come out twice: on the edge between two it would flicker.
      const is = (x: Landing | null) =>
        x ? `${x.kind} ${x.lacks} ${x.body}` : "";
      const word = is(a);
      const same = !verdict || !a || word === is(verdict) || word === changeOf;
      changeOf = word;
      if (same) setVerdict(a);
      else setTimeout(judge, 460); // asked again at once, not at the next look at the path
      setVerdictPlan(b);
    })
    .finally(() => {
      judging = false;
    });
}

/** s until braking has to begin; null: it needn't, it already has, or it's no use. */
export const brakeIn = (t: number) =>
  verdict &&
  verdict.kind !== "impact" &&
  verdict.brakeAt !== null &&
  snap!.thrust <= 0
    ? verdict.brakeAt - t
    : null;

/** Time warp stops before braking has to begin, sooner the faster it runs. */
let brakeStop = -Infinity;
export function stopToBrake(s: Snapshot) {
  const left = brakeIn(s.t);
  const next = nextBurn();
  if (
    left === null ||
    s.effWarp <= 1 ||
    menu.open ||
    (next && next.t < verdict!.brakeAt!) ||
    (s.warpTarget !== null && s.warpTarget < verdict!.brakeAt!)
  ) {
    return;
  }
  if (
    left > 15 + 0.2 * s.effWarp ||
    left < -5 ||
    (s.effWarp <= 4 && Math.abs(s.t - brakeStop) < 60)
  )
    return;
  brakeStop = s.t;
  setWarp(0);
  showMsg(`Brake in ${fmtTime(Math.max(0, left))}: time warp stopped`);
}

/**
 * Time warp stops where the body aimed at takes hold of the ship, unless a burn is planned there: a moon is gone past in a
 * second or two at full warp, and on into the dark.
 */
let heldBy: { gen: number; body: number } | null = null;
export function stopToCatch(s: Snapshot) {
  const was = heldBy;
  if (was?.gen === simGen && was.body === s.body) return;
  heldBy = { gen: simGen, body: s.body };
  if (
    was?.gen !== simGen ||
    BODIES[s.body].parent !== was.body ||
    s.body !== target ||
    s.effWarp <= 1 ||
    nextBurn()
  )
    return;
  setWarp(0);
  showMsg(`${BODIES[s.body].name} has hold of the ship: time warp stopped`);
}

/** The picked burn's path is the one the map's markers are about. */
export function showPlanned(force = false) {
  const n = picked();
  setPlanned(n && !missed(n) ? n.path : []);
  updateApproaches();
  refreshLines(force);
}

/** When the burn being edited has been left alone long enough to work out the ones after it. */
export let settleAt = 0;
export const setSettleAt = (v: typeof settleAt) => (settleAt = v);
let strayAt = 0;

/** The path of the ship a burn is about, for the predict worker. */
const trackFor = (q: Recipe | null) =>
  q && "ship" in q ? shipPath(q.ship, snap?.t ?? 0) : undefined;

/** Works out the burns that need it, in the predict worker, from the path now flown. */
async function workOut(ps: Patch[], s0: Snapshot) {
  const first = queue[0];
  const thrusting = s0.thrust > 0;
  if (!first) {
    dirtyFrom = Infinity;
    return;
  }
  if (first.begun && !first.path.length && first.post) {
    // a burn half flown when the world was left
    const p = first.post;
    first.path = await predictAsync(p.body, p.r, p.v, first.t);
  }
  let from = dirtyFrom;
  let one = performance.now() < settleAt;
  const opens = first.t - burnTime(dvOf(first)) / 2 - 10;
  if (
    first.begun ||
    missed(first) ||
    (!first.fresh && !first.err && s0.t > (thrusting ? first.t - 2 : opens))
  ) {
    if (from === 0) from = 1;
  } else if (thrusting) {
    // The path is changing under it. What is quickly worked out keeps up; the rest waits for the engine to stop.
    if (
      first.hand ||
      first.kind === "circularize" ||
      first.kind === "capture"
    ) {
      from = 0;
      one = true;
    } else if (from === 0) return;
  } else if (
    (first.pre || first.err) &&
    from > 0 &&
    performance.now() - strayAt > 2_000
  ) {
    const at = stateAt(ps, first.t);
    const was = first.pre;
    if (
      !at ||
      !was ||
      first.err ||
      at.patch.body !== was.body ||
      len(sub(at.v, was.v)) > 0.5 ||
      len(sub(at.r, was.r)) > 2_000
    ) {
      strayAt = performance.now();
      from = 0;
    }
  }
  if (from >= queue.length) {
    dirtyFrom = Infinity;
    return;
  }
  const list = queue.slice(from, one ? from + 1 : undefined);
  const vers = list.map((n) => n.ver);
  const qv = queueVer;
  const gen = simGen;
  const before = from ? queue[from - 1] : null;
  const start = before ? before.path : ps;
  const waits = "Waits for the burn before it";
  const steps = list.map((n): Step => ({
    t: n.t,
    pg: n.pg,
    nm: n.nm,
    rd: n.rd,
    recipe: n.recipe,
    solve: !n.keep && !n.hand && !!n.recipe,
    track: trackFor(n.recipe),
  }));
  dirtyFrom = Infinity; // what is changed from here on is added to it
  const got = start.length
    ? await askPredictor<StepResult[]>({
        kind: "chain",
        path: start,
        tMin: before ? before.t + GAP : s0.t + 5,
        steps,
      })
    : [];
  if (gen !== simGen) return;
  if (qv !== queueVer) return unsettle(Math.max(0, from - 1));
  list.forEach((n, i) => {
    const x = got[i];
    const same = n.ver === vers[i];
    if (same) n.keep = false;
    if (!x || "error" in x) {
      if (same) {
        n.err = x ? x.error : waits;
        n.path = [];
        n.fresh = false;
      }
      return;
    }
    n.path = x.path;
    n.err = null;
    if (!same) return;
    n.t = x.node.t;
    n.pg = x.node.pg;
    n.nm = x.node.nm;
    n.rd = x.node.rd;
    n.fresh = false;
    n.D = x.dv;
    n.base = [...s0.thrustDv];
    n.pre = { body: x.body, r: x.r, v: x.v };
    const v = add(x.v, x.dv);
    n.post = {
      body: x.body,
      r: x.r,
      v,
      el: elements(x.r, v, BODIES[x.body].mu),
    };
  });
  if (from + list.length < queue.length) unsettle(from + list.length);
}

/** 0: trajectory drawn relative to the surface (low in the air) .. 1: inertial orbit; lineNow: sim time drawn. */
export let surfK = 1;
export const setSurfK = (v: typeof surfK) => (surfK = v);
export let lineNow = 0;
export const setLineNow = (v: typeof lineNow) => (lineNow = v);

/**
 * How far a path is drawn over the turning ground (1) rather than as the true orbit (0). One that hits the ground
 * is: its end is then the actual spot. That eases off as the periapsis nears the surface, so becoming an orbit isn't a jump.
 */
function groundK(p: Patch, near: boolean) {
  const B = BODIES[p.body];
  if (p.end === "impact")
    return (
      1 -
      THREE.MathUtils.smoothstep(p.el.periapsis - B.radius, -0.02 * B.radius, 0)
    );
  return near
    ? 1 -
        Math.max(
          p.body === snap?.body ? surfK : 1,
          THREE.MathUtils.smoothstep(
            p.el.periapsis - B.radius,
            -0.25 * B.radius,
            0,
          ),
        )
    : 0;
}

/** Where a path that ends on the ground meets it, as drawn now (relative to the body); null if it doesn't. */
export function impactPoint(ps: Patch[]): { p: Patch; at: Vec3 } | null {
  const air = passOf(ps);
  if (air) {
    const last = air.pts[air.pts.length - 1];
    return air.down === null || air.lost || !ps[air.i]
      ? null
      : {
          p: { ...ps[air.i], end: "impact", t1: air.down },
          at: spotIn(air, last),
        };
  }
  const p = ps.find((x) => x.end === "impact");
  if (!p) return null;
  const B = BODIES[p.body];
  const r = propagate(p.r0, p.v0, p.t1 - p.t0, B.mu).r;
  return {
    p,
    at: turnedAbout(
      B,
      r,
      (-2 * Math.PI * groundK(p, p === patches[0]) * (p.t1 - lineNow)) /
        B.rotationPeriod,
    ),
  };
}

/** How a line's points were worked out, to move the whole of it on with the ship instead of working them out again (glide). */
interface Filled {
  p: Stretch;
  color: number;
  /** When, ms, and the sim time it was drawn for. */
  ms: number;
  t: number;
  /** How fast it turns with the ground, rad/s. */
  w: number;
  /** What was added to bring it to the ship; the place its points are counted from; of a closed one, where the ship was on it. */
  shift: Vec3;
  origin: Vec3;
  nu: number;
}
/** ms between two fillings of a line whose shape changes. */
const REFILL = 100;
/** m the ship goes before its line is filled anew: along a closed orbit, for the points packed round it; along an open one, for their precision. */
const FAR_CLOSED = 2_000;
const FAR_OPEN = 20_000;
const linePt = new THREE.Vector3();
const lineAxis = new THREE.Vector3();
const lineTurn = new THREE.Quaternion();
const lineColor = new THREE.Color();

/** Where a conic is at true anomaly th. */
function conicAt(el: Patch["el"], th: number, out: THREE.Vector3) {
  const rr = el.p / (1 + el.e * Math.cos(th));
  const a = rr * Math.cos(th);
  const b = rr * Math.sin(th);
  return out.set(
    el.P[0] * a + el.Q[0] * b,
    el.P[1] * a + el.Q[1] * b,
    el.P[2] * a + el.Q[2] * b,
  );
}
const nuOf = (el: Patch["el"], r: Vec3) =>
  Math.atan2(dot(r, el.Q), dot(r, el.P));
/** Which way it runs there, as an angle from P toward Q. */
const slopeAt = (el: Patch["el"], nu: number) =>
  Math.atan2(el.e + Math.cos(nu), -Math.sin(nu));
/** From where a path is at the time drawn to where the ship is drawn. */
const toShip = (p: Patch, at: Vec3): Vec3 =>
  sub(at, propagate(p.r0, p.v0, lineNow - p.t0, BODIES[p.body].mu).r);
/** How fast a path's line turns with the ground under it, rad/s. */
const turnRate = (p: Stretch, near: boolean) =>
  goesRound(p)
    ? 0
    : (2 * Math.PI * (p.lands ? 1 : groundK(p, near))) /
      BODIES[p.body].rotationPeriod;

/**
 * The ship's own line, a frame on: as long as its shape stays, the line as it is moves with the ship and turns with the
 * ground. A closed one slides along itself, so that the ship stays where its points are packed and the trail begins.
 * False: it has to be filled anew.
 */
function glide(line: Ribbon, p: Stretch, color: number, at: Vec3): boolean {
  const f = line.userData.fill as Filled | undefined;
  if (!line.visible || f?.p !== p || f.color !== color) return false;
  const o = f.origin;
  const to = line.userData.origin as Vec3;
  const { el } = p;
  if (goesRound(p)) {
    const nu = nuOf(el, at);
    conicAt(el, f.nu, lineAxis);
    linePt.set(o[0], o[1], o[2]).sub(lineAxis);
    const was = lineAxis.clone();
    conicAt(el, nu, lineAxis);
    if (was.distanceTo(lineAxis) > FAR_CLOSED) return false;
    was.copy(lineAxis);
    const [x, y, z] = cross(el.P, el.Q);
    lineTurn.setFromAxisAngle(
      lineAxis.set(x, y, z),
      slopeAt(el, nu) - slopeAt(el, f.nu),
    );
    linePt.applyQuaternion(lineTurn).add(was).toArray(to);
  } else {
    const stale =
      Math.abs(turnRate(p, true) - f.w) > 1e-3 * Math.abs(f.w) ||
      len(sub(at, o)) > FAR_OPEN;
    if (stale && performance.now() - f.ms > REFILL) return false;
    const by = sub(toShip(p, at), f.shift);
    const [x, y, z] = poleOf(BODIES[p.body]);
    lineTurn.setFromAxisAngle(lineAxis.set(x, y, z), f.w * (lineNow - f.t));
    linePt.set(o[0], o[1], o[2]).applyQuaternion(lineTurn).toArray(to);
    for (let i = 0; i < 3; i++) to[i] += by[i];
  }
  line.quaternion.copy(lineTurn);
  return true;
}

/** at: the vessel's current position, to centre the dense sampling (and the origin) on it: asked every frame, it is filled only when its shape has changed (glide). */
export function fillLine(line: Ribbon, p: Stretch, color: number, at?: Vec3) {
  if (at && glide(line, p, color, at)) return;
  const B = BODIES[p.body];
  const el = p.el;
  // Sample densely next to the vessel (start of the current trajectory) so the line holds still there.
  const near = p === patches[0] || p === stretches(patches)[0]?.p;
  const closed = goesRound(p);
  // The prediction is up to ~0.1 s old while thrusting: drawn as is, the line starts tens of
  // metres behind the vessel. Shift it so it passes through where the vessel is drawn now.
  const shift: Vec3 = at && !closed && near ? toShip(p, at) : [0, 0, 0];
  // A path that comes back down is drawn over the turning ground (where you'll land): each point
  // at time ti is turned back by the planet's rotation between now and then. It blends to the true
  // path as the vessel leaves the air, or as the periapsis rises to the ground: so it is already
  // the true path when it becomes a closed orbit (no jump), and a closed orbit, whose far side is
  // half a period ahead, never swings about.
  const ends = p.lands ?? p.t1;
  const hits = p.end === "impact" || !!p.lands;
  const w = turnRate(p, near);
  // A path that starts later (after a node) has to leave from the line it branches off, so its turn grows
  // from nothing there to the whole of it at the ground, where the X marks the spot.
  const grow = hits && !near ? (ends - lineNow) / Math.max(1, ends - p.t0) : 0;
  // Store points relative to the vessel (when the line is around the vessel's body): float32
  // vertices ~1,300 km from the planet centre only hold ~12 cm, which wobbles visibly up close.
  const origin: Vec3 = at
    ? [...at]
    : p.body === snap?.body
      ? [...snap.r]
      : [0, 0, 0];
  const arr = line.pts;
  const nu0 = near ? nuOf(el, at ?? p.r0) : 0;
  // An open path is one conic too, walked by true anomaly from its start to its end: solving for each point by time
  // is slow. Not for a line or a parabola, more than once round, or where the ground turns far under it on the way
  // (the points are then better even in time).
  const span = p.t1 - p.t0;
  const byAnomaly =
    !closed &&
    span < el.period &&
    Math.abs(el.e - 1) > 1e-6 &&
    Math.abs(w) * (grow ? ends - lineNow : span) < 0.5 &&
    !isRadial(p.r0, p.v0, B.mu);
  let from = 0;
  let sweep = 0;
  if (byAnomaly) {
    from = nuOf(el, p.r0);
    sweep = nuOf(el, propagate(p.r0, p.v0, span, B.mu).r) - from;
    if (el.e < 1 && (sweep < -1e-9 || (sweep < 1e-6 && span > el.period / 2)))
      sweep += 2 * Math.PI;
  }
  const base = lineColor.set(color);
  const v = linePt;
  const [ax, ay, az] = poleOf(B);
  lineAxis.set(ax, ay, az);
  // The orbit you're on fades like a trail: brightest just behind the vessel, dimmest just ahead
  // of it, so the direction of travel reads at a glance. (Its points run half an orbit behind the
  // vessel, through it at the middle, to half an orbit ahead.)
  const trail = near && closed;
  for (let i = 0; i <= LINE_PTS; i++) {
    let far: number;
    if (closed) {
      // By true anomaly, all the way round (around the vessel: packed near it).
      const u = -1 + (2 * i) / LINE_PTS;
      const th = near ? nu0 + Math.PI * Math.sign(u) * u * u : Math.PI * u;
      far = conicAt(el, th, v).length();
    } else {
      const f = i / LINE_PTS;
      const g = near ? f * f : f;
      let dt = span * g;
      if (byAnomaly) {
        const th = from + sweep * g;
        conicAt(el, th, v);
        // (when it gets there matters only to the ground turning)
        if (w && i > 0 && i < LINE_PTS)
          dt = timeToAnomaly(p.r0, p.v0, B.mu, th);
      } else {
        const { r } = propagate(p.r0, p.v0, dt, B.mu);
        v.set(r[0], r[1], r[2]);
      }
      far = v.length();
      v.x += shift[0];
      v.y += shift[1];
      v.z += shift[2];
      if (w)
        v.applyAxisAngle(
          lineAxis,
          -w * (grow ? dt * grow : p.t0 + dt - lineNow),
        );
    }
    arr[i * 3] = v.x - origin[0];
    arr[i * 3 + 1] = v.y - origin[1];
    arr[i * 3 + 2] = v.z - origin[2];
    const ph = i > LINE_PTS / 2 ? i / LINE_PTS - 0.5 : 0.5 + i / LINE_PTS;
    tint(B, far - B.radius, base)
      .multiplyScalar(trail ? 0.12 + 0.88 * ph ** 1.6 : 1)
      .toArray(line.cols, i * 3);
  }
  line.userData.origin = origin;
  line.userData.fill = {
    p,
    color,
    ms: performance.now(),
    t: lineNow,
    w,
    shift,
    origin: [...origin],
    nu: nu0,
  } satisfies Filled;
  line.quaternion.identity();
  line.commitColors();
  line.commitPoints();
  line.material.color.setHex(0xffffff); // (each point has its own)
  line.userData.air = undefined;
  line.userData.body = p.body;
  line.visible = true;
}

/**
 * Rebuild the trajectory lines only when the path changed (or every 8 s, to keep the dense
 * sampling around the vessel): a coasting orbit is fixed, so re-sampling it 10×/s was pure
 * waste and made the line twitch.
 */
let lineKey = "";
let lineAt = 0;

/** The path after burn k, as far as the stretch the next burn is on. */
export function pathToNext(k: number): Patch[] {
  const { path } = queue[k];
  const next = queue[k + 1];
  const last =
    next && !next.err && next.pre
      ? path.findIndex(
          (p) =>
            p.body === next.pre!.body && (next.t <= p.t1 || p.end === "none"),
        )
      : -1;
  return last < 0 ? path : path.slice(0, last + 1);
}
let linesWere = false;
/**
 * Each frame, once the lines have their places: whether the paths are to be seen. Hidden ones aren't filled, so they are when
 * they come back, and stand where they belong in that same frame.
 */
export function showLines(on: boolean) {
  // (a shown line has the path worked out again where another world takes hold: see framePose)
  const from = patches[0]?.body;
  if (
    !on &&
    snap &&
    from !== undefined &&
    from !== snap.body &&
    performance.now() - lastPredict > 100
  )
    recompute();
  if (on === linesWere) return;
  linesWere = on;
  refreshLines(true);
  for (const l of lines) {
    if (!l.visible) continue;
    const { body, origin } = l.userData as { body: number; origin: Vec3 };
    l.position.set(...relW(add(bodyPos(BODIES[body], renderT), origin)));
  }
}
export function refreshLines(force = false) {
  if (!mapMode && !showTrajectory) {
    lines.forEach((l) => (l.visible = false));
    lineKey = "";
    return;
  }
  const sig = (ps: Patch[]) =>
    ps
      .map(
        (p) =>
          `${p.body}:${p.end}:${p.el.a.toPrecision(7)}:${p.el.e.toFixed(6)}:${p.el.P.map((x) => x.toFixed(4)).join()}:${p.el.Q.map((x) => x.toFixed(4)).join()}`,
      )
      .join("/");
  // Each burn's path, as far as the next burn on it. The one picked stands out.
  const plan: { p: Stretch | null; air: Got | null; c: number; on: boolean }[] =
    [];
  const sel = picked();
  if (!missed(queue[0])) {
    queue.forEach((n, k) => {
      const after = queue[k + 1];
      const air = n === sel ? passOf(planned) : null;
      const ps = air && !(after && after.t < air.pts[0].t) ? planned : null;
      const ways = ps
        ? stretches(ps)
        : pathToNext(k).map((p, c) => ({ p, air: null, c }));
      for (const x of ways) plan.push({ ...x, on: n === sel });
    });
  }
  if (
    hopping?.f &&
    (!hopping.on || (hopping.f.orbit && snap!.t < hopping.f.leave.t0)) &&
    mapMode
  ) {
    const a = hopping.f.at.find((x) => x.t > hopping!.f!.leave.t1 - 1e-6)!;
    const B = snap!.body;
    plan.push({
      p: {
        body: B,
        r0: a.r,
        v0: a.v,
        t0: a.t,
        t1: hopping.f.land.t0,
        end: "none",
        el: elements(a.r, a.v, BODIES[B].mu),
      },
      air: null,
      c: 0,
      on: true,
    });
  }
  const key = `${sig(patches)}|${plan.map((x) => `${x.on}${x.p ? sig([x.p]) : "air"}`).join("|")}`;
  const now = performance.now();
  if (!force && key === lineKey && now - lineAt < 8_000) return;
  lineKey = key;
  lineAt = now;
  lines.forEach((l) => (l.visible = false));
  let i = 0;
  // Each later patch (the orbit after an SOI change, a capture) has its own colour and is fainter.
  const fade = (l: Ribbon, j: number, k = 1) => {
    l.material.opacity = 0.85 * k * 0.6 ** j;
  };
  stretches(patches).forEach(({ p, air, c: j }) => {
    if (i < lines.length) {
      lines[i].userData.was = null;
      lines[i].quaternion.identity(); // (it may have turned with the ground: glide)
      if (air) fillAir(lines[i], air);
      else fillLine(lines[i], p!, CURRENT_COLORS[j % 3]);
      fade(lines[i++], j);
    }
  });
  for (const { p, air, c: j, on } of plan) {
    if (i >= lines.length) break;
    const l = lines[i++];
    const color = PLANNED_COLORS[j % 3];
    if (!p) {
      fade(l, 0, on ? 1 : 0.5);
      l.quaternion.identity();
      fillAir(l, air!);
      l.userData.was = null;
      continue;
    }
    const is = `${color}${sig([p])}${p.t0} ${p.t1} ${p.lands}`;
    const was = l.userData.was as { is: string; at: number } | null;
    fade(l, j, on ? 1 : 0.5);
    // A long queue is many lines: those that are as they were stay (a path to the ground turns with it, so it doesn't).
    if (was?.is === is && now - was.at < 8_000 && p.end !== "impact") {
      l.visible = true;
      continue;
    }
    fillLine(l, p, color);
    l.userData.was = { is, at: now };
  }
}

export let phCache: {
  s: Snapshot;
  craft: Compiled;
  at: number;
  tanks?: Phase[];
  able?: Phase[];
  auto?: Phase[];
} | null = null;
export const setPhCache = (v: typeof phCache) => (phCache = v);

/** Only electric engines, jets and propellers are lit: they make no smoke or steam. */
export const electricOnly = () => {
  const s = snap!;
  const on = craft.engines.filter(
    (e) =>
      e.stage >= 0 &&
      e.stage < s.stageIdx &&
      attachedAt(craft, e.seg, s.stageIdx),
  );
  return on.length > 0 && on.every((e) => e.watts || e.air);
};

/** ms the count of the fuel holds, unless a stage goes. */
const COUNT = 250;
/** The ship as it is now, counted once for all who ask. exact: for this very snapshot (the autopilot, which flies by it). */
function counted(s: Snapshot, exact: boolean) {
  const now = performance.now();
  const c = phCache;
  if (
    c?.craft !== craft ||
    c.s.gen !== s.gen ||
    c.s.stageIdx !== s.stageIdx ||
    (c.s !== s && (exact || now - c.at > COUNT))
  )
    phCache = { s, craft, at: now };
  return phCache!;
}
/** The m/s in its tanks, stage by stage (inTanks). */
export function phasesNow(s: Snapshot, exact = false) {
  const c = counted(s, exact);
  return (c.tanks ??= inTanks(craft, flownAs(craft, c.s)));
}
/** What it can burn now, with its engines as they stand (able). */
export function ableNow(s: Snapshot, exact = false) {
  const c = counted(s, exact);
  return (c.able ??= able(craft, flownAs(craft, c.s)));
}
/** m/s of it that an autopilot that fires the stages itself will burn (willBurn). */
export function willBurnNow(s: Snapshot) {
  const c = counted(s, false);
  c.auto ??= willBurn(craft, flownAs(craft, c.s));
  return c.auto.reduce((a, p) => a + p.dv, 0);
}
/** What a burn is timed by: what it can burn now, and the rest in its tanks as if all its engines ran. */
export const timedBy = (s: Snapshot) => timedStages(phasesNow(s), ableNow(s));
/** s its turning needs to point along `dir`: 0 when it does, or when nothing aboard can turn it. */
export function turnFor(dir: Vec3): number {
  if (!snap?.swift || !len(dir)) return 0;
  const to = norm(qRotate(conj(snap.q), dir)); // (as the ship lies: its nose is +Y)
  const axis = cross([0, 1, 0], to);
  // (exactly behind it: it pitches over)
  const u: Vec3 = len(axis) > 1e-6 ? norm(axis) : [1, 0, 0];
  return turnTime(Math.atan2(len(axis), to[1]), u, snap.swift, 0.5);
}
/** When it begins: it is centred on its node. */
export const burnStart = (n: ManeuverNode) => n.t - burnTime(len(n.D)) / 2;
/** When to stop a warp to this burn: in time to turn to it, and a few seconds more. */
export const readyBy = (n: ManeuverNode) => burnStart(n) - turnFor(n.D) - 12;
/** Too near to warp to it, `left` s before it begins. */
export const burnFirst = (n: ManeuverNode, left: number) =>
  `${turnFor(n.D) > 0 ? "Turn to the burn" : "The burn comes"} first: it is in ${Math.ceil(left)} s`;
/** s at full throttle for so many m/s from now. Short: the propellant runs out on the way. */
export const burnTime = (dv: number) =>
  snap ? burnTimes(timedBy(snap), [dv])[0] : 0;

/**
 * Δv still to burn. Closed-loop: the velocity that would put us on the planned
 * orbit's energy, along the planned orbit's direction at our current anomaly,
 * minus our velocity. Unlike "planned Δv minus Δv delivered", this absorbs
 * finite-burn and steering losses, which matter hugely on transfer burns.
 */
let remCache: { frame: number; v: Vec3 | null } | null = null;
export let frameNo = 0;
export const setFrameNo = (v: typeof frameNo) => (frameNo = v);

/** remaining(), computed once per frame. */
export function remainingNow(): Vec3 | null {
  if (remCache?.frame !== frameNo)
    remCache = { frame: frameNo, v: remaining() };
  return remCache.v;
}
function remaining(): Vec3 | null {
  const o = subOrder();
  if (o) return scale(o.dir, Math.max(0.1, o.dv));
  const node = nextBurn();
  if (!node || !snap) return null;
  const { r, v } = snap;
  const post = node.post;
  const openLoop = sub(node.D, sub(snap.thrustDv, node.base));
  // Until the burn window opens, show the planned Δv; then steer closed-loop (Auto burn to its end, though a stronger stage would open it later).
  if (
    post?.body !== snap.body ||
    (!autoBurn && snap.t < node.t - burnTime(len(node.D)) / 2)
  )
    return openLoop;
  const mu = BODIES[post.body].mu;
  const el = post.el;
  const nu = Math.atan2(dot(r, el.Q), dot(r, el.P));
  const k = Math.sqrt(mu / el.p);
  const dir = norm(
    add(scale(el.P, -k * Math.sin(nu)), scale(el.Q, k * (el.e + Math.cos(nu)))),
  );
  const E = dot(post.v, post.v) / 2 - mu / len(post.r);
  const vt = Math.sqrt(Math.max(0, 2 * (E + mu / len(r))));
  return sub(scale(dir, vt), v);
}

/** The path the burns planned so far leave, from which the next one is planned. */
export function tail(): { ps: Patch[]; tMin: number; why: string | null } {
  const n = queue[queue.length - 1];
  const bad = queue.findIndex((x) => x.err || missed(x));
  if (!n) return { ps: patches, tMin: (snap?.t ?? 0) + 5, why: null };
  return {
    ps: n.path,
    tMin: n.t + GAP,
    why:
      bad >= 0 ? `Sort out burn ${bad + 1} first` : n.path.length ? null : "…",
  };
}
const FULL = 8;
function insert(i: number, n: ManeuverNode) {
  queue.splice(i, 0, n);
  setQueueVer(queueVer + 1);
  setPickedId(n.id);
  setAdding(false);
  unsettle(i);
  recompute();
}

/** A burn of nothing yet at time t, after `i` others. */
export function addNode(t: number, i = queue.length) {
  if (refused()) return;
  if (queue.length >= FULL)
    return showMsg(`${FULL} burns are the most that can be planned`);
  insert(i, newNode({ t, pg: 0, nm: 0, rd: 0 }, "manual", null));
}
/** Auto burn lets go of the burn, with the engine off if it was at it. */
export function dropAutoBurn() {
  if (autoBurn) {
    control.throttle = 0;
    setThrottleTarget(null);
  }
  setAutoBurn(null);
}
export function removeNode(n: ManeuverNode) {
  const i = queue.indexOf(n);
  if (i < 0) return;
  queue.splice(i, 1);
  setQueueVer(queueVer + 1);
  if (i === 0) dropAutoBurn();
  if (pickedId === n.id) setPickedId((queue[i] ?? queue[i - 1])?.id ?? 0);
  if (queue.length) unsettle(i);
  showPlanned(true);
  recompute();
}

/** When the path next comes by where a passed burn is, with time to get ready (null: it doesn't). */
export function nextPass(n: ManeuverNode): number | null {
  const p = patches[0];
  if (!snap || !p || !goesRound(p) || (n.pre && n.pre.body !== p.body))
    return null;
  const T = p.el.period;
  let t = n.t;
  if (n.pre) {
    const nu = Math.atan2(dot(n.pre.r, p.el.Q), dot(n.pre.r, p.el.P));
    t = p.t0 + timeToAnomaly(p.r0, p.v0, BODIES[p.body].mu, nu);
  }
  const soon = snap.t + 60 + burnTime(dvOf(n)) / 2;
  t += Math.max(0, Math.ceil((soon - t) / T)) * T;
  return p.end === "none" || t < p.t1 ? t : null;
}

/** A missed burn, or one that can't be flown any more, worked out from where the ship is now. */
export function planAgain(n: ManeuverNode) {
  if (!snap || refused()) return;
  if (n.recipe) {
    n.hand = false;
    delete n.recipe.after;
  } else {
    const t = nextPass(n);
    if (t === null) return showMsg("This path does not come by there again");
    n.t = t;
  }
  n.begun = false;
  n.fresh = true;
  n.keep = false;
  n.err = null;
  n.ver++;
  unsettle(queue.indexOf(n));
  recompute();
}

// ---- Maneuver presets ---------------------------------------------------------

export let planBusy: BurnKind | null = null;

/** Burns worked out in the predict worker and added after the others. */
export function addPreset(recipes: Recipe[], ok: () => boolean = () => true) {
  const from = tail();
  const gen = simGen;
  const qv = queueVer;
  const body = snap?.body;
  if (refused() || planBusy || !from.ps.length) return;
  if (from.why) return showMsg(from.why);
  if (queue.length + recipes.length > FULL)
    return showMsg(`${FULL} burns are the most that can be planned`);
  planBusy = recipes[0].kind;
  void askPredictor<StepResult[]>({
    kind: "chain",
    path: from.ps,
    tMin: from.tMin,
    steps: recipes.map((recipe) => ({
      t: 0,
      pg: 0,
      nm: 0,
      rd: 0,
      recipe,
      solve: true,
      track: trackFor(recipe),
    })),
  })
    .then((got) => {
      // Dropped if the flight, the target or the burns changed while it was being worked out.
      if (
        !snap ||
        gen !== simGen ||
        qv !== queueVer ||
        snap.body !== body ||
        !ok()
      )
        return;
      const bad = got.find((x) => "error" in x);
      if (bad && "error" in bad) return showMsg(bad.error);
      const i = queue.length;
      got.forEach((x, k) => {
        if (!("error" in x))
          queue.push(newNode(x.node, recipes[k].kind, recipes[k]));
      });
      setQueueVer(queueVer + 1);
      setPickedId(queue[i].id);
      setAdding(false);
      if (!nodeTab.startsWith("mod ")) setNodeTab("burn"); // planned from a mod's tab (the autopilot): it stays in front
      unsettle(i);
      recompute();
      const said = got[0];
      if ("note" in said && said.note) showMsg(said.note);
    })
    .finally(() => {
      planBusy = null;
    });
}

/** The moon whose orbit the path ends in, to go home from. */
export function moonAtEnd(): Body | null {
  const o = endOrbit(tail().ps);
  const b = o && BODIES[o.body];
  return b && b.parent !== null && !BODIES[b.parent].star ? b : null;
}

/** o: for a ship, how the meeting goes (Recipe "meet"). */
export function preset(a: string, o?: { offset?: number; within?: number }) {
  const { ps, tMin } = tail();
  if (a === "land") return pressLand();
  if (a === "circ-ap" || a === "circ-pe") {
    const c = roundAt(ps, a === "circ-ap", tMin);
    if (c) {
      addPreset([
        {
          kind: c.patch.el.e >= 1 ? "capture" : "circularize",
          ap: a === "circ-ap",
          body: c.patch.body,
        },
      ]);
    }
  } else if (a === "return") {
    const m = moonAtEnd();
    if (!m) return;
    const stop: Recipe = { kind: "circularize", ap: false, body: m.parent! };
    addPreset([
      { kind: "return", body: m.id },
      ...(homeHeight(BODIES[m.parent!]).air ? [] : [stop]),
    ]);
  } else if ((a === "planes" || a === "intercept") && target !== null) {
    const tg = target;
    addPreset([{ kind: a, target: tg }], () => target === tg);
  } else if (
    (a === "planes" || a === "intercept" || a === "match") &&
    targetShip !== null
  ) {
    const ship = targetShip;
    const kinds =
      a === "planes"
        ? (["align"] as const)
        : a === "match"
          ? (["match"] as const)
          : (["meet", "match"] as const);
    addPreset(
      kinds.map((kind) => ({ kind, ship, ...o })),
      () => targetShip === ship,
    );
  }
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startTargeting() {
  onFlight(() => {
    clearQueue();
    setPatches([]);
    setSentTarget(undefined); // the new Flight doesn't know the target
  }, "here");
}
