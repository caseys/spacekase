/**
 * What the cockpit's switches and levers do. main.ts hands in what it takes (wireCockpitControls).
 */
import { type SasPick } from "../ui/navCluster";
import {
  navball,
  surfaceRefNow,
  setBrakeSet,
  brakeSet,
  snap,
  cockpit,
  craft,
  flown,
  control,
  sinking,
  setSinking,
  setSpeedMode,
  warpIdx,
  autoDock,
} from "./ctx";
import { send, showMsg, refused } from "./simLink";
import { engineNow, flipLights } from "./switched";
import { warpToBurn, toggleAutoBurn } from "./nodePanel";
import { cockpitAct, cockpitLever, cockpitSound } from "../audio/cockpit";
import { evaSelect } from "./evaControls";
import {
  panels,
  openChutes,
  usable,
  pressButton,
  onShip,
  stepFlaps,
} from "./partMenus";
import { FLAP_STEPS } from "../sim/aero";
import { setWarp, slower, nextSeat } from "./viewState";
import { WARP_LEVELS } from "../config";
import { partDef } from "../vessel/catalog";
import { gateOfAntenna } from "../modules/moves";
import { turnRadio } from "../audio/radio";
import { setFlightHelp, flightHelp, helpOffered } from "./flightHelp";
import {
  endSink,
  cantSink,
  setSinkDry,
  setSinkAsked,
  setSinkFast,
  sinkHas,
  sinkNeeds,
  landNow,
  sinkFast,
} from "./sink";
import { buttonsOf } from "../modules/buttons";
import {
  whoGoes,
  deckSas,
  dockWith,
  nextTarget,
  warpToApsis,
} from "./cockpitReadouts";
import { leaveCockpit } from "./cabin";
import { stopDocking, startDocking, lineUp } from "./docking";
import { stopSpin, pickSas, sasAgain, sasShown, brakes } from "./controls";
import { circleKey } from "./planNow";
import { canRecover, recover } from "./safe";

/** What it takes of main.ts. */
export interface CockpitControlsHooks {
  setThrottle: (f: number) => void;
}
let main: CockpitControlsHooks;

/** Parts that open and close, still on the ship, of one sort: antennas. */
export const antennaParts = (there = onShip) =>
  craft.parts.flatMap((p, i) => {
    const m = partDef(p.def).modules;
    return m?.["comms.antenna"] && m[antennaGate(i)] && there(i) ? [i] : [];
  });

/** The module of a part that opens its antenna: its "deploy", unless the part's file says another. */
const antennaGate = (i: number): string =>
  gateOfAntenna(partDef(craft.parts[i].def).modules);
const antennaOpen = (i: number) => !!snap?.mods?.[i]?.[antennaGate(i)]?.open;
export function antennasOpen(): boolean | null {
  const all = antennaParts();
  return all.length ? all.some(antennaOpen) : null;
}
/** Every antenna at once: fold them all if any is open, else open them all. */
export function antennas() {
  if (!snap || snap.mode === "destroyed") return;
  const all = antennaParts();
  const on = !all.some(antennaOpen);
  if (!all.length) return showMsg("No folding antennas on this ship");
  if (refused()) return;
  for (const part of all)
    if (antennaOpen(part) !== on)
      send({
        type: "module",
        part,
        module: antennaGate(part),
        action: "toggle",
        on,
      });
}

/** The engines that can be switched, by the numbers on the cockpit's switches. One that is staged away keeps its number, so the others' don't move. */
export const engineParts = () =>
  craft.engines.flatMap((e) => (e.throttleable ? [e.part] : []));

export function wireCockpitControls(hooks: CockpitControlsHooks) {
  main = hooks;
}

