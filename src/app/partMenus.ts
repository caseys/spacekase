/**
 * The menu of a part in flight: its rows, the pods' and seats', and the action buttons on it. main.ts hands in what it takes (wirePartMenus).
 */
import {
  honest,
  type Craft,
  attachedAt,
  type PartAct,
  inMode,
  isAdrift,
  engineMdot,
} from "../vessel/craft";
import { type MenuRow, PartMenu, type Bind } from "../ui/partMenu";
import { partDef, switches } from "../vessel/catalog";
import { norm } from "../sim/vec";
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
  setLightsOn,
  lightsOn,
  engineCfg,
  simGen,
  setPartMenu,
  tankMenus,
  setTankMenus,
  chosen,
} from "./ctx";
import { send, showMsg, refused, post, onFlight } from "./simLink";
import { online } from "./online";
import { BODIES } from "../sim/bodies";
import { onSimEvent } from "../sim/events";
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
import { setPhCache } from "./targeting";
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
import { baseBy } from "./othersView";
import { goodsMenu, boardMenu } from "./jobs";
import { noteFlight } from "./openWorld";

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
export function onShip(i: number) {
  return attachedAt(craft, craft.parts[i].seg, snap?.stageIdx ?? 0);
}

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
  const others = [
    ...tankMenus.filter((m) => m.menu.isOpen).map((m) => m.part),
    ...chosen.tab.chosen,
  ].filter(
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
  const theirs = online?.dock.portRows(i);
  if (theirs?.length) return theirs;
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
      ...(free
        ? [
            {
              kind: "toggle" as const,
              label: "Navigate from this port",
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
    rows.push({
      kind: "info",
      text: b.grid
        ? `Shared battery at ${b.grid.name} ${Math.round((b.charge / b.cap) * 100)}% of ${fmtWh(b.grid.all)}, with ${b.grid.ships} ship${b.grid.ships > 1 ? "s" : ""} on it`
        : `Ship's battery ${Math.round((b.charge / b.cap) * 100)}% of ${fmtWh(b.cap)}${b.dead ? ", flat" : net < -0.5 ? `, ${fmtLast(b.charge / -net)} left` : ""}`,
    });
    rows.push({
      kind: "info",
      text: `${b.grid ? "Its share: making" : "Making"} ${fmtW(b.make)}, using ${fmtW(b.use)}`,
    });
    if (b.beam)
      rows.push({
        kind: "info",
        text:
          b.beam > 0
            ? `${fmtW(b.beam)} of that comes by beam`
            : `${fmtW(-b.beam)} of that goes out by beam`,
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
        craft.segments[p.seg].detach >= snap.stageIdx
      );
    default:
      return (
        hasStep(a.k) ||
        (hasModuleAct(d, a) && !!snap.mods?.[i]?.[splitKey(a.k)!.module])
      );
  }
};

/** The buttons changed in flight: saved, and still there after a restart at the launch pad. */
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

/** Run engine i in mode k of its own: here, and in the design that is flown (so docking, saves and the next flight keep it), unless it changes by itself. */
export function holdEngineMode(i: number, k: number) {
  const at = craft.engines.findIndex((x) => x.part === i);
  const e = craft.engines[at];
  if (k < 0 || !e?.modes?.[k]) return false;
  craft.engines[at] = inMode(e, k);
  if (e.auto) delete flown.parts[i].mode;
  else if (k || switches(partDef(craft.parts[i].def).engine))
    flown.parts[i].mode = e.modes[k].id;
  else delete flown.parts[i].mode;
  setPhCache(null);
  return true;
}
/** The engines that change by themselves, as the sim has them now: the stages' figures go by it. */
export function followModes(s: Snapshot) {
  s.engMode?.forEach((k, at) => {
    const e = craft.engines[at];
    if (e?.auto && e.mode !== k) holdEngineMode(e.part, k);
  });
}
/** k: the mode the pilot picks, to stay in; -1: it changes by itself. */
function setEngineMode(i: number, k: number) {
  const at = craft.engines.findIndex((x) => x.part === i);
  const e = craft.engines[at];
  if (!e?.modes || (k !== -1 && !e.modes[k])) return;
  craft.engines[at] = { ...e, auto: k === -1 ? true : undefined };
  if (k === -1) delete flown.parts[i].mode;
  else holdEngineMode(i, k);
  send({ type: "engineMode", part: i, mode: k });
  keepDesign();
}
let feedRows!: (i: number) => MenuRow[];
let fuelUseRows!: (i: number) => MenuRow[];
export function pressButton(n: number) {
  if (snap && snap.mode !== "destroyed" && !refused()) pressNow(n, usable);
}

// ---- Part menu, continued: pod and seat rows, and the menu of one part (partMenuFor) ----

/** A packed survival pod that has filled out as far as it does on the ship. */
const inflated = (i: number) => (snap?.mods?.[i]?.deploy?.at ?? 0) >= 1;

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
      label: isRaft ? "Cast off the raft" : "Seal the pod and let go",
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
    if (!partDef(p.def).inflates || !onShip(k) || rocket.torn.has(k)) return [];
    return snap!.mods?.[k]?.deploy?.open
      ? podRows(k)
      : [
          {
            kind: "button",
            label: "Inflate the survival pod",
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
export function partMenuFor(i: number, hatch = false) {
  const p = craft.parts[i];
  const d = partDef(p.def);
  const rows: MenuRow[] = [];
  const s = snap!;
  switch (d.kind) {
    case "tank": {
      const pool = craft.pools[p.pool];
      const left = s.prop[p.pool] ?? 0;
      const full = pool.cap || 1;
      rows.push({
        kind: "info",
        text: `Propellant ${fmtT(left)} of ${fmtT(full)} (${Math.round((left / full) * 100)}%)`,
      });
      if (pool.cap > 0)
        rows.push({ kind: "info", text: "Shared by the tanks of this stage" });
      rows.push(...pumpRows(i), ...fuelUseRows(i));
      break;
    }
    case "engine":
    case "solid": {
      const e = craft.engines.find((x) => x.part === i);
      if (!e) break;
      if (e.modes) {
        const now = snap!.engMode?.[craft.engines.indexOf(e)] ?? e.mode ?? 0;
        rows.push({
          kind: "choice",
          label: "Mode",
          value: e.auto ? AUTO : e.modes[now].id,
          options: [
            ...(switches(d.engine) ? [{ id: AUTO, name: "Automatic" }] : []),
            ...e.modes.map((m) => ({ id: m.id, name: m.name })),
          ],
          bind: bindOf(i, "mode", e.modes[now].id),
          set: (id) => {
            if (refused()) return;
            setEngineMode(
              i,
              id === AUTO ? -1 : e.modes!.findIndex((m) => m.id === id),
            );
          },
        });
      }
      rows.push({
        kind: "info",
        text: e.air
          ? `${+(e.thrustVac / 1000).toFixed(1)} kN standing still at sea level${e.air.fuel === false ? "" : ` · Isp ${e.ispVac} s`}${e.watts ? ` · ${fmtW(e.watts)} electric` : ""}`
          : `${(e.thrustVac / 1000).toFixed(0)} kN vac · Isp ${e.ispSL.toFixed(0)}/${e.ispVac.toFixed(0)} s${e.watts ? ` · ${fmtW(e.watts)} electric` : ""}`,
      });
      if (e.gimbal > 0) {
        const g = s.gimbal?.[craft.engines.indexOf(e)];
        const now = g ? Math.hypot(g[0], g[1]) : 0;
        rows.push({
          kind: "info",
          text: `Gimbal ±${(e.gimbal * 57.2958).toFixed(0)}°${now > 1e-4 ? ` · now ${(now * 57.2958).toFixed(1)}°` : ""}`,
        });
      } else
        rows.push({ kind: "info", text: "Fixed nozzle: no thrust vectoring" });
      if (e.throttleMin)
        rows.push({
          kind: "info",
          text:
            e.throttleMin >= 1
              ? "On or off: it doesn't throttle"
              : `Throttles down to ${Math.round(e.throttleMin * 100)}%`,
        });
      if (e.nuclear)
        rows.push({
          kind: "info",
          text: `Each stop lets out up to ${Math.round(engineMdot(e) * e.nuclear.cool)} kg of propellant to cool the reactor. Keep people away from its sides while it runs`,
        });
      if (e.starts) {
        const left = snap!.engStarts?.[craft.engines.indexOf(e)] ?? e.starts;
        rows.push({
          kind: "info",
          text: `Starts left: ${left} of ${e.starts}`,
        });
      }
      if (e.throttleable) {
        const cfg = engineCfg.get(i) ?? { on: true, limit: 1 };
        const push = () => {
          if (refused()) return;
          engineCfg.set(i, cfg);
          send({ type: "engine", part: i, on: cfg.on, limit: cfg.limit });
        };
        rows.push({
          kind: "toggle",
          label: "Engine",
          on: cfg.on,
          act: () => {
            if (refused()) return;
            cfg.on = !cfg.on;
            push();
          },
          bind: bindOf(i, "engine"),
        });
        rows.push({
          kind: "slider",
          label: "Thrust limit",
          value: cfg.limit,
          set: (v) => {
            if (refused()) return;
            cfg.limit = v;
            push();
          },
        });
      } else
        rows.push({
          kind: "info",
          text: "Solid motor: burns to the end once lit",
        });
      break;
    }
    case "mono":
      if (s.rcs) {
        rows.push(
          {
            kind: "toggle",
            label: "RCS",
            on: s.rcs.on,
            act: () => send({ type: "rcs" }),
          },
          {
            kind: "info",
            text: `Monopropellant ${Math.round(s.rcs.frac * 100)}%`,
          },
          { kind: "info", text: "Shared by all the RCS thrusters" },
        );
      }
      break;
    case "rcs":
      if (s.rcs) {
        rows.push(
          {
            kind: "toggle",
            label: "RCS",
            on: s.rcs.on,
            act: () => send({ type: "rcs" }),
          },
          {
            kind: "info",
            text: `Monopropellant ${Math.round(s.rcs.frac * 100)}%`,
          },
        );
      } else rows.push({ kind: "info", text: "No monopropellant aboard" });
      break;
    case "dock":
      rows.push(...dockRows(i));
      break;
    case "pod":
    case "light":
      rows.push({
        kind: "toggle",
        label: "Lights",
        on: lightsOn,
        act: () => {
          setLightsOn(!lightsOn);
        },
        bind: bindOf(i, "lamp"),
      });
      if (d.kind === "pod" && s.rcs) {
        rows.push(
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
      if (d.kind === "pod")
        rows.push(...shieldRows(), ...undockRows(i), ...cabinPodRows());
      break;
    case "chute": {
      const ci = craft.chutes.findIndex((c) => c.part === i);
      const f = s.chutes[ci] ?? 0;
      if (f < 0) rows.push({ kind: "info", text: "Torn" });
      else if (f > 0)
        rows.push({ kind: "info", text: `Open ${Math.round(f * 100)}%` });
      else {
        rows.push({
          kind: "button",
          label: "Deploy parachute",
          act: () => send({ type: "chute", part: i }),
          bind: bindOf(i, "chute"),
        });
      }
      break;
    }
    case "decoupler":
    case "radial": {
      const k = craft.segments[p.seg].detach;
      rows.push(...feedRows(i));
      if (k >= 0) {
        rows.push({ kind: "info", text: `Fires at stage ${k + 1}` });
        if (k === s.stageIdx) {
          rows.push({
            kind: "button",
            label: "Decouple now (next stage)",
            act: () => send({ type: "stage" }),
            bind: bindOf(i, "stage"),
          });
        } else if (k > s.stageIdx) {
          rows.push({
            kind: "bind",
            label: "Decouple (next stage)",
            bind: bindOf(i, "stage"),
          });
        }
      }
      break;
    }
  }
  if (d.inflates) rows.push(...podRows(i));
  else if (d.unfolds && !inflated(i))
    rows.push({
      kind: "info",
      text: `Open, it has room for ${d.crew!.seats} crew`,
    });
  else if (d.crew)
    rows.push(
      ...seatRows(i, d, seats()),
      ...(d.crew.sit ? [] : boardMenu(i, d)),
    );
  if (hasInside(d)) {
    for (const c of s.crew.aboard.filter(
      (c) => c.part === i && !isGuest(c.id),
    )) {
      rows.push({
        kind: "button",
        label: `${c.name}: float about`,
        act: () => startFloat(c.id),
      });
    }
  }
  if (hatch && d.crew && !d.inflates)
    hatchRows(
      rows,
      s.crew.aboard.filter((c) => c.part === i && !isGuest(c.id)),
      goOut,
    );
  const broken = s.broken.includes(i);
  const still = broken && !isComputer(d);
  if (broken) {
    rows.unshift({ kind: "info", text: brokenText(d) });
    if (isComputer(d)) {
      for (const c of s.crew.aboard) {
        if (
          canMend(c, "scientist") &&
          !partDef(craft.parts[c.part].def).crew?.sit
        ) {
          rows.splice(1, 0, {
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
  if (s.power && !still) rows.push(...powerRows(i, s.power));
  const work = s.works?.[i];
  for (const text of work?.text ?? []) rows.push({ kind: "info", text });
  if (work) rows.push(...workForRows(s, work.rates));
  for (const store of Object.keys(d.holds ?? {})) {
    const here = Object.entries(s.stores?.kg ?? {}).filter(
      ([id, kg]) => kg > 0.5 && RESOURCES.get(id)?.store === store,
    );
    rows.push({
      kind: "info",
      text: `${fmtKg(here.reduce((m, [, kg]) => m + kg, 0))} of ${STORES.get(store) ?? store} aboard, room for ${fmtKg(s.stores?.room[store] ?? 0)}`,
    });
    const base =
      s.mode === "landed"
        ? baseBy(s.body, norm(atBody(BODIES[s.body], s.t, s.r)))
        : undefined;
    if (base) {
      for (const [id, kg] of here) {
        if (id === MATERIAL) {
          rows.push({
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
      rows.push({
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
      rows.push(
        ...goodsMenu(
          free,
          s.stores?.kg[MATERIAL] ?? 0,
          s.stores?.kg[GOODS] ?? 0,
        ),
      );
    }
    for (const [id, kg] of here) {
      rows.push({
        kind: "button",
        label: `Throw out ${fmtKg(kg)} of ${RESOURCES.get(id)!.name.toLowerCase()}`,
        act: () => send({ type: "dump", resource: id }),
      });
    }
  }
  if (claws(d)) rows.push(...clawRows(i));
  if (s.mods?.[i] && !still) {
    // (What a grabber has hold of is let go above.)
    const { deploy, ...rest } = d.modules ?? {};
    const held = !!deploy && claws(d) && !!holding(craft, i);
    rows.push(
      ...moduleRows(
        held ? { ...d, modules: rest } : d,
        s.mods[i],
        (module, action, on, value) => {
          if (module === "sample" && action === "open") {
            jobSound(d.modules?.sample?.take === "ground" ? "scoop" : "bottle");
          }
          send({ type: "module", part: i, module, action, on, value });
        },
        (k, v) => bindOf(i, k, v),
      ),
    );
  }
  if (s.depot) {
    const held = s.depotHas;
    if (held)
      rows.push({ kind: "info", text: `The depot has ${fmtKg(held.fuel)}` });
    rows.push(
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
      rows.push({
        kind: "toggle",
        label: "Pump into the depot",
        on: held.into,
        act: () => send({ type: "fill", on: !held.into, into: true }),
      });
  }
  rows.unshift(...faultRows(craft.parts, i));
  rows.push(...seeThroughRow(rocket, i, d));
  rows.push(...inventoryRow(s, null, i)); // (only where somebody can reach a locker)
  rows.push(...buttonNames(i));
  uiHooks.emit("partMenuFor", { index: i, part: d });
  return {
    title: d.name,
    sub: p.ship ?? (d.name.startsWith(d.short) ? "" : d.short),
    rows: rows.concat(readValues("part_menu").flatMap((v) => v.rows[i] ?? [])),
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
    engineCfg.clear();
    setNavPort(null);
    partMenu.hide();
    closeTanks();
  }, "here");
  ({ feedRows } = feedMenu({
    craft: () => craft,
    flown: () => flown,
    refused,
    tell: (m) => send(m),
    kept: () => {
      setPhCache(null);
      keepDesign();
    },
  }));
  ({ fuelUseRows } = fuelUseMenu({
    craft: () => craft,
    flown: () => flown,
    refused,
    tell: (m) => send(m),
    kept: () => {
      setPhCache(null);
      keepDesign();
    },
  }));

  /** A button has come to something that is looked after here (sim/buttonRuns.ts). */
  onSimEvent((e) => {
    if (e.type !== "acted") return;
    const { part, k, v } = e;
    if (k === "lamp") setLightsOn(!!v);
    else if (k === "engine") {
      const { limit } = engineCfg.get(part) ?? { limit: 1 };
      engineCfg.set(part, { on: !!v, limit });
      post({ type: "engine", part, on: !!v, limit }); // (told before the signal went, if it has)
    } else if (k === "mode")
      setEngineMode(
        part,
        modeOf(craft.engines.find((x) => x.part === part)?.modes, v, 0),
      );
  });
}
