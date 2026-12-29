/**
 * The menu of a part in flight: its rows, the pods' and seats', and the action buttons on it. main.ts hands in what it takes (wirePartMenus).
 */
import { roomOf } from "../vessel/tanks";
import { partsAboard } from "../sim/massItems";
import { fmtT as headT } from "../editor/figures";
import { chosenOf, picksOf } from "../vessel/versions";
import { changeHeld } from "./welding";
import { buildHere, buildHereLabel } from "./builderMap";
import {
  honest,
  type Craft,
  attachedAt,
  cutSeg,
  type PartAct,
  isAdrift,
  engineMdot,
} from "../vessel/craft";
import {
  type MenuRow,
  PartMenu,
  type Bind,
  crewHead,
  detailsHead,
  jetRows,
  limitRow,
} from "../ui/partMenu";
import { jetDirs, nozzlesFor } from "../sim/jets";
import { jetLimit } from "../modules/tuning";
import type { ModuleStates } from "../modules/types";
import {
  ablatorOf,
  faceArea,
  folds,
  partDef,
  switches,
} from "../vessel/catalog";
import { flapsOf } from "../vessel/plane";
import { FLAP_STEPS } from "../sim/aero";
import { norm } from "../sim/vec";
import { CHUTE_LEAST } from "../sim/limits";
import {
  magnets,
  gentle,
  loading,
  setLoading,
  snap,
  rocket,
  partMenu,
  craft,
  live,
  flown,
  simGen,
  setPartMenu,
  tankMenus,
  setTankMenus,
  chosen,
  vr,
} from "./ctx";
import { engineNow, flipLights, lightsNow } from "./switched";
import { send, showMsg, refused, onFlight } from "./simLink";
import { online } from "./online";
import { BODIES } from "../sim/bodies";
import { uiHooks } from "../plugins/ui";
import { read as readValues } from "../gate/page";
import { faultRows } from "../gate/physics";
import { startFloat } from "./afloat";
import { type Snapshot } from "../sim/protocol";
import {
  type Keep,
  covered,
  freePorts,
  holding,
  magnetic,
} from "../vessel/dock";
import { powerOf, fmtW, fmtWh, fmtLast } from "../vessel/power";
import { madeFacing } from "./solarFacing";
import {
  AUTO,
  modeOf,
  splitKey,
  buttonOf,
  setAct,
  actsOf,
  cleanLabel,
} from "../modules/buttons";
import { hasModuleAct, moduleRows } from "../modules";
import { hasStep } from "../modules/acts";
import { feedMenu } from "./feedMenu";
import { fuelUseMenu } from "./fuelUseMenu";
import { pressNow } from "./pressing";
import { type Seats, seatRows, hatchRows } from "./crewRows";
import { outWord } from "./goOut";
import { shieldRows } from "./solid";
import { hasInside } from "../render/interiors";
import { isGuest } from "../crew/roster";
import { isComputer, brokenText } from "../vessel/breaking";
import { canMend } from "../crew/skill";
import {
  RESOURCES,
  fmtKg,
  STORES,
  GOODS,
  PROPELLANT,
} from "../vessel/resources";
import { kindOk } from "../vessel/propellants";
import { atBody } from "../sim/axis";
import { MATERIAL, left } from "../world/stock";
import { play as jobSound } from "../audio/jobs";
import { seeThroughRow } from "../ui/seeThroughRow";
import { inventoryRow } from "../ui/inventory";
import { evaSelect } from "./evaControls";
import { stopDocking, undock, sealPod } from "./docking";
import { claws } from "../vessel/pointSize";
import { baseBy, takesMaterial } from "./othersView";
import { goodsMenu, boardMenu } from "./jobs";
import { noteFlight } from "./openWorld";
import { lostIn } from "../sim/switches";

/** What it takes of main.ts. */
export interface PartMenusHooks {
  sameParts: (a: Craft, b: Craft) => boolean;
}
let main: PartMenusHooks;

/** The part whose docking port this ship is flown from; null: whichever free one is best placed. */
export let navPort: number | null = null;
export const setNavPort = (v: typeof navPort) => (navPort = v);
export function closeTanks() {
  for (const m of tankMenus) m.menu.hide();
  setTankMenus([]);
}
/** Not staged away. What was torn off stays counted: its switch is still on the boards. */
export function stillStaged(i: number) {
  return attachedAt(craft, craft.parts[i].seg, snap?.stageIdx ?? 0);
}
/** Still part of the ship: neither staged away nor torn off. */
export function onShip(i: number) {
  return !(snap && lostIn(snap.switches).has(i)) && stillStaged(i);
}
/** Are there legs, or wheels that fold with them, still on it? */
export const legsHere = () =>
  craft.parts.some((p, i) => {
    const d = partDef(p.def);
    return (d.kind === "leg" || folds(d)) && onShip(i);
  });

/** Propellant can be pumped in and out of this part's stage. */
export function pumpable(i: number) {
  return (
    onShip(i) &&
    partDef(craft.parts[i].def).prop > 0 &&
    !craft.engines.some(
      (e) => e.pool === craft.parts[i].pool && !e.throttleable,
    )
  );
}

