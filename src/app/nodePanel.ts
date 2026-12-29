/** Maneuver nodes in the map: the panel, placing one on the orbit, dragging it and its handles. */
import {
  markersEl,
  setNodeSummary,
  setBurnLevel,
  craft,
  snap,
  camera,
  setThrottleTarget,
  control,
  mapMode,
  hopping,
  type ManeuverNode,
  queue,
  queueVer,
  pickedId,
  nodeEl,
  setHopping,
  setAutoExec,
  setNodeTab,
  setPickedId,
  letGo,
  letGoOfBurn,
  setAdding,
  adding,
  autoExec,
  nodeTab,
  planned,
  renderFocus,
  renderT,
  target,
  targetShip,
  patches,
} from "./ctx";
import * as THREE from "three/webgpu";
import { send, showMsg, refused } from "./simLink";
import {
  picked,
  missed,
  passed,
  nextPass,
  readyBy,
  burnStart,
  burnFirst,
  dropAutoBurn,
  preset,
  addNode,
  removeNode,
  planAgain,
  setSettleAt,
  unsettle,
  recompute,
  tail,
  showPlanned,
  nextBurn,
  remainingNow,
  ableNow,
  willBurnNow,
  timedBy,
  dvOf,
  pathToNext,
} from "./targeting";
import {
  PRESET_NAMES,
  transferTo,
  modTab,
  lookAhead,
  next,
  tabFor,
  setTabFor,
  transferTab,
  drawTransfer,
  presetBtn,
  presetList,
  drawLaunch,
  findLaunch,
  launchRow,
  launchTo,
  drawPresets,
  trajectorySummary,
} from "./transferTab";
import { BODIES, bodyPos, orbitAt } from "../sim/bodies";
import { read as readValues } from "../gate/page";
import { notRunning } from "../sim/switches";
import { len, scale, type Vec3, sub, add } from "../sim/vec";
import { DV_ICONS, DV_COLORS, NODE_ICON } from "../ui/icons";
import {
  GAP,
  endOrbit,
  type QueueView,
  burnTimes,
  frameAt,
} from "../sim/queue";
import { elements, propagate, timeToPeAp } from "../sim/kepler";
import { catchOf } from "../sim/catches";
import { warpUntil, addAlarm } from "../plugins/alarms";
import { paletteTabs } from "../ui/modTabs";
import { burnWords, drawBurnBar } from "../ui/burnBar";
import { columned, outOfSight } from "../ui/column";
import { isMobile } from "../ui/mobile";
import { fmtTime, fmtDist } from "../ui/hud";
import { goesRound, type Patch, stateAt } from "../sim/predict";
import { isBehind } from "../render/bodyOrbits";
import {
  drawSub,
  landRefused,
  pressLand,
  refuseBurns,
  subWarpTo,
} from "./autoBurn";
import { orbitsShown, shipName, shipWorld } from "./othersView";
import { html } from "./ownShips";

// ---- Node panel (map view, bottom right) ------------------------------------

