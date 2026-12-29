/** The Transfer tab (windows to another planet), and what comes next on a trajectory. */
import { landable } from "../sim/suborbital";
import { canLand, landRefused, refuseFuel, shortOf, SPARE } from "./autoBurn";
import { type Vec3, cross, len, dot, norm, qRotate, sub } from "../sim/vec";
import { type Patch, stateAt } from "../sim/predict";
import {
  snap,
  simGen,
  target,
  queue,
  radiation,
  nodeEl,
  targetShip,
  patches,
  verdict,
  verdictPlan,
  craft,
} from "./ctx";
import { send, showMsg } from "./simLink";
import {
  BODIES,
  type Body,
  bodyPos,
  bodyVel,
  planetOf,
  stepsInto,
  toOrbit,
} from "../sim/bodies";
import { atBody } from "../sim/axis";
import type { Snapshot } from "../sim/protocol";
import { climbStages } from "../sim/climb";
import { MAX_TILT_LEGS } from "../sim/limits";
import {
  askPredictor,
  tail,
  addPreset,
  planBusy,
  moonAtEnd,
  deg,
  caEnd,
  ableNow,
  brakeIn,
  phasesNow,
  willBurnNow,
} from "./targeting";
import { tripTo, type Windows, type Window } from "../sim/transfer";
import {
  type Elements,
  elements,
  propagate,
  timeToRadius,
} from "../sim/kepler";
import { endOrbit, roundAt } from "../sim/queue";
import { TransferTab } from "../ui/transferTab";
import { addAlarm, warpUntil } from "../plugins/alarms";
import { ModTab } from "../ui/modTabs";
import { inOrbits, planeNodes, orbitNormal } from "../sim/mapTools";
import { NEARBY, climbCost, type Launches } from "../sim/plan";
import { offerSound } from "../audio/cockpit";
import { fmtTime, fmtDist } from "../ui/hud";
import { type Landing, groundEnd } from "../sim/landing";
import { type OrbitEvent } from "../ui/environment";
import { landingAbout } from "../ui/landingInfo";
import { shipWorld, shipName, shipPath } from "./othersView";

// ---- The Transfer tab: windows to another planet (src/sim/transfer.ts) ----

/** Where a trip to the target would go: the target, or the planet it belongs to. Null: none to plan (no target, or the same planet's moons). */
export function transferTo(): Body | null {
  return snap && target !== null
    ? tripTo(BODIES[snap.body], BODIES[target])
    : null;
}

/** The orbit the ship would leave its planet from, if it is in one (or will be, after the burns planned). */
export function waitingOrbit():
  | { r: Vec3; v: Vec3; t: number; el: Elements; why: string | null }
  | { r: null; v: null; why: string } {
  const s = snap!;
  const P = planetOf(BODIES[s.body]);
  if (s.ground) return { r: null, v: null, why: "Plan the burn once in orbit" };
  const { ps, why } = tail();
  const o = endOrbit(ps);
  if (why) return { r: null, v: null, why };
  if (!queue.length && s.body !== P.id) {
    return {
      r: null,
      v: null,
      why: `Plan the burn once back in orbit around ${P.name}`,
    };
  }
  if (o?.body !== P.id)
    return {
      r: null,
      v: null,
      why: `Plan the burn once in a steady orbit around ${P.name}`,
    };
  return { r: o.r0, v: o.v0, t: o.t0, el: o.el, why: null };
}
export let tabFor: number | null = null;
export const setTabFor = (v: typeof tabFor) => (tabFor = v);
let windows: { key: string; w: Windows | null; asked: number } | null = null;
export let transferTab!: TransferTab;
export function warpTrip(w: Window) {
  const o = waitingOrbit();
  const lead = o.r ? Math.max(600, o.el.period) : 43_200; // time to launch, or to plan the burn
  if (!snap || w.td - lead <= snap.t)
    return showMsg("It is nearly time to leave");
  send({ type: "warpTo", t: warpUntil(w.td - lead) });
}
export function askWindows(to: Body, from = waitingOrbit()) {
  const { t, body } = snap!;
  return askPredictor<Windows>({
    kind: "windows",
    from: {
      from: planetOf(BODIES[body]).id,
      to: to.id,
      t: from.r ? Math.max(t, from.t) : t,
      r: from.r,
      v: from.v,
    },
  });
}
export function planTransferAt(w: Window) {
  const to = transferTo();
  if (snap && to && waitingOrbit().r) {
    addPreset(
      [{ kind: "transfer", target: to.id, td: w.td, tof: w.tof }],
      () => transferTo() === to,
    );
  }
}