/** Pumping is between tanks of the same kind. */
export function alike(i: number, k: number) {
  return (
    craft.pools[craft.parts[i].pool].fuel ===
    craft.pools[craft.parts[k].pool].fuel
  );
}
/** What the depot in reach holds, or where it is paid, what it costs. */
function depotSays({
  fuel,
  purse,
  cost = 0,
  pays = 0,
}: NonNullable<Snapshot["depotHas"]>) {
  if (!purse) return `The depot has ${fmtKg(fuel)}`;
  const n = (x: number) => Math.floor(x).toLocaleString("en");
  return `You have ${n(purse.credits)} credits. Filling up costs ${n(cost)}; pumping it all out pays ${n(pays)}`;
}
function pumpRows(i: number): MenuRow[] {
  const seg = (k: number) => craft.parts[k].pool;
  const me = craft.parts[i];
  if (
    !pumpable(i) ||
    !craft.parts.some(
      (_, k) => seg(k) !== me.pool && pumpable(k) && alike(i, k),
    )
  )
    return [];
  // In a headset tanks can't be chosen together, so the ship page's menu offers every other one (one of each stage).
  const others = (
    vr?.on
      ? craft.pools.flatMap((_, pool) => {
          const k = craft.parts.findIndex(
            (p, n) => p.pool === pool && pumpable(n),
          );
          return k < 0 ? [] : [k];
        })
      : [
          ...tankMenus.filter((m) => m.menu.isOpen).map((m) => m.part),
          ...chosen.tab.chosen,
        ]
  ).filter(
    (k, n, all) =>
      all.indexOf(k) === n &&
      craft.parts[k] &&
      seg(k) !== me.pool &&
      pumpable(k) &&
      alike(i, k),
  );
  if (!others.length)
    return [
      {
        kind: "info",
        text: "Choose another such tank too, to fill one from the other",
      },
    ];
  return others.map((part) => {
    const p = craft.parts[part];
    const on = !!snap!.flows?.some(
      (f) => seg(f.from) === p.pool && seg(f.to) === me.pool,
    );
    return {
      kind: "toggle",
      label: `Fill from ${p.ship && p.ship !== me.ship ? p.ship : partDef(p.def).short}`,
      on,
      act: () => send({ type: "transfer", from: part, to: i, on: !on }),
    };
  });
}

/** The parachutes there are to open: still packed, with air to open in, and off the ground. */
export const chutesShut = (s: Snapshot) =>
  s.ground ||
  s.mode === "landed" ||
  s.mode === "destroyed" ||
  !BODIES[s.body].atmosphere
    ? []
    : craft.chutes.filter((c, i) => onShip(c.part) && s.chutes[i] === 0);
export function openChutes() {
  if (snap && !refused())
    for (const c of chutesShut(snap)) send({ type: "chute", part: c.part });
}

/** The solar panels that fold, still on the ship. */
const panelParts = () =>
  craft.parts.flatMap((p, i) => {
    const d = partDef(p.def);
    return d.power?.source === "sun" && d.modules?.deploy && onShip(i)
      ? [i]
      : [];
  });
export const panelOpen = (i: number) => !!snap?.mods?.[i]?.deploy?.open;
export function panelsOpen(): boolean | null {
  const all = panelParts();
  return all.length ? all.some(panelOpen) : null;
}

/** Every panel at once: fold them if any is open, else open all that can be here (a ground array only on the ground). */
export function panels() {
  if (!snap || snap.mode === "destroyed" || refused()) return;
  const all = panelParts();
  const on = !all.some(panelOpen);
  if (!all.length) return showMsg("No folding solar panels on this ship");
  const move = all.filter((i) =>
    on
      ? snap!.ground || !partDef(craft.parts[i].def).modules!.deploy.grounded
      : panelOpen(i),
  );
  if (!move.length)
    return showMsg("Ground solar arrays only open on the ground");
  for (const part of move)
    send({ type: "module", part, module: "deploy", action: "toggle", on });
  showMsg(on ? "Solar panels opening" : "Solar panels folding");
}

/** The wings with flaps, by the ship: it is asked every frame. */
const flapped = new WeakMap<typeof craft, number[]>();
/** Those still on it. */
function flapParts() {
  let all = flapped.get(craft);
  if (!all) flapped.set(craft, (all = flapsOf(craft)));
  return all.filter((i) => onShip(i));
}
/** How far out the farthest out of them is put, degrees; null: there are none. */
export function flapsOut(): number | null {
  const all = flapParts();
  if (!all.length) return null;
  return Math.max(
    0,
    ...all.map((i) => {
      const flap = snap?.mods?.[i]?.flap;
      return flap?.out ? flap.angle : 0;
    }),
  );
}
/**
 * The flaps of all its wings together, a step out or in (aero.ts FLAP_STEPS), from wherever the farthest out of them stands: it sets
 * what each wing's own menu sets, so either goes on from the other. now: where they stand, for a lever that has moved them since the
 * ship last told.
 */
export function stepFlaps(down: boolean, now = flapsOut() ?? 0) {
  if (!snap || snap.mode === "destroyed" || refused()) return;
  const to = down
    ? FLAP_STEPS.find((x) => x > now)
    : [...FLAP_STEPS].reverse().find((x) => x < now);
  if (to !== undefined) setFlaps(to);
}
/** The flaps of all its wings out by so many degrees (0: in). False: it has none. */
export function setFlaps(to: number): boolean {
  const all = flapParts();
  for (const part of all) {
    const does = { type: "module", part, module: "flap" } as const;
    if (to) send({ ...does, action: "angle", on: true, value: to });
    send({ ...does, action: "out", on: to > 0 });
  }
  return all.length > 0;
}

/** What opens to let something in or out, still on the ship: cargo bays, and the nose cover of a docking port. */
const doorParts = () =>
  craft.parts.flatMap((p, i) => {
    const d = partDef(p.def);
    return (d.bay || d.kind === "dock") && d.modules?.deploy && onShip(i)
      ? [i]
      : [];
  });
export function doorsOpen(): boolean | null {
  const all = doorParts();
  return all.length ? all.some(panelOpen) : null;
}
/** Every door at once: shut them all if any is open, else open them all. */
export function cargoDoors() {
  if (!snap || snap.mode === "destroyed" || refused()) return;
  const all = doorParts();
  if (!all.length) return showMsg("No doors to open on this ship");
  const on = !all.some(panelOpen);
  for (const part of all)
    if (panelOpen(part) !== on)
      send({ type: "module", part, module: "deploy", action: "toggle", on });
}

