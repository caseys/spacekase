/**
 * The menu (Escape) and the title's settings, and the HUD's panels on the page. main.ts hands in what it takes (wireGameMenu).
 */
import { alarmBoard, hush } from "./masterAlarm";
import { dockNotes } from "./dockNow";
import { showHud } from "./shots/panels";
import {
  navCluster,
  rocket,
  environment,
  actions,
  staging,
  setTitleMenu,
  titleMenu,
  canvas,
  renderer,
  snap,
  cockpit,
  menu,
  appMode,
  changing,
  craft,
  earning,
  evaId,
  live,
  mapMode,
  mapHome,
  mapFocus,
  chase,
  warpIdx,
  picker,
  mobileUI,
  infraOn,
  keys,
  flownItems,
  deeds,
  radiation,
  setMobileUI,
  nodeEl,
  setWheel,
  wheel,
  patches,
  verdict,
  burnLevel,
} from "./ctx";
import { cancel } from "./applying";
import { ranElsewhere, send, showMsg } from "./simLink";
import { backToSafe, homeWay, inStory, safeReturn, toShack } from "./safe";
import {
  inside,
  cycleMap,
  nextView,
  cycleCamera,
  resetCamera,
  setWarp,
} from "./viewState";
import { recall, goBack } from "./switching";
import { canRecoverHere } from "./safe";
import { online } from "./online";
import { BODIES, whereName } from "../sim/bodies";
import { school } from "./school";
import { story } from "./story";
import { tellNews } from "./jobs";
import { read as readValues } from "../gate/page";
import { cross, len, dot, norm, type Vec3 } from "../sim/vec";
import { atBody } from "../sim/axis";
import { groundHeight } from "../terrain/height";
import { latLon } from "../world/sites";
import { cap } from "../ui/bindings";
import { steerTo, onWings } from "./controls";
import { dockAhead } from "./docking";
import { regionUnder } from "../world/regionNow";
import { usable } from "./partMenus";
import { audio } from "../audio/engine";
import { narrator } from "./narrator";
import { AIR_OUT } from "../vessel/engineAir";
import { type Snapshot } from "../sim/protocol";
import { WARP_LEVELS } from "../config";
import { evaSelect, evaStop } from "./evaControls";
import { marksOf, type Mark } from "../world/store";
import { gfxInfo } from "../ui/graphicsSettings";
import { fmtTime, type MenuEntry, type StoryLog } from "../ui/hud";
import { FIRSTS } from "../progress/steps";
import { retoldIn } from "../progress/ledger";
import { menuAsks, showCard } from "../ui/cards";
import { dialogOpen, listUp } from "../ui/worlds";
import { inventory } from "../ui/inventory";
import { invCtx } from "../world/lyingSync";
import { PartMenu } from "../ui/partMenu";
import { lookAtWreck } from "./wrecks";
import { MobileUI } from "../ui/mobile";
import { helpOffered, setFlightHelp } from "./flightHelp";
import { ShipWheel } from "../ui/shipWheel";
import { timeToPeAp } from "../sim/kepler";
import { worstLoad, type EnvData, type Mission } from "../ui/environment";
import { upNext } from "../progress/watch";
import { doseOf } from "../crew/roster";
import { clockRate } from "../sim/clock";
import { orbitAngles, tiltFrom } from "../sim/axis";
import { trajectoryEvents } from "./transferTab";
import { ableNow, phasesNow } from "./targeting";
import { buttonsNow } from "./pressing";
import { breakName } from "../vessel/breaking";
import { partDef } from "../vessel/catalog";
import { setModRows, storesNow } from "./cockpitReadouts";
import { pillBar } from "../ui/burnBar";
import { toggleMap } from "./keyboard";
import { needSite, worldTime } from "./worldNow";
import { toggleInside } from "./inOut";

/** What it takes of main.ts. */
export interface GameMenuHooks {
  startLabel: () => "Launch pad" | "Orbit start" | "Ground start";
  tellAccount: () => void;
}
let main: GameMenuHooks;

