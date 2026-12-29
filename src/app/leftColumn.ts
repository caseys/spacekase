/**
 * What is in the column at the left (ui/column.ts) in flight, on the map and for somebody outside: the palettes there have
 * always been, each in its pane. Which panes a screen has, and which of them are open to begin with. A phone has it for the
 * map only: in flight everything goes back where it was, for the dock (ui/dock.ts), and just the screens' tabs stay.
 */
import { read as readValues } from "../gate/page";
import { BODIES } from "../sim/bodies";
import {
  Column,
  columned,
  columnShut,
  COLUMN_ICONS as I,
  FootButton,
  type ColumnTab,
  type PaneSpec,
} from "../ui/column";
import type { EnvData } from "../ui/environment";
import { lowAir } from "../ui/eva";
import { fmtDist, fmtTime } from "../ui/hud";
import { isMobile } from "../ui/mobile";
import { ModTab } from "../ui/modTabs";
import type { NavData } from "../ui/navCluster";
import {
  actions,
  appMode,
  autoExec,
  browsing,
  chosen,
  editor,
  environment,
  evaId,
  infraOn,
  live,
  mapFocus,
  mapHome,
  mapMode,
  menu,
  mobileUI,
  navCluster,
  nodeEl,
  queue,
  snap,
  staging,
  target,
  targetShip,
} from "./ctx";
import { evaUI } from "./evaControls";
import { closeInfra, closeMap, infraSite, openMap } from "./builderMap";
import { siteById } from "../terrain/sites";
import { startNow } from "./launchSpot";
import { CAM_NAMES } from "./flightCommands";
import { toggleMap } from "./keyboard";
import { queueView, toggleAutoBurn, warpToBurn } from "./nodePanel";
import { shipName } from "./othersView";
import { flyOn } from "./switching";
import { camMode, inside, mapInfo } from "./viewState";

const PANES = [
  { id: "mission", title: "Mission", icon: I.mission, group: 0 },
  { id: "suit", title: "Suit", icon: I.suit, group: 0 },
  { id: "target", title: "Target", icon: I.target, group: 0 },
  { id: "maneuver", title: "Maneuver", icon: I.maneuver, group: 0 },
  { id: "autopilot", title: "Autopilot", icon: I.autopilot, group: 0 },
  { id: "picked", title: "Picked", icon: I.picked, group: 1 },
  { id: "staging", title: "Staging", icon: I.staging, group: 1 },
  { id: "ship", title: "Ship", icon: I.ship, group: 1 },
  { id: "supplies", title: "Supplies", icon: I.supplies, group: 1 },
  { id: "crew", title: "Crew", icon: I.crew, group: 1 },
  { id: "environment", title: "Environment", icon: I.environment, group: 2 },
  { id: "view", title: "View", icon: I.view, group: 2 },
  { id: "mods", title: "Mods", icon: I.mods, group: 2 },
  { id: "flight", title: "Flight", icon: I.flight, group: 3, docked: true },
] satisfies PaneSpec[];
const ALL = PANES.map((p) => p.id);
const but = (...out: string[]) => ALL.filter((id) => !out.includes(id));
type Screen = "fly" | "map" | "world" | "look";
/** What each has, and what of that is open until the player says otherwise. */
const SCREENS: Record<Screen, [panes: string[], open: string[]]> = {
  fly: [but("suit"), ["mission", "flight", "picked", "staging"]],
  map: [but("suit", "picked"), ["target", "maneuver"]],
  world: [
    but("flight", "maneuver", "autopilot", "staging"),
    ["mission", "suit", "picked", "ship"],
  ],
  /** The builder's map: somewhere to look from. */
  look: [["target", "mods"], ["target"]],
};

/** The map on a phone is to be seen: the rest is in the flight view. */
const ON_PHONE = new Set(["target", "maneuver", "autopilot", "view", "mods"]);

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = "",
  text = "",
) => {
  const e = document.createElement(tag);
  e.className = cls;
  e.textContent = text;
  return e;
};
const put = (e: Element, s: string) => {
  if (e.textContent !== s) e.textContent = s;
};
const show = (e: HTMLElement, on: boolean) => {
  if (e.hidden === on) e.hidden = !on;
};

let column: Column;
let main: { goHangar: () => void };
const name = el("b", "lc-name");
const clock = el("div", "lc-line");
const state = el("div", "lc-line");
const body = el("small");
const modTab = new ModTab();
const modTabs = el("div", "lc-seg");
let modPick = "";
const mass = el("div", "lc-kv");
const tons = el("b", "num");
const lights = new Map<string, HTMLElement>();
const left = new FootButton("second");
const right = new FootButton("first");
const burn = el("button", "lc-btn lc-burn");

