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
  setLightsOn,
  lightsOn,
  setSpeedMode,
  warpIdx,
  engineCfg,
  autoDock,
} from "./ctx";
import { send, showMsg, refused } from "./simLink";
import { warpToBurn, toggleAutoBurn } from "./nodePanel";
import { cockpitAct, cockpitLever, cockpitSound } from "../audio/cockpit";
import { evaSelect } from "./evaControls";
import { panels, openChutes, usable, pressButton, onShip } from "./partMenus";
import { setWarp, nextSeat } from "./viewState";
import { WARP_LEVELS } from "../config";
import { partDef } from "../vessel/catalog";
import { gateOfAntenna } from "../modules/moves";
import { turnRadio } from "../audio/radio";
import { setFlightHelp, flightHelp } from "./flightHelp";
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
import { toggleMap } from "./keyboard";
import { canRecover, recover } from "./safe";

/** What it takes of main.ts. */
export interface CockpitControlsHooks {
  setThrottle: (f: number) => void;
}
let main: CockpitControlsHooks;

/** Parts that open and close, still on the ship, of one sort: antennas. */
export const antennaParts = () =>
  craft.parts.flatMap((p, i) => {
    const m = partDef(p.def).modules;
    return m?.["comms.antenna"] && m[antennaGate(i)] && onShip(i) ? [i] : [];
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

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startCockpitControls() {
  cockpit.onPerson = (id) => nextSeat(id);
  cockpit.onBall = (from, to, phase) => navball.onDrag?.(from, to, phase);
  cockpit.onThrottle = (v) => {
    cockpitLever(v);
    main.setThrottle(v);
  };
  cockpit.onAct = (s, lever) => {
    if (!snap || snap.mode === "destroyed") return;
    if (s === "glow" || turnRadio(s)) cockpitSound("knob");
    else if (lever && s !== "stage" && s !== "cover") cockpitSound("toggle");
    else cockpitAct(s);
    switch (s) {
      case "lights":
        setLightsOn(!lightsOn);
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
        setWarp(Math.max(0, warpIdx - 1));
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
      case "map":
        toggleMap();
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
          const cfg = engineCfg.get(part) ?? { on: true, limit: 1 };
          if (part === undefined || !onShip(part))
            showMsg(`There is no engine ${n} on this ship`);
          else if (!refused()) {
            cfg.on = !cfg.on;
            engineCfg.set(part, cfg);
            send({ type: "engine", part, on: cfg.on, limit: cfg.limit });
          }
        }
      }
    }
  };
}
