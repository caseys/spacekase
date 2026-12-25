/** Auto burn: flying the next maneuver node, and a suborbital flight to the target (two maneuvers, leave and land). */
import {
  type Vec3,
  len,
  dot,
  scale,
  norm,
  qRotate,
  sub,
  add,
} from "../sim/vec";
import { fromPad } from "../terrain/sites";
import { freeSpots } from "../world/routes";
import {
  snap,
  rocket,
  appMode,
  craft,
  live,
  setThrottleTarget,
  control,
  hopping,
  others,
  warpIdx,
  engineCfg,
  simGen,
  browsing,
  queue,
  autoExec,
  targetShip,
  setAutoExec,
  setHopping,
  BY_BASE,
  nodeEl,
  setNodeSummary,
  setAutoBurn,
  autoBurn,
} from "./ctx";
import {
  burnTime,
  removeNode,
  askPredictor,
  phasesNow,
  remainingNow,
  nextBurn,
  refreshLines,
} from "./targeting";
import { burnName, nodeBuilt, setNodeBuilt } from "./nodePanel";
import { BODIES } from "../sim/bodies";
import { send, showMsg } from "./simLink";
import { uiHooks } from "../plugins/ui";
import { setWarp } from "./viewState";
import { type Snapshot } from "../sim/protocol";
import { atBody } from "../sim/axis";
import { fmtTime } from "../ui/hud";
import { happened } from "../plugins/commands";
import { setRung } from "./transferTab";
import { groundUnder } from "../terrain/height";
import { phases, asItIs } from "../vessel/craft";
import { wontStage } from "../vessel/staging";
import { type Suborbital, type Order, order, later } from "../sim/suborbital";
import { capBurnWarp } from "../ui/autoBurnWarp";
import { shipWorld, siteAimed, shipName } from "./othersView";
import { html } from "./ownShips";
import { routeOf, standing } from "./routes";
import { setHold } from "./controls";
import { ownSites } from "./worldNow";

// ---- Auto burn: the state of flying the next maneuver node (the flying is further down: autoPilot) ----

/** The autopilot is flying a planned burn: the ship does that by itself, orders or no orders. */
export let flyingPlan = false;

/** The first burn is flown: the next takes its place, and all of them are worked out again from the path really flown. */
function burnDone() {
  const n = queue[0];
  if (!n) return;
  removeNode(n);
  happened("burnDone");
  uiHooks.emit("burnDone", {});
  setRung(null);
  showMsg(
    queue.length
      ? `Burn complete. Next: ${burnName(queue[0])}`
      : "Burn complete",
  );
}

// ---- A suborbital flight to the target (src/sim/suborbital.ts): two maneuvers, leave and land ----
let subBusy = false;

/** Where one could go from here: a free spot by the base aimed at, or a little short of the ship. Null: nowhere. */
function subPlace(s: Snapshot): { key: string; name: string; to: Vec3 } | null {
  const B = BODIES[s.body];
  const w =
    targetShip !== null && s.ground && !s.drive && !s.pad && !B.atmosphere
      ? shipWorld(targetShip, s.t)
      : null;
  if (!w || w.orbit || w.body !== s.body) return null;
  const R = B.radius;
  const me = atBody(B, s.t, s.r);
  const at = norm(atBody(B, s.t, w.r0));
  const base = siteAimed(targetShip) ?? undefined;
  const far = len(sub(at, norm(me))) * R;
  if (far < 400) return null;
  let d: Vec3;
  if (base) {
    const taken = standing(
      [...live.idle.keys(), ...others.idle.keys()],
      base,
      s.t,
    );
    const spot = freeSpots(base, [
      ...taken,
      ...live.all
        .filter((v) => v.auto && routeOf(v.auto)?.to === base.id)
        .map((v) => v.auto!.spot),
    ])[0];
    if (!spot) return null;
    const n = spot[0] / R;
    const e = spot[1] / R;
    d = norm(fromPad(base, [Math.sqrt(1 - n * n - e * e), n, -e]));
  } else d = norm(add(at, scale(sub(norm(me), at), 60 / far)));
  const high = len(me) - R - groundUnder(s.body, me);
  return {
    key: `${simGen} ${targetShip}`,
    name: shipName(targetShip!) ?? "",
    to: scale(d, R + groundUnder(s.body, d) + high),
  };
}

