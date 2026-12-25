/** The Transfer tab (windows to another planet), and what comes next on a trajectory. */
import { type Vec3, cross, len, dot, norm, sub } from "../sim/vec";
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
} from "./ctx";
import { send, showMsg } from "./simLink";
import { BODIES, type Body, planetOf, stepsInto } from "../sim/bodies";
import {
  askPredictor,
  tail,
  addPreset,
  planBusy,
  moonAtEnd,
  deg,
  caEnd,
  brakeIn,
  phasesNow,
} from "./targeting";
import { tripTo, type Windows, type Window } from "../sim/transfer";
import { type Elements, propagate, timeToRadius } from "../sim/kepler";
import { endOrbit, roundAt } from "../sim/queue";
import { TransferTab } from "../ui/transferTab";
import { addAlarm, warpUntil } from "../plugins/alarms";
import { ModTab } from "../ui/modTabs";
import { planeNodes, orbitNormal } from "../sim/mapTools";
import { NEARBY } from "../sim/plan";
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
  match:
    '<circle cx="5" cy="5" r="1.8" fill="currentColor"/><circle cx="5" cy="11" r="1.8" fill="currentColor"/><path d="M8.5 5h6M8.5 11h6"/>',
};
type Preset = keyof typeof PRESET_ICONS;
export const PRESET_NAMES: Record<Preset, string> = {
  "circ-ap": "Circularize at Ap",
  "circ-pe": "Circularize at Pe",
  return: "Return home",
  planes: "Match planes",
  intercept: "Intercept",
  match: "Match speed",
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
  return `<div class="nd-sec lbl">ORBIT</div>${some("circ-ap", "circ-pe", "return")}<div class="nd-sec lbl nd-tgt">TARGET</div>${some("planes", "intercept", "match")}<div class="nd-why"></div>`;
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
      ? "Pick a target below"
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
  put(".nd-why", why);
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
              text: `${N.name} encounter in ${fmtTime(next.t0 - snap!.t)} · Pe ${fmtDist(next.el.periapsis - N.radius)}`,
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