/** The camera button (button rail): the next view, body or, inside, straight ahead. */
function cycleView() {
  if (mapMode) {
    cycleMap(1);
    showMsg(mapHome ? "Your ship" : BODIES[mapFocus].name);
  } else if (!nextView(2)) {
    if (cockpit.on) cockpit.look.reset();
    else cycleCamera();
  }
}
function resetView() {
  if (!mapMode) {
    if (cockpit.on) cockpit.look.reset();
    else resetCamera();
  }
}

let warpBeforeMenu = 0;
const back = (to: "launch" | Mark) => {
  toggleMenu(false);
  void goBack(to);
};

/** Where this flight can go back to. */
export function returnsTo() {
  const now = worldTime();
  const safe = safeReturn(now);
  if (safe)
    return [
      {
        ...safe,
        go: () => {
          toggleMenu(false);
          void backToSafe();
        },
      },
    ];
  if (!live.world.revert) return [];
  return [
    ...marksOf(live.world.revert)
      .reverse()
      .map((m) => ({
        label: m.label,
        ago: fmtTime(Math.max(0, now - m.t)),
        go: () => back(m),
      })),
    { label: main.startLabel(), ago: "", go: () => back("launch") },
  ];
}

/** The story's log, from what has been earned: none where there is no story (the sandbox, the open game). */
function storyLog(): StoryLog | null {
  if (!story || !earning.on) return null;
  const t = worldTime();
  // (the newest first, and each once: what was forgotten is not there until it is found again)
  const left = new Set(earning.program.now.done);
  return {
    now: story.odd(),
    done: [...earning.program.list]
      .reverse()
      .flatMap((e) =>
        "did" in e && left.delete(e.did)
          ? [{ name: FIRSTS[e.did].name, ago: fmtTime(Math.max(0, t - e.t)) }]
          : [],
      ),
  };
}

/** Is there any of the story to be found again? */
export const storyFound = () => {
  // (the menu's settings are first listed before there is a world)
  const e = earning as typeof earning | undefined;
  return !!story && !!e?.on && retoldIn(e.program.now).length > 0;
};
/** Asks, and then forgets what has been found of the story and what was said of it. */
export function retellStory() {
  toggleMenu(false);
  showCard("retell", {
    player: true, // (it wipes what was found)
    title: "Reset the story?",
    text: "What you found, its logs and what was said of it are forgotten. Ships, bases, money, science, the shield and friends stay. Nothing is paid twice.",
    buttons: [
      { label: "Keep it", act: () => {} },
      {
        label: "Reset the story",
        act: () => {
          const x = earning.program.now;
          if (earning.add({ t: x.t, m: 0, s: 0, retell: true })) return;
          const k = live.world.data?.["core:crash"];
          if (k) delete k.closed; // (the chapter's closing scene: shield.ts)
          narrator.forget("story/");
          live.keep();
        },
      },
    ],
  });
}

/** What only a headset has lines for. */
export interface Headset {
  /** The title, without leaving the headset. */
  title: () => void;
  toPad: () => void;
  exit: () => void;
}
type MenuContext = "flight" | "hangar" | "title" | "ships";