/** What its engines can do as they are now: without those switched off, broken or torn off, and at the limits they are set to. */
let subHas: {
  s: Snapshot;
  p: ReturnType<typeof phases>[number] | null;
} | null = null;
function subCan() {
  const s = snap;
  if (!s) return null;
  if (subHas?.s !== s) {
    const mode = new Map(
      s.engMode?.map((k, i): [number, number] => [craft.engines[i].part, k]),
    );
    const c = asItIs(craft, {
      off: (i) => {
        const at = craft.engines.findIndex((e) => e.part === i);
        return (
          engineCfg.get(i)?.on === false ||
          (s.engStarts?.[at] === 0 && !s.engLevel?.[at]) // no start left
        );
      },
      limit: (i) => engineCfg.get(i)?.limit,
      mode: (i) => mode.get(i),
      gone: (i) => rocket.torn.has(i) || s.broken.includes(i),
      flat: !!s.power?.dead,
    });
    subHas = {
      s,
      p:
        phases(
          c,
          s.stageIdx,
          s.prop,
          s.stores?.kg ?? {},
          undefined,
          s.mono,
        )[0] ?? null,
    };
  }
  return subHas.p;
}
const subPush = () => {
  const p = subCan();
  return p && p.F > 0 ? { F: p.F, mdot: p.mdot, m0: p.m0 } : null;
};
let subOrd: { s: Snapshot; f: Suborbital; o: Order } | null = null;
export function subOrder(): Order | null {
  const s = snap;
  const f = hopping?.f;
  if (!s || !f) return null;
  if (subOrd?.s !== s || subOrd.f !== f) {
    // On the ground the plan waits for whoever flies it.
    const o = order(f, {
      t: hopping!.on ? s.t : f.leave.t0,
      r: s.r,
      v: s.v,
      mass: s.mass,
      F: subPush()?.F ?? 1,
    });
    subOrd = {
      s,
      f,
      o: hopping!.on
        ? o
        : { ...o, dir: norm(s.r), throttle: 0, dv: f.leave.dv },
    };
  }
  return subOrd.o;
}

/** Plans it while the ship stands there, notices that it leaves, and plans its landing again once it coasts. */
function watchSub() {
  const s = snap;
  const now = performance.now();
  if (hopping?.gen === -1) {
    if (!s || appMode !== "flight") return;
    hopping.gen = simGen;
  } // as it was when the world was left
  if (
    !s ||
    browsing ||
    appMode !== "flight" ||
    s.mode === "destroyed" ||
    (hopping && hopping.gen !== simGen)
  ) {
    if (hopping?.on) setAutoExec(false);
    setHopping(null);
    return;
  }
  if (hopping?.on) {
    const f = hopping.f!;
    const me = hopping;
    if (!s.ground) me.up = true;
    else if (!me.up) {
      // nothing lifts it: it lies on its side, say
      if (s.t < f.leave.t0 + 8) return;
      if (autoExec) {
        control.throttle = 0;
        setThrottleTarget(null);
        control.sas = "stability";
        setAutoExec(false);
        showMsg("It doesn't lift off: Auto burn stopped");
      }
      setHopping(null);
      return;
    }
    if (s.ground && s.t > f.land.t0) {
      if (autoExec) {
        control.throttle = 0;
        setThrottleTarget(null);
        control.sas = "stability";
        setAutoExec(false);
      }
      showMsg(`Landed at ${hopping.name}`);
      setHopping(null);
      return;
    }
    if (
      s.thrust > 0 ||
      s.t < f.leave.t1 + 1 ||
      s.t > f.land.t0 - 2 ||
      subBusy ||
      (hopping.again && !(hopping.again === 1 && s.t > f.land.t0 - 20))
    ) {
      return;
    }
    const push = subPush();
    if (!push) return;
    subBusy = true;
    hopping.again++;
    void askPredictor<Suborbital | null>({
      kind: "landAgain",
      body: s.body,
      f,
      s: { t: s.t, r: s.r, v: s.v },
      to: hopping.to,
      push,
    })
      .then((got) => {
        if (hopping !== me) return;
        if (got) {
          me.f = got;
          return;
        }
        if (me.again > 1) return; // the first one still holds
        setHopping(null);
        setAutoExec(false);
        control.sas = "stability";
        showMsg(`The path no longer comes down at ${me.name}: land by hand`);
      })
      .finally(() => {
        subBusy = false;
      });
    return;
  }
  // By hand it begins when the ship lifts off.
  if (hopping?.f && (!s.ground || (s.thrust > 0 && !autoExec))) {
    leaveSub(s.t);
    return;
  }
  if (!s.ground) {
    setHopping(null);
    return;
  }
  if (
    hopping &&
    now - hopping.asked < 3000 &&
    hopping.key === `${simGen} ${targetShip}`
  )
    return;
  const at = subPlace(s);
  const push = subPush();
  if (!at) {
    if (hopping && autoExec) setAutoExec(false);
    setHopping(null);
    return;
  }
  if (hopping?.key !== at.key) {
    setHopping({
      ...at,
      from:
        ownSites()
          .map((x) => ({
            x,
            d:
              len(sub(norm(x.dir), norm(atBody(BODIES[s.body], s.t, s.r)))) *
              BODIES[s.body].radius,
          }))
          .filter((x) => x.d < BY_BASE && BODIES[s.body].id === x.x.body)
          .sort((a, b) => a.d - b.d)[0]?.x.name ?? "",
      f: null,
      why: "Working it out",
      on: false,
      up: false,
      again: 0,
      asked: 0,
      gen: simGen,
    });
  }
  if (subBusy) return;
  const me = hopping!;
  me.asked = now;
  me.to = at.to;
  if (!push) {
    me.f = null;
    me.why =
      s.stageIdx > 0
        ? "No engine that works is lit, on and has fuel"
        : "Light an engine first";
    return;
  }
  if (dot(qRotate(s.q, [0, 1, 0]), norm(s.r)) < 0.85) {
    me.f = null;
    me.why = "It has to stand upright";
    return;
  }
  subBusy = true;
  void askPredictor<Suborbital | string>({
    kind: "suborbital",
    body: s.body,
    from: atBody(BODIES[s.body], s.t, s.r),
    to: at.to,
    t: s.t,
    push,
  })
    .then((got) => {
      if (hopping !== me || me.on) return;
      me.f = typeof got === "string" ? null : got;
      me.why = typeof got === "string" ? got : "";
      refreshLines();
    })
    .finally(() => {
      subBusy = false;
    });
}
function leaveSub(t: number) {
  const f = hopping!.f!;
  hopping!.f = later(BODIES[snap!.body], f, t - f.leave.t0);
  hopping!.on = true;
  hopping!.up = false;
  hopping!.again = 0;
}