/** Who gets the ore when two ships part. */
export let oreGoes: Keep = "both";
export const setOreGoes = (v: typeof oreGoes) => (oreGoes = v);
/** A grabber's menu: what it has hold of. */
function clawRows(i: number): MenuRow[] {
  const j = holding(craft, i);
  if (!j)
    return [
      {
        kind: "info",
        text: magnetic(craft, snap!.mods, i)
          ? "Switch it on and touch a ship slowly"
          : "Open it and touch a ship slowly",
      },
    ];
  const other = craft.parts[i === j.part ? j.parent : j.part].ship;
  return [
    { kind: "info", text: `Holding ${other ?? "a ship"}` },
    {
      kind: "button",
      label: "Let go",
      act: () => {
        partMenu.hide();
        void undock(j.part);
      },
    },
  ];
}
function dockRows(i: number): MenuRow[] {
  // (another agency's: trade, no fuel row of the headset's)
  const theirs = online?.dock.portRows(i);
  if (theirs?.length) return theirs.map((r) => ({ ...r, more: true }));
  const j = craft.joints.find(
    (j) =>
      j.claw === undefined &&
      (j.part === i || j.parent === i) &&
      onShip(j.part),
  );
  if (!j) {
    const free = freePorts(craft, snap!).some((p) => p.part === i);
    return [
      {
        kind: "info",
        text: free
          ? "Free: bring another ship's port up to it"
          : covered(craft, snap!, i)
            ? "Cover closed: open it to dock"
            : "Something is mounted on it",
      },
      ...feedRows(i),
      ...(free
        ? [
            {
              kind: "toggle" as const,
              label: "Fly from this port",
              on: navPort === i,
              act: () => {
                stopDocking();
                navPort = navPort === i ? null : i;
              },
            },
          ]
        : []),
      {
        kind: "toggle",
        label: "Port magnets",
        on: magnets.on,
        act: () => magnets.flip(),
      },
    ];
  }
  const rest = craft.parts[j.parent].ship ?? "";
  const rows: MenuRow[] = [
    { kind: "info", text: `Docked with ${i === j.part ? rest : j.name}` },
  ];
  if (Object.values(snap!.stores?.kg ?? {}).some((kg) => kg > 0.5)) {
    rows.push({
      kind: "choice",
      more: true,
      label: "Ore goes to",
      value: oreGoes,
      options: [
        { id: "both", name: "Both, by room" },
        { id: "rest", name: rest },
        { id: "other", name: j.name },
      ],
      set: (v) => {
        oreGoes = v as Keep;
      },
    });
  }
  rows.push(...feedRows(j.part), {
    kind: "button",
    label: "Undock",
    act: () => {
      partMenu.hide();
      void undock(j.part);
    },
  });
  return rows;
}

/** In a pod's menu: the joints of its own ship, as the ports themselves can be hard to get at. */
const undockRows = (i: number): MenuRow[] => [
  ...(online?.dock.undockRows() ?? []),
  ...craft.joints.flatMap((j): MenuRow[] => {
    const a = craft.parts[j.part].ship ?? "";
    const b = craft.parts[j.parent].ship ?? "";
    const me = craft.parts[i].ship;
    return onShip(j.part) && (me === a || me === b)
      ? [
          {
            kind: "button",
            label:
              j.claw === undefined
                ? `Undock from ${me === a ? b : a}`
                : `Let go of ${craft.parts[j.claw === j.part ? j.parent : j.part].ship}`,
            act: () => {
              partMenu.hide();
              void undock(j.part);
            },
          },
        ]
      : [];
  }),
];
const fmtT = (kg: number) => `${(kg / 1000).toFixed(kg < 10_000 ? 2 : 1)} t`;

/** An amount that runs out or fills, with its bar: green over a quarter, red under a tenth. */
const amountRow = (
  label: string,
  value: string,
  level: number,
  about?: string[],
): MenuRow => ({
  kind: "value",
  about,
  label,
  value,
  level,
  tone: level > 0.25 ? "good" : level < 0.1 ? "bad" : "warn",
});

/** What a part does with electricity, and how the ship's battery stands. */
function powerRows(i: number, b: NonNullable<Snapshot["power"]>): MenuRow[] {
  const p = powerOf(partDef(craft.parts[i].def));
  const rows: MenuRow[] = [];
  if (!p) return rows;
  const open = snap!.mods?.[i]?.deploy?.at ?? 1;
  if (p.source === "sun") {
    rows.push({
      kind: "info",
      text:
        open < 1
          ? "Makes power when open"
          : b.sun < 0.001
            ? "In shadow: no power"
            : p.face
              ? madeFacing(craft.parts[i], snap!, p.make!, b.sun)
              : `Making ${fmtW(p.make! * b.sun)} (sunlight ${Math.round(b.sun * 100)}%)`,
    });
  } else if (p.source === "nuclear")
    rows.push({ kind: "info", text: `Making ${fmtW(p.make!)}` });
  else if (p.source === "fuel") {
    rows.push({
      kind: "info",
      text:
        (snap!.prop[craft.parts[i].pool] ?? 0) > 0
          ? `Up to ${fmtW(p.make!)}, as the battery needs it`
          : "Its stage is out of propellant",
    });
  }
  if (p.store || p.make) {
    const net = b.make - b.use;
    const part = b.charge / b.cap;
    const all = b.grid ? b.grid.all : b.cap;
    const also = b.grid
      ? `With ${b.grid.ships} ship${b.grid.ships > 1 ? "s" : ""} on it`
      : b.dead
        ? "Flat"
        : net < -0.5
          ? `${fmtLast(b.charge / -net)} left`
          : "";
    rows.push(
      amountRow(
        b.grid ? `Shared battery at ${b.grid.name}` : "Ship's battery",
        `${fmtWh(part * all)} of ${fmtWh(all)}`,
        part,
      ),
    );
    if (also) rows.push({ kind: "info", text: also });
    // (on a shared grid both figures are this ship's share of it; what comes by beam is in the one, what goes out in the other)
    rows.push({
      kind: "value",
      label: b.grid ? "Its share: making" : "Making",
      value: fmtW(b.make),
    });
    if (b.beam && b.beam > 0)
      rows.push({
        kind: "info",
        text: `${fmtW(b.beam)} of that comes by beam`,
      });
    rows.push({
      kind: "value",
      label: b.grid ? "Its share: using" : "Using",
      value: fmtW(b.use),
    });
    if (b.beam && b.beam < 0)
      rows.push({
        kind: "info",
        text: `${fmtW(-b.beam)} of that goes out by beam`,
      });
  }
  return rows;
}

