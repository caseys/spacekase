/**
 * What the phone's dock (ui/dock.ts) shows of the flight: the four figures one flies this craft by at this moment, and
 * the one button that is wanted now. What a craft hasn't got is left out.
 */
import { crewMember } from "../crew/roster";
import type { EnvData } from "../ui/environment";
import type { DockData, Figure, PageNotes } from "../ui/dock";
import { fmtTime } from "../ui/hud";
import { landingAsks, runwaySays, type NavData } from "../ui/navCluster";
import type { Step } from "../ui/nextStep";
import type { Snapshot } from "../sim/protocol";
import { northHere } from "../sim/north";
import { cross, dot, norm, qRotate } from "../sim/vec";
import { storesNow } from "./cockpitReadouts";
import { craft, mapMode, nodeSummary } from "./ctx";
import { portNow } from "./docking";
import { alarmBoard } from "./masterAlarm";
import { landing, powerNow, throttles } from "./nextStep";
import { phasesNow } from "./targeting";

const nf = new Intl.NumberFormat("en-US");
const fig = (
  label: string,
  [value, unit]: [string, string],
  tone?: Figure["tone"],
): Figure => ({ label, unit, value, tone });

/** Five figures at most: there is little room. */
const speed = (v: number): [string, string] =>
  Math.abs(v) >= 9999.5
    ? [(v / 1000).toFixed(1), "km/s"]
    : [Math.abs(v) < 99.95 ? v.toFixed(1) : nf.format(Math.round(v)), "m/s"];
const dist = (m: number | null): [string, string] => {
  if (m === null || !isFinite(m)) return ["—", ""];
  const a = Math.abs(m);
  if (a < 9999.5) return [nf.format(Math.round(m) || 0), "m"];
  if (a < 1e7)
    return [
      a < 99_995
        ? (m / 1e3).toFixed(2)
        : a < 999_950
          ? (m / 1e3).toFixed(1)
          : nf.format(Math.round(m / 1e3)),
      "km",
    ];
  return [(m / 1e9).toFixed(a < 1e10 ? 3 : 1), "M km"];
};
export const inTime = (s: number | null): [string, string] => {
  if (s === null || !isFinite(s) || s < 0) return ["—", ""];
  const two = (n: number) => String(Math.floor(n)).padStart(2, "0");
  if (s < 3600) return [`${Math.floor(s / 60)}:${two(s % 60)}`, ""];
  if (s < 360_000)
    return [`${Math.floor(s / 3600)}:${two((s % 3600) / 60)}`, "h"];
  return [(s / 86400).toFixed(1), "d"];
};
const share = (x: number): [string, string] => [`${Math.round(x * 100)}`, "%"];

/** All it goes by, for a moment. */
interface Now {
  s: Snapshot;
  nav: NavData;
  env: EnvData;
  /** An engine to throttle; the fuel of the stage burning, 0..1. */
  engine: boolean;
  fuel: number | null;
  power: number | null;
}

const climb = ({ nav }: Now) => {
  const v = nav.verticalSpeed;
  const [n, u] = speed(Math.abs(v));
  return fig("CLIMB", [(v <= -0.05 ? "▼" : v >= 0.05 ? "▲" : "") + n, u]);
};
const height = ({ nav }: Now) =>
  nav.radar !== null && nav.radar < 2000
    ? fig("GROUND", dist(nav.radar))
    : fig("ALT", dist(nav.altitude));
const heading = ({ s }: Now) => {
  const up = norm(s.r);
  const north = norm(northHere(up));
  // (pointing straight up, the way its back faces)
  const nose = qRotate(s.q, [0, 1, 0]);
  const to = Math.abs(dot(nose, up)) < 0.996 ? nose : qRotate(s.q, [0, 0, -1]);
  const h = Math.atan2(dot(to, cross(north, up)), dot(to, north));
  const deg = Math.round((h * 180) / Math.PI + 360) % 360;
  return fig("HDG", [String(deg).padStart(3, "0"), "°"]);
};
const fuelOr = (n: Now, or: Figure) =>
  n.engine && n.fuel !== null
    ? fig("FUEL", share(n.fuel), n.fuel < 0.1 ? "warn" : undefined)
    : or;