/** The ways there, as far as they are known. */
export function tripNow(to: Body) {
  const s = snap!;
  const from = waitingOrbit();
  const P = planetOf(BODIES[s.body]);
  // Looked for again when the orbit has changed, or the first days of the chart have gone by.
  const el = from.r && from.el;
  const key = `${P.id} ${to.id} ${el ? [el.periapsis / 5e4, el.apoapsis / 5e4, ...cross(el.P, el.Q).map((x) => x * 20)].map(Math.round).join() : ""}`;
  const w = windows?.w;
  const stale =
    windows?.key !== key ||
    (w && (s.t - w.t0 > 0.03 * (w.t1 - w.t0) || s.t < w.t0 - 3600));
  if (stale && performance.now() - (windows?.asked ?? -1e9) > 1500) {
    const ask = (windows = {
      key,
      w: windows?.key.startsWith(`${P.id} ${to.id} `) ? windows.w : null,
      asked: performance.now(),
    });
    void askWindows(to, from).then((x) => {
      if (windows === ask) windows.w = x;
    });
  }
  return {
    w: windows?.w ?? null,
    why: from.why,
    busy: planBusy === "transfer",
    crew: !!radiation.now?.each.size,
  };
}
export const drawTransfer = (to: Body) =>
  transferTab.update({ now: snap!.t, to: to.name, ...tripNow(to) });
export let modTab!: ModTab;

const PRESET_ICONS = {
  return:
    '<circle cx="5" cy="10.5" r="3.8"/><circle cx="13" cy="3" r="1.6" fill="currentColor"/><path d="M11 2.2C7.5 1.6 4 3 2.6 6M2 3.4l.5 2.8 2.7-.7"/>',
  "circ-ap":
    '<circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="2.5" r="1.8" fill="currentColor"/>',
  "circ-pe":
    '<circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="13.5" r="1.8" fill="currentColor"/>',
  planes:
    '<ellipse cx="8" cy="8" rx="6.5" ry="2.4"/><ellipse cx="8" cy="8" rx="6.5" ry="2.4" transform="rotate(-35 8 8)"/>',
  intercept:
    '<circle cx="8" cy="8" r="5.5"/><circle cx="8" cy="8" r="1.8" fill="currentColor"/><path d="M8 .5v3M8 12.5v3M.5 8h3M12.5 8h3"/>',
  land: '<path d="M2 14h12M8 2v8M4.5 7 8 10.5 11.5 7"/>',
  launch:
    '<path d="M8 1.5c2.2 1.8 3 4 3 6.2V11H5V7.7C5 5.5 5.8 3.3 8 1.5zM5 8.5 3 11v2M11 8.5l2 2.5v2M8 12.5V15"/>',
  match:
    '<circle cx="5" cy="5" r="1.8" fill="currentColor"/><circle cx="5" cy="11" r="1.8" fill="currentColor"/><path d="M8.5 5h6M8.5 11h6"/>',
};
type Preset = keyof typeof PRESET_ICONS;
export const PRESET_NAMES: Record<Preset, string> = {
  "circ-ap": "Circularize at Ap",
  "circ-pe": "Circularize at Pe",
  return: "Return home",
  land: "Land",
  planes: "Match planes",
  intercept: "Intercept",
  match: "Match speed",
  launch: "Launch to target",
};
export const presetBtn = (act: Preset, next = false) =>
  `<button class="nd-item${next ? " nd-next" : ""}" data-act="${act}"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.3">${PRESET_ICONS[act]}</svg><span class="nd-name">${PRESET_NAMES[act]}</span><span class="nd-val num"></span></button>`;

