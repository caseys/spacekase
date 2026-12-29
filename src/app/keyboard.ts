/**
 * The map on and off, and the keyboard. main.ts hands in what it takes (wireKeyboard).
 */
import { toggleGround } from "./ground";
import { register } from "./presence";
import { browse } from "../ui/messages";
import { DV_PLAIN } from "../ui/icons";
import { toggleHud } from "./shots/panels";
import { crewMember } from "../crew/roster";
import {
  setVrMap,
  vrMap,
  sun,
  snap,
  intro,
  evaId,
  float,
  vr,
  setStayInside,
  cockpit,
  menu,
  appMode,
  swapping,
  editor,
  partMenu,
  live,
  camera,
  setThrottleTarget,
  control,
  welder,
  chase,
  infra,
  warpIdx,
  browsing,
  setIntro,
  mapMode,
  setMapTween,
  setOrbitView,
  zoomIn,
  setZoomIn,
  baseFov,
  setMapMode,
  mobileUI,
  infraOn,
  keys,
  showTrajectory,
  mapFocus,
} from "./ctx";
import { send, showMsg, releaseMsg } from "./simLink";
import { safeShip, backToSafe, noWayBack } from "./safe";
import {
  inside,
  setWarp,
  slower,
  cycleMap,
  nextSeat,
  nextView,
  cycleCamera,
  resetCamera,
  lookAtShipsWorld,
} from "./viewState";
import { toggleMenu } from "./gameMenu";
import { VrMapRoom } from "./vrMapRoom";
import { mapHost } from "./vrMapHost";
import { planScreen } from "./cockpitControls";
import { mapNow } from "./cockpitReadouts";
import { theFrame } from "./framePose";
import {
  pathOf,
  burnName,
  addAtApsis,
  editNode,
  warpToBurn,
  toggleAutoBurn,
  pullAxis,
  caughtBy,
} from "./nodePanel";
import {
  picked,
  preset,
  addNode,
  removeNode,
  planAgain,
  mapPick,
  toggleTarget,
} from "./targeting";
import { shipName } from "./othersView";
import { transferTo, tripNow, planTransferAt, warpTrip } from "./transferTab";
import { leaveFloat } from "./afloat";
import { uiHooks } from "../plugins/ui";
import { setHold, pickSas, sasShown, sasAgain, stopSpin } from "./controls";
import { panels, pressButton, stepFlaps } from "./partMenus";
import { goBack } from "./switching";
import { crashBox, hideCrash } from "./crashPrompt";
import { WARP_LEVELS } from "../config";
import { camStates } from "./defaultView";
import { unmapLight } from "../render/worldLight";
import { evaStop, evaAct, evaExtra, evaCycle } from "./evaControls";
import type { SasPick } from "../ui/navCluster";
import { forField, forView } from "../ui/keys";
import { actionOf, cap, type ActionId, type KeySet } from "../ui/bindings";
import { openMap, closeMap } from "./builderMap";
import { buttonOfCode } from "../modules/buttons";
import { takesKey, lockedWhy } from "../gate/page";
import { cycleShip } from "./takeOver";
import { marksOf } from "../world/store";
import { firstCrew } from "./worldNow";
import { showLoading, toggleInside } from "./inOut";
import { flipLights } from "./switched";

/** What it takes of main.ts. */
export interface KeyboardHooks {
  setTrajectory: (on: boolean) => void;
  startLabel: () => "Launch pad" | "Orbit start" | "Ground start";
  goHangar: () => Promise<void>;
}
let main: KeyboardHooks;

/**
 * Into the VR map scene, from wherever one flies. Nothing in the game leads there for now (2026-12-26: it broke the
 * spell of the cockpit, and is kept for another part of the game): only window.game.openVrMap does, while developing.
 */
export function openVrMap() {
  if (!snap || snap.mode === "destroyed" || intro || swapping) return;
  if (vrMap == null) {
    register({
      name: "vrMap",
      is: () => !!vrMap?.on,
      leave: () => vrMap?.close(),
    });
    setVrMap(
      new VrMapRoom(
        vr!,
        mapHost({
          map: (v) => mapNow(snap!, 0, v),
          at: () => theFrame,
          path: pathOf,
          picked,
          burnName,
          shipName,
          trip: () => {
            const to = transferTo();
            return to && { to: to.name, ...tripNow(to) };
          },
          preset,
          addAtApsis,
          addNode,
          editNode,
          removeNode,
          planAgain,
          planTrip: planTransferAt,
          warpTrip,
          warp: warpToBurn,
          auto: toggleAutoBurn,
          pull: pullAxis,
          caught: caughtBy,
          colors: DV_PLAIN,
          crew: () =>
            evaId ? crewMember(evaId) : (cockpit.sitter ?? firstCrew()),
          shine: () => editor.bench.scene.environment,
        }),
      ),
    );
  }
  partMenu.hide();
  vrMap!.open();
}