// ---- Action buttons (src/modules/buttons.ts): the acts are on the parts of `flown`, which are those of `craft`, in the same order -----
export const usable = (i: number, a: PartAct) => {
  if (!snap || snap.mode === "destroyed" || !onShip(i)) return false; // staged away: skipped
  const p = craft.parts[i];
  const d = partDef(p.def);
  switch (a.k) {
    case "engine":
      return craft.engines.some((e) => e.part === i && e.throttleable);
    case "mode":
      return craft.engines.some(
        (e) =>
          e.part === i && !!e.modes && (!!a.to || modeOf(e.modes, a.v, 0) >= 0),
      );
    case "lamp":
      return d.kind === "pod" || d.kind === "light";
    case "chute":
      return d.kind === "chute";
    case "stage":
      return (
        (d.kind === "decoupler" || d.kind === "radial") &&
        craft.segments[cutSeg(craft, i)].detach >= snap.stageIdx
      );
    default:
      return (
        hasStep(a.k) ||
        (hasModuleAct(d, a) && !!snap.mods?.[i]?.[splitKey(a.k)!.module])
      );
  }
};

/** The design changed in flight: saved, and still so after a restart at the launch pad. */
function keepDesign() {
  if (
    live.world.revert &&
    live.world.revert.vessel === live.active?.id &&
    main.sameParts(live.world.revert.craft, flown)
  ) {
    live.world.revert.craft = honest(flown);
  }
  void noteFlight();
}

let keeping = 0;
/** The same, once whoever changes it is done: a slider goes through many. */
export function keepSoon() {
  clearTimeout(keeping);
  keeping = window.setTimeout(keepDesign, 500);
}
/** A thruster block's limits by the ways of the ship; its symmetric copies', each by the nozzles it has that way, go along. */
function thrusterRows(i: number, states: ModuleStates): MenuRow[] {
  const p = craft.parts[i];
  const dirs = jetDirs(p.def, p);
  return jetRows(
    (a, sign) => nozzlesFor(dirs, a, sign)[0],
    (k) => jetLimit(states, k),
    (a, sign, value) =>
      craft.parts.forEach((q, part) => {
        if (part !== i && !(p.sym && q.sym === p.sym && q.def === p.def))
          return;
        for (const k of nozzlesFor(jetDirs(q.def, q), a, sign))
          send({
            type: "module",
            part,
            module: "thrusters",
            action: `n${k}`,
            on: true,
            value,
          });
      }),
  );
}
/** A solid motor's thrust limit, its symmetric copies' too. */
function solidLimit(i: number): MenuRow {
  const e = craft.engines.find((x) => x.part === i)!;
  const p = flown.parts[i];
  return limitRow(
    engineNow(i).limit,
    (limit) =>
      flown.parts.forEach((q, part) => {
        if (q === p || (p.sym && q.sym === p.sym && q.part === p.part))
          send({ type: "engine", part, limit }); // (too late: the flight says so)
      }),
    e.throttleMin,
  );
}

/** Where an action of part i is on the buttons; the part's symmetric copies go along. */
function bindOf(i: number, k: string, v?: number | string): Bind {
  const p = flown.parts[i];
  return {
    on: buttonOf(p, k),
    set: (b) => {
      setAct(
        flown.parts.filter(
          (q) => q === p || (!!p.sym && q.sym === p.sym && q.part === p.part),
        ),
        k,
        b,
        v,
      );
      keepDesign();
    },
  };
}

/** The names of the buttons that part i is on, to change. */
function buttonNames(i: number): MenuRow[] {
  return [
    ...new Set(
      actsOf(flown.parts[i])
        .filter((a) => usable(i, a))
        .map((a) => a.b),
    ),
  ]
    .sort((a, b) => a - b)
    .map((n): MenuRow => ({
      kind: "text",
      label: `Button ${n} name`,
      names: true,
      value: flown.labels?.[n] ?? "",
      max: 12,
      set: (t) => {
        const name = cleanLabel(t);
        const l = { ...flown.labels };
        if (name) l[n] = name;
        else delete l[n];
        if (Object.keys(l).length) flown.labels = l;
        else delete flown.labels;
        keepDesign();
      },
    }));
}

let feedRows!: (i: number) => MenuRow[];
let fuelUseRows!: (i: number) => MenuRow[];
export function pressButton(n: number) {
  if (snap && snap.mode !== "destroyed" && !refused()) pressNow(n, usable);
}

// ---- Part menu, continued: pod and seat rows, and the menu of one part (partMenuFor) ----

/** A packed survival pod that has filled out as far as it does on the ship. */
const inflated = (i: number) => (snap?.mods?.[i]?.deploy?.at ?? 0) >= 1;

const SEAL = "Seal the pod and let go";
const CAST_OFF = "Cast off the raft";
const INFLATE = "Inflate the survival pod";
/** The button that lets an inflated pod or raft go. */
const letsGo = (r: MenuRow) =>
  r.kind === "button" && (r.label === SEAL || r.label === CAST_OFF);