/** The presets but for the one that comes next: that has its place at the top. */
export const presetList = (next: Preset | null) => {
  const some = (...acts: Preset[]) =>
    acts
      .filter((a) => a !== next)
      .map((a) => presetBtn(a))
      .join("");
  return `<div class="nd-sec lbl">ORBIT</div>${some("land", "circ-ap", "circ-pe", "return")}<div class="nd-sec lbl nd-tgt">TARGET</div>${some("planes", "intercept", "match")}<div class="nd-why"></div>`;
};

/** Which presets apply now, and what each would cost: written into the buttons already there. */
export function drawPresets() {
  if (!snap) return;
  const set = (act: string, on: boolean, val: string, tip: string) => {
    const b = nodeEl.querySelector<HTMLButtonElement>(
      `.nd-item[data-act=${act}]`,
    );
    if (!b) return;
    if (b.disabled === on) b.disabled = !on;
    if (b.title !== tip) b.title = tip;
    const v = b.querySelector(".nd-val")!;
    if (v.textContent !== val) v.textContent = val;
  };
  const end = tail();
  for (const [act, ap] of [
    ["circ-ap", true],
    ["circ-pe", false],
  ] as const) {
    const c = roundAt(end.ps, ap, end.tMin);
    const dry = !phasesNow(snap).some((p) => p.dv > 0.5);
    set(
      act,
      !!c && !end.why && !dry,
      dry ? "No fuel" : c ? `${Math.abs(c.dv).toFixed(0)} m/s` : "",
      `Plan a burn at ${ap ? "apoapsis" : "periapsis"} that makes the orbit round${c && c.patch.body !== snap.body ? `, at ${BODIES[c.patch.body].name}` : ""}`,
    );
  }
  const landB = nodeEl.querySelector<HTMLElement>(".nd-item[data-act=land]");
  const lands = landable(snap.body);
  if (landB?.hidden === lands) landB.hidden = !lands;
  set(
    "land",
    canLand(snap) && !queue.length,
    "",
    "Plan the way down from this orbit",
  );
  const no = nodeEl.querySelector(".nd-noland")!;
  const said = landRefused();
  if (no.textContent !== said) no.textContent = said;
  const moon = moonAtEnd();
  const homeB = nodeEl.querySelector<HTMLElement>(".nd-item[data-act=return]");
  if (homeB?.hidden === !!moon) homeB.hidden = !moon;
  if (moon) {
    set(
      "return",
      !end.why && !planBusy,
      planBusy === "return" ? "…" : BODIES[moon.parent!].name,
      `One burn that leaves ${moon.name} and comes back to ${BODIES[moon.parent!].name}`,
    );
  }
  const matchB = nodeEl.querySelector<HTMLElement>(".nd-item[data-act=match]");
  if (matchB?.hidden === (targetShip !== null))
    matchB.hidden = targetShip === null;
  if (targetShip !== null) return drawShipPresets(targetShip, end, set);
  const tb = target === null ? null : BODIES[target];
  // The last stretch of the path round what the target orbits, unless it already goes there.
  const at = end.ps[end.ps.length - 1]?.body ?? snap.body;
  const there = !!tb && end.ps.some((p, i) => i > 0 && p.body === tb.id);
  const pa =
    tb && !there ? end.ps.find((p) => p.body === tb.parent) : undefined;
  const same = !!tb && !!pa && !end.why;
  const inc = same
    ? (planeNodes(pa.el, pa.r0, pa.v0, orbitNormal(tb)!)?.inc ?? 0)
    : 0;
  set(
    "planes",
    same && !planBusy && inc > 0.001,
    planBusy === "planes" ? "…" : same ? deg(inc) : "",
    "Tilt the orbit into the target's plane (the angle shown)",
  );
  set(
    "intercept",
    same && !planBusy,
    planBusy === "intercept" ? "…" : "",
    "One burn that carries you to the target. Matching its speed takes a second burn: Circularize at Pe once there.",
  );
  const B = BODIES[queue.length ? at : snap.body];
  const why =
    end.why ??
    (!tb
      ? "Pick a target first"
      : same
        ? ""
        : tb.id === B.id
          ? `${queue.length ? "The path ends" : "You are"} at ${tb.name}: circularize to stay`
          : there
            ? `The path already goes to ${tb.name}`
            : transferTo()
              ? "See Transfer, above, for when to leave"
              : tb.parent === B.parent
                ? `Leave ${B.name}'s pull first: ${tb.name} does not orbit it`
                : `${tb.name} does not orbit ${B.name}`);
  targetSays(tb?.name ?? null, why);
}