// ---- The tabs: the same in the builder ----------------------------------------------------------
/** The screens there are. In the builder the third is the flight that waits, if one does. */
export function screenTabs(): ColumnTab[] {
  const building = appMode === "editor" || browsing;
  // (looked at from the builder's map or its launch site, the world has put it by)
  const v =
    live.active ?? [...live.idle.values()].find((i) => i.held)?.v ?? null;
  const third = building
    ? v?.flown && {
        id: "fly",
        label: v.name,
        icon: I.pause,
        tip: `Back to ${v.name}, which waits`,
      }
    : evaId
      ? { id: "fly", label: "World", icon: I.world, tip: "Outside" }
      : { id: "fly", label: "Fly", icon: I.ship, tip: "The ship" };
  return [
    ...(v?.guest && !building
      ? [] // (it is somebody else's: it can't be left waiting)
      : [
          {
            id: "build",
            label: "Build",
            icon: I.build,
            tip: building
              ? "The builder"
              : v?.flown === false
                ? "The builder: the ship is rolled back in"
                : "The builder: the flight waits",
          },
        ]),
    { id: "map", label: "Map", icon: I.map, tip: "Map (M)" },
    ...(third ? [third] : []),
  ];
}
export function pickScreen(id: string) {
  if (menu.open) return;
  const building = appMode === "editor" || browsing;
  if (id === "build") {
    if (infraOn) closeInfra();
    else if (browsing) closeMap(false);
    else if (!building) main.goHangar();
  } else if (id === "map") {
    if (infraOn) closeInfra();
    if (appMode === "editor") void openMap();
    else if (!mapMode) toggleMap();
  } else if (building) {
    if (infraOn) closeInfra();
    else if (browsing) closeMap(false);
    void flyOn();
  } else if (mapMode) toggleMap();
}

/** The way to more of them, under the mods there are. */
export function getMods(openMenu: () => void) {
  const b = el("button", "lc-btn", "Get mods");
  b.onclick = () => {
    if (!menu.open) openMenu();
    menu.showMods();
  };
  return b;
}

// ---- The palettes in and out --------------------------------------------------------------------
/** What of them is in the column. */
let within: "all" | "map" | "none" = "none";
/** The palettes go into the column, or (a phone, off the map) back where they were. */
export function fitColumn() {
  const phone = isMobile();
  const map = mapMode || (browsing && !infraOn);
  const want = !phone ? "all" : map ? "map" : "none";
  // (the builder's own is always there)
  const on = want !== "none" || appMode === "editor" || browsing;
  if (columned() !== on) {
    document.body.classList.toggle("columned", on);
    if (phone) mobileUI.dock.aside();
  }
  if (within === want) return;
  column.giveBack();
  within = want;
  environment.apart = evaUI.inPane = navCluster.allOut = want === "all";
  if (want === "all") takeAll();
  else if (want === "map") {
    column.takeTo(clock, [environment.pieces.warp]);
    column.take("target", [find, mapInfo.root, targets]);
    column.take("maneuver", [nodeEl]);
    column.take("view", mobileUI.viewButtons);
  }
}
function takeAll() {
  const env = environment.pieces;
  const stage = staging.pieces;
  const eva = evaUI.pieces;
  column.takeTo(state, [env.state]);
  state.append(body);
  column.takeTo(clock, [env.met, env.warp]);
  column.take("mission", [env.mission]);
  // (what comes and goes is above: the ball and the switches stay where they are)
  column.take("flight", [burn, env.events, navCluster.root, env.figures]);
  column.takeTo(navCluster.readouts, [env.orbit]);
  column.takeTo(navCluster.controls, [stage.step]);
  column.take("target", [mapInfo.root]);
  column.take("maneuver", [nodeEl]);
  column.take("picked", chosen.tab.pieces);
  column.take("staging", [staging.root]);
  column.take("ship", [actions.root, navCluster.shipMenu, stage.more]);
  column.take("supplies", [stage.supplies]);
  column.take("crew", [eva.faces]);
  column.take("suit", [eva.palette]);
  column.take("environment", [env.region, environment.root]);
  column.take("view", mobileUI.viewButtons);
}