/** Go to's lines, in order, and the two ways of the row under every tab (kind), for the page and for a headset (vr): what each says, when it is there, what it does. */
export function menuLines(c: MenuContext, vr?: Headset): MenuEntry[] {
  const a = menu.acts;
  const flight = c === "flight";
  const hangar = c === "hangar";
  /** Leaving: the game on as before. */
  const leave = c === "title" ? null : (online?.leaves() ?? null);
  /** Not for a guest in somebody else's ship: it isn't theirs to take back, or to leave for another. */
  const own = !leave;
  /** A headset's menu is shut first: the page's shuts itself where it has to. */
  const shut = (go: () => void) =>
    vr
      ? () => {
          toggleMenu(false);
          go();
        }
      : go;
  const out: MenuEntry[] = [];
  const line = (
    when: unknown,
    label: string,
    go: () => void,
    kind?: "resume" | "exit",
  ) => {
    if (when) out.push({ label, go, kind });
  };
  line(true, "Resume", () => a.resume(), "resume");
  line(canRecoverHere(), "Recover", () => a.recover());
  const flown = live?.active?.name;
  line(hangar && own && flown, `Back to ${flown}`, () => a.back());
  line(
    flight && own,
    "Builder",
    shut(() => a.hangar()),
  );
  line(
    hangar && own && inStory(),
    "Radio Shack",
    shut(() => void toShack()),
  );
  line(
    hangar && own && !needSite(),
    "Launch pad",
    shut(() => a.launchPad()),
  );
  // Headset only in flight: the short way to the pad, as the ship chooser can't be seen in there.
  const onPad = !!snap?.pad?.held;
  if (vr) line(flight && own && !onPad, "Launch pad", shut(vr.toPad));
  line(c !== "title" && own, "Exit", vr ? vr.title : () => a.home(), "exit");
  if (leave)
    line(
      true,
      "Exit",
      shut(() => {
        a.resume();
        leave();
      }),
      "exit",
    );
  if (flight && own) {
    // (Standing ready on the pad, that is where the launch and home would lead back to.)
    const returns =
      onPad && !live.world.revert?.marks?.length ? [] : returnsTo();
    const more = onPad && !inStory() ? [] : homeWay();
    if (returns.length + more.length)
      out.push({ returns, more: more.map((m) => ({ ...m, go: shut(m.go) })) });
  }
  // Headset only: the page is not in one. (In the words the page has for it, vrWorn.)
  if (vr) line(true, "Back to flat screen", shut(vr.exit));
  return out;
}

/** The menu pauses the game (warp 0) and restores the warp on resume. */
export function toggleMenu(open: boolean) {
  if (open === menu.open) return;
  // (back to the game: nothing is left half-taken. The title's settings keep what was chosen.)
  if (!open && live && !titleMenu) cancel();
  if (open) showHud();
  if (!live) setTitleMenu(open); // (only the title's gear is there to open it)
  document.body.classList.toggle(
    "title-menu",
    open && (titleMenu || !!picker?.open),
  ); // above the title, or the ship picker
  if (!live) {
    menu.setContext("title");
    menu.setLines(menuLines("title"));
    if (open) main.tellAccount();
    menu.show(open, gfxInfo(renderer));
    return;
  }
  if (!open && titleMenu) {
    setTitleMenu(false);
    menu.show(false);
    return;
  }
  const context = titleMenu
    ? "title"
    : picker?.open
      ? "ships"
      : appMode === "editor"
        ? "hangar"
        : "flight";
  menu.setContext(context);
  menu.setLines(menuLines(context));
  if (open) menu.setLog(storyLog());
  if (open) void recall.tell();
  if (open) main.tellAccount();
  if (appMode === "editor") {
    /* nothing to pause in the hangar */
  } else if (open) {
    evaStop();
    warpBeforeMenu = warpIdx;
    send({ type: "setWarp", rate: 0 });
    keys.clear();
  } else setWarp(warpBeforeMenu);
  menu.show(open, gfxInfo(renderer));
}

/** The flight card's Mission tab, worked out a few times a second: null where nothing is earned. */
let mission: Mission | null = null;
let missionAt = 0;
function missionNow(): Mission | null {
  if (performance.now() < missionAt) return mission;
  missionAt = performance.now() + 400;
  if (!earning.on) return (mission = null);
  const x = earning.program.now;
  const told = !!online?.playing() && !!story;
  // In one's own world, what one is working towards is the ship set as goal.
  const goal = told ? null : earning.goalNeeds;
  const now = told
    ? story!.now()
    : goal && { title: goal.name, text: goal.say[0] ?? "Ready to launch" };
  const next = upNext(x);
  mission =
    now || next.length
      ? {
          story: told,
          world: live.world.agency.id,
          now,
          next,
          done: x.done,
        }
      : null;
  return mission;
}

/** As last drawn. */
let envNow: EnvData | null = null;
/** When the panels were last filled, and for what: another flight, stage or state is shown at once. */
let envAt = 0;
let envFor = "";

