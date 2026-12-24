/** Maneuver nodes in the map: the panel, placing one on the orbit, dragging it and its handles. */
import {
  markersEl,
  setNodeSummary,
  setBurnLevel,
  snap,
  camera,
  setThrottleTarget,
  control,
  mapMode,
  hopping,
  type ManeuverNode,
  queue,
  setAutoBurn,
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
  patches,
} from "./ctx";
import * as THREE from "three/webgpu";
import { send, showMsg, refused } from "./simLink";
import {
  picked,
  missed,
  burnTime,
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
  phasesNow,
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
  drawPresets,
  trajectorySummary,
} from "./transferTab";
import { BODIES, bodyPos } from "../sim/bodies";
import { read as readValues } from "../gate/page";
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
import { warpUntil, addAlarm } from "../plugins/alarms";
import { paletteTabs } from "../ui/modTabs";
import { burnWords, drawBurnBar } from "../ui/burnBar";
import { isMobile } from "../ui/mobile";
import { fmtTime, fmtDist } from "../ui/hud";
import { type Patch, stateAt } from "../sim/predict";
import { drawSub } from "./autoBurn";
import { shipName } from "./othersView";
import { html } from "./ownShips";

// ---- Node panel (map view, bottom right) ------------------------------------

// Icons, numbers and as little text as possible: each Δv axis is a row of
// [opposite-direction icon] [number] [direction icon]; clicking an icon nudges by the step,
// the number takes typed values. Time to the node is typed too (s, m:ss, h:mm:ss, 5m, 2h).
let dvStep = 10;
type Axis = "pg" | "nm" | "rd";
export let AXES!: {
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
  if (!node || !snap || refused()) return;
  setPickedId(node.id);
  f(node);
  const i = queue.indexOf(node);
  node.t = Math.max(i ? queue[i - 1].t + GAP : snap.t + 1, node.t);
  node.hand = true;
  node.begun = false;
  node.fresh = true;
  node.ver++;
  if (i === 0) setAutoBurn(null);
  setSettleAt(performance.now() + 300);
  unsettle(i);
  recompute();
}