/** Getting a crew into a packed pod, and letting it go. */
function podRows(i: number): MenuRow[] {
  const all = snap!.crew.aboard;
  const seats = partDef(craft.parts[i].def).crew!.seats;
  const inside = all.filter((c) => c.part === i);
  if (!inflated(i))
    return [
      { kind: "info", text: `Inflate it to move up to ${seats} crew in` },
    ];
  const move = (label: string, id: string, part: number): MenuRow => ({
    kind: "button",
    label,
    act: () => send({ type: "seat", id, part }),
  });
  const free = craft.parts.findIndex((p, k) => {
    const d = partDef(p.def);
    return (
      k !== i &&
      !!d.crew &&
      !d.crew.sit &&
      !d.inflates &&
      onShip(k) &&
      all.filter((c) => c.part === k && c.seat >= 0).length < d.crew.seats
    );
  });
  const isRaft = isAdrift(partDef(craft.parts[i].def).inflates);
  const rows: MenuRow[] = [
    {
      kind: "info",
      text: inside.length
        ? `Aboard: ${inside.map((c) => c.name).join(", ")}`
        : "Nobody in it",
    },
  ];
  if (inside.length < seats) {
    for (const c of all) {
      if (c.part !== i && !partDef(craft.parts[c.part].def).crew?.sit) {
        rows.push(
          move(`${c.name}: into the ${isRaft ? "raft" : "pod"}`, c.id, i),
        );
      }
    }
  }
  if (free >= 0)
    for (const c of inside) rows.push(move(`${c.name}: back out`, c.id, free));
  if (inside.length) {
    rows.push({
      kind: "button",
      label: isRaft ? CAST_OFF : SEAL,
      act: () => {
        partMenu.hide();
        void sealPod(i);
      },
    });
  }
  return rows;
}

/** In a cabin's menu: the pods aboard, as a canister is hard to get at in a hurry. */
const cabinPodRows = (): MenuRow[] =>
  craft.parts.flatMap((p, k): MenuRow[] => {
    if (!partDef(p.def).inflates || !onShip(k)) return [];
    return snap!.mods?.[k]?.deploy?.open
      ? podRows(k)
      : [
          {
            kind: "button",
            label: INFLATE,
            act: () =>
              send({
                type: "module",
                part: k,
                module: "deploy",
                action: "toggle",
                on: true,
              }),
          },
        ];
  });

/** Out of the ship through its hatch, from a menu. */
const goOut = (id: string) => {
  partMenu.hide();
  evaSelect(id);
};
const seats = (): Seats => ({
  snap: snap!,
  inflated,
  outWord,
  goOut,
  seat: (id, part, seat) => {
    partMenu.hide();
    send({ type: "seat", id, part, seat });
  },
});
/** What it holds, where that can be changed in flight (on a ship that counts its fuel by kind). */
function heldRows(i: number): MenuRow[] {
  const id = flown.parts[i]?.part;
  const { versions } = partDef(craft.parts[i].def);
  if (!id || !versions || !craft.told) return [];
  const now = chosenOf(versions, picksOf(id));
  const rows = Object.entries(versions).flatMap(([c, x]): MenuRow[] =>
    x.inFlight
      ? [
          {
            kind: "choice",
            label: x.name,
            value: now[c],
            options: Object.entries(x.options).map(([o, y]) => ({
              id: o,
              name: y.name,
            })),
            set: (o) => {
              if (o !== now[c] && !refused()) void changeHeld(i, c, o);
            },
            about: ["Changing it throws out what no longer fits"],
          },
        ]
      : [],
  );
  return rows;
}
/** Each part's kg in one state of the ship: weighed once, however many panes ask. */
let weights: { s: Snapshot; c: typeof craft; kg: Map<number, number> };
function kgOfPart(s: Snapshot, i: number) {
  if (weights?.s !== s || weights.c !== craft) {
    const aboard = {
      prop: s.prop,
      tank: s.tank,
      rcsProp: s.mono,
      stores: s.stores?.kg,
      inv: s.inv,
      worn: s.worn,
    };
    const parts = partsAboard(craft, aboard, onShip);
    weights = { s, c: craft, kg: new Map(parts.map((x) => [x.part, x.at.m])) };
  }
  return weights.kg.get(i);
}