const powerOr = (n: Now, or: Figure) =>
  n.power !== null
    ? fig("POWER", share(n.power), n.power < 0.1 ? "warn" : undefined)
    : or;
const gees = ({ nav }: Now) =>
  fig("G", [nav.gforce.toFixed(1), ""], nav.gforce >= 6 ? "warn" : undefined);
const ap = ({ env }: Now) => fig("AP", dist(env.ap), "aim");
const pe = ({ env }: Now) => fig("PE", dist(env.pe), "aim");
const toAp = ({ env }: Now) => fig("TO AP", inTime(env.apIn), "aim");
/** Coming in: the speed to have, and how fast it may sink onto its wheels. */
const landAt = ({ nav }: Now) => {
  const land = landingAsks(nav);
  return land && fig("LAND AT", [`${land.speed}`, `▼≤${land.sink}`]);
};
/** The nearest runway: how far, and which way to turn for it. */
const toRunway = ({ nav }: Now) => {
  const [far, way] = runwaySays(nav);
  return way ? fig("RUNWAY", [far.replace(" ", ""), way]) : null;
};
const air = ({ nav }: Now) => fig("SPEED", speed(nav.surfaceSpeed));

function figures(n: Now): Figure[] {
  const { s, nav, env } = n;
  const port = portNow(s.t);
  if (port)
    return [
      fig("DIST", [port.gap.toFixed(1), "m"]),
      fig(
        "CLOSING",
        [(-port.rate).toFixed(2), "m/s"],
        port.rate < -1 ? "warn" : undefined,
      ),
      fig("ASIDE", [port.aside.toFixed(1), "m"]),
      fig("TILT", [`${Math.round((port.tilt * 180) / Math.PI)}`, "°"]),
    ];
  if (nav.speedMode === "target" && nav.aimed)
    return [
      fig("SPEED", speed(nav.aimed.speed)),
      fig("DIST", dist(nav.aimed.distance)),
      fig("CLOSEST", inTime(nav.aimed.closest)),
      fig("HIGHER", dist(nav.aimed.above)),
    ];
  if (nav.drive)
    return [
      fig("SPEED", speed(Math.abs(s.drive?.speed ?? nav.surfaceSpeed))),
      powerOr(n, height(n)),
      fig(
        "TIP",
        share(Math.min(1, nav.drive.tip)),
        nav.drive.tip >= 0.85
          ? "danger"
          : nav.drive.tip >= 0.6
            ? "warn"
            : undefined,
      ),
      heading(n),
    ];
  if (nav.plane?.rolls)
    return [
      air(n),
      fig("GUSTS", [nav.rough.toFixed(1), "m/s"]),
      fuelOr(n, climb(n)),
      heading(n),
    ];
  if (nav.plane && env.inAir && env.flying) {
    const jet = s.airPush;
    return jet
      ? [
          air(n),
          height(n),
          fig("JET", share(jet.share), jet.soon ? "warn" : undefined),
          ap(n),
        ]
      : [
          air(n),
          height(n),
          climb(n),
          // (four places: coming in, what a landing asks is what counts)
          landAt(n) ?? toRunway(n) ?? fuelOr(n, heading(n)),
        ];
  }
  if (!env.flying) {
    const wait = fig("MET", inTime(env.t));
    return s.pad
      ? [
          fig("GUSTS", [nav.rough.toFixed(1), "m/s"]),
          fuelOr(n, height(n)),
          powerOr(n, gees(n)),
          heading(n),
        ]
      : [fig("ALT", dist(nav.altitude)), powerOr(n, air(n)), wait, heading(n)];
  }
  if (env.orbiting)
    return n.engine
      ? [
          fig("ORBIT", speed(nav.orbitSpeed)),
          fig("ALT", dist(nav.altitude)),
          ap(n),
          pe(n),
        ]
      : [
          fig("ALT", dist(nav.altitude)),
          powerOr(n, fig("ORBIT", speed(nav.orbitSpeed))),
          ap(n),
          pe(n),
        ];
  if (env.climbing)
    // Out of the air with the low point coming up: that is the one to watch.
    return [
      air(n),
      fig("ALT", dist(nav.altitude)),
      ap(n),
      !env.inAir && s.thrust > 0 && (env.pe ?? -Infinity) > -4e5
        ? pe(n)
        : toAp(n),
    ];
  if (landing(s, nav, env) && nav.gear !== null)
    return [air(n), height(n), climb(n), fuelOr(n, gees(n))];
  return [air(n), height(n), climb(n), gees(n)];
}