/** Auto burn on it, from the ground to the ground. */
function flySub() {
  const s = snap;
  const f = hopping!.f;
  if (!s || !autoExec) return;
  if (!f) {
    setAutoExec(false);
    return showMsg(hopping!.why || "Not worked out yet");
  }
  if (!hopping!.on) {
    const left = subCan()?.dv ?? 0;
    if (left < f.dv + 40) {
      setAutoExec(false);
      return showMsg(`Short by ${Math.ceil(f.dv + 40 - left)} m/s`);
    }
    setWarp(0);
    leaveSub(s.t + 2);
  }
  const o = subOrder()!;
  const wait = s.t < hopping!.f!.leave.t0;
  flyingPlan = true;
  setThrottleTarget(null);
  setHold(false);
  control.sas = "maneuver";
  if (o.leg !== "coast" || s.t > hopping!.f!.land.t0 - 25) {
    if (warpIdx > 0) setWarp(0);
  }
  if (!wait && o.leg === "land" && !subPush()) {
    setAutoExec(false);
    control.throttle = 0;
    return showMsg("Auto burn stopped: no engine with fuel");
  }
  control.throttle =
    wait || dot(qRotate(s.q, [0, 1, 0]), o.dir) < 0.8 ? 0 : o.throttle;
}

/** The maneuver panel with its two burns. */
export function drawSub() {
  const s = snap!;
  const { f, name, from, why, on } = hopping!;
  const o = subOrder();
  const key = `sub ${name} ${from} ${!!f} ${on}`;
  const left = subCan()?.dv ?? 0;
  nodeEl.style.display = "";
  setNodeSummary(
    f
      ? `${o?.leg === "leave" ? "Leave" : "Land"} · ${(o?.dv ?? 0).toFixed(0)} m/s`
      : `Suborbital to ${name}`,
  );
  if (nodeBuilt !== key) {
    setNodeBuilt(key);
    const tile = (k: string, c: string) =>
      `<div><span class="lbl">${k}</span><span class="num ${c}"></span></div>`;
    const row = (i: number, text: string) =>
      `<div class="nd-burn" data-leg="${i}"><span class="num">${i}</span><span class="nd-name">${html(text)}</span><span class="nd-val num"></span></div>`;
    nodeEl.innerHTML =
      `<div class="pal-hd"><span class="pal-title">Suborbital</span>${on ? '<button class="nd-x" data-act="del" title="Give it up: you fly on by hand">✕</button>' : ""}</div>` +
      (f
        ? `<div class="nd-list">${row(1, `Leave${from ? ` ${from}` : ""}`)}${row(2, `Land at ${name}`)}</div><div class="nd-total"><span>Total</span><span class="num"></span></div><div class="nd-stats">${tile("Δv", "nd-dv")}${tile("THROTTLE", "nd-bt")}${tile(on ? "LAND IN" : "TAKES", "nd-in")}</div>` +
          `<div class="row nd-foot"><button data-act="warp" title="Warp to just before the landing burn">» Warp</button><button data-act="auto" title="Fly it automatically, from here until it stands there. By hand: lift off, and follow the maneuver mark on the nav ball">Auto burn</button></div>`
        : `<div class="nd-why">To ${html(name)}</div><div class="nd-why nd-say"></div>`);
  }
  const text = (sel: string, v: string) => {
    const e = nodeEl.querySelector(sel);
    if (e && e.textContent !== v) e.textContent = v;
  };
  if (!f || !o) return text(".nd-say", why);
  const need =
    o.leg === "leave" ? o.dv + f.land.dv : o.leg === "coast" ? f.land.dv : o.dv;
  for (const i of [1, 2]) {
    nodeEl
      .querySelector(`[data-leg="${i}"]`)!
      .classList.toggle("on", (o.leg === "leave") === (i === 1));
  }
  text('[data-leg="1"] .nd-val', o.leg === "leave" ? o.dv.toFixed(0) : "✓");
  text(
    '[data-leg="2"] .nd-val',
    (o.leg === "land" ? o.dv : f.land.dv).toFixed(0),
  );
  nodeEl
    .querySelector(".nd-total")!
    .classList.toggle("short", left < need + 40);
  text(
    ".nd-total .num",
    `${Math.round(need).toLocaleString("en-US")} / ${Math.round(left).toLocaleString("en-US")} m/s`,
  );
  text(".nd-dv", `${o.dv.toFixed(0)} m/s`);
  text(
    ".nd-bt",
    `${Math.round((on && s.t >= f.leave.t0 ? o.throttle : 0) * 100)}%`,
  );
  text(".nd-in", fmtTime(Math.max(0, f.arrive - (on ? s.t : f.leave.t0))));
  nodeEl.querySelector<HTMLButtonElement>("[data-act=warp]")!.disabled =
    o.leg !== "coast" || f.land.t0 - 30 <= s.t;
  nodeEl.querySelector("[data-act=auto]")!.classList.toggle("on", autoExec);
}