// Icons, numbers and as little text as possible: each Δv axis is a row of
// [opposite-direction icon] [number] [direction icon]; clicking an icon nudges by the step,
// the number takes typed values. Time to the node is typed too (s, m:ss, h:mm:ss, 5m, 2h).
let dvStep = 10;
type Axis = "pg" | "nm" | "rd";
let AXES!: {
  k: Axis;
  neg: keyof typeof DV_ICONS;
  pos: keyof typeof DV_ICONS;
  col: string;
  tip: string;
}[];
function parseTime(txt: string): number | null {
  const t = txt
    .trim()
    .toLowerCase()
    .replace(/^t[−-]\s*/, "");
  if (!t) return null;
  const unit = /^([\d.]+)\s*(s|m|h|d)$/.exec(t);
  if (unit)
    return Number(unit[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[unit[2] as "s"];
  const parts = t.split(":").map(Number);
  if (parts.some((x) => !isFinite(x))) return null;
  return parts.reduce((a, x) => a * 60 + x, 0);
}

/** The picked burn changed by hand: from now on it keeps its numbers. */
export function editNode(f: (n: ManeuverNode) => void) {
  const node = picked();
  if (!node || !snap || passed(node) || refused()) return;
  setPickedId(node.id);
  f(node);
  const i = queue.indexOf(node);
  node.t = Math.max(i ? queue[i - 1].t + GAP : snap.t + 1, node.t);
  node.hand = true;
  node.begun = false;
  node.fresh = true;
  node.ver++;
  if (i === 0) dropAutoBurn();
  setSettleAt(performance.now() + 300);
  unsettle(i);
  recompute();
}

/** The orbit a burn is on, s round; how many whole ones it could come sooner; whether there is another after it before the path leads off. */
export function roundsOf(n: ManeuverNode) {
  if (passed(n)) {
    const more = nextPass(n) !== null;
    return { T: +more, early: 0, more };
  }
  const T = n.pre
    ? elements(n.pre.r, n.pre.v, BODIES[n.pre.body].mu).period
    : Infinity;
  if (!isFinite(T) || !T || !snap) return { T: 0, early: 0, more: false };
  const i = queue.indexOf(n);
  const [ps] = pathOf(i);
  const p = ps.find((x) => n.t <= x.t1 || x.end === "none");
  // (never sooner than its own stretch begins: before that it goes round something else)
  const from = Math.max(
    i ? queue[i - 1].t + GAP : snap.t + 1,
    p?.t0 ?? -Infinity,
  );
  return {
    T,
    early: Math.max(0, Math.floor((n.t - from) / T)),
    more: !!p && p.el.e < 1 && (p.end === "none" || n.t + T < p.t1),
  };
}

/** One orbit earlier or later. A preset's burn finds its best moment there. */
export function shiftNode(sign: number) {
  const n = picked();
  if (!n || !snap || refused()) return;
  if (passed(n)) {
    const t = nextPass(n);
    if (sign < 0 || t === null) return;
    if (n.recipe && !n.hand) return planAgain(n);
    n.t = t; // (ahead again, so it can be changed)
    return editNode(() => {});
  }
  const { T, early, more } = roundsOf(n);
  if (!T || !(sign > 0 ? more : early)) return;
  if (n.hand || !n.recipe) {
    return editNode((x) => {
      x.t += sign * T;
    });
  }
  n.recipe.after = n.t + (sign > 0 ? 0.5 : -1.5) * T;
  n.fresh = true;
  n.keep = false;
  n.begun = false;
  n.ver++;
  unsettle(queue.indexOf(n));
  recompute();
}

/** A burn of nothing yet at the top or the bottom of the last orbit. */
export function addAtApsis(a: "ap" | "pe") {
  const { ps, tMin, why } = tail();
  const p = endOrbit(ps) ?? ps[0];
  if (why) return showMsg(why);
  if (!p) return;
  const t0 = Math.max(p.t0, tMin);
  const s = propagate(p.r0, p.v0, t0 - p.t0, BODIES[p.body].mu);
  const tt = timeToPeAp(s.r, s.v, BODIES[p.body].mu);
  const dt = a === "ap" ? tt.toAp : tt.toPe;
  if (isFinite(dt) && dt > 0) addNode(t0 + dt);
}

export function warpToBurn() {
  const next = nextBurn();
  if (!snap) return;
  if (!next)
    return showMsg("The next burn can't be flown: plan it again, or delete it");
  const left = next.begun ? 0 : burnStart(next) - snap.t;
  if (left <= 0) return;
  const tw = readyBy(next);
  if (tw > snap.t) send({ type: "warpTo", t: warpUntil(tw) });
  else showMsg(burnFirst(next, left));
}
export function toggleAutoBurn() {
  if (refused()) return;
  // (a landing or a flight to the target asks for itself: flySub)
  if (!autoExec && !hopping && refuseBurns()) return;
  setAutoExec(!autoExec);
  dropAutoBurn();
}

/** The orbit a burn leaves, in a line. */
const orbitOf = (p: Patch) => {
  const { radius } = BODIES[p.body];
  const low = `Pe ${fmtDist(p.el.periapsis - radius)}`;
  return p.el.e < 1 ? `Ap ${fmtDist(p.el.apoapsis - radius)} · ${low}` : low;
};
/** A planned burn in numbers and words, for the palette, the cockpit's PLAN page and the headset's map alike. */
export function burnSays(n: ManeuverNode) {
  const s = snap!;
  const k = queue.indexOf(n);
  const { dv, burn } = queueView().list[k];
  const gone = missed(n);
  const [first, second] = gone ? [] : n.path;
  const home = n.kind === "return" ? second : undefined;
  const stuck = queue.findIndex((x) => x.err || missed(x));
  return {
    /** m/s still to burn, and how long it takes, s. */
    dv,
    burn,
    /** Until it starts, s: half the burn comes before its place on the path. */
    startsIn: n.t - s.t - burn / 2,
    bad: gone || !!n.err,
    /** What is wrong with it, or "". */
    why: gone ? `Missed ${fmtTime(s.t - n.t)} ago` : (n.err ?? ""),
    /** Whether it can be planned again. */
    again: gone || (!!n.recipe && k === stuck),
    /** The orbit it leaves, or "". */
    orbit: home
      ? `${BODIES[home.body].name} Pe ${fmtDist(home.el.periapsis - BODIES[home.body].radius)}`
      : first
        ? orbitOf(first)
        : "",
  };
}

export let nodeBuilt = "";
export const setNodeBuilt = (v: typeof nodeBuilt) => (nodeBuilt = v);

/** On a phone the burn's numbers are folded away until asked for. */
let editOpen = false;
export function burnName(n: ManeuverNode): string {
  const r = n.recipe;
  if (!r || n.kind === "manual") return "Burn";
  if (r.kind === "circularize") return `Circularize at ${r.ap ? "Ap" : "Pe"}`;
  if (r.kind === "capture") return `Capture at ${BODIES[r.body].name}`;
  if (r.kind === "return") return "Return home";
  if (r.kind === "align") return "Match planes";
  if ("ship" in r)
    return r.kind === "meet"
      ? `Intercept ${shipName(r.ship) ?? "ship"}`
      : "Match speed";
  return r.kind === "planes"
    ? "Match planes"
    : `${r.kind === "transfer" ? "Transfer to" : "Intercept"} ${BODIES[r.target].name}`;
}

/** What is planned, for other code to look at (the voice coach). */
export function queueView(): QueueView {
  const s = snap;
  const rem = remainingNow();
  // What a refusal judges by (refuseFuel).
  const left = s ? willBurnNow(s) : 0;
  const dvs = queue.map((n, i) => (i === 0 && rem ? len(rem) : dvOf(n)));
  const burns = burnTimes(s ? timedBy(s) : [], dvs);
  const total = dvs.reduce((a, x) => a + x, 0);
  return {
    total,
    left,
    enough: total <= left,
    list: queue.map((n, i) => {
      const r = n.recipe;
      const burn = burns[i];
      return {
        id: n.id,
        kind: n.kind,
        body: n.pre?.body ?? s?.body ?? 0,
        t: n.begun ? (n.lit ?? n.t) : n.t - burn / 2,
        dv: dvs[i],
        burn,
        target:
          !r || "ship" in r
            ? null
            : "target" in r
              ? r.target
              : r.kind === "return"
                ? BODIES[r.body].parent
                : r.body,
        state: n.err
          ? "unreachable"
          : missed(n)
            ? "missed"
            : n.begun
              ? "burning"
              : "ready",
      };
    }),
  };
}
/** When the panel was last written, and what for: another view, burn or tab shows at once, its figures ten times a second. */
let panelAt = -Infinity;
let panelMap = false;
let panelPick = 0;
let panelVer = -1;
let panelTab = "";
let panelHop = false;
/** Each frame. */
export function frameNodePanel(now: number) {
  lookAhead(); // (it keeps its own time)
  const same =
    panelMap === mapMode &&
    panelPick === pickedId &&
    panelVer === queueVer &&
    panelTab === nodeTab &&
    panelHop === !!hopping;
  // (folded away nothing of it is seen, but that there is one, and a phone's pill says it in a few words)
  const every = !isMobile() && outOfSight(nodeEl) ? 1_000 : 100;
  if (same && now - panelAt < every) return;
  panelAt = now;
  panelMap = mapMode;
  panelPick = pickedId;
  panelVer = queueVer;
  panelHop = !!hopping;
  drawNodePanel();
  panelTab = nodeTab; // (it may have brought another forward)
}
export function drawNodePanel() {
  setNodeSummary(null);
  setBurnLevel(0);
  // Map view always; flight view too while a burn is planned, or for the one that comes next.
  const whole = mapMode || columned();
  const to = whole ? transferTo() : null;
  const landed = !!snap?.ground;
  const up = whole ? launchTo() : null;
  if (snap && hopping) return drawSub();
  const node = picked();
  // (in the column the mods' are a pane of their own: leftColumn.ts)
  const tabs =
    mapMode && !columned() ? readValues("map_tabs").flatMap((v) => v.tabs) : [];
  if (
    !snap ||
    (landed && !to && !up && !tabs.length) ||
    (!whole && !node && (!next || next === "return") && !landRefused())
  ) {
    nodeEl.style.display = "none";
    return;
  }
  nodeEl.style.display = "";
  // A planet just chosen as the target brings its tab forward.
  if ((to?.id ?? null) !== tabFor) {
    setTabFor(to?.id ?? null);
    setNodeTab(to && !node ? "transfer" : "burn");
  }
  const { mods, head } = paletteTabs(tabs, nodeTab, landed && !up, !!to);
  if (mods) {
    setNodeSummary(mods.title);
    if (nodeBuilt !== head) {
      nodeBuilt = head;
      nodeEl.innerHTML = `<div class="pal-hd">${head}</div>`;
      nodeEl.append(modTab.root);
    }
    modTab.update(mods);
    return;
  }
  if (to && (nodeTab === "transfer" || landed)) {
    setNodeSummary(`Transfer to ${to.name}`);
    const key = `transfer ${head}`;
    if (nodeBuilt !== key) {
      nodeBuilt = key;
      nodeEl.innerHTML = `<div class="pal-hd">${head}</div>`;
      nodeEl.append(transferTab.root);
    }
    drawTransfer(to);
    return;
  }
  if (up) {
    setNodeSummary(PRESET_NAMES.launch);
    const key = `launch ${head}`;
    if (nodeBuilt !== key) {
      nodeBuilt = key;
      nodeEl.innerHTML = `<div class="pal-hd">${head}</div>${launchRow()}`;
    }
    drawLaunch(up);
    return;
  }
  const first = queue[0];
  const firstLeft = remainingNow();
  const summary = !first
    ? next
      ? `Next: ${PRESET_NAMES[next]}`
      : "Plan a burn"
    : missed(first)
      ? "Burn missed"
      : first.err
        ? "Burn can't be flown"
        : burnWords(first.begun, first.t - snap.t, firstLeft ?? first.D);
  if (!node || (adding && whole)) {
    setNodeSummary(summary);
    const key = `none${head}${queue.length}${next}${mapMode}${columned()}`;
    const now = next
      ? `<div class="lbl nd-now">NEXT</div>${presetBtn(next, true)}`
      : "";
    if (nodeBuilt !== key) {
      nodeBuilt = key;
      nodeEl.innerHTML =
        `<div class="pal-hd">${head}<span class="pal-sub">${to || tabs.length || !mapMode || (node && isMobile()) ? "" : `${isMobile() ? "tap" : "click"} orbit to add`}</span>${node ? '<button class="nd-x" data-act="add" title="Back to the burns planned">✕</button>' : ""}</div>` +
        now +
        `<div class="nd-why nd-noland"></div>` +
        (whole
          ? `<div class="nd-at"><span class="lbl">${node ? `AFTER BURN ${queue.length}` : "NEW BURN"}</span><button data-act="ap">at Ap</button><button data-act="pe">at Pe</button></div>` +
            presetList(next)
          : "");
    }
    drawPresets();
    return;
  }
  const many = queue.length > 1;
  const key = `node${head}${isMobile()}${columned()}${many ? queue.map((n) => n.id).join() : ""}`;
  if (nodeBuilt !== key) {
    nodeBuilt = key;
    const icon = (k: keyof typeof DV_ICONS) =>
      `<span class="ic">${DV_ICONS[k]}</span>`;
    const tile = (k: string, c: string) =>
      `<div><span class="lbl">${k}</span><span class="num ${c}"></span></div>`;
    nodeEl.innerHTML =
      `<div class="pal-hd">${head}<button class="nd-x nd-add" data-act="add" title="Plan another burn after ${many ? "these" : "this one"}">+</button><button class="nd-x" data-act="del" title="Delete ${many ? "the burn picked" : "the burn"}">✕</button></div>` +
      (many
        ? `<div class="nd-list">${queue.map((n, i) => `<button class="nd-burn" data-burn="${n.id}" title="${html(burnName(n))}"><span class="num">${i + 1}</span><span class="nd-name">${html(burnName(n))}</span><span class="nd-val num"></span></button>`).join("")}</div><div class="nd-cur"></div>`
        : "") +
      `<div class="nd-total"><span></span><span class="num"></span></div><div class="nd-why nd-noland"></div><div class="nd-bad"><span></span><button data-act="again">Plan again</button></div>` +
      `<div class="nd-stats">${tile("Δv", "nd-dv")}${tile("BURN", "nd-bt")}${tile("START IN", "nd-in")}</div>` +
      `<div class="nd-go"><span></span><span class="num"></span><div><i></i></div></div>` +
      `<div class="row nd-foot"><button data-act="warp" title="Warp to just before the burn starts">» Warp</button><button data-act="remind" title="Remind me: told a minute before the burn starts, and time warp slows down">⏰</button><button data-act="auto" class="${autoExec ? "on" : ""}" title="Fly the burn automatically: point at it, burn at full throttle centred on the node, ease off and cut at zero${many ? ". It stays on for the burns after" : ""}">Auto burn</button></div>` +
      `<details class="nd-edit"${editOpen || columned() || !isMobile() ? " open" : ""}><summary class="lbl">EDIT</summary>` +
      `<div class="row nd-time"><button data-act="orb" data-sign="-1" title="One orbit earlier">−⟳</button><input data-act="time" title="Time to the burn (s, m:ss, h:mm:ss, 5m)" spellcheck="false"><button data-act="orb" data-sign="1" title="One orbit later">+⟳</button></div>` +
      AXES.map(
        (x) =>
          `<div class="row nd-ax" style="--ax:${x.col}" title="${x.tip}">` +
          `<button data-act="dv" data-axis="${x.k}" data-sign="-1">${icon(x.neg)}</button>` +
          `<input data-axis="${x.k}" inputmode="decimal" spellcheck="false"><span class="unit">m/s</span>` +
          `<button data-act="dv" data-axis="${x.k}" data-sign="1">${icon(x.pos)}</button></div>`,
      ).join("") +
      `<div class="row nd-step"><span class="lbl">STEP</span>${[1, 10, 100].map((v) => `<button data-act="step" data-v="${v}" class="${v === dvStep ? "on" : ""}">${v}</button>`).join("")}</div></details>` +
      `<pre class="info"></pre>`;
    const ed = nodeEl.querySelector<HTMLDetailsElement>(".nd-edit")!;
    nodeEl
      .querySelector(`[data-burn="${node.id}"]`)
      ?.scrollIntoView({ block: "nearest" });
    ed.ontoggle = () => {
      if (isMobile() && !columned()) editOpen = ed.open;
    };
  }
  nodeEl
    .querySelector(".nd-add")
    ?.classList.toggle("on", !!next && next !== "return");
  const put = (inp: HTMLInputElement | null, v: string) => {
    if (inp && document.activeElement !== inp && inp.value !== v) inp.value = v;
  };
  for (const x of AXES) {
    put(
      nodeEl.querySelector(`input[data-axis=${x.k}]`),
      node[x.k].toFixed(Math.abs(node[x.k]) < 10 && node[x.k] % 1 ? 1 : 0),
    );
  }
  // Gone by: nothing of it can be changed but which orbit it is on.
  nodeEl.querySelector(".nd-edit")!.classList.toggle("past", passed(node));
  const rounds = roundsOf(node);
  nodeEl.querySelector<HTMLElement>('[data-sign="-1"][data-act=orb]')!.hidden =
    !rounds.early;
  nodeEl.querySelector<HTMLElement>('[data-sign="1"][data-act=orb]')!.hidden =
    !rounds.more;
  const toNode = node.t - snap.t;
  put(
    nodeEl.querySelector("input[data-act=time]"),
    `T−${fmtTime(Math.max(0, toNode))}`,
  );
  const view = queueView();
  const k = queue.indexOf(node);
  const says = burnSays(node);
  const { dv: dvLeft, burn: bt, startsIn } = says;
  const text = (e: Element | null, v: string) => {
    if (e && e.textContent !== v) e.textContent = v;
  };
  const stuck = queue.findIndex((n) => n.err || missed(n));
  if (many) {
    queue.forEach((n, i) => {
      const b = nodeEl.querySelector<HTMLElement>(`[data-burn="${n.id}"]`)!;
      b.classList.toggle("on", n === node);
      b.classList.toggle("bad", i === stuck);
      b.classList.toggle("off", stuck >= 0 && i > stuck);
      text(b.querySelector(".nd-val"), view.list[i].dv.toFixed(0));
    });
  }
  text(nodeEl.querySelector(".nd-cur"), burnName(node));
  const tot = nodeEl.querySelector<HTMLElement>(".nd-total")!;
  // One burn that the ship can fly needs no sum.
  const most = ableNow(snap).reduce((a, p) => a + p.dv, 0);
  const off = view.enough && view.total > most;
  tot.hidden = !many && view.enough && !off;
  tot.classList.toggle("short", !view.enough || off);
  text(
    tot.children[0],
    view.enough
      ? off
        ? notRunning(craft, snap)
        : "Total"
      : `Short by ${Math.ceil(view.total - view.left).toLocaleString("en-US")}`,
  );
  text(
    tot.children[1],
    `${Math.round(view.total).toLocaleString("en-US")} / ${Math.round(view.left).toLocaleString("en-US")} m/s`,
  );
  tot.title = "What the burns need, and what the ship has left";
  text(nodeEl.querySelector(".nd-noland"), landRefused());
  const bad = nodeEl.querySelector<HTMLElement>(".nd-bad")!;
  bad.hidden = !says.bad;
  text(bad.children[0], says.why);
  (bad.children[1] as HTMLElement).hidden = !says.again;
  nodeEl.querySelector("[data-act=auto]")!.classList.toggle("on", autoExec);
  for (const [c, v] of [
    [
      "nd-dv",
      `${dvLeft.toFixed(dvLeft < 100 ? 1 : 0)}<span class="unit">m/s</span>`,
    ],
    ["nd-bt", `${bt.toFixed(0)}<span class="unit">s</span>`],
    ["nd-in", fmtTime(Math.max(0, startsIn))],
  ]) {
    const e = nodeEl.querySelector(`.${c}`)!;
    if (e.innerHTML !== v) e.innerHTML = v;
  }
  // (only for the next burn, and not on the ground)
  const rem = node === nextBurn() && !snap.ground ? firstLeft : null;
  setBurnLevel(
    drawBurnBar(nodeEl.querySelector(".nd-go")!, rem, node, snap, startsIn),
  );
  const info = [
    says.orbit,
    trajectorySummary(planned.length ? pathToNext(k) : []),
  ]
    .filter(Boolean)
    .join("\n");
  const pre = nodeEl.querySelector(".info")!;
  if (pre.textContent !== info) pre.textContent = info;
  setNodeSummary(summary);
}
export function relW(w: Vec3) {
  return sub(w, renderFocus);
}

// ---- Map: place a node by clicking the orbit; drag the node along it; drag its handles ----

/** Screen position (px) of a point given relative to the render origin, or null if behind the camera. */
const screenP = new THREE.Vector3();
export function toScreen(p: Vec3): [number, number] | null {
  const v = screenP.set(p[0], p[1], p[2]).project(camera);
  if (v.z <= 0) return null; // (reversed depth: 1 near, 0 far, negative behind)
  return [((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight];
}

/** Time on a path (from tMin on) nearest to screen point (x, y), within maxPx; null if none. seen: only where no world hides it. */
export function pathTimeAt(
  x: number,
  y: number,
  maxPx: number,
  ps: Patch[] = patches,
  tMin = snap?.t ?? 0,
  seen = false,
): { t: number; d: number } | null {
  if (!snap) return null;
  let best: { t: number; d: number } | null = null;
  let bestD = maxPx;
  for (const p of ps) {
    const B = BODIES[p.body];
    const at = bodyPos(B, renderT);
    const t0 = Math.max(p.t0, tMin);
    const span = goesRound(p)
      ? Math.min(p.el.period, p.end === "none" ? Infinity : p.t1 - t0)
      : p.t1 - t0;
    if (!(span > 0)) continue;
    const N = 400;
    const on = (tt: number) =>
      add(at, propagate(p.r0, p.v0, tt - p.t0, B.mu).r);
    let last: [number, number] | null = null;
    for (let i = 0; i <= N; i++) {
      const sp = toScreen(relW(on(t0 + (span * i) / N)));
      const from = last ?? sp;
      last = sp;
      if (!sp || !from) continue;
      // Between two points too: seen from close by they are far apart.
      const dx = sp[0] - from[0];
      const dy = sp[1] - from[1];
      const l2 = dx * dx + dy * dy;
      const k = l2
        ? Math.max(
            0,
            Math.min(1, ((x - from[0]) * dx + (y - from[1]) * dy) / l2),
          )
        : 1;
      const d = Math.hypot(from[0] + dx * k - x, from[1] + dy * k - y);
      if (d >= bestD) continue;
      const t = t0 + (span * Math.max(0, i - 1 + k)) / N;
      if (seen && isBehind(p.body, on(t), renderT, eye())) continue;
      bestD = d;
      best = { t, d };
    }
  }
  return best;
}

/** The path a burn is on, and the soonest it can be. */
export function pathOf(i: number): [Patch[], number] {
  return i
    ? [queue[i - 1].path, queue[i - 1].t + GAP]
    : [patches, snap?.t ?? 0];
}

/** Where the camera is, in the world. */
const eye = () =>
  add(renderFocus, [camera.position.x, camera.position.y, camera.position.z]);

interface OnOwn {
  t: number;
  i: number;
}
/** On the path of another ship, whose orbit is shown. */
interface OnShip {
  t: number;
  ship: string;
}
/** Where on a path something is: on one's own paths first, else on another ship's, where no burn can go. */
export function spotOnPath(
  x: number,
  y: number,
  maxPx = 14,
): OnOwn | OnShip | null {
  const own = placeOnPath(x, y, maxPx);
  if (own) return own;
  let best: OnShip | null = null;
  let d = maxPx;
  for (const { ship, p } of orbitsShown()) {
    const h = pathTimeAt(x, y, d, [p], renderT, true);
    if (!h) continue;
    best = { t: h.t, ship };
    d = h.d;
  }
  return best;
}
/** Where on the paths a burn could go: the time, and how many burns come before it. */
export function placeOnPath(x: number, y: number, maxPx = 14): OnOwn | null {
  let best: OnOwn | null = null;
  let d = maxPx;
  for (let i = queue[0]?.begun ? 1 : 0; i <= queue.length; i++) {
    const [ps, from] = pathOf(i);
    const h = pathTimeAt(x, y, d, ps, i ? from : from + 5, true);
    if (h && !(queue[i] && h.t > queue[i].t)) {
      best = { t: h.t, i };
      d = h.d;
    }
  }
  return best;
}

/** The dot on the path where a burn would go, or that only tells of another ship's path. It follows the mouse; a tap leaves it there (held), to slide along and tap again. */
let dot: ((OnOwn | OnShip) & { held: boolean }) | null = null;
let dotEl: HTMLDivElement | null = null;
/** How high it is there, and in how long the ship is. */
let dotSaid = "";
let dotSaidAt = 0;
/** How long until then, without hours when there are none. */
const until = (t: number) =>
  fmtTime(Math.max(0, t - renderT)).replace(/^00:/, "");
let mouseAt: [number, number] | null = null;
let mouseSeen = 0;
/** The mouse is over the map there, or (null) no longer. */
export function hoverPath(at: [number, number] | null) {
  mouseAt = at;
  mouseSeen = 0;
  if (!at && !dot?.held) dot = null;
}
/** A finger tapped there: the dot goes to the path under it, or away. */
export function holdDot(at: OnOwn | OnShip | null) {
  dot = at && { ...at, held: true };
}
/** Where a finger takes the dot: along the path it is on. */
function slideDot(x: number, y: number): OnOwn | OnShip | null {
  if (!dot || "i" in dot) return placeOnPath(x, y, 80);
  const { ship } = dot;
  const p = orbitsShown().find((o) => o.ship === ship)?.p;
  const h = p && pathTimeAt(x, y, 80, [p], renderT, true);
  return h ? { t: h.t, ship } : null;
}
/** Where the dot is, round which body. */
function dotNow() {
  if (!dot) return null;
  if ("i" in dot) {
    const s = stateAt(pathOf(dot.i)[0], dot.t);
    return s && { r: s.r, body: s.patch.body };
  }
  const { ship, t } = dot;
  const p = orbitsShown().find((o) => o.ship === ship)?.p;
  return p
    ? {
        r: propagate(p.r0, p.v0, t - p.t0, BODIES[p.body].mu).r,
        body: p.body,
      }
    : null;
}
function makeDot() {
  const el = document.createElement("div");
  el.className = "mk pathdot";
  el.innerHTML = "<i></i><span></span>";
  markersEl.appendChild(el);
  let slid = 0;
  el.addEventListener("pointerdown", () => (slid = 0));
  bindDrag(el, (dx, dy, x, y) => {
    slid += Math.hypot(dx, dy);
    const to = slid > 10 ? slideDot(x, y) : null;
    if (to) holdDot(to);
  });
  el.addEventListener("click", (e) => {
    e.stopPropagation(); // (the burn made is not let go of)
    if (slid > 10 || !dot) return;
    if ("i" in dot) addNode(dot.t, dot.i);
    dot = null;
  });
  return el;
}
function drawDot() {
  const now = performance.now();
  // Looked for again when the mouse has moved, and now and then as the map moves under it.
  if (mapMode && mouseAt && now - mouseSeen > 150) {
    mouseSeen = now;
    const to = spotOnPath(...mouseAt);
    dot = to && { ...to, held: false };
  }
  if (
    !mapMode ||
    !snap ||
    (dot && (("i" in dot && dot.i > queue.length) || dot.t < snap.t + 1))
  )
    dot = null;
  const s = dotNow();
  const B = s && BODIES[s.body];
  const p = s && B && toScreen(relW(add(bodyPos(B, renderT), s.r)));
  if (!p) {
    if (dotEl && dotEl.style.display !== "none") dotEl.style.display = "none";
    dotSaidAt = 0;
    return;
  }
  dotEl ??= makeDot();
  dotEl.style.display = "";
  dotEl.classList.toggle("held", dot!.held);
  dotEl.classList.toggle("other", "ship" in dot!);
  dotEl.style.left = `${p[0]}px`;
  dotEl.style.top = `${p[1]}px`;
  if (now - dotSaidAt < 100) return;
  dotSaidAt = now;
  const txt = `${fmtDist(len(s.r) - B.radius)}<small>in ${until(dot!.t)}</small>`;
  const label = dotEl.lastElementChild!;
  if (txt !== dotSaid) label.innerHTML = dotSaid = txt;
}

/** Handle elements: the node itself (drag along the orbit) and six Δv handles round it. */
let HANDLES!: {
  id: string;
  axis: Axis | null;
  sign: number;
  icon: keyof typeof DV_ICONS | null;
  col: string;
}[];
const handleEls = new Map<
  string,
  { el: HTMLDivElement; dir: [number, number]; spoke: HTMLDivElement }
>();
let nodeMarkerEl: HTMLDivElement | null = null;
/** Deletes the burn. It stands by the node, at an angle clear of the handles. */
let nodeDelEl: HTMLButtonElement | null = null;
let delAngle = -Math.PI / 4;
/** Points all along the burn's handles, px on the screen: none while they aren't shown. */
export const burnShape: [number, number][] = [];
function placeDel(sc: [number, number], taken: number[]) {
  const gap = (a: number) =>
    Math.min(
      ...taken.map((b) =>
        Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))),
      ),
    );
  // It stays where it is until a handle comes near.
  if (gap(delAngle) < 0.4) {
    for (let a = -Math.PI; a < Math.PI; a += Math.PI / 18)
      if (gap(a) > gap(delAngle)) delAngle = a;
  }
  const out = isMobile() ? 50 : 34;
  const at: [number, number] = [
    sc[0] + Math.cos(delAngle) * out,
    sc[1] + Math.sin(delAngle) * out,
  ];
  nodeDelEl!.style.left = `${at[0]}px`;
  nodeDelEl!.style.top = `${at[1]}px`;
  burnShape.push(at);
}

/** Moves the burn a whole orbit on or back. Its + stays put however often it is pressed: the number and the − come in beside it. */
let nodeLapEl: HTMLDivElement | null = null;
/** The orbits it could go to, as last counted. */
let laps = {
  T: 0,
  early: 0,
  more: false,
  n: null as ManeuverNode | null,
  ver: 0,
  at: 0,
};
function placeLaps(
  sc: [number, number],
  n: ManeuverNode,
  tip: [number, number] | null,
) {
  const el = nodeLapEl!;
  const now = performance.now();
  if (laps.n !== n || laps.ver !== n.ver || now - laps.at > 100)
    laps = { ...roundsOf(n), n, ver: n.ver, at: now };
  const { T, early, more } = laps;
  el.style.display = T && (early || more) ? "" : "none";
  if (!T) return;
  const [less, num, plus] = el.children as unknown as HTMLElement[];
  less.hidden = num.hidden = !early;
  plus.style.visibility = more ? "" : "hidden";
  if (num.textContent !== `${early}`) num.textContent = `${early}`;
  // Under the handles, or over them while the burn points down.
  const down = !!tip && tip[1] - sc[1] > Math.abs(tip[0] - sc[0]);
  const far = passed(n) ? 40 : isMobile() ? 104 : 90; // (gone by, it has no handles)
  const y = sc[1] + (down ? -far : far);
  el.style.left = `${sc[0]}px`;
  el.style.top = `${y}px`;
  for (let x = early ? -60 : 0; x <= 10; x += 20)
    burnShape.push([sc[0] + x, y]);
}

/** The burn's direction on screen: a line out of the node, its length growing with Δv, Δv at its tip. */
let burnLineEl: HTMLDivElement | null = null;
let burnTipEl: HTMLDivElement | null = null;
/** What is written at its tip, and in the black copy of it (drawBack). */
let tipSaid = "";
let tipBack = "";
/** Which burn that is of, and when it was written. */
let tipOf = { n: null as ManeuverNode | null, ver: 0, at: 0 };
let panelBox: DOMRect | null = null;
let panelSeen = 0;
/** The words' place, moved out from under this panel; then also off the burn's line, which goes up or down by there. */
function besidePanel(x: number, y: number, by: number): [number, number] {
  const now = performance.now();
  if (now - panelSeen > 500) {
    panelSeen = now;
    panelBox = nodeEl.parentElement!.getBoundingClientRect(); // (the card it is in: navPalette.ts)
  }
  const b = panelBox;
  if (!b?.width || x + 60 < b.left || x - 60 > b.right) return [x, y];
  if (y + 20 < b.top || y - 20 > b.bottom) return [x, y];
  return [b.left - 60, y + (by < 0 ? -28 : 28)];
}
/** Δv at the tip; under it how long it burns and in how long it starts. short: the ship has not that much left for it. */
function sayTip(el: HTMLElement, i: number, dvm: number) {
  const n = queue[i];
  const now = performance.now();
  if (tipOf.n === n && tipOf.ver === n.ver && now - tipOf.at < 100) return;
  tipOf = { n, ver: n.ver, at: now };
  const { list, left } = queueView();
  const { t, burn } = list[i];
  const caught = caughtBy(queue[i]);
  const said = `${dvm < 10 ? dvm.toFixed(1) : Math.round(dvm)} m/s<small>${burn < 10 ? burn.toFixed(1) : Math.round(burn)} s · in ${until(t)}</small>${caught ? `<em>${html(caught)}</em>` : ""}`;
  if (said !== tipSaid) el.innerHTML = tipSaid = said;
  const short = list.slice(0, i + 1).reduce((a, x) => a + x.dv, 0) > left;
  el.classList.toggle("short", short);
}
/** A burn or a handle of it is held: a phone's sheet gets out of the way (column.css), and the view keeps still. */
const dragging = (on: boolean) =>
  document.body.classList.toggle("burn-drag", on);
function bindDrag(
  el: HTMLElement,
  move: (dx: number, dy: number, x: number, y: number) => void,
) {
  el.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    e.stopPropagation();
    el.setPointerCapture(e.pointerId);
    let lx = e.clientX;
    let ly = e.clientY;
    const mv = (ev: PointerEvent) => {
      move(ev.clientX - lx, ev.clientY - ly, ev.clientX, ev.clientY);
      lx = ev.clientX;
      ly = ev.clientY;
    };
    const up = () => {
      el.removeEventListener("pointermove", mv);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.classList.remove("drag");
      dragging(false);
    };
    el.classList.add("drag");
    dragging(true);
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
  });
}