export function toggleMap() {
  // (in a headset the map is on the cockpit's own screens)
  if (vr?.on && !mapMode) {
    if (inside()) planScreen();
    else showMsg("The map is on the cockpit's screens");
    return;
  }
  Object.assign(camStates[mapMode ? "map" : "flight"], {
    az: chase.az,
    el: chase.el,
    dist: chase.dist,
  });
  leaveFloat();
  setMapMode(!mapMode);
  if (!mapMode) unmapLight(sun);
  setStayInside(false);
  mobileUI.mapShown(mapMode);
  if (mapMode) evaStop(); // their keys don't reach them in the map
  partMenu.hide();
  setMapTween(false);
  setOrbitView(null);
  // The arrival intro only advances in flight view: opening the map ends it, or its loading screen would stay up.
  if (mapMode && intro) {
    setIntro(null);
    releaseMsg();
    showLoading(false);
  }
  if (mapMode && snap) {
    lookAtShipsWorld();
  } else Object.assign(chase, camStates[mapMode ? "map" : "flight"]);
  if (cockpit.on) {
    camera.fov = baseFov;
    camera.updateProjectionMatrix();
    if (!mapMode) return;
  }
  // Back from the map: start well out and zoom in to where the view was.
  if (!mapMode) {
    setZoomIn({
      from: Math.max(chase.dist * 25, 20_000),
      to: chase.dist,
      t: 0,
    });
    chase.dist = zoomIn!.from;
  }
}

/** Backspace takes the latest; the menu offers them all. */
const lastMark = () => marksOf(live.world.revert).at(-1);
let revertArmed = 0;
function revertKey() {
  const safe = safeShip()?.safe;
  if (!live.world.revert && !safe) return showMsg(noWayBack());
  const held = safe ? null : lockedWhy("no_revert");
  if (held) return showMsg(held);
  const now = performance.now();
  if (now - revertArmed < 3000) {
    revertArmed = 0;
    revert();
    return;
  }
  revertArmed = now;
  showMsg(
    `Return to ${(safe?.label ?? lastMark()?.label ?? main.startLabel()).replace(/^./, (x) => x.toLowerCase())}? Press ${cap("revert") || "it"} again to confirm`,
  );
}
function revert() {
  if (safeShip()) void backToSafe();
  else if (live.world.revert) void goBack(lastMark() ?? "launch");
}

export function wireKeyboard(hooks: KeyboardHooks) {
  main = hooks;
  register({
    name: "flightMap",
    is: () => appMode === "flight" && mapMode,
    leave: toggleMap,
    not: ["afloat"],
  });
}

/** Whose keys count now. In the map the ship's aren't theirs who are outside. */
const setsNow = (): KeySet[] =>
  mapMode
    ? ["map", "view", ...(evaId ? [] : ["flight" as const])]
    : evaId
      ? ["out", "view"]
      : ["flight", "view"];

const SAS = new Set<string>([
  "stability",
  "prograde",
  "retrograde",
  "maneuver",
  "body",
  "radialout",
  "radialin",
  "normal",
  "antinormal",
  "detranslate",
  "plane",
] satisfies SasPick[]);