export function partMenuFor(i: number, hatch = false) {
  const p = craft.parts[i];
  const d = partDef(p.def);
  const s = snap!;
  // The sections, in the order they are shown. Among the actions: those that can't be taken back after the others, then what every part may have.
  const identity: MenuRow[] = [];
  const state: MenuRow[] = [];
  const main: MenuRow[] = [];
  const resources: MenuRow[] = [];
  const setup: MenuRow[] = [];
  const crew: MenuRow[] = [];
  const details: MenuRow[] = [];
  const actions: MenuRow[] = [];
  const last: MenuRow[] = [];
  const always: MenuRow[] = [];
  const buttons: MenuRow[] = [];
  const spec = (label: string, value: string) =>
    details.push({ kind: "value", label, value });
  switch (d.kind) {
    case "tank": {
      const pool = craft.pools[p.pool];
      const left = s.prop[p.pool] ?? 0;
      const full = roomOf(craft, p.pool, (k) => lostIn(s.switches).has(k)) || 1;
      const pumps = pumpRows(i);
      const notes = [
        ...(pool.cap > 0 ? ["Shared by the tanks of this stage"] : []),
        ...pumps.flatMap((r) => (r.kind === "info" ? [r.text] : [])),
      ];
      state.push(
        amountRow(
          "Propellant",
          `${fmtT(left)} of ${fmtT(full)}`,
          left / full,
          notes.length ? notes : undefined,
        ),
      );
      resources.push(
        ...pumps.filter((r) => r.kind !== "info"),
        ...fuelUseRows(i).map((r): MenuRow =>
          r.kind === "slider" ? { ...r, stepper: true, of: String(i) } : r,
        ),
      );
      break;
    }
    case "engine":
    case "solid": {
      const e = craft.engines.find((x) => x.part === i);
      if (!e) break;
      if (e.modes) {
        const now = e.mode ?? 0;
        setup.push({
          kind: "choice",
          label: "Mode",
          value: e.auto ? AUTO : e.modes[now].id,
          options: [
            ...(switches(d.engine) ? [{ id: AUTO, name: "Automatic" }] : []),
            ...e.modes.map((m) => ({ id: m.id, name: m.name })),
          ],
          bind: bindOf(i, "mode", e.modes[now].id),
          set: (id) =>
            send({
              type: "engineMode",
              part: i,
              mode: id === AUTO ? -1 : e.modes!.findIndex((m) => m.id === id),
            }),
        });
      }
      spec(
        "Thrust",
        e.air
          ? `${+(e.thrustVac / 1000).toFixed(1)} kN`
          : `${(e.thrustVac / 1000).toFixed(0)} kN vac`,
      );
      if (e.air)
        details.push({ kind: "info", text: "Standing still at sea level" });
      if (e.watts)
        details.push({ kind: "info", text: `${fmtW(e.watts)} electric` });
      if (!e.air) spec("Isp", `${e.ispSL.toFixed(0)}/${e.ispVac.toFixed(0)} s`);
      else if (e.air.fuel !== false) spec("Isp", `${e.ispVac} s`);
      if (e.gimbal > 0) {
        const g = s.gimbal?.[craft.engines.indexOf(e)];
        const now = g ? Math.hypot(g[0], g[1]) : 0;
        spec(
          "Thrust vectoring",
          `±${(e.gimbal * 57.2958).toFixed(0)}°${now > 1e-4 ? ` · now ${(now * 57.2958).toFixed(1)}°` : ""}`,
        );
      } else
        details.push({
          kind: "info",
          text: "Fixed nozzle: no thrust vectoring",
        });
      if (e.throttleable && e.throttleMin) {
        if (e.throttleMin >= 1)
          details.push({
            kind: "info",
            text: "On or off: it doesn't throttle",
          });
        else spec("Throttles down to", `${Math.round(e.throttleMin * 100)}%`);
      }
      if (e.nuclear)
        details.push({
          kind: "info",
          text: `Each stop lets out up to ${Math.round(engineMdot(e) * e.nuclear.cool)} kg of propellant to cool the reactor. Keep people away from its sides while it runs`,
        });
      if (e.starts) {
        const left = snap!.engStarts?.[craft.engines.indexOf(e)] ?? e.starts;
        spec("Starts left", `${left} of ${e.starts}`);
      }
      if (e.throttleable) {
        const { on, limit, least } = engineNow(i);
        const set = (to: { on?: boolean; limit?: number; least?: number }) =>
          send({ type: "engine", part: i, ...to });
        main.push(
          {
            kind: "toggle",
            label: "Engine",
            on,
            act: () => set({ on: !on }),
            bind: bindOf(i, "engine"),
          },
          limitRow(limit, (to) => set({ limit: to }), undefined, {
            value: Math.min(least, limit),
            set: (to) => set({ least: to }),
          }),
        );
      } else {
        if (s.unflown) main.push(solidLimit(i));
        main.push({
          kind: "info",
          text: "Solid motor: burns to the end once lit",
        });
      }
      break;
    }
    case "mono":
    case "rcs":
      if (s.rcs) {
        main.push({
          kind: "toggle",
          label: "RCS",
          on: s.rcs.on,
          act: () => send({ type: "rcs" }),
        });
        state.push(
          amountRow(
            "Monopropellant",
            `${Math.round(s.rcs.frac * 100)}%`,
            s.rcs.frac,
            d.kind === "mono" ? ["Shared by all the RCS thrusters"] : undefined,
          ),
        );
      } else if (d.kind === "rcs")
        state.push({ kind: "info", text: "No monopropellant aboard" });
      break;
    case "dock":
      // (theirs too, where another agency's ship is on it: what is said, undocking, and what can be traded)
      for (const [n, r] of dockRows(i).entries()) {
        // (the first says how the port is; a later note, but for a second "Docked with", is about the rows beside it)
        if (r.kind === "info" && (!n || r.text.startsWith("Docked with ")))
          state.push(r);
        else if (r.kind === "button" && r.label === "Undock") last.push(r);
        else if (
          r.kind === "toggle" &&
          (r.label === "Fly from this port" || r.label === "Port magnets")
        )
          main.push(r);
        else resources.push(r);
      }
      break;
    case "pod":
    case "light":
      main.push({
        kind: "toggle",
        label: "Lights",
        on: lightsNow(),
        act: flipLights,
        bind: bindOf(i, "lamp"),
      });
      if (d.kind === "pod" && s.rcs) {
        main.push(
          {
            kind: "toggle",
            label: "RCS",
            on: s.rcs.on,
            act: () => send({ type: "rcs" }),
          },
          {
            kind: "toggle",
            label: "Gentle near other ships",
            on: gentle.on,
            act: () => gentle.flip(),
          },
        );
      }
      if (d.kind === "pod") {
        main.push(...shieldRows());
        last.push(...undockRows(i));
        for (const r of cabinPodRows())
          if (r.kind === "button" && r.label === INFLATE) actions.push(r);
          else if (letsGo(r)) last.push(r);
          else crew.push(r);
      }
      break;
    case "chute": {
      const ci = craft.chutes.findIndex((c) => c.part === i);
      const f = s.chutes[ci] ?? 0;
      if (f < 0)
        state.push({
          kind: "info",
          text:
            f === -3
              ? "Tangled: only a spacewalk frees it"
              : f === -2
                ? "Cut"
                : "Torn",
        });
      else if (f >= CHUTE_LEAST)
        state.push({
          kind: "value",
          label: "Open",
          value: `${Math.round(f * 100)}%`,
          level: f,
        });
      else if (f > 0)
        state.push({ kind: "info", text: "Loose: no air fills it" });
      // (deployed once: on and dim from then, and nothing packs it from here)
      if (f >= 0)
        main.push({
          kind: "toggle",
          label: "Deploy parachute",
          on: f > 0,
          disabled: f > 0,
          act: () => send({ type: "chute", part: i }),
          ...(f === 0 && { bind: bindOf(i, "chute") }),
        });
      break;
    }
    case "decoupler":
    case "radial": {
      const k = craft.segments[cutSeg(craft, i)].detach;
      main.push(...feedRows(i));
      if (k >= 0) {
        state.push({ kind: "info", text: `Fires at stage ${k + 1}` });
        if (k === s.stageIdx) {
          last.push({
            kind: "button",
            label: "Decouple now (next stage)",
            act: () => send({ type: "stage" }),
            bind: bindOf(i, "stage"),
          });
        } else if (k > s.stageIdx) {
          buttons.push({
            kind: "bind",
            label: "Decouple (next stage)",
            bind: bindOf(i, "stage"),
          });
        }
      }
      break;
    }
  }
  // What is left of the ablator on its underside.
  const shield = ablatorOf(d) * faceArea(d);
  if (shield > 0) {
    const left = Math.max(0, shield - (s.worn?.[i] ?? 0) * faceArea(d));
    // (a capsule's thin layer is a few kg)
    const kg = (x: number) => (shield < 10 ? `${x.toFixed(1)} kg` : fmtKg(x));
    state.push(
      amountRow("Ablator", `${kg(left)} of ${kg(shield)}`, left / shield),
    );
  }
  resources.push(...heldRows(i));
  // (from here to the depot's: no fuel or propellant row)
  const fuels = resources.length;
  if (d.inflates)
    for (const r of podRows(i)) {
      if (r.kind === "info") state.push(r);
      else if (letsGo(r)) last.push(r);
      else actions.push(r);
    }
  else if (d.unfolds && !inflated(i))
    state.push({
      kind: "info",
      text: `Open, it has room for ${d.crew!.seats} crew`,
    });
  else if (d.crew) {
    for (const r of seatRows(i, d, seats()))
      // (the air is the cabin's: how it stands)
      if (r.kind === "info" && r.text.startsWith("Air for ")) state.push(r);
      else crew.push(r);
    if (!d.crew.sit) crew.push(...boardMenu(i, d));
  }
  if (hasInside(d)) {
    for (const c of s.crew.aboard.filter(
      (c) => c.part === i && !isGuest(c.id),
    )) {
      crew.push({
        kind: "button",
        label: `${c.name}: float about`,
        act: () => startFloat(c.id),
      });
    }
  }
  // (a press on the hatch: whoever can go out through it comes first)
  if (hatch && d.crew && !d.inflates) {
    const inside = s.crew.aboard.filter((c) => c.part === i && !isGuest(c.id));
    hatchRows(crew, inside, goOut, outWord());
    state.unshift(...crew.splice(0, 1 + Math.max(1, inside.length)));
  }
  identity.push(
    ...faultRows(craft.parts, i).map((r) => ({ ...r, tone: "bad" as const })),
  );
  const broken = s.broken.includes(i);
  const still = broken && !isComputer(d);
  if (broken) {
    identity.push({ kind: "info", text: brokenText(d), tone: "bad" });
    if (isComputer(d)) {
      for (const c of s.crew.aboard) {
        if (
          canMend(c, "scientist") &&
          !partDef(craft.parts[c.part].def).crew?.sit
        ) {
          actions.push({
            kind: "button",
            label: `${c.name}: mend the computer`,
            act: () => {
              partMenu.hide();
              send({ type: "mend", id: c.id, part: i });
            },
          });
        }
      }
    }
  }
  if (s.power && !still) state.push(...powerRows(i, s.power));
  const work = s.works?.[i];
  for (const text of work?.text ?? []) state.push({ kind: "info", text });
  const lends = work ? workForRows(s, work.rates) : [];
  for (const store of Object.keys(d.holds ?? {})) {
    const here = Object.entries(s.stores?.kg ?? {}).filter(
      ([id, kg]) => kg > 0.5 && RESOURCES.get(id)?.store === store,
    );
    state.push({
      kind: "info",
      text: `${fmtKg(here.reduce((m, [, kg]) => m + kg, 0))} of ${STORES.get(store) ?? store} aboard, room for ${fmtKg(s.stores?.room[store] ?? 0)}`,
    });
    const base =
      s.mode === "landed"
        ? baseBy(s.body, norm(atBody(BODIES[s.body], s.t, s.r)))
        : undefined;
    if (base && takesMaterial(base)) {
      for (const [id, kg] of here) {
        if (id === MATERIAL) {
          resources.push({
            kind: "button",
            label: `Unload ${fmtKg(kg)} at ${base.name}`,
            act: () =>
              send({
                type: "dump",
                resource: id,
                to: { id: base.id, name: base.name },
              }),
          });
        }
      }
    }
    const free =
      (s.stores?.room[store] ?? 0) - here.reduce((m, [, kg]) => m + kg, 0);
    const site = base && live.world.sites.find((x) => x.id === base.id);
    const there =
      site && store === RESOURCES.get(MATERIAL)!.store
        ? Math.min(free, left(live.world.stock?.[site.id], site.built))
        : 0;
    if (site && there > 0.5) {
      resources.push({
        kind: "button",
        label: `Load ${fmtKg(there)} from ${site.name}`,
        act: () => {
          const kg = Math.min(
            there,
            left(live.world.stock?.[site.id], site.built),
          );
          if (loading === simGen || !(kg > 0)) return;
          setLoading(simGen);
          send({
            type: "load",
            resource: MATERIAL,
            kg,
            from: { id: site.id, name: site.name },
          });
        },
      });
    }
    if (store === RESOURCES.get(GOODS)!.store) {
      resources.push(
        ...goodsMenu(
          free,
          s.stores?.kg[MATERIAL] ?? 0,
          s.stores?.kg[GOODS] ?? 0,
        ),
      );
    }
    for (const [id, kg] of here) {
      last.push({
        kind: "button",
        label: `Throw out ${fmtKg(kg)} of ${RESOURCES.get(id)!.name.toLowerCase()}`,
        act: () => send({ type: "dump", resource: id }),
      });
    }
  }
  if (claws(d))
    for (const r of clawRows(i))
      if (r.kind === "button") last.push(r);
      else state.push(r);
  if (s.mods?.[i] && !still) {
    // (What a grabber has hold of is let go above.)
    const { deploy, ...rest } = d.modules ?? {};
    const held = !!deploy && claws(d) && !!holding(craft, i);
    for (const r of moduleRows(
      held ? { ...d, modules: rest } : d,
      s.mods[i],
      (module, action, on, value) => {
        if (module === "sample" && action === "open") {
          jobSound(d.modules?.sample?.take === "ground" ? "scoop" : "bottle");
        }
        send({ type: "module", part: i, module, action, on, value });
      },
      (k, v) => bindOf(i, k, v),
    ))
      ({ state, main, setup, details, actions, buttons })[
        r.section as "main"
      ].push(r);
    if (s.mods[i].thrusters?.on) main.push(...thrusterRows(i, s.mods[i]));
  }
  main.push(...lends);
  const depot = resources.length;
  if (s.depot) {
    const held = s.depotHas;
    if (held) resources.push({ kind: "info", text: depotSays(held) });
    resources.push(
      s.depot === "full"
        ? { kind: "info", text: "Fuel depot: all full" }
        : {
            kind: "toggle",
            label: "Fill up from the depot",
            on: s.depot === "filling",
            act: () => send({ type: "fill", on: s.depot !== "filling" }),
          },
    );
    if (held)
      resources.push({
        kind: "toggle",
        label: "Pump into the depot",
        on: held.into,
        act: () => send({ type: "fill", on: !held.into, into: true }),
      });
  }
  const build = buildHereLabel();
  if (build)
    always.push({ kind: "button", label: build, act: () => void buildHere() });
  always.push(...inventoryRow(s, null, i)); // (only where somebody can reach a locker)
  always.push(...seeThroughRow(rocket, i, d));
  buttons.push(...buttonNames(i));
  uiHooks.emit("partMenuFor", { index: i, part: d });
  // (one mod's stay together: with a heading or a control among them, all are Main control. The headset's Size is the builder's: theirs is main)
  const theirs: MenuRow[] = readValues("part_menu").flatMap((v) => {
    const rows = v.rows[i] ?? [];
    const notes = rows.every(
      (r) => r.section || r.kind === "info" || r.kind === "value",
    );
    return rows.map((r) => ({
      ...r,
      section:
        r.section === "size"
          ? "main"
          : (r.section ?? (notes ? "state" : "main")),
    }));
  });
  // (in its section, after the game's own; one that names none of these is at the foot)
  const lists: Record<string, MenuRow[]> = {
    identity,
    state,
    main,
    resources,
    setup,
    crew,
    details,
    actions: always,
    buttons,
  };
  const elsewhere: MenuRow[] = [];
  for (const r of theirs)
    (Object.hasOwn(lists, r.section!) ? lists[r.section!] : elsewhere).push(r);
  // (a gap under Crew and Details, so the actions aren't read as theirs; a space, or the headset draws nothing)
  if (
    (crew.length || details.length) &&
    actions.length + last.length + always.length
  )
    actions.unshift({ kind: "heading", text: " " });
  if (crew.length)
    crew.unshift(
      crewHead(d.kind, s.crew.aboard.filter((c) => c.part === i).length),
    );
  if (details.length) details.unshift(detailsHead(d.kind));
  const rows = Object.entries({
    identity,
    state,
    main,
    resources,
    setup,
    crew,
    details,
    actions: [...actions, ...last, ...always],
    buttons,
  }).flatMap(([section, list]) =>
    list.map((r, n): MenuRow => ({
      ...r,
      ...(section === "resources" && n >= fuels && n < depot && { more: true }),
      ...(r.kind === "choice" && !theirs.includes(r) && { segmented: true }),
      section,
    })),
  );
  const kg = kgOfPart(s, i);
  return {
    title: d.name,
    sub: p.ship ?? (d.name.startsWith(d.short) ? "" : d.short),
    mass: kg === undefined ? undefined : headT(kg),
    rows: rows.concat(elsewhere),
  };
}