/** A Δv handle being held: how far (px) it's pulled out (+) or pushed in (−) along its spoke. */
let handleDrag: {
  h: (typeof HANDLES)[number];
  rec: { el: HTMLDivElement; dir: [number, number]; spoke: HTMLDivElement };
  x0: number;
  y0: number;
  off: number;
  last: number;
  caught: Grip["caught"];
} | null = null;
/** What the burn's handle caught last: true while the burn stays as it was then. */
let caughtAt: { id: number; ver: number; say: string } | null = null;
/** ms a handle holds there. Let go in that time, the burn is exactly that. */
const HOLD = 700;
/** What the burn is measured against: the target, if it goes round the same body. */
function targetRound(body: number) {
  const b = target === null ? null : BODIES[target];
  if (b) {
    if (!b.orbit || b.parent !== body) return null;
    return { ...orbitAt(b, 0), name: b.name };
  }
  const s = targetShip === null ? null : shipWorld(targetShip, snap!.t);
  return s?.orbit && s.body === body
    ? { r: s.r0, v: s.v0, name: shipName(targetShip!) ?? "the target" }
    : null;
}
/** What holds a handle, here or in the headset: until when it stays at what it caught, and which way it was pulled; then it goes on past it. */
export interface Grip {
  caught: { until: number; way: number } | null;
}
/** A handle pulled out so far (px, as handleRate has it) changes the burn, dt s on. True: it has just caught something. */
export function pullAxis(
  axis: Axis,
  sign: number,
  off: number,
  dt: number,
  grip: Grip,
): boolean {
  const now = performance.now();
  const rate = handleRate(off);
  const way = Math.sign(rate);
  const node = picked();
  if (!way || !node) return false;
  if (grip.caught?.way === way && now < grip.caught.until) return false;
  const to = node[axis] + sign * rate * dt;
  // (the first step after a catch leaves it behind)
  const found =
    node.pre && !grip.caught
      ? catchOf({
          ...node.pre,
          mu: BODIES[node.pre.body].mu,
          dv: { pg: node.pg, nm: node.nm, rd: node.rd },
          axis,
          to,
          target: targetRound(node.pre.body),
        })
      : null;
  grip.caught = found && { until: now + HOLD, way };
  editNode((n) => {
    n[axis] = found ? found.at : to;
  });
  if (!found) return false;
  caughtAt = { id: node.id, ver: node.ver, say: found.say };
  return true;
}
/** What a handle caught, while the burn is still as it was then. */
export const caughtBy = (n: ManeuverNode) =>
  caughtAt?.id === n.id && caughtAt.ver === n.ver ? caughtAt.say : null;