/** The target's name over its presets, and under them why they can't be had. */
function targetSays(name: string | null, why: string) {
  const put = (sel: string, v: string) => {
    const e = nodeEl.querySelector(sel);
    if (e && e.textContent !== v) e.textContent = v;
  };
  put(".nd-tgt", name === null ? "TARGET" : `TARGET · ${name.toUpperCase()}`);
  put(".nd-tgt ~ .nd-why", why);
}

/** On the ground, standing as a rocket does, on a world that a rocket can leave. */
function standing(): Snapshot | null {
  const s = snap;
  if (!s?.ground) return null;
  const B = BODIES[s.body];
  const lean = dot(qRotate(s.q, [0, 1, 0]), norm(s.r));
  return lean < Math.cos((MAX_TILT_LEGS * Math.PI) / 180) ||
    !isFinite(toOrbit(B))
    ? null
    : s;
}
/** m/s to ask for before a climb from here to a low orbit that leans so far (degrees): what the climb takes, with SPARE. */
export function climbNeed(inclination?: number): number {
  const s = standing();
  if (!s) throw new Error("Stand the ship upright on the ground first");
  const B = BODIES[s.body];
  return (
    climbCost(
      B,
      norm(atBody(B, s.t, s.r)),
      climbStages(craft, ableNow(s)),
      s.t,
      inclination === undefined ? undefined : (inclination * Math.PI) / 180,
    ) * SPARE
  );
}
/** The path of the ship aimed at (a moon is no ship: nothing stops beside it), if the ship stands under it and it is in orbit round this world. */
export function launchTo(): Patch[] | null {
  const s = standing();
  if (!s || targetShip === null) return null;
  const B = BODIES[s.body];
  const track = shipPath(targetShip, s.t);
  const p = track && stateAt(track, s.t)?.patch;
  return p?.body === B.id &&
    p.el.e < 1 &&
    p.el.periapsis > B.radius + B.railsFloor
    ? track
    : null;
}
/** The orbit of a moon of this world aimed at, as a path: for the order alone, the panel offers ships. */
function moonTrack(): Patch[] | null {
  const s = standing();
  const m = target === null ? null : BODIES[target];
  if (!s || m?.parent !== s.body) return null;
  const B = BODIES[s.body];
  const r0 = sub(bodyPos(m, s.t), bodyPos(B, s.t));
  const v0 = sub(bodyVel(m, s.t), bodyVel(B, s.t));
  const el = elements(r0, v0, B.mu);
  return el.e < 1
    ? [
        {
          body: B.id,
          r0,
          v0,
          t0: s.t,
          t1: s.t + el.period,
          end: "none",
          el,
        },
      ]
    : null;
}
/** The launch worked out last, and what for: once any of that is another, or its time has gone by, it is worked out anew when asked. busy: still at it. */
let launch: {
  key: string;
  got: Launches | null;
  busy: boolean;
  asked: Promise<unknown>;
} | null = null;
/** s that it stays after its time: one for right now can be read. */
const LATE = 60;
/** m/s there is for it, as refuseFuel counts them. */
const inAll = () => willBurnNow(snap!);
function launchKey(track: Patch[]) {
  const s = snap!;
  const { el } = stateAt(track, s.t)!.patch;
  const site = norm(atBody(BODIES[s.body], s.t, s.r));
  return [
    simGen,
    targetShip,
    target,
    s.body,
    s.stageIdx,
    ...[
      inAll() / 10,
      ...site.map((x) => x * 1e4),
      el.periapsis / 1e4,
      el.apoapsis / 1e4,
      ...cross(el.P, el.Q).map((x) => x * 200),
    ].map(Math.round),
  ].join();
}
function workOut(track: Patch[], beside: boolean) {
  const s = snap!;
  const ask: NonNullable<typeof launch> = {
    key: launchKey(track),
    got: null,
    busy: true,
    asked: Promise.resolve(),
  };
  launch = ask;
  ask.asked = askPredictor<Launches | null>({
    kind: "launch",
    site: norm(atBody(BODIES[s.body], s.t, s.r)),
    body: s.body,
    track,
    craft: climbStages(craft, ableNow(s)),
    t: s.t,
    beside,
  })
    .then((got) => {
      ask.got = got;
    })
    .finally(() => {
      ask.busy = false;
    });
  return ask;
}
export function findLaunch() {
  const track = launchTo();
  if (!track || (launch?.busy && launch.key === launchKey(track))) return;
  const ask = workOut(track, true);
  // (only for whoever pressed it: the order launch_windows just asks)
  void ask.asked.then(() => {
    const pick = ask.got?.pick;
    if (pick && launch === ask && launchTo())
      refuseFuel(pick.total * SPARE, "ship");
  });
}
/** What the order `launch_windows` answers: the moment the panel would tell, in numbers. */
export interface LaunchMoment {
  /** World time to leave the ground, and s from now until then. */
  at: number;
  wait: number;
  /** The orbit to come up in: the target's plane, how far it leans (degrees) and how high (m). */
  plane: number[];
  inclination: number;
  altitude: number;
  /** Degrees: how far off that plane the ship comes up at best, and how far ahead the target is then. */
  off: number;
  ahead: number;
  /** m/s it takes, m/s there is, and m/s lacking of that with SPARE (0: enough). */
  total: number;
  left: number;
  short: number;
  /** m/s to ask check_fuel for before launching: total, with what is spared over it. */
  need: number;
  /** What the Maneuver panel says of it. */
  says: string;
}
/** The launch for the target, as the panel's "Launch to target" works it out; thrown: why there is none. */
export async function launchMoment(): Promise<LaunchMoment> {
  const beside = launchTo();
  const track = beside ?? moonTrack();
  if (!track)
    throw new Error(
      "Stand the ship upright on the ground, with a ship or a moon that goes round this world as the target",
    );
  const s = snap!;
  // (one being worked out is waited for: whoever asks meanwhile gets the same)
  const had =
    launch?.key === launchKey(track) &&
    (launch.busy || (launch.got?.pick?.at ?? -Infinity) >= s.t);
  const ask = had ? launch! : workOut(track, !!beside);
  await ask.asked;
  const { got } = ask;
  const now = snap;
  if (!got || !now) throw new Error("No launch window found");
  const left = inAll();
  const says = launchSays(got, now, left);
  const { pick, why } = got;
  const short = pick ? Math.max(0, Math.ceil(pick.total * SPARE - left)) : 0;
  // (short of fuel it is still told in numbers, so that whoever flies can have it refused: check_fuel)
  if (!pick || (why && !short)) throw new Error(says);
  return {
    at: pick.at,
    wait: Math.max(0, pick.at - now.t),
    plane: got.plane,
    inclination: got.inclination,
    altitude: got.altitude,
    off: pick.off,
    ahead: pick.phase,
    total: pick.total,
    left,
    short,
    need: pick.total * SPARE,
    says,
  };
}
/** What is told for each thing `climbing` says of a ship that doesn't get up by itself. */
const WHY: Record<string, string> = {
  "falls back": "This ship's engines are too weak to lift it",
  "takes for ever": "This ship's engines are too weak to lift it",
  "tops out in the air": "This ship's engines are too weak to lift it",
  "runs dry": "Not enough fuel to reach orbit",
};
/** What is told of a launch worked out: when and for how much, or what it lacks. */
function launchSays(
  { pick, why }: Launches,
  s: { t: number },
  left: number,
): string {
  if (!pick) return WHY[why] ?? "No launch window found";
  const short = shortOf(pick.total * SPARE, "ship");
  if (short) return short;
  const n = (x: number) => Math.round(x).toLocaleString("en-US");
  return (
    WHY[why] ??
    `Launch in ${fmtTime(Math.max(0, pick.at - s.t))} · ${n(pick.total)} / ${n(left)} m/s`
  );
}
export const launchRow = () =>
  `<div class="nd-sec lbl nd-tgt">TARGET</div>${presetBtn("launch")}<div class="nd-why"></div>`;