/** Do what a key, or a button in VR, asks for. back: with Shift, the other way round. */
export function doAction(id: ActionId, back = false) {
  if (
    float.id &&
    id !== "map" &&
    id !== "cockpit" &&
    id !== "hud" &&
    !id.startsWith("msg")
  )
    return; // the keys move the body, not the ship
  if (evaId && !mapMode && evaAct(id)) return;
  if (SAS.has(id)) {
    pickSas(id as SasPick);
    return;
  }
  switch (id) {
    case "msgBack":
    case "msgForward":
      browse(id === "msgBack" ? -1 : 1);
      break;
    case "hud":
      toggleHud();
      break;
    case "next":
    case "previous":
      if (inside()) nextSeat();
      else evaCycle(id === "next" ? 1 : -1);
      break; // the ship and everyone outside, in turn
    case "stage":
      send({ type: "stage" });
      break;
    case "revert":
      revertKey();
      break;
    case "full":
      setHold(false);
      setThrottleTarget(1);
      break;
    case "cut":
      setHold(false);
      setThrottleTarget(0);
      break;
    case "altitude":
      pickSas(
        control.hold !== null && control.sas !== "detranslate"
          ? "stability"
          : "altitude",
      );
      break;
    case "sas":
      pickSas(sasShown() === "off" ? sasAgain() : "off");
      break;
    case "warpUp":
      setWarp(Math.min(WARP_LEVELS.length - 1, warpIdx + 1));
      break;
    case "warpDown":
      slower();
      break;
    case "map":
      toggleMap();
      break;
    case "gear":
      send({ type: "gear" });
      break;
    case "flapsDown":
    case "flapsUp":
      stepFlaps(id === "flapsDown");
      break;
    case "panels":
      panels();
      break;
    case "ground":
      toggleGround();
      break;
    case "path":
      main.setTrajectory(!showTrajectory);
      break;
    // Inside, from seat to seat, and out again; with nobody aboard, the default view.
    case "camera":
      if (mapMode || nextView()) break;
      if (cockpit.on) cockpit.look.reset();
      else resetCamera();
      break;
    // The next of the camera modes (viewState.ts).
    case "frame":
      if (mapMode) break;
      if (cockpit.on) cockpit.look.reset();
      else cycleCamera();
      break;
    case "center":
      if (mapMode) break;
      if (cockpit.on) cockpit.look.reset();
      else resetCamera();
      break;
    case "cockpit":
      toggleInside();
      break; // the pilot's view from the cockpit, and back
    case "stopSpin":
      stopSpin();
      break;
    case "lights":
      flipLights();
      break; // cabin, indicator and landing lights
    case "builder":
      if (!live.active?.guest) void main.goHangar();
      break;
    case "rcs":
      send({ type: "rcs" });
      break;
    case "target":
      toggleTarget(mapFocus);
      break; // set / clear the focused body as the target
    case "nextBody":
      cycleMap(back ? -1 : 1);
      break;
    case "nextMoon":
      cycleMap(back ? -1 : 1, true);
      break;
    case "nextShip":
      cycleShip(back ? -1 : 1);
      break;
  }
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startKeyboard() {
  addEventListener("keydown", (e: KeyboardEvent) => {
    if (forField(e)) return;
    // Hangar: Escape opens and closes the menu (unless a part is in hand: then it drops the part).
    if (appMode === "editor") {
      if (e.code === "Escape" && (menu.open || !editor.holding)) {
        e.preventDefault();
        toggleMenu(!menu.open);
      } else if (
        actionOf(e, "build") === "buildMap" &&
        !menu.open &&
        !editor.holding &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey
      ) {
        void openMap();
      }
      return;
    }
    if (appMode !== "flight") return;
    if (infraOn) {
      if (!menu.open) infra.key(e);
      return;
    }
    if (browsing) {
      // the builder's map: only what moves the view
      if (menu.open) return;
      if (forView(e)) {
        e.preventDefault();
        keys.add(e.code);
        return;
      }
      const id = actionOf(e, "map", "view");
      if (e.code === "Escape" || e.code === "Tab" || id) e.preventDefault();
      if (e.code === "Escape" || id === "map") closeMap();
      else if (id === "nextBody" || id === "nextMoon")
        cycleMap(e.shiftKey ? -1 : 1, id === "nextMoon");
      else if (/^Digit\d$/.test(e.code)) mapPick(+e.code.slice(5), e.shiftKey);
      return;
    }
    if (intro?.phase === "loading") {
      e.preventDefault();
      return;
    } // nothing to see yet: don't start the launch blind
    if (e.code === "Escape" && crashBox.classList.contains("open")) {
      e.preventDefault();
      hideCrash();
      return;
    }
    if (e.code === "Escape" && welder.holding && !menu.open) {
      e.preventDefault();
      welder.back();
      return;
    }
    if (e.code === "Escape") {
      e.preventDefault();
      toggleMenu(!menu.open);
      return;
    }
    if (menu.open) return;
    if (
      [
        "AltLeft",
        "AltRight",
        "ControlLeft",
        "ControlRight",
        "Space",
        "Backspace",
        "Tab",
      ].includes(e.code)
    ) {
      e.preventDefault();
    }
    // Alt (Option) with a number is an action button; by e.code, as Option's own characters differ. The plain number keys keep their jobs.
    if (e.altKey && !e.ctrlKey && !e.metaKey && buttonOfCode(e.code)) {
      e.preventDefault();
      if (!e.repeat) pressButton(buttonOfCode(e.code)!);
      return;
    }
    if (forView(e)) e.preventDefault();
    else if (e.code.startsWith("Arrow") && (e.metaKey || e.altKey))
      return; // the browser's own
    else if (e.defaultPrevented && e.code.startsWith("Arrow")) return; // a list or a menu has used it
    keys.add(e.code);
    if (e.repeat) return;
    uiHooks.emit("key", { code: e.code, shift: e.shiftKey });
    if (takesKey(e.code, e.shiftKey)) {
      keys.delete(e.code);
      return;
    }
    // In the map the number keys pick bodies (0 star/root, 1-9 planets, Shift+1-9 moons of the focused planet).
    if (mapMode && /^Digit\d$/.test(e.code)) {
      mapPick(+e.code.slice(5), e.shiftKey);
      return;
    }
    const id = actionOf(e, ...setsNow());
    // (Cmd with + or - is the browser's zoom; Ctrl with them isn't, as it is held to throttle down on the way in to land)
    const flaps = id === "flapsDown" || id === "flapsUp";
    if (flaps && e.metaKey) return;
    if (id && (!e.ctrlKey || flaps) && !e.metaKey) e.preventDefault(); // (Firefox searches the page with /)
    if (evaId && !mapMode && !id && evaExtra(e.code)) return;
    // With RCS on, a key that also translates does only that (trajectory button / menu still work).
    if (id && !(snap?.rcs?.on && !evaId && actionOf(e, "rcs")))
      doAction(id, e.shiftKey);
  });
  addEventListener("keyup", (e: KeyboardEvent) => keys.delete(e.code));
  addEventListener("blur", () => keys.clear());
}