export function drawHud(s: Snapshot, r: Vec3, v: Vec3, t: number): EnvData {
  pillBar(burnLevel);
  // (the rest is figures to be read: twelve times a second will do)
  const now = performance.now();
  const is = `${s.gen}|${s.stageIdx}|${s.mode}|${menu.open}`;
  if (envNow && is === envFor && now - envAt < 1000 / 12) return envNow;
  envAt = now;
  envFor = is;
  const B = BODIES[s.body];
  const rm = len(r);
  const g = B.mu / (rm * rm);
  const el = patches[0]?.el;
  const tt =
    s.mode === "rails" || s.mode === "flight" ? timeToPeAp(r, v, B.mu) : null;
  const paused = menu.open;
  const met = t - (live.since ?? t);
  const flying = !s.ground && s.mode !== "destroyed";
  const altitude = rm - B.radius;
  const inAir = !!B.atmosphere && altitude < B.atmosphere.top;
  const orbiting =
    flying && !!el && el.e < 1 && el.periapsis > B.radius + B.railsFloor;
  const state = paused
    ? "Paused"
    : s.mode === "destroyed"
      ? "Destroyed"
      : s.pad && s.ground
        ? "On the pad"
        : s.ground && s.mode === "flight"
          ? "On the ground"
          : s.mode === "landed"
            ? "Landed"
            : orbiting
              ? "In orbit"
              : el && el.e >= 1
                ? "Leaving"
                : inAir
                  ? "In the air"
                  : "Suborbital";
  // A nearly round orbit has no meaningful apsis positions: their times are noise, so hide them.
  const round = !!el && el.e < 1 && el.apoapsis - el.periapsis < 2_000;
  const climbing = dot(s.v, s.r) >= 0;
  const worst = worstLoad(navCluster.heatFrac, s.stress ?? 0);
  const rad = radiation.now;
  const crew = rad ? [...rad.each] : [];
  const h = cross(s.r, s.v);
  const hl = len(h);
  const over = norm(atBody(B, s.t, s.r));
  // Coming down low on legs that are still folded: said on the card, where the landing forecast is.
  const legsUp =
    flying &&
    !s.gear &&
    !s.plane &&
    craft.legs[s.stageIdx] &&
    dot(s.v, s.r) / rm < -3 &&
    altitude < 20_000 &&
    altitude -
      (B.ocean
        ? Math.max(0, groundHeight(B.id, over, B.radius))
        : groundHeight(B.id, over, B.radius)) <
      500;
  const env: EnvData = {
    mission: missionNow(),
    onFoot: !!evaId,
    name: live.active?.name ?? craft.name,
    body: whereName(B, s.r),
    region: regionUnder(B, altitude, t, s.r),
    where: altitude < 150_000 ? latLon(over) : "",
    line: B.atmosphere?.top ?? 0,
    state,
    orbiting,
    flying: flying && !!el,
    atmosphere: !!B.atmosphere,
    inAir,
    aero: navCluster.aeroActive,
    alert: worst,
    rad: rad && {
      counter: rad.counter,
      open: rad.open,
      belt: rad.rates.in && rad.rates.belt > 2 ? rad.rates.in.name : null,
      crew: crew.length ? Math.max(...crew.map(([, x]) => x)) : null,
      dose: Math.max(0, ...crew.map(([id]) => doseOf(id))),
    },
    alarms: alarmBoard(),
    flight: s.gen,
    t: met,
    clock: { rate: clockRate(B, rm), behind: s.behind },
    warp: paused ? warpBeforeMenu && WARP_LEVELS[warpBeforeMenu] : s.warp,
    effWarp: paused ? 0 : s.effWarp,
    toTarget: s.warpTarget !== null ? s.warpTarget - t : null,
    ap: el && el.e < 1 ? el.apoapsis - B.radius : null,
    apIn: round ? null : (tt?.toAp ?? null),
    pe: el ? el.periapsis - B.radius : null,
    peIn: round ? null : (tt?.toPe ?? null),
    inc: hl > 0 ? tiltFrom(B, h) : null,
    shape:
      flying && el
        ? { period: el.period, e: el.e, a: el.a, ...orbitAngles(B, r, v, el) }
        : null,
    climbing,
    events: [
      ...(legsUp
        ? [
            {
              kind: "impact",
              text: document.body.classList.contains("touch")
                ? "Legs folded! Gear down"
                : `Legs folded! ${cap("gear")} lowers them`,
            },
          ]
        : []),
      ...(!flying || !el || onWings(s) || (navCluster.aeroActive && climbing)
        ? []
        : trajectoryEvents(patches, verdict)),
    ],
  };
  environment.update(env);
  const ph = phasesNow(s);
  staging.update(
    craft,
    flownItems,
    s.stageIdx,
    ph,
    ableNow(s),
    s.engineLit,
    s.thrust / (s.mass * g),
    s.mass,
    s.pad,
    ranElsewhere(),
  );
  actions.update(buttonsNow(usable));
  const bad = [
    // (just broken in two, the ship is the new one and the numbers are still the old one's)
    ...new Set(
      s.broken.flatMap((i) =>
        craft.parts[i] ? [breakName(partDef(craft.parts[i].def))] : [],
      ),
    ),
  ];
  staging.readouts([
    ...(bad.length
      ? [
          {
            label: "BROKEN",
            value: s.broken.length > 1 ? `${s.broken.length} parts` : bad[0],
            low: true,
            title: `${bad.join(", ")}. Right-click a part to see who can mend it`,
          },
        ]
      : []),
    ...(s.airPush && s.density > 0
      ? [
          {
            label: "JET",
            value: `${Math.round(s.airPush.share * 100)}%`,
            level: s.airPush.share,
            low: s.airPush.soon,
            note: !s.airPush.air
              ? "rocket"
              : s.airPush.soon
                ? "rocket soon"
                : s.airPush.auto
                  ? "jet"
                  : "jet, by hand",
            title: `How hard the jet can push in this air, next to standing still at home. Left to itself, it turns rocket at ${AIR_OUT * 100}%, or when it takes you no higher at full throttle.`,
          },
        ]
      : []),
  ]);
  const mods = setModRows(readValues("readouts").flatMap((v) => v.rows));
  staging.supplies([...storesNow(s), ...mods], s.gen);
  mobileUI.update();
  envNow = env;
  return env;
}