/** For a drill or converter that makes material or propellant, at a base: the whole ship may work for the base. */
function workForRows(s: Snapshot, rates: Record<string, number>): MenuRow[] {
  const v = live.active;
  const base =
    s.mode === "landed"
      ? baseBy(s.body, norm(atBody(BODIES[s.body], s.t, s.r)))
      : undefined;
  const makes = Object.entries(rates).some(
    ([id, r]) =>
      !(r < 0) &&
      (id === MATERIAL || id === PROPELLANT || kindOk(id, () => true)),
  );
  if (!v || !base || !(makes || v.lends)) return [];
  const row: MenuRow = {
    kind: "toggle",
    label: `Work for ${base.name}`,
    on: !!v.lends,
    act: () => {
      if (v.lends) delete v.lends;
      else v.lends = true;
      live.keep();
    },
  };
  return v.lends
    ? [row, { kind: "info", text: "It does, once you fly something else" }]
    : [row];
}

export function wirePartMenus(hooks: PartMenusHooks) {
  main = hooks;
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startPartMenus() {
  setPartMenu(PartMenu.shared);
  onFlight(() => {
    setNavPort(null);
    partMenu.hide();
    closeTanks();
  }, "here");
  ({ feedRows } = feedMenu({
    craft: () => craft,
    flown: () => flown,
    set: () => snap!.switches,
    tell: (m) => send(m),
  }));
  ({ fuelUseRows } = fuelUseMenu({
    craft: () => craft,
    flown: () => flown,
    set: () => snap!.switches,
    tell: (m) => send(m),
  }));
}