export function drawLaunch(track: Patch[]) {
  const s = snap!;
  const gone =
    !launch?.busy && (launch?.got?.pick?.at ?? Infinity) + LATE < s.t;
  if (launch && (gone || launch.key !== launchKey(track))) launch = null;
  const b = nodeEl.querySelector<HTMLButtonElement>(
    ".nd-item[data-act=launch]",
  )!;
  if (b.disabled !== !!launch?.busy) b.disabled = !!launch?.busy;
  const v = b.querySelector(".nd-val")!;
  const val = launch?.busy ? "…" : "";
  if (v.textContent !== val) v.textContent = val;
  targetSays(
    shipName(targetShip!) ?? "The target",
    launch?.got ? launchSays(launch.got, s, inAll()) : "",
  );
}

/** Where the path the burns lead to goes round the same body as the ship aimed at: that stretch, and the angle between the two orbits. */
function besideShip(
  id: string,
  end: { ps: Patch[]; tMin: number },
): { p: Patch; inc: number } | null {
  const track = snap && shipPath(id, snap.t);
  const on = track && stateAt(track, end.tMin);
  const p = on ? end.ps.find((x) => x.body === on.patch.body) : undefined;
  return on && p
    ? {
        p,
        inc: planeNodes(p.el, p.r0, p.v0, norm(cross(on.r, on.v)))?.inc ?? 0,
      }
    : null;
}
function drawShipPresets(
  id: string,
  end: ReturnType<typeof tail>,
  set: (act: string, on: boolean, val: string, tip: string) => void,
) {
  const by = besideShip(id, end);
  const ok = !!by && !end.why;
  const name = shipName(id) ?? "The target";
  const near = caEnd && caEnd.dist < NEARBY ? caEnd : null;
  set(
    "planes",
    ok && !planBusy && by.inc > 0.001,
    planBusy === "align" ? "…" : by ? deg(by.inc) : "",
    "Tilt the orbit into the target's plane (the angle shown)",
  );
  set(
    "intercept",
    ok && !planBusy,
    planBusy === "meet" ? "…" : "",
    "Two burns: one that carries you to the target, and one that stops beside it",
  );
  set(
    "match",
    ok && !planBusy && !!near,
    planBusy === "match"
      ? "…"
      : near
        ? `${near.relSpeed.toFixed(near.relSpeed < 10 ? 1 : 0)} m/s`
        : "",
    "Stop beside the target where the path comes nearest to it",
  );
  targetSays(
    name,
    end.why ??
      (by
        ? ""
        : shipPath(id, snap!.t)
          ? `${name} orbits something else`
          : `${name} is not in orbit`),
  );
}