export function wireGameMenu(hooks: GameMenuHooks) {
  main = hooks;
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startGameMenu() {
  // What is up asks as a card does (ui/cards.ts); under a box, nothing but its own list.
  menuAsks(() => listUp() ?? (dialogOpen() ? null : menu.asking()));
  menuAsks(() => (dialogOpen() ? null : PartMenu.asking()));
  menuAsks(() => (dialogOpen() || !snap ? null : inventory.card(invCtx(snap))));
  // What goes on by itself, but not while the menu is open.
  setInterval(() => {
    if (!changing && !menu.open) radiation.tick();
  }, 250);
  setInterval(() => {
    if (changing || menu.open) return;
    lookAtWreck();
    story?.look();
    school?.look();
    narrator.look();
    deeds.tick();
    tellNews();
  }, 250);

  document.body.append(environment.root, staging.root, actions.root, menu.root);

  // Phones: folding corner palettes, map/menu buttons, and the attitude wheel round the ship.
  // The right rail (menu, map, voice hints) is built there too, on every device.
  setMobileUI(
    new MobileUI(navCluster, environment, staging, nodeEl, {
      toggleInside: () => toggleInside(),
      nextView: () => cycleView(),
      resetView: () => resetView(),
      toggleMap: () => {
        if (appMode === "flight" && !menu.open) toggleMap();
      },
      toggleMenu: () => toggleMenu(!menu.open),
      inside: () => (rocket.cabin() ? inside() : null),
      stage: () => send({ type: "stage" }),
      goOut: (id) => evaSelect(id),
      dock: dockAhead,
      silence: () => hush(),
      notes: () => (snap ? dockNotes(snap, envNow) : {}),
      voiceOn: () => (helpOffered() ? audio.settings.voice : null),
      setVoice: (on) => setFlightHelp(on),
    }),
  );
  setWheel(new ShipWheel(canvas, steerTo, () => true));
  chase.claim = (e) => wheel.claim(e);
  chase.off = () => inside() || infraOn; // the Infra tab moves its own view
}