/** One orbit earlier or later. A preset's burn finds its best moment there. */
function shiftNode(sign: number) {
  const n = picked();
  if (!n || !snap || refused()) return;
  const T = n.pre
    ? elements(n.pre.r, n.pre.v, BODIES[n.pre.body].mu).period
    : 0;
  if (!isFinite(T) || !T) return;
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
  // The burn is centred on the node: arrive a few seconds before it starts (half the burn early).
  const tw = next.t - burnTime(len(next.D)) / 2 - 12;
  if (tw > snap.t) send({ type: "warpTo", t: warpUntil(tw) });
}
export function toggleAutoBurn() {
  if (refused()) return;
  setAutoExec(!autoExec);
  setAutoBurn(null);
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
  const stages = s ? phasesNow(s) : [];
  const left = stages.reduce((a, p) => a + p.dv, 0);
  const dvs = queue.map((n, i) => (i === 0 && rem ? len(rem) : dvOf(n)));
  const burns = burnTimes(stages, dvs);
  const total = dvs.reduce((a, x) => a + x, 0);
  return {
    total,
    left,
    enough: total <= left,
    list: queue.map((n, i) => {
      const r = n.recipe;
      const burn = i === 0 ? burnTime(dvs[0]) : burns[i];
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
export function drawNodePanel() {
  setNodeSummary(null);
  setBurnLevel(0);
  lookAhead();
  // Map view always; flight view too while a burn is planned, or for the one that comes next.
  const to = mapMode ? transferTo() : null;
  const landed = !!snap?.ground;
  if (snap && hopping) return drawSub();
  const node = picked();
  const tabs = mapMode ? readValues("map_tabs").flatMap((v) => v.tabs) : [];
  if (
    !snap ||
    (landed && !to && !tabs.length) ||
    (!mapMode && !node && (!next || next === "return"))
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
  const { mods, head } = paletteTabs(tabs, nodeTab, landed, !!to);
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
  if (!node || (adding && mapMode)) {
    setNodeSummary(summary);
    const key = `none${head}${queue.length}${next}${mapMode}`;
    const now = next
      ? `<div class="lbl nd-now">NEXT</div>${presetBtn(next, true)}`
      : "";
    if (nodeBuilt !== key) {
      nodeBuilt = key;
      nodeEl.innerHTML =
        `<div class="pal-hd">${head}<span class="pal-sub">${to || tabs.length || !mapMode || (node && isMobile()) ? "" : `${isMobile() ? "tap" : "click"} orbit to add`}</span>${node ? '<button class="nd-x" data-act="add" title="Back to the burns planned">✕</button>' : ""}</div>` +
        now +
        (mapMode
          ? `<div class="nd-at"><span class="lbl">${node ? `AFTER BURN ${queue.length}` : "NEW BURN"}</span><button data-act="ap">at Ap</button><button data-act="pe">at Pe</button></div>` +
            presetList(next)
          : "");
    }
    drawPresets();
    return;
  }
  const many = queue.length > 1;
  const key = `node${head}${isMobile()}${many ? queue.map((n) => n.id).join() : ""}`;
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
      `<div class="nd-total"><span></span><span class="num"></span></div><div class="nd-bad"><span></span><button data-act="again">Plan again</button></div>` +
      `<div class="nd-stats">${tile("Δv", "nd-dv")}${tile("BURN", "nd-bt")}${tile("START IN", "nd-in")}</div>` +
      `<div class="nd-go"><span></span><span class="num"></span><div><i></i></div></div>` +
      `<div class="row nd-foot"><button data-act="warp" title="Warp to just before the burn starts">» Warp</button><button data-act="remind" title="Remind me: told a minute before the burn starts, and time warp slows down">⏰</button><button data-act="auto" class="${autoExec ? "on" : ""}" title="Fly the burn automatically: point at it, burn at full throttle centred on the node, ease off and cut at zero${many ? ". It stays on for the burns after" : ""}">Auto burn</button></div>` +
      `<details class="nd-edit"${editOpen || !isMobile() ? " open" : ""}><summary class="lbl">EDIT</summary>` +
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
      if (isMobile()) editOpen = ed.open;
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
  const toNode = node.t - snap.t;
  put(
    nodeEl.querySelector("input[data-act=time]"),
    `T−${fmtTime(Math.max(0, toNode))}`,
  );
  const view = queueView();
  const k = queue.indexOf(node);
  const me = view.list[k];
  const dvLeft = me.dv;
  const bt = me.burn;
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
  tot.hidden = !many && view.enough;
  tot.classList.toggle("short", !view.enough);
  text(
    tot.children[0],
    view.enough
      ? "Total"
      : `Short by ${Math.ceil(view.total - view.left).toLocaleString("en-US")}`,
  );
  text(
    tot.children[1],
    `${Math.round(view.total).toLocaleString("en-US")} / ${Math.round(view.left).toLocaleString("en-US")} m/s`,
  );
  tot.title = "What the burns need, and what the ship has left";
  const bad = nodeEl.querySelector<HTMLElement>(".nd-bad")!;
  const gone = missed(node);
  bad.hidden = !gone && !node.err;
  text(
    bad.children[0],
    gone ? `Missed ${fmtTime(snap.t - node.t)} ago` : (node.err ?? ""),
  );
  (bad.children[1] as HTMLElement).hidden =
    !gone && !(node.recipe && k === stuck);
  nodeEl.querySelector("[data-act=auto]")!.classList.toggle("on", autoExec);
  const pp = planned[0];
  const home = node.kind === "return" ? planned[1] : undefined;
  const after = home
    ? `${BODIES[home.body].name} Pe ${fmtDist(home.el.periapsis - BODIES[home.body].radius)}`
    : pp
      ? `Ap ${fmtDist(pp.el.apoapsis - BODIES[pp.body].radius)} · Pe ${fmtDist(pp.el.periapsis - BODIES[pp.body].radius)}`
      : "";
  for (const [c, v] of [
    [
      "nd-dv",
      `${dvLeft.toFixed(dvLeft < 100 ? 1 : 0)}<span class="unit">m/s</span>`,
    ],
    ["nd-bt", `${bt.toFixed(0)}<span class="unit">s</span>`],
    ["nd-in", fmtTime(Math.max(0, toNode - bt / 2))],
  ]) {
    const e = nodeEl.querySelector(`.${c}`)!;
    if (e.innerHTML !== v) e.innerHTML = v;
  }
  // (only for the next burn, and not on the ground)
  const rem = node === nextBurn() && !snap.ground ? firstLeft : null;
  setBurnLevel(
    drawBurnBar(
      nodeEl.querySelector(".nd-go")!,
      rem,
      node,
      snap,
      toNode - bt / 2,
    ),
  );
  const info = [after, trajectorySummary(planned.length ? pathToNext(k) : [])]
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
export function toScreen(p: Vec3): [number, number] | null {
  const v = new THREE.Vector3(p[0], p[1], p[2]).project(camera);
  if (v.z <= 0) return null; // (reversed depth: 1 near, 0 far, negative behind)
  return [((v.x + 1) / 2) * innerWidth, ((1 - v.y) / 2) * innerHeight];
}

/** Time on a path (from tMin on) nearest to screen point (x, y), within maxPx; null if none. */
export function pathTimeAt(
  x: number,
  y: number,
  maxPx: number,
  ps: Patch[] = patches,
  tMin = snap?.t ?? 0,
): { t: number; d: number } | null {
  if (!snap) return null;
  let best: { t: number; d: number } | null = null;
  let bestD = maxPx;
  for (const p of ps) {
    const B = BODIES[p.body];
    const at = bodyPos(B, snap.t);
    const t0 = Math.max(p.t0, tMin);
    const span = p.end === "none" && p.el.e < 1 ? p.el.period : p.t1 - t0;
    if (!(span > 0)) continue;
    const N = 400;
    for (let i = 1; i <= N; i++) {
      const tt = t0 + (span * i) / N;
      const st = propagate(p.r0, p.v0, tt - p.t0, B.mu);
      const sp = toScreen(relW(add(at, st.r)));
      if (!sp) continue;
      const d = Math.hypot(sp[0] - x, sp[1] - y);
      if (d < bestD) {
        bestD = d;
        best = { t: tt, d };
      }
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

/** The burn's direction on screen: a line out of the node, its length growing with Δv, Δv at its tip. */
let burnLineEl: HTMLDivElement | null = null;
let burnTipEl: HTMLDivElement | null = null;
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
      el.classList.remove("drag");
    };
    el.classList.add("drag");
    el.addEventListener("pointermove", mv);
    el.addEventListener("pointerup", up);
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
} | null = null;
const HANDLE_OUT = 150;
const HANDLE_IN = 45;

/** Δv rate (m/s per second) for a handle offset: quadratic, so small pulls are fine and long ones fast. */
export function handleRate(off: number) {
  const dead = 4;
  if (Math.abs(off) < dead) return 0;
  const d = Math.abs(off) - dead;
  return off > 0 ? 0.004 * d * d + 0.3 : -(0.0025 * d * d + 0.15); // 150 px ≈ 85 m/s², fully in ≈ 4 m/s²
}

/** The other burns in the map: their numbers, to pick one by. The picked one's number sits by its handles. */
const burnMarks: HTMLDivElement[] = [];
function drawBurnMarks(sel: ManeuverNode | null) {
  const many = mapMode && !!snap && (queue.length > 1 || letGo);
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
        ? toScreen(relW(add(bodyPos(BODIES[n.pre.body], snap!.t), n.pre.r)))
        : null;
    el.style.display = p ? "" : "none";
    if (!p) continue;
    el.classList.toggle("on", n === sel && !letGo);
    el.style.left = `${p[0]}px`;
    el.style.top = `${p[1]}px`;
  }
}

/** Place the node marker and its handles on screen (map view only). */
export function drawNodeHandles() {
  if (handleDrag) {
    const now = performance.now();
    const dt = Math.min(0.1, (now - handleDrag.last) / 1000);
    handleDrag.last = now;
    const r = handleRate(handleDrag.off);
    const hd = handleDrag;
    if (r) {
      editNode((n) => {
        n[hd.h.axis!] += hd.h.sign * r * dt;
      });
    }
  }
  const node = picked();
  const idx = node ? queue.indexOf(node) : 0;
  const ns =
    node && !letGo && mapMode && snap && !node.begun
      ? stateAt(pathOf(idx)[0], node.t)
      : null;
  drawBurnMarks(node);
  const sc = ns
    ? toScreen(relW(add(bodyPos(BODIES[ns.patch.body], snap!.t), ns.r)))
    : null;
  if (!burnLineEl) {
    burnLineEl = document.createElement("div");
    burnLineEl.className = "burnline";
    burnTipEl = document.createElement("div");
    burnTipEl.className = "mk burntip";
    markersEl.append(burnLineEl, burnTipEl);
  }
  if (!nodeMarkerEl) {
    nodeMarkerEl = document.createElement("div");
    nodeMarkerEl.className = "mk nodeh";
    nodeMarkerEl.innerHTML = NODE_ICON;
    nodeMarkerEl.title = "Drag along the orbit to move the burn";
    markersEl.appendChild(nodeMarkerEl);
    bindDrag(nodeMarkerEl, (_dx, _dy, x, y) => {
      const at = pathTimeAt(x, y, 80, ...pathOf(queue.indexOf(picked()!)));
      if (at) {
        editNode((n) => {
          n.t = at.t;
        });
      }
    });
    for (const h of HANDLES) {
      const el = document.createElement("div");
      el.className = "mk dvh";
      el.style.setProperty("--ax", h.col);
      el.innerHTML = DV_ICONS[h.icon!];
      // A thin spoke from the node's centre to the handle, in its colour: together they read as 3D axes.
      const spoke = document.createElement("div");
      spoke.className = "dvspoke";
      spoke.style.setProperty("--ax", h.col);
      markersEl.append(spoke, el);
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
        };
        el.classList.add("drag");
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
          if (handleDrag?.rec === rec) handleDrag = null;
        };
        el.addEventListener("pointermove", mv);
        el.addEventListener("pointerup", up);
        el.addEventListener("pointercancel", up);
      });
    }
  }
  const show = !!sc;
  nodeMarkerEl.style.display = show ? "" : "none";
  burnLineEl.style.display = burnTipEl!.style.display = "none";
  for (const { el, spoke } of handleEls.values())
    el.style.display = spoke.style.display = show ? "" : "none";
  if (!sc || !ns) return;
  nodeMarkerEl.style.left = `${sc[0]}px`;
  nodeMarkerEl.style.top = `${sc[1]}px`;
  const f = frameAt(ns.r, ns.v);
  const base = add(bodyPos(BODIES[ns.patch.body], snap!.t), ns.r);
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
  const tipD =
    dvm > 0.05 ? toScreen(relW(add(base, scale(Dv, L / dvm)))) : null;
  if (tipD) {
    let bx = tipD[0] - sc[0];
    let by = tipD[1] - sc[1];
    const bm = Math.hypot(bx, by);
    if (bm > 1e-3) {
      bx /= bm;
      by /= bm;
      // Foreshortened when the burn points along the line of sight; at least a stub.
      const px =
        (34 + 46 * Math.log10(1 + dvm / 10)) *
        Math.max(0.25, Math.min(1, bm / 30));
      const bl = burnLineEl;
      const bt = burnTipEl!;
      bl.style.display = bt.style.display = "";
      bl.style.left = `${sc[0]}px`;
      bl.style.top = `${sc[1]}px`;
      bl.style.width = `${px}px`;
      bl.style.transform = `rotate(${Math.atan2(by, bx)}rad)`;
      bt.style.left = `${sc[0] + bx * (px + 18)}px`;
      bt.style.top = `${sc[1] + by * (px + 18)}px`;
      const txt = `${dvm < 10 ? dvm.toFixed(1) : Math.round(dvm)} m/s`;
      if (bt.textContent !== txt) bt.textContent = txt;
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
    const R = Math.max(
      14,
      30 + 34 * k + (handleDrag?.rec === rec ? handleDrag.off : 0),
    );
    rec.el.style.left = `${sc[0] + dx * R}px`;
    rec.el.style.top = `${sc[1] + dy * R}px`;
    rec.el.style.opacity = `${0.35 + 0.65 * k}`;
    // Spoke: from the centre to just short of the icon.
    rec.spoke.style.left = `${sc[0]}px`;
    rec.spoke.style.top = `${sc[1]}px`;
    rec.spoke.style.width = `${Math.max(0, R - 11)}px`;
    rec.spoke.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
    rec.spoke.style.opacity = `${0.25 + 0.5 * k}`;
  }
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
    if (on !== markersEl && !on.closest(".nodeh, .dvh, .burnmk")) letGoOfBurn();
  });
  nodeEl.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b || !snap) return;
    const a = b.dataset.act!;
    if (hopping) {
      // Leave and Land are the only two there are
      if (a === "auto") toggleAutoBurn();
      else if (a === "warp" && hopping.on && hopping.f) {
        const t = hopping.f.land.t0 - 30;
        if (t > snap.t) send({ type: "warpTo", t: warpUntil(t) });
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
      const at = node.t - burnTime(len(node.D)) / 2;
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