/** Whether a preset can be planned from where the path leads, and what it costs or turns by: for the cockpit's PLAN page and keys. */
export interface Offer {
  act: string;
  /** In the cockpit's capitals, and as the headset's map says it. */
  name: string;
  label: string;
  note: string;
  ready: boolean;
}
let offered: { list: Offer[]; why: string } = { list: [], why: "" };
let offeredAt = -1e9;
export function offersNow() {
  // (asked for by several things, many times a second)
  if (performance.now() - offeredAt < 200 || !snap) return offered;
  offeredAt = performance.now();
  lookAhead();
  const end = tail();
  const flies = !snap.ground && !end.why && end.ps.length > 0;
  const free = flies && !planBusy;
  const list: Offer[] = [];
  const put = (
    act: string,
    name: string,
    ready: boolean,
    note = "",
    label = PRESET_NAMES[act as Preset],
  ) => list.push({ act, name, label, note: ready ? note : "", ready });
  for (const ap of [true, false]) {
    const c = roundAt(end.ps, ap, end.tMin);
    const away = c && c.patch.el.e >= 1;
    put(
      ap ? "circ-ap" : "circ-pe",
      `${away ? "CAPTURE" : "CIRC"} AT ${ap ? "AP" : "PE"}`,
      free && !!c,
      c ? `${Math.abs(c.dv).toFixed(0)} m/s` : "",
      away ? `Capture at ${ap ? "Ap" : "Pe"}` : undefined,
    );
  }
  const o = endOrbit(end.ps) ?? end.ps[0];
  put("ap", "BURN AT AP", free && o.el.e < 1, "", "Burn at Ap");
  put("pe", "BURN AT PE", free, "", "Burn at Pe");
  const tb = target === null ? null : BODIES[target];
  const there = !!tb && end.ps.some((p, i) => i > 0 && p.body === tb.id);
  const pa =
    tb && !there ? end.ps.find((p) => p.body === tb.parent) : undefined;
  const by = targetShip === null ? null : besideShip(targetShip, end);
  const inc =
    by?.inc ??
    (tb && pa
      ? (planeNodes(pa.el, pa.r0, pa.v0, orbitNormal(tb)!)?.inc ?? 0)
      : 0);
  put("planes", "MATCH PLANES", free && inc > 0.001, deg(inc));
  put("intercept", "INTERCEPT", free && !!(by ?? pa));
  if (targetShip !== null) {
    const near = caEnd && caEnd.dist < NEARBY ? caEnd : null;
    put(
      "match",
      "MATCH SPEED",
      free && !!by && !!near,
      near ? `${near.relSpeed.toFixed(near.relSpeed < 10 ? 1 : 0)} m/s` : "",
    );
  }
  const moon = moonAtEnd();
  if (moon) put("return", "RETURN HOME", free, BODIES[moon.parent!].name);
  offered = {
    list,
    why: snap.ground
      ? "Once in flight"
      : planBusy
        ? "Working it out…"
        : (end.why ?? ""),
  };
  return offered;
}