/** The handle held, a frame on. */
function pullHandle(hd: NonNullable<typeof handleDrag>) {
  const now = performance.now();
  const dt = Math.min(0.1, (now - hd.last) / 1000);
  hd.last = now;
  if (pullAxis(hd.h.axis!, hd.h.sign, hd.off, dt, hd)) navigator.vibrate?.(12);
}
const HANDLE_OUT = 150;
const HANDLE_IN = 45;

/** Δv rate (m/s per second) for a handle offset: quadratic, so small pulls are fine and long ones fast. */
function handleRate(off: number) {
  const dead = 4;
  if (Math.abs(off) < dead) return 0;
  const d = Math.abs(off) - dead;
  return off > 0 ? 0.004 * d * d + 0.3 : -(0.0025 * d * d + 0.15); // 150 px ≈ 85 m/s², fully in ≈ 4 m/s²
}

/** The other burns in the map: their numbers, to pick one by. The picked one's number sits by its handles. */
const burnMarks: HTMLDivElement[] = [];
let marksUp = false;
function drawBurnMarks(sel: ManeuverNode | null) {
  const many = mapMode && !!snap && (queue.length > 1 || letGo);
  if (!many && !marksUp) return;
  marksUp = many;
  for (
    let i = 0;
    i < Math.max(burnMarks.length, many ? queue.length : 0);
    i++
  ) {
    let el = burnMarks[i];
    if (!el) {
      el = burnMarks[i] = document.createElement("div");
      el.className = "mk burnmk";
      el.textContent = `${i + 1}`;
      el.title = `Burn ${i + 1}`;
      el.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const n = queue[i];
        if (n) {
          setPickedId(n.id);
          setAdding(false);
          showPlanned();
        }
      });
      markersEl.appendChild(el);
    }
    const n = many ? queue[i] : undefined;
    const p =
      n?.pre && !n.err
        ? toScreen(relW(add(bodyPos(BODIES[n.pre.body], renderT), n.pre.r)))
        : null;
    el.style.display = p ? "" : "none";
    if (!p) continue;
    burnShape.push(p);
    el.classList.toggle("on", n === sel && !letGo);
    el.style.left = `${p[0]}px`;
    el.style.top = `${p[1]}px`;
  }
}