/** With everything it takes in made already: main.ts calls it once, before the first frame. */
export function startLeftColumn(hooks: typeof main) {
  main = hooks;
  column = new Column(PANES, {
    menu: () => mobileUI.menu(),
    tab: pickScreen,
  });
  column.root.id = "leftColumn";
  const first = el("div", "lc-line");
  first.append(name, state);
  column.head.append(first, clock);
  column.body("autopilot").append(modTabs, modTab.root);
  mass.append(el("span", "", "Mass"), tons);
  column.body("ship").prepend(mass);
  column.foot.append(left.root, right.root);
  const { orbitBtn } = navCluster;
  const { figures } = environment.pieces;
  const more = (on: boolean) => {
    figures.hidden = !on;
    orbitBtn.classList.toggle("lit", on);
    orbitBtn.setAttribute("aria-expanded", String(on));
  };
  more(false);
  orbitBtn.onclick = () => {
    more(!!figures.hidden);
    orbitBtn.blur(); // (the next Space is for staging)
  };
  burn.title = "Warp to just before the burn starts";
  burn.onclick = () => warpToBurn();
  document.body.append(column.root);
  column.body("mods").append(getMods(() => mobileUI.menu()));
  const fit = () => {
    fitColumn();
    column.form();
  };
  mobileUI.onPhone = fit;
  fit();
}
/** The builder's own, once there is a builder. funds: goes with the ship's name. */
export function startBuilderColumn(funds: HTMLElement) {
  editor.column.fill();
  editor.column.addToHead(funds);
  const fit = mobileUI.onPhone;
  mobileUI.onPhone = (phone) => {
    fit(phone);
    editor.column.form();
  };
  editor.column.begin({
    tabs: screenTabs,
    tab: pickScreen,
    start: startNow,
    mods: () => getMods(() => editor.onSettings()),
    buildings: () => siteById(infraSite()).built?.length ?? 0,
  });
}

// ---- Each frame ---------------------------------------------------------------------------------
let at = 0;
let picked = 0;
/** After everything in the panes has been drawn. The figures: ten times a second will do. */
export function drawColumn(now: number, nav: NavData, env: EnvData) {
  const was = within;
  fitColumn();
  if (within !== was) at = 0;
  if (!snap) return;
  if (within === "none") {
    if (now - at < 100) return;
    at = now;
    column.tabs(screenTabs(), "fly"); // (they are all there is of it)
    return;
  }
  // A part chosen on the ship: there it is.
  const n = chosen.tab.chosen.length;
  column.has("picked", n > 0);
  if (n > picked) column.reveal("picked");
  picked = n;
  // Folded away, none of it is seen; back again, it is drawn at once.
  if (columnShut()) return void (at = 0);
  if (now - at < 100) return;
  at = now;
  const screen: Screen = browsing
    ? "look"
    : mapMode
      ? "map"
      : evaId
        ? "world"
        : "fly";
  column.tabs(screenTabs(), mapMode ? "map" : "fly");
  const [panes, open] = SCREENS[screen];
  const phone = within === "map";
  if (phone) showBurn();
  column.use(
    screen,
    phone ? panes.filter((p) => ON_PHONE.has(p)) : panes,
    open,
    "",
  );
  drawHead(env);
  if (phone) drawMap();
  else drawPanes(nav, env);
  drawFoot(screen);
}

function drawHead(env: EnvData) {
  const out = evaId ? evaUI.now : null;
  const world = snap ? BODIES[browsing ? mapFocus : snap.body].name : "";
  put(name, browsing ? world : (out?.who.name ?? env.name));
  put(body, out ? out.state : env.body);
  state.classList.toggle("out", !!out);
  show(state, !browsing);
  show(clock, !browsing);
}