// ---- Auto burn, continued: watching the burn and flying it (watchBurn, autoPilot) ----

/** Since when (s) the engine has been off with next to nothing left to burn. */
let restSince: number | null = null;

/** Has the first burn begun, stopped, or been flown (by hand)? */
function watchBurn() {
  const n = nextBurn();
  const rem = n && snap ? remainingNow() : null;
  if (!n || !snap || !rem || n.fresh) {
    restSince = null;
    return;
  }
  const opens = n.t - burnTime(len(n.D)) / 2 - 10;
  const off = snap.thrust <= 0;
  if (!n.begun) {
    if (
      !off &&
      snap.t > opens &&
      dot(qRotate(snap.q, [0, 1, 0]), norm(rem)) > 0.87
    ) {
      n.begun = true;
      n.lit = snap.t;
      n.ver++;
    }
    return;
  }
  // Stopped before its time, so it was another burn.
  if (off && snap.t < opens) {
    n.begun = false;
    return;
  }
  if (!off || len(rem) > Math.max(1, 0.02 * len(n.D))) {
    restSince = null;
    return;
  }
  restSince ??= snap.t;
  if (snap.t - restSince >= 5) {
    restSince = null;
    burnDone();
  }
}
/** The burn stays planned, to see what is left of it. */
function stopBurn(why: string) {
  control.throttle = 0;
  setThrottleTarget(null);
  setAutoExec(false);
  setAutoBurn(null);
  control.sas = "stability";
  showMsg(`Auto burn stopped: ${why}`);
}
/** s without a push, or since the last stage, before it fires the next. */
const SURE = 1;
/** s without a push once a stage is dropped, for it to drift off before the next engine lights. */
const APART = 1.5;
/**
 * Auto burn fires the next stage once this one is spent: nothing in it burns any more, or what it drops is empty while the
 * rest burns on. Not while an engine has fuel it could burn (one switched off, broken or out of starts), nor if that would
 * lose something (wontStage). True: the engines wait, or the burn is over.
 */