/** Behind the node, its handles and their lines: a black copy of each, wider, all in one half clear layer, so they make one shape. */
let backEl: HTMLDivElement | null = null;
const copies: { of: HTMLElement; copy: HTMLElement; css: string }[] = [];
function drawBack() {
  if (!backEl) {
    backEl = document.createElement("div");
    backEl.className = "burnback";
    seats!.back.after(backEl);
    for (const el of [
      nodeMarkerEl!,
      burnLineEl!,
      burnTipEl!,
      ...[...handleEls.values()].flatMap((h) => [h.spoke, h.el]),
    ]) {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.removeAttribute("title");
      copies.push({ of: el, copy, css: "" });
      backEl.appendChild(copy);
    }
  }
  for (const c of copies) {
    const css = c.of.style.cssText;
    if (css !== c.css) c.copy.style.cssText = c.css = css;
    if (c.copy.className !== c.of.className) c.copy.className = c.of.className;
  }
  if (tipSaid !== tipBack) copies[2].copy.innerHTML = tipBack = tipSaid;
}

/** Are they on the screen: hidden once, they are left alone until a burn is picked on the map. */
let handlesUp = false;
/** Where they go among the marks once they are made: what comes later is drawn over them. */
let seats: { back: Comment; handles: Comment } | null = null;
/** Place the node marker and its handles on screen (map view only). */
export function drawNodeHandles() {
  if (!seats) {
    seats = {
      back: document.createComment("burn"),
      handles: document.createComment("handles"),
    };
    markersEl.prepend(seats.back);
    markersEl.append(seats.handles);
  }
  drawDot();
  const up = placeHandles();
  if (!up && !handlesUp) return;
  handlesUp = up;
  if (!up) hideHandles();
  drawBack();
}
function hideHandles() {
  for (const el of [
    nodeMarkerEl!,
    nodeDelEl!,
    nodeLapEl!,
    burnLineEl!,
    burnTipEl!,
  ])
    el.style.display = "none";
  for (const { el, spoke } of handleEls.values())
    el.style.display = spoke.style.display = "none";
}
/** Made when the first burn is picked on the map. */
function makeHandles() {
  const seat = seats!.handles;
  burnLineEl = document.createElement("div");
  burnLineEl.className = "burnline";
  burnTipEl = document.createElement("div");
  burnTipEl.className = "mk burntip";
  seat.before(burnLineEl, burnTipEl);
  nodeMarkerEl = document.createElement("div");
  nodeMarkerEl.className = "mk nodeh";
  nodeMarkerEl.innerHTML = NODE_ICON;
  nodeMarkerEl.title = "Drag along the orbit to move the burn";
  seat.before(nodeMarkerEl);
  bindDrag(nodeMarkerEl, (_dx, _dy, x, y) => {
    const at = pathTimeAt(x, y, 80, ...pathOf(queue.indexOf(picked()!)));
    if (at) {
      // It stays on the orbit it is on, or goes over to the next one as it is taken past the ship.
      editNode((n) => {
        const { T } = roundsOf(n);
        const ps = pathOf(queue.indexOf(n))[0];
        const k = T ? Math.max(0, Math.round((n.t - at.t) / T)) : 0;
        const t = at.t + k * T;
        n.t = stateAt(ps, t)?.patch === stateAt(ps, at.t)?.patch ? t : at.t;
      });
    }
  });
  nodeDelEl = document.createElement("button");
  nodeDelEl.className = "mk nodedel";
  nodeDelEl.textContent = "✕";
  nodeDelEl.title = "Delete the burn";
  nodeDelEl.addEventListener("click", (e) => {
    e.stopPropagation();
    const n = picked();
    if (n && !refused()) removeNode(n);
  });
  seat.before(nodeDelEl);
  nodeLapEl = document.createElement("div");
  nodeLapEl.className = "mk nodelap";
  nodeLapEl.innerHTML =
    '<button data-sign="-1" title="One orbit earlier">−</button><span class="num"></span><button data-sign="1" title="One orbit later">+</button>';
  nodeLapEl.addEventListener("click", (e) => {
    e.stopPropagation();
    const b = (e.target as Element).closest("button");
    if (b) shiftNode(Number(b.dataset.sign));
  });
  seat.before(nodeLapEl);
  for (const h of HANDLES) {
    const el = document.createElement("div");
    el.className = "mk dvh";
    el.style.setProperty("--ax", h.col);
    el.innerHTML = DV_ICONS[h.icon!];
    // A thin spoke from the node's centre to the handle, in its colour: together they read as 3D axes.
    const spoke = document.createElement("div");
    spoke.className = "dvspoke";
    spoke.style.setProperty("--ax", h.col);
    seat.before(spoke, el);
    const rec = { el, dir: [0, 0] as [number, number], spoke };
    handleEls.set(h.id, rec);
    // Like a throttle: pull the handle out along its spoke and Δv keeps changing that way, faster
    // the further out; push it back in past its rest point to change it slowly the other way.
    // Let go and it springs back.
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic */
      }
      handleDrag = {
        h,
        rec,
        x0: e.clientX,
        y0: e.clientY,
        off: 0,
        last: performance.now(),
        caught: null,
      };
      el.classList.add("drag");
      dragging(true);
      const mv = (ev: PointerEvent) => {
        if (handleDrag?.rec !== rec) return;
        handleDrag.off = Math.max(
          -HANDLE_IN,
          Math.min(
            HANDLE_OUT,
            (ev.clientX - handleDrag.x0) * rec.dir[0] +
              (ev.clientY - handleDrag.y0) * rec.dir[1],
          ),
        );
      };
      const up = () => {
        el.removeEventListener("pointermove", mv);
        el.removeEventListener("pointerup", up);
        el.removeEventListener("pointercancel", up);
        el.classList.remove("drag");
        dragging(false);
        if (handleDrag?.rec === rec) handleDrag = null;
      };
      el.addEventListener("pointermove", mv);
      el.addEventListener("pointerup", up);
      el.addEventListener("pointercancel", up);
    });
  }
}
/** True: they are there to be seen. */
function placeHandles(): boolean {
  burnShape.length = 0;
  if (handleDrag) pullHandle(handleDrag);
  const node = picked();
  const idx = node ? queue.indexOf(node) : 0;
  const past = !!node && passed(node);
  // Missed before the world was opened: back along the orbit the ship is on.
  if (past && !node.pre && snap && patches[0] && goesRound(patches[0]))
    node.pre = {
      body: snap.body,
      ...propagate(snap.r, snap.v, node.t - snap.t, BODIES[snap.body].mu),
    };
  const ns =
    node && !letGo && mapMode && snap && !node.begun
      ? past && node.pre
        ? {
            patch: { body: node.pre.body },
            r: node.pre.r,
            v: node.pre.v,
          }
        : stateAt(pathOf(idx)[0], node.t)
      : null;
  drawBurnMarks(node);
  const sc = ns
    ? toScreen(relW(add(bodyPos(BODIES[ns.patch.body], renderT), ns.r)))
    : null;
  if (!sc || !ns) return false;
  if (!nodeMarkerEl) makeHandles();
  const mark = nodeMarkerEl!;
  mark.style.display = nodeDelEl!.style.display = "";
  burnLineEl!.style.display = burnTipEl!.style.display = "none";
  for (const { el, spoke } of handleEls.values())
    el.style.display = spoke.style.display = "";
  mark.classList.toggle("past", past);
  if (past) {
    for (const { el, spoke } of handleEls.values())
      el.style.display = spoke.style.display = "none";
    const tip = burnTipEl!;
    const said = `Missed<small>${until(2 * renderT - node.t)} ago</small>`;
    if (said !== tipSaid) tip.innerHTML = tipSaid = said;
    tipOf.n = null;
    tip.classList.remove("short");
    tip.style.display = "";
    tip.style.left = `${sc[0]}px`;
    tip.style.top = `${sc[1] - 38}px`;
    for (const x of [-30, 0, 30]) burnShape.push([sc[0] + x, sc[1] - 38]);
  }
  burnShape.push(sc);
  mark.style.left = `${sc[0]}px`;
  mark.style.top = `${sc[1]}px`;
  if (past) {
    placeDel(sc, [-2.4, -1.6, -0.75, 1.6]); // (words over it, the + under it)
    placeLaps(sc, node, null);
    return true;
  }
  const f = frameAt(ns.r, ns.v);
  const base = add(bodyPos(BODIES[ns.patch.body], renderT), ns.r);
  const L =
    Math.max(1, camera.position.distanceTo(new THREE.Vector3(...relW(base)))) *
    0.05;
  const dirs: Record<string, Vec3> = { pg: f.P, nm: f.N, rd: f.R };
  // Burn direction: Δv in the node's frame, drawn from the node's centre.
  const Dv = add(
    add(scale(f.P, node!.pg), scale(f.N, node!.nm)),
    scale(f.R, node!.rd),
  );
  const dvm = len(Dv);
  // (the burn's number, if it has one, is by the node too)
  const taken = queue.length > 1 ? [Math.PI / 4 - 0.2, Math.PI / 4 + 0.2] : [];
  const tipD =
    dvm > 0.05 ? toScreen(relW(add(base, scale(Dv, L / dvm)))) : null;
  if (tipD) {
    let bx = tipD[0] - sc[0];
    let by = tipD[1] - sc[1];
    const bm = Math.hypot(bx, by);
    if (bm > 1e-3) {
      bx /= bm;
      by /= bm;
      taken.push(Math.atan2(by, bx));
      // Foreshortened when the burn points along the line of sight; at least a stub.
      const px =
        (34 + 46 * Math.log10(1 + dvm / 10)) *
        Math.max(0.25, Math.min(1, bm / 30));
      const bl = burnLineEl!;
      const bt = burnTipEl!;
      bl.style.display = bt.style.display = "";
      bl.style.left = `${sc[0]}px`;
      bl.style.top = `${sc[1]}px`;
      bl.style.width = `${px}px`;
      bl.style.transform = `rotate(${Math.atan2(by, bx)}rad)`;
      const out = px + 10 + 50 * Math.abs(bx) + 20 * Math.abs(by); // (the words are wider than high)
      const at = besidePanel(sc[0] + bx * out, sc[1] + by * out, by);
      bt.style.left = `${at[0]}px`;
      bt.style.top = `${at[1]}px`;
      for (const x of [-40, -20, 0, 20, 40]) burnShape.push([at[0] + x, at[1]]);
      sayTip(bt, idx, dvm);
    }
  }
  for (const h of HANDLES) {
    const rec = handleEls.get(h.id)!;
    const tip = toScreen(relW(add(base, scale(dirs[h.axis!], h.sign * L))));
    if (!tip) {
      rec.el.style.display = rec.spoke.style.display = "none";
      continue;
    }
    let dx = tip[0] - sc[0];
    let dy = tip[1] - sc[1];
    const m = Math.hypot(dx, dy);
    // Nearly along the line of sight: tuck it in close and fade it (its direction is ambiguous).
    const k = Math.min(1, m / 18);
    if (m > 1e-6) {
      dx /= m;
      dy /= m;
    } else {
      dx = h.sign;
      dy = 0;
    }
    rec.dir = [dx, dy];
    taken.push(Math.atan2(dy, dx));
    const R = Math.max(
      14,
      30 + 34 * k + (handleDrag?.rec === rec ? handleDrag.off : 0),
    );
    rec.el.style.left = `${sc[0] + dx * R}px`;
    rec.el.style.top = `${sc[1] + dy * R}px`;
    rec.el.style.opacity = `${0.35 + 0.65 * k}`;
    for (let d = 0; d <= R; d += 8)
      burnShape.push([sc[0] + dx * d, sc[1] + dy * d]);
    // Spoke: from the centre to just short of the icon.
    rec.spoke.style.left = `${sc[0]}px`;
    rec.spoke.style.top = `${sc[1]}px`;
    rec.spoke.style.width = `${Math.max(0, R - 11)}px`;
    rec.spoke.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
    rec.spoke.style.opacity = `${0.25 + 0.5 * k}`;
  }
  placeDel(sc, taken);
  placeLaps(sc, node!, tipD);
  return true;
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startNodePanel() {
  AXES = [
    {
      k: "pg",
      neg: "rg",
      pos: "pg",
      col: DV_COLORS.pg,
      tip: "Retrograde / Prograde",
    },
    {
      k: "nm",
      neg: "an",
      pos: "nm",
      col: DV_COLORS.nm,
      tip: "Anti-normal / Normal",
    },
    {
      k: "rd",
      neg: "ri",
      pos: "ro",
      col: DV_COLORS.ro,
      tip: "Radial in / Radial out",
    },
  ];
  // Another thing in the map clicked lets go of the burn, as a click on empty space does (viewMenus.ts).
  markersEl.addEventListener("click", (e) => {
    const on = e.target as HTMLElement;
    // (Pressing a burn's number brings its handles up under the pointer: that click is on neither, so on markersEl.)
    if (on !== markersEl && !on.closest(".nodeh, .dvh, .nodelap, .burnmk"))
      letGoOfBurn();
  });
  nodeEl.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b || !snap) return;
    const a = b.dataset.act!;
    if (hopping) {
      // Leave and Land are the only two there are
      if (a === "auto") toggleAutoBurn();
      else if (a === "warp") {
        const t = subWarpTo();
        if (t !== null) send({ type: "warpTo", t: warpUntil(t) });
      } else if (a === "earlier" || a === "later") {
        pressLand(a === "later" ? 1 : -1);
      } else if (a === "del") {
        setHopping(null);
        setAutoExec(false);
        control.throttle = 0;
        setThrottleTarget(null);
        if (control.sas === "maneuver") control.sas = "stability";
      } // (before lift-off: the launch is off, and the flight is offered again)
      return;
    }
    if (modTab.root.contains(b)) return;
    if (b.dataset.tab) {
      setNodeTab(b.dataset.tab);
      drawNodePanel();
      return;
    }
    if (b.dataset.burn) {
      setPickedId(Number(b.dataset.burn));
      setAdding(false);
      showPlanned();
      drawNodePanel();
      return;
    }
    if (a === "add") {
      setAdding(!adding);
      drawNodePanel();
      return;
    }
    if (a === "launch") return findLaunch();
    if (b.classList.contains("nd-item")) return preset(a);
    if (a === "ap" || a === "pe") return addAtApsis(a);
    const node = picked();
    if (!node) return;
    if (a === "del") {
      if (!refused()) removeNode(node);
      return;
    }
    if (a === "again") return planAgain(node);
    if (a === "warp") return warpToBurn();
    if (a === "remind") {
      if (!snap) return;
      const at = queueView().list[queue.indexOf(node)].t;
      if (at <= snap.t) return showMsg("The burn has started");
      addAlarm({
        text: `${burnName(node)} starts`,
        at,
        lead: 60,
        by: "reminders",
      });
      return showMsg("Alarm set: a minute before the burn");
    }
    if (a === "auto") return toggleAutoBurn();
    if (a === "step") {
      dvStep = Number(b.dataset.v);
      nodeEl
        .querySelectorAll("[data-act=step]")
        .forEach((x) => x.classList.toggle("on", x === b));
      return;
    }
    if (a === "dv") {
      editNode((n) => {
        n[b.dataset.axis as Axis] += Number(b.dataset.sign) * dvStep;
      });
    }
    if (a === "orb") shiftNode(Number(b.dataset.sign));
  });
  nodeEl.addEventListener("change", (e) => {
    const inp = e.target as HTMLInputElement;
    if (!picked() || !snap) return;
    if (inp.dataset.axis) {
      const v = Number(inp.value);
      if (isFinite(v)) {
        editNode((n) => {
          n[inp.dataset.axis as Axis] = v;
        });
      }
    } else if (inp.dataset.act === "time") {
      const v = parseTime(inp.value);
      if (v !== null) {
        editNode((n) => {
          n.t = snap!.t + v;
        });
      }
    }
    inp.blur();
  });
  nodeEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") (e.target as HTMLElement).blur();
    e.stopPropagation();
  });
}

/** And what runs further on. */
export function startNodePanel2() {
  HANDLES = [
    ...AXES.flatMap((x) => [
      { id: `h-${x.pos}`, axis: x.k, sign: 1, icon: x.pos, col: x.col },
      { id: `h-${x.neg}`, axis: x.k, sign: -1, icon: x.neg, col: x.col },
    ]),
  ];
}