/** A countdown as short as a tab: 34:57, 2h 05m, 3d 4h. */
const tabTime = (s: number) => {
  const two = (n: number) => String(Math.floor(n)).padStart(2, "0");
  return s < 3600
    ? `${two(s / 60)}:${two(s % 60)}`
    : s < 86400
      ? `${Math.floor(s / 3600)}h ${two((s % 3600) / 60)}m`
      : `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
};
/** On a phone the sheet has only the burn's figures while a handle of it is held (body.burn-drag, nodePanel.ts). */
let heldBurn: { low: boolean } | null = null;
function showBurn() {
  const held = document.body.classList.contains("burn-drag");
  if (held === !!heldBurn) return;
  if (held) {
    heldBurn = { low: !column.isOpen("maneuver") };
    column.reveal("maneuver");
  } else {
    if (heldBurn!.low) column.lower(true);
    heldBurn = null;
  }
}
/** On a phone what the menu of targets has (mapInfo.ts) is a list, to be searched. */
const targets = el("div", "lc-list");
const find = el("input", "lc-find");
find.type = "search";
find.placeholder = "Search planets and ships";
find.setAttribute("aria-label", find.placeholder);
let listed = "";
function listTargets() {
  const menu = mapInfo.root.querySelector("select");
  if (!menu) return;
  const word = find.value.trim().toLowerCase();
  const all = [...menu.options].filter((o) =>
    o.text.toLowerCase().includes(word),
  );
  const key = JSON.stringify([menu.value, all.map((o) => [o.value, o.text])]);
  if (key === listed) return;
  listed = key;
  targets.replaceChildren(
    ...all.map((o) => {
      const b = el("button", o.selected ? "on" : "", o.text);
      b.onclick = () => {
        menu.value = o.value;
        menu.dispatchEvent(new Event("change", { bubbles: true }));
      };
      return b;
    }),
  );
}
/** What a phone has of it too. */
function drawMap() {
  column.has("target", mapInfo.root.style.display !== "none");
  const aim =
    (targetShip === null ? null : shipName(targetShip)) ??
    (target === null ? null : BODIES[target].name);
  if (within === "map" && column.isOpen("target")) listTargets();
  column.name("target", browsing ? "Look at" : "Target");
  column.figure("target", {
    text: browsing ? BODIES[mapFocus].name : (aim ?? "none"),
  });
  drawPlans();
  drawAutopilot();
}
/** Coming down to land: it stays so through a hover. */
let sinking = false;
/** Which figure beside the ball one flies by now: it is drawn larger where it stands (column.css). "": none more than another. */
function leads(nav: NavData, env: EnvData) {
  sinking =
    env.flying &&
    nav.radar !== null &&
    nav.verticalSpeed < (sinking ? 2 : -0.5);
  if (!env.flying) return "ground";
  if (sinking) return "land";
  if (env.orbiting || env.ap === null) return "";
  // Up to where an orbit can stay, the high point; from there on, the low one.
  const floor = BODIES[snap!.body].railsFloor;
  if (snap!.plane && env.inAir && env.ap < floor / 2) return "wings";
  return env.ap < floor ? "ap" : "pe";
}
function drawPanes(nav: NavData, env: EnvData) {
  const lead = leads(nav, env);
  const { dataset } = navCluster.root;
  if (dataset.lead !== lead) dataset.lead = lead;
  column.has("mission", !!env.mission);
  const speed =
    nav.speedMode === "target"
      ? (nav.aimed?.speed ?? 0)
      : nav.speedMode === "orbit"
        ? nav.orbitSpeed
        : nav.surfaceSpeed;
  column.figure("flight", {
    text: `${speed.toLocaleString("en", { maximumFractionDigits: speed < 100 ? 1 : 0 })} m/s · ${fmtDist(nav.altitude)}`,
  });
  drawMap();
  column.figure("picked", { text: String(chosen.tab.chosen.length || "") });
  column.figure("staging", { text: staging.figure });
  const broken = snap!.broken.length;
  const alarm = (...ids: string[]) =>
    env.alarms.cells.find((c) => ids.includes(c.id) && c.text);
  const hurt = alarm("damage", "fuel");
  const t = `${(snap!.mass / 1000).toLocaleString("en", { maximumFractionDigits: snap!.mass < 1e5 ? 2 : 1 })} t`;
  put(tons, t);
  const nobody = !!evaId && !snap!.crew.aboard.length;
  column.figure(
    "ship",
    hurt
      ? { text: hurt.text!, alarm: "danger" }
      : broken
        ? { text: `${broken} broken`, alarm: "warn" }
        : nobody
          ? { text: "nobody aboard", alarm: "warn" }
          : { text: t },
  );
  const low = alarm("power", "air");
  const { supply } = staging;
  column.has("supplies", !!supply.text);
  column.figure(
    "supplies",
    low
      ? { text: low.text!, alarm: "danger" }
      : { text: supply.text, alarm: supply.low ? "warn" : undefined },
  );
  const { aboard, out } = snap!.crew;
  column.has("crew", aboard.length + out.length > 0);
  column.figure("crew", {
    text: out.length
      ? `${aboard.length} aboard, ${out.length} out`
      : `${aboard.length} aboard`,
  });
  const suit = evaUI.now;
  column.has("suit", !!suit);
  if (suit)
    column.figure("suit", {
      text: suit.o2 === null ? "open air" : `oxygen ${suit.o2Left}`,
      alarm: lowAir(suit) ? "danger" : undefined,
    });
  drawSurroundings(env);
  column.figure("view", {
    text: mapMode
      ? mapHome
        ? "the ship"
        : BODIES[mapFocus].name
      : inside()
        ? "Cockpit"
        : CAM_NAMES[camMode],
  });
  // The lights that are lit, each where its fault belongs; a press silences it.
  for (const b of environment.pieces.alarms.children) {
    if (b instanceof HTMLElement && b.dataset.alarm)
      lights.set(b.dataset.alarm, b);
  }
  for (const [id, b] of lights) {
    const pane =
      { power: "supplies", air: "supplies", damage: "ship", fuel: "ship" }[
        id
      ] ?? "environment";
    const to = column.body(pane);
    if (b.parentElement !== to) to.prepend(b);
  }
}

function drawPlans() {
  const plan = queue.length ? queueView() : null;
  const first = plan?.list[0];
  column.has("maneuver", nodeEl.style.display !== "none");
  const off = first?.state === "missed" || first?.state === "unreachable";
  column.figure(
    "maneuver",
    !first
      ? { text: within === "map" ? "" : "none" }
      : within === "map" && !off
        ? // (all that its tab has room for)
          {
            text: `Burn ${tabTime(Math.max(0, first.t - snap!.t))}`,
            tells: true,
          }
        : off
          ? { text: first.state, alarm: "warn" }
          : {
              text:
                first.state === "burning"
                  ? `${Math.round(first.dv)} m/s to go`
                  : `${Math.round(first.dv)} m/s in ${fmtTime(Math.max(0, first.t - snap!.t))}`,
              alarm: plan.enough ? undefined : "warn",
            },
  );
}

/** What mods add beside Maneuver, one of them at a time. */
function drawAutopilot() {
  const tabs =
    snap && !browsing && !evaId
      ? readValues("map_tabs").flatMap((v) => v.tabs)
      : [];
  column.has("autopilot", tabs.length > 0);
  if (!tabs.length) return;
  const on = tabs.find((t) => t.title === modPick) ?? tabs[0];
  column.name("autopilot", tabs.length > 1 ? "Autopilot" : on.title);
  const key = tabs.map((t) => t.title).join("|") + `>${on.title}`;
  if (modTabs.dataset.key !== key) {
    modTabs.dataset.key = key;
    modTabs.hidden = tabs.length < 2;
    modTabs.replaceChildren(
      ...tabs.map((t) => {
        const b = el("button", t === on ? "on" : "", t.title);
        b.onclick = () => (modPick = t.title);
        return b;
      }),
    );
  }
  if (column.isOpen("autopilot")) modTab.update(on);
}

function drawSurroundings(env: EnvData) {
  const lit = env.alarms.cells.find(
    (c) => ["heat", "radiation"].includes(c.id) && c.text,
  );
  const dose = Math.max(
    env.rad?.crew ?? 0,
    env.rad?.counter ? env.rad.open : 0,
  );
  column.figure(
    "environment",
    lit
      ? { text: lit.text!, alarm: "danger" }
      : env.alert
        ? { text: env.alert.text, alarm: env.alert.level }
        : dose > 5
          ? { text: `radiation ${dose.toFixed(1)}% a day`, alarm: "warn" }
          : {
              text: env.inAir
                ? "in the air"
                : env.atmosphere
                  ? "above the air"
                  : "no air",
            },
  );
}

function drawFoot(screen: Screen) {
  const next = queue.length ? queueView().list[0] : null;
  const wait = next && next.t - snap!.t;
  const warp =
    next?.state === "ready" && wait! > 15
      ? {
          over: `Burn in ${fmtTime(wait!)}`,
          word: "» Warp to it",
          act: warpToBurn,
        }
      : null;
  const { seat, edge } = evaUI.offers;
  show(burn, screen === "fly" && !!warp);
  if (warp) put(burn, `» Burn in ${fmtTime(wait!)}`);
  if (screen === "map") {
    // (on a phone they go with the burn: else there is more of the map)
    const on = within === "all" || column.isOpen("maneuver");
    left.show(
      on && next
        ? { word: "Auto burn", act: toggleAutoBurn, on: autoExec }
        : null,
    );
    right.show(on ? warp : null);
  } else if (screen === "world") {
    left.show(edge && { word: edge.label, act: edge.act });
    right.show(seat && { word: seat.label, act: seat.act });
  } else {
    // (in flight the buttons are among the ship's controls; the builder's map has a bar of its own)
    left.show(null);
    right.show(null);
  }
  show(
    column.foot,
    [left.root, right.root].some((e) => !e.hidden),
  );
}