// ---- What comes next ----

/** The preset that fits where the burns planned (or the path, if there are none) leave the ship. Null: nothing in particular. */
function whatNext(): Preset | null {
  const s = snap;
  const end = tail();
  const p = end.ps[0];
  if (!s || !p || s.ground || end.why || planBusy) return null;
  const floor = (b: number) => BODIES[b].radius + BODIES[b].railsFloor;
  // On the way up, once it gets high enough to stay. Coming down, it is landing.
  if (p.el.periapsis < floor(p.body)) {
    return p.el.e < 1 &&
      p.el.apoapsis > floor(p.body) &&
      dot(p.r0, p.v0) > 0 &&
      roundAt([p], true, end.tMin)
      ? "circ-ap"
      : null;
  }
  if (!queue.length && s.thrust > 0) return null; // it is being flown by hand
  const pe = roundAt(end.ps, false, end.tMin);
  if (pe && pe.patch.el.e >= 1)
    return pe.patch.el.periapsis > floor(pe.patch.body) ? "circ-pe" : null;
  const o = endOrbit(end.ps);
  if (!o || o.el.periapsis < floor(o.body)) return null;
  if (targetShip !== null) {
    const by = besideShip(targetShip, {
      ps: [o],
      tMin: Math.max(end.tMin, o.t0),
    });
    const w = shipWorld(targetShip, s.t);
    if (!by || !w) return null;
    if (
      !queue.length &&
      w.body === s.body &&
      len(sub(w.r0, s.r)) < 500 &&
      len(sub(w.v0, s.v)) < 3
    )
      return null; // there
    if (queue.length && caEnd && caEnd.dist < 500 && caEnd.relSpeed < 3)
      return null; // will be
    return caEnd && caEnd.dist < 5_000 && caEnd.relSpeed > 2
      ? "match"
      : by.inc > 0.005
        ? "planes"
        : "intercept";
  }
  const tb = target === null ? null : BODIES[target];
  // In orbit over the world it came for, on legs: down.
  if (
    !queue.length &&
    canLand(s) &&
    !BODIES[s.body].atmosphere &&
    o.body === s.body &&
    (!tb || tb.id === s.body)
  )
    return "land";
  if (tb?.parent === o.body) {
    return (planeNodes(o.el, o.r0, o.v0, orbitNormal(tb)!)?.inc ?? 0) > 0.02
      ? "planes"
      : "intercept";
  }
  return !tb && moonAtEnd() ? "return" : null;
}