/** Heat or side load near what breaks the ship takes the place of a lesser figure. */
function withAlert(list: Figure[], env: EnvData) {
  const a = env.alert;
  if (!a) return list;
  const [name, value] = a.text.split(" ");
  const f = fig(name.toUpperCase(), [value.replace("%", ""), "%"], a.level);
  return list.map((x, i) => (i === 2 ? f : x));
}

export function dockNow(
  s: Snapshot,
  nav: NavData,
  env: EnvData,
  step: Step | null,
): DockData {
  const ph = phasesNow(s);
  const k = Math.max(1, s.stageIdx);
  const p = ph.find((x) => x.k === k);
  const engine = throttles(s);
  const power = powerNow(s);
  const fuel = p?.fed ? p.propFrac : null;
  const n: Now = {
    s,
    nav,
    env,
    engine,
    fuel,
    power: s.power ? s.power.charge / s.power.cap : null,
  };
  const crew = s.crew.aboard.flatMap((c) => crewMember(c.id) ?? []);
  const loud = alarmBoard().cells.filter((c) => c.text && !c.muted);
  const coasts = s.thrust === 0 && env.flying && !env.inAir;
  return {
    figures: withAlert(figures(n), env),
    step,
    stage: { n: power ? null : k, fuel: power ? power.fuel : fuel },
    goesBy: power?.title ?? null,
    throttle: engine ? Math.max(0, Math.min(1, nav.throttle)) : null,
    crew,
    alarm: loud.length ? { text: loud[0].text!, more: loud.length - 1 } : null,
    burn: nodeSummary,
    warp: {
      text: `${env.effWarp.toLocaleString("en")}×`,
      shown:
        mapMode ||
        coasts ||
        env.effWarp > 1 ||
        (s.mode === "landed" && !s.pad) ||
        // (the long way down under a parachute)
        (env.flying && s.chutes.some((f) => f > 0)),
    },
    state: env.state,
    met: fmtTime(env.t),
  };
}

/** What the list says beside its pages, once it is open. */
export function dockNotes(s: Snapshot, env: EnvData | null): PageNotes {
  const ph = phasesNow(s);
  const stores = storesNow(s);
  const low =
    stores.find((x) => x.low) ?? stores.find((x) => x.label === "BATTERY");
  const lit = alarmBoard().cells.filter((c) => c.text).length;
  const dv = Math.round(ph.reduce((a, p) => a + p.dv, 0));
  const mods = document.querySelector<HTMLElement>(".mods-dock");
  const all = s.crew.aboard.length + s.crew.out.length;
  const rad = env?.rad;
  return {
    mission: env?.mission ? (env.mission.now?.title ?? "") : null,
    stages:
      powerNow(s)?.state ??
      (craft.nStages || dv ? `${nf.format(dv)} m/s` : null),
    supplies: stores.length
      ? low
        ? `${low.label[0]}${low.label.slice(1).toLowerCase()} ${low.value}${low.low ? " !!" : ""}`
        : ""
      : null,
    orbit:
      env?.flying && env.ap !== null
        ? `AP ${dist(env.ap).join(" ")}`
        : env?.flying
          ? ""
          : null,
    air: env?.atmosphere ? (env.alert?.text ?? "") : null,
    rad: rad
      ? rad.counter
        ? `${rad.open < 0.1 ? 0 : rad.open.toFixed(1)}% a day`
        : ""
      : null,
    alarms: lit ? String(lit) : null,
    crew: all ? String(all) : null,
    view: "",
    mods: mods && !mods.hidden ? "" : null,
  };
}