function stageOn(s: Snapshot, spent: boolean): boolean {
  const b = autoBurn!;
  const { staged } = b;
  if (staged && s.t < staged.t + staged.hold) {
    control.throttle = 0;
    b.dryT = null;
    return true;
  }
  const dry = b.dryT !== null && s.t - b.dryT > SURE;
  if (!dry && !(spent && s.thrust > 0)) return false;
  if (staged && s.t < staged.t + staged.hold + 2 * SURE) return false;
  if (!spent) {
    if (!b.told) showMsg("Auto burn waits: the engine gives no thrust");
    b.told = true;
    return false;
  }
  const why =
    staged?.from === s.stageIdx
      ? "the next stage doesn't fire"
      : wontStage(craft, s.stageIdx, s.prop);
  if (why) {
    if (dry) stopBurn(why);
    return dry; // (still burning: what is empty comes along)
  }
  if (warpIdx > 0) setWarp(0);
  b.staged = { t: s.t, from: s.stageIdx, hold: dry ? APART : 0 };
  send({ type: "stage", auto: true });
  return dry;
}
/** The burn last warned of, by its time. */
let warned = NaN;
/** A planned burn must not come and go unsaid with nothing to fly it. */
function warnOff() {
  const node = nextBurn();
  if (autoExec || !node || !snap || snap.ground) return;
  const ahead = node.t - burnTime(len(node.D)) / 2 - snap.t;
  if (ahead > 60 || ahead < 0 || warned === Math.round(node.t)) return;
  warned = Math.round(node.t);
  showMsg(`Auto burn is off: burn in ${Math.ceil(ahead)} s`);
}
export function autoPilot(_dt: number) {
  warnOff();
  watchBurn();
  flyingPlan = false;
  watchSub();
  if (hopping && (hopping.on || autoExec)) return flySub();
  const node = nextBurn();
  if (
    !autoExec ||
    !node ||
    !snap ||
    snap.mode === "landed" ||
    snap.mode === "destroyed"
  ) {
    setAutoBurn(null);
    return;
  }
  const rem = remainingNow();
  if (!rem) return;
  const dv = len(rem);
  const tStart = node.t - burnTime(len(node.D)) / 2;
  flyingPlan = snap.t > tStart - 60;
  if (flyingPlan && control.sas !== "maneuver") control.sas = "maneuver";
  if (snap.t > tStart - 8 && warpIdx > 0 && !autoBurn) setWarp(0);
  if (snap.t < tStart) return;
  const ph = phasesNow(snap).find((p) => p.mdot > 0);
  const acc = ph ? ph.F / snap.mass : 0;
  const nose = qRotate(snap.q, [0, 1, 0]);
  const aligned = dot(nose, norm(rem));
  setAutoBurn(
    autoBurn ?? {
      minDv: dv,
      lit: false,
      dryT: null,
      staged: null,
      told: false,
    },
  );
  if (!autoBurn) return; // (never: it was set on the line above. An assignment told the compiler so; a setter doesn't.)
  autoBurn.minDv = Math.min(autoBurn.minDv, dv);
  capBurnWarp(dv, acc, warpIdx, setWarp); // the last seconds of the burn run at 1×
  if (!ph) return stopBurn("no engine with fuel");
  // The stage ran dry, or was never lit: the rest of the burn waits for the next one to be lit.
  const dry =
    autoBurn.lit &&
    snap.thrust <= 0 &&
    (control.throttle > 0 || autoBurn.dryT !== null);
  autoBurn.dryT = dry ? (autoBurn.dryT ?? snap.t) : null;
  if (dry) autoBurn.minDv = dv;
  if (stageOn(snap, ph.k > snap.stageIdx)) return;
  // An engine that can't ease off is cut a moment sooner.
  const near = Math.max(0.15, 0.04 * (snap.thrust / snap.mass));
  if (dv < near || (autoBurn.lit && dv > autoBurn.minDv + 0.5)) {
    control.throttle = 0;
    setThrottleTarget(null);
    control.sas = "stability";
    burnDone();
    return;
  }
  // Wait until pointed within ~5° before lighting; once lit, keep burning unless it swings far off.
  const ok = autoBurn.lit
    ? aligned > Math.cos((25 * Math.PI) / 180)
    : aligned > Math.cos((5 * Math.PI) / 180);
  if (ok) autoBurn.lit = true;
  setHold(false);
  control.throttle = ok
    ? Math.max(0.03, Math.min(1, acc > 0 ? dv / acc : 1))
    : 0;
}