/** The left screen shows the map only as long as the PLAN page is up. */
let mapToo = false;
/** The PLAN page on the right screen, with the MAP on the left; or both away again. */
export function planScreen() {
  const opens = !cockpit.shows("PLAN");
  cockpit.call("PLAN", 1);
  const map = cockpit.shows("MAP");
  if (opens ? !map : mapToo && map) cockpit.call("MAP", 0);
  mapToo = opens && !map;
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startCockpitControls() {
  cockpit.onPerson = (id) => nextSeat(id);
  cockpit.onBall = (from, to, phase) => navball.onDrag?.(from, to, phase);
  cockpit.onThrottle = (v) => {
    cockpitLever(v);
    main.setThrottle(v);
  };
  cockpit.onFlaps = (down, from) => {
    cockpitSound("lever");
    stepFlaps(down, from * FLAP_STEPS[2]);
  };
  cockpit.onAct = (s, lever) => {
    if (!snap || snap.mode === "destroyed") return;
    if (s === "glow" || turnRadio(s)) cockpitSound("knob");
    else if (lever && s !== "stage" && s !== "cover") cockpitSound("toggle");
    else cockpitAct(s);
    switch (s) {
      case "lights":
        flipLights();
        break;
      case "sas":
        pickSas(sasShown() === "off" ? sasAgain() : "off");
        break;
      case "pro":
        pickSas(control.sas === "prograde" ? "stability" : "prograde");
        break;
      case "retro":
        pickSas(control.sas === "retrograde" ? "stability" : "retrograde");
        break;
      case "rcs":
        send({ type: "rcs" });
        break;
      case "gear":
        send({ type: "gear" });
        break;
      case "stage":
        send({ type: "stage" });
        break;
      case "slower":
        slower();
        break;
      case "faster":
        setWarp(Math.min(WARP_LEVELS.length - 1, warpIdx + 1));
        break;
      case "speed":
        setSpeedMode(surfaceRefNow ? "orbit" : "surface");
        break;
      case "aim":
        pickSas(control.sas === "maneuver" ? "stability" : "maneuver");
        break;
      case "auto":
        toggleAutoBurn();
        break;
      case "warpBurn":
        warpToBurn();
        break;
      case "warpAp":
      case "warpPe":
        warpToApsis(s === "warpAp");
        break;
      case "plan":
        planScreen();
        break;
      case "targets":
        cockpit.call("TARGETS", 1);
        break;
      case "seat":
        nextSeat();
        break;
      case "leave":
        leaveCockpit();
        break;
      case "eva":
        {
          const who = whoGoes();
          if (who) evaSelect(who);
          else showMsg("Nobody is in this seat to go outside");
        }
        break;
      case "settings":
        cockpit.call("SETTINGS", 1);
        break;
      case "voice":
        if (!helpOffered()) {
          showMsg("Mission Control is quiet here. The radio still listens");
          break;
        }
        setFlightHelp(!flightHelp());
        showMsg(
          flightHelp()
            ? "Mission Control speaks"
            : "Mission Control is quiet. The radio still listens",
        );
        break;
      case "warp1":
        setWarp(0);
        break;
      case "recover":
        if (canRecover()) void recover();
        else showMsg("Only a ship down on Tellus can be recovered");
        break;
      case "panels":
        panels();
        break;
      case "chutes":
        openChutes();
        break;
      case "antennas":
        antennas();
        break;
      case "brake":
        if (brakes(snap)) setBrakeSet(!brakeSet);
        else showMsg("It brakes with wheels on the ground, or with airbrakes");
        break;
      case "sink":
        if (refused()) break;
        if (sinking) endSink();
        else {
          const no = cantSink(snap);
          if (no) showMsg(no);
          else {
            pickSas("detranslate");
            setSinking(control.hold !== null);
            setSinkDry(false);
            setSinkAsked(performance.now());
            setSinkFast(
              sinking &&
                sinkHas(snap) < 1.25 * sinkNeeds(snap, landNow(snap), false),
            );
            if (sinkFast) showMsg("Tight on fuel: coming down fast");
          }
        }
        break;
      case "next":
        nextTarget();
        break;
      case "stopSpin":
        stopSpin();
        break;
      case "point":
        {
          const p = dockWith();
          if (p) lineUp(p.id);
          else pickSas(control.sas === "body" ? "stability" : "body");
        }
        break;
      case "dock":
        {
          const p = dockWith();
          if (autoDock) stopDocking("You have the controls");
          else if (p) startDocking(p.id);
        }
        break;
      default: {
        const [what, which] = s.split(":");
        const n = +which;
        if (what === "sas") {
          const m = which as SasPick;
          pickSas(
            deckSas(m) && m !== "stability"
              ? "stability"
              : deckSas(m)
                ? "off"
                : m,
          );
        } else if (what === "preset") {
          circleKey(which);
        } else if (what === "button") {
          if (
            buttonsOf(flown.parts, flown.labels, usable).some((b) => b.n === n)
          )
            pressButton(n);
          else
            showMsg(
              `Nothing is on action ${n}. Put something on it from a part's menu`,
            );
        } else if (what === "engine") {
          const part = engineParts()[n - 1];
          if (part === undefined || !onShip(part))
            showMsg(`There is no engine ${n} on this ship`);
          else send({ type: "engine", part, on: !engineNow(part).on });
        }
      }
    }
  };
}