/** What is offered, once it has held for a second. rung: what it last sounded for. */
export let next: Preset | null = null;
let nextKey: string | null = null;
let coming: { key: string | null; at: number } = { key: null, at: 0 };
let lookedAt = 0;
export let rung: string | null = null;
export const setRung = (v: typeof rung) => (rung = v);
export function lookAhead() {
  const now = performance.now();
  if (now - lookedAt < 250) return;
  lookedAt = now;
  const a = whatNext();
  const key = a && `${simGen} ${a} ${targetShip ?? target}`;
  if (key !== coming.key) coming = { key, at: now };
  if (now - coming.at < 1_000 && key !== nextKey) return;
  next = a;
  nextKey = key;
  if (key && key !== rung && !queue.length && a !== "return") {
    rung = key;
    offerSound();
  }
}

// ---- What happens next on a trajectory (Environment card) ----

/** What happens next on a trajectory: landing or impact, encounter, escape. v: what is made of its end. */
export function trajectoryEvents(ps: Patch[], v: Landing | null): OrbitEvent[] {
  const out: OrbitEvent[] = [];
  const end = v && groundEnd(ps);
  for (let i = 0; i < ps.length; i++) {
    const p = ps[i];
    const B = BODIES[p.body];
    const next = ps[i + 1];
    if (p.end === "impact" || p === end) {
      // Atmosphere entry first, while still above it (timed from this patch's start state).
      const top = B.atmosphere ? B.radius + B.atmosphere.top : 0;
      const tFrom = Math.max(p.t0, snap!.t);
      const st = top ? propagate(p.r0, p.v0, tFrom - p.t0, B.mu) : null;
      const dt =
        st && Math.hypot(st.r[0], st.r[1], st.r[2]) > top
          ? timeToRadius(st.r, st.v, B.mu, top)
          : null;
      if (dt !== null && dt > 0) {
        out.push({
          kind: "reentry",
          text: `Atmosphere entry in ${fmtTime(tFrom + dt - snap!.t)}`,
        });
      }
      const is = v?.body === p.body ? v : null;
      const brake = is === verdict ? brakeIn(snap!.t) : null;
      if (brake !== null && brake < 600) {
        out.push({
          kind: "brake",
          text: brake > 0 ? `Brake in ${fmtTime(brake)}` : "Brake now",
        });
      }
      out.push({
        kind: is ? is.kind : "impact",
        about: is ? landingAbout(is, snap!.stageIdx) : undefined,
        text: `${is && is.kind !== "impact" ? "Landing" : "Impact"} on ${B.name} in ${fmtTime(Math.max(0, (is ? is.t : p.t1) - snap!.t))}${is?.why ? `${is.kind === "tight" ? ", tight" : ""}: ${is.why}` : ""}`,
      });
      if (p === end && p.end !== "impact") break;
    } else if (p.end === "soi" && next) {
      const N = BODIES[next.body];
      out.push(
        stepsInto(BODIES[next.body], p.body)
          ? {
              kind: "encounter",
              text: `${N.name} encounter in ${inOrbits(ps, snap!.t, next.t0)}${fmtTime(next.t0 - snap!.t)} · Pe ${fmtDist(next.el.periapsis - N.radius)}`,
            }
          : {
              kind: "escape",
              text: `Escape ${B.name} in ${fmtTime(p.t1 - snap!.t)}`,
            },
      );
    }
  }
  return out;
}
export const pathText = (ps: Patch[]) =>
  trajectoryEvents(ps, ps === patches ? verdict : null).map((e) => e.text);
export const trajectorySummary = (ps: Patch[]) =>
  trajectoryEvents(ps, verdictPlan)
    .map((e) => e.text)
    .join("\n");

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startTransferTab() {
  transferTab = new TransferTab({
    warp: warpTrip,
    plan: planTransferAt,
    remind: (w) => {
      if (!snap || tabFor === null) return;
      const o = waitingOrbit();
      const lead = o.r ? Math.max(600, o.el.period) : 43_200;
      if (w.td <= snap.t) return showMsg("It is time to leave now");
      addAlarm({
        text: `Time to leave for ${BODIES[tabFor].name}`,
        at: w.td,
        lead: Math.min(lead, w.td - snap.t),
        by: "reminders",
      });
      showMsg("Alarm set for the transfer window");
    },
  });
  modTab = new ModTab();
}
