/** What somebody outside (EVA) can do: the buttons, their menu, what is under their feet, and founding a site there. */
import { takesMaterial } from "./othersView";
import { cameToNothing, newId } from "../world/store";
import { buildHere, buildHereLabel } from "./builderMap";
import {
  type Vec3,
  cross,
  len,
  dot,
  scale,
  norm,
  qRotate,
  sub,
  add,
} from "../sim/vec";
import { type EvaSnap } from "../sim/protocol";
import {
  snap,
  evaId,
  partMenu,
  earning,
  live,
  crewView,
  welder,
  cutScenes,
  simGen,
  appMode,
  cockpit,
  mapMode,
} from "./ctx";
import { whoGoes } from "./cockpitReadouts";
import { showMsg } from "./simLink";
import { otherSeat } from "./otherSeat";
import { online } from "./online";
import { crewMember, ableLevel, credit } from "../crew/roster";
import { hasGround, APART, roomFor, latLon, WALK } from "../world/sites";
import { clearDebrisAt } from "./wrecks";
import { BODIES, spin } from "../sim/bodies";
import { story } from "./story";
import { canRecoverHere, recover } from "./safe";
import { uiHooks } from "../plugins/ui";
import { read as readValues } from "../gate/page";
import { fmtDist } from "../ui/hud";
import { outWord } from "./goOut";
import { atBody } from "../sim/axis";
import { sites, HOME } from "../terrain/sites";
import { surfaceHeight, surfaceNormal, sampleTerrain } from "../terrain/height";
import { lowAir, lowFuel, type EvaButton } from "../ui/eva";
import { HALF } from "../sim/evaPose";
import { type CrewAction } from "../plugins/api";
import { skill } from "../crew/skill";
import { getAccent } from "../render/partmesh";
import { askName } from "../ui/worlds";
import { newStock, takeBack, afford } from "../world/stock";
import { takeBackLying } from "../world/lying";
import { inventory, inventoryButton, inventoryRow } from "../ui/inventory";
import { type MenuRow } from "../ui/partMenu";
import { GAUGE_ICONS, STEADY } from "../ui/evaIcons";
import type { GadgetNow } from "../render/vrGadget";
import { sitesChanged } from "./ownShips";
import { dropRoutes, tripDone, inUse } from "./routes";
import { everyone, taught, footSample } from "./jobs";
import { switchTo } from "./switching";
import { tellSites } from "./openWorld";
import {
  evaSnap,
  shack,
  evaDo,
  evaBoard,
  hullGrab,
  evaSelect,
  MENU_KEYS,
  evaUI,
} from "./evaControls";
import { ownSites, keepSite } from "./worldNow";
import { useActions } from "../gate/items";
import { hoseNow } from "../ui/invData";
import { hose } from "./hose";

/** What plugins let whoever is outside do. */
let crewAsked = "";
let crewAskedAt = 0;
export function crewExtras(): CrewAction[] {
  const o = evaSnap();
  const who = evaId ? crewMember(evaId) : undefined;
  // a radio shack's door or radio, a hatch, and a thing of theirs that can be used
  const near = [
    ...shack.buttons(o),
    ...cutScenes.doors(),
    ...(o ? useActions(o) : []),
  ];
  if (!o || !who) return near;
  const { B, at } = evaGround(o);
  // Asked as the buttons are drawn, every frame: the mods are told four times a second, or when it is another's turn.
  const asked = `${who.name} ${o.mode}`;
  if (asked === crewAsked && performance.now() - crewAskedAt < 250)
    return near.concat(readValues("crew_actions").flatMap((v) => v.actions));
  crewAsked = asked;
  crewAskedAt = performance.now();
  uiHooks.emit("crewActionsFor", {
    name: who.name,
    role: who.role,
    standing: o.mode === "ground",
    body: { id: B.id, name: B.name, radius: B.radius },
    place: norm(at),
  });
  return near.concat(readValues("crew_actions").flatMap((v) => v.actions));
}
export function doExtra(a: CrewAction) {
  if (!evaId || crewView.gesturing(evaId)) return;
  if (a.gesture) crewView.play(evaId, a.gesture);
  a.act();
}

/** Where they stand in the planet's own frame. */
function evaGround(o: EvaSnap) {
  const B = BODIES[o.body];
  const a = spin(B, snap!.t);
  return {
    B,
    a,
    at: atBody(B, snap!.t, scale(norm(o.r), len(o.r) - HALF)),
    ahead: atBody(B, snap!.t, qRotate(o.q, [0, 0, 1])),
  };
}

/** What a scientist who knows their job adds: where there is level ground to build on or land at, if here isn't. */
function flatNear(B: (typeof BODIES)[number], d: Vec3, here: number): string {
  if (here < 3) return ", level enough to land on";
  const north = norm(sub([0, 1, 0], scale(d, d[1])));
  const east = cross(north, d);
  const deg = (x: Vec3) =>
    (Math.acos(Math.min(1, dot(surfaceNormal(B.id, x, B.radius, 8), x))) *
      180) /
    Math.PI;
  for (const m of [50, 100, 200, 400, 800]) {
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      const x = norm(
        add(
          d,
          scale(
            add(scale(north, Math.cos(a)), scale(east, Math.sin(a))),
            m / B.radius,
          ),
        ),
      );
      if (deg(x) < 3 && !(B.ocean && surfaceHeight(B.id, x, B.radius) <= 0)) {
        return `. Level ground ${m} m to the ${["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"][k]}`;
      }
    }
  }
  return ". No level ground within 800 m";
}

/** Field work: a flag, a surface sample, a report. */
export function evaField(what: "flag" | "sample" | "report") {
  const o = evaSnap();
  const who = evaId ? crewMember(evaId) : undefined;
  if (!o || !who || crewView.gesturing(who.id)) return;
  const { B, at, ahead } = evaGround(o);
  const d = norm(at);
  if (what === "report") {
    const alt = len(o.r) - B.radius;
    const where =
      o.mode === "ladder"
        ? `from a ladder ${B.name === BODIES[0].name ? "over" : "above"} ${B.name}`
        : o.mode === "swim"
          ? `from the seas of ${B.name}`
          : o.mode === "ground"
            ? `from the surface of ${B.name}`
            : alt > B.railsFloor
              ? `from orbit around ${B.name}`
              : `from the skies of ${B.name}`;
    crewView.play(who.id, "thumb");
    credit(who.id, "reports");
    taught(who.role === "scientist" ? everyone() : [who.id], "report", B.id);
    return showMsg(
      `${who.name} reports ${where}, ${fmtDist(Math.max(0, alt))} up`,
    );
  }
  if (o.mode !== "ground") {
    return showMsg(
      what === "flag"
        ? "Stand on the ground to plant a flag"
        : "Stand on the ground to take a sample",
    );
  }
  if (what === "sample") {
    footSample(B.id, d);
    crewView.play(who.id, "kneel");
    credit(who.id, "samples");
    taught(who.role === "scientist" ? everyone() : [who.id], "sample", B.id);
    const smp = sampleTerrain(B.id, d, B.radius);
    const n = surfaceNormal(B.id, d, B.radius, 4);
    const slope = (Math.acos(Math.min(1, dot(n, d))) * 180) / Math.PI;
    const kind =
      (
        {
          tellus: smp.h < 6 ? "beach sand" : slope > 28 ? "bare rock" : "soil",
          selene: smp.aux > 0.5 ? "dark basalt dust" : "pale highland dust",
          rubble: "loose rubble",
          icefire: "rusty rubble, frosted with the vents' steam",
          lava: smp.aux > 0.4 ? "fresh basalt, still warm" : "old basalt",
          cloud: "baked clay",
          desert: slope > 25 ? "sandstone" : "red sand",
          ice: "water ice",
          icewater: "salty ice",
          gaia: smp.h < 6 ? "beach sand" : "soil",
        } as Record<string, string>
      )[B.terrain.recipe] ?? "dust";
    return showMsg(
      who.role === "scientist"
        ? `${who.name}'s sample: ${kind}, from ${fmtDist(Math.abs(smp.h))} ${smp.h < 0 ? "below" : "above"} datum on a ${slope.toFixed(0)}° slope${skill({ role: who.role, level: ableLevel(who.id) }, "scientist") >= 1 ? flatNear(B, d, slope) : ""}`
        : `${who.name} bagged a sample of ${kind}`,
    );
  }
  const old = crewView.nearFlag(B.id, at);
  if (old?.plaque) {
    return showMsg(
      `The plaque of ${sites().find((s) => s.id === old.plaque!.site)?.name ?? "a base"}: it stays as long as the base does`,
    );
  }
  if (old) {
    crewView.takeDown(B.id, at);
    crewView.play(who.id, "plant");
    return showMsg(`${old.name} taken down`);
  }
  const spot = norm(add(at, scale(ahead, 0.5)));
  const right = cross(ahead, d);
  const body = B.id;
  crewView.play(who.id, "plant");
  credit(who.id, "flags");
  taught([who.id], "flag", B.id);
  const flag = {
    body,
    at: scale(spot, B.radius + surfaceHeight(body, spot, B.radius)),
    face: right,
    by: who.id,
    name: `${who.name}'s flag`,
    color: getAccent(),
  };
  setTimeout(() => crewView.plant(flag), 700);
  showMsg(`${who.name} planted a flag on ${B.name}`);
}

/** Standing on another world, with no base of one's own close by: here one can be founded. */
export function canFound(): boolean {
  const o = evaSnap();
  if (o?.mode !== "ground" || o.body === HOME.body || !hasGround(o.body))
    return false;
  const d = norm(evaGround(o).at);
  const R = BODIES[o.body].radius;
  return !ownSites().some(
    (s) => s.body === o.body && len(sub(norm(s.dir), d)) * R < APART + 1000,
  );
}
let founding = false;

/** Planting the plaque: a base of one's own on another world begins with going there. Its pad is a walk away, so that the ground stays as it is under who and what stands here. */
export async function found(given?: string): Promise<string | void> {
  const o = evaSnap();
  const who = evaId ? crewMember(evaId) : undefined;
  if (!o || !who || founding || crewView.gesturing(who.id))
    return "They are busy: try again";
  const say = (why: string) => (showMsg(why), why);
  const no = online?.cantBuildSite();
  if (no) return say(no);
  if (earning.on && !earning.program.now.done.has("selene"))
    return say("Fly past Selene first"); // the online server minds it too
  const { B, at, ahead } = evaGround(o);
  const d = norm(at);
  const t = snap!.t;
  const gen = simGen;
  // Every ship and everyone on the ground round here keeps the ground they stand on.
  const spot = (r: Vec3) => norm(atBody(B, t, r));
  const keep = [
    d,
    ...(snap!.body === B.id ? [spot(snap!.r)] : []),
    ...snap!.crew.out.filter((x) => x.body === B.id).map((x) => spot(x.r)),
    ...[...live.idle.values()]
      .filter((i) => i.v.state.mode === "landed" && i.v.state.body === B.id)
      .filter((i) => !live.clearable(i.v))
      .map((i) => spot(live.pose(i, t).r)),
  ];
  const room = roomFor(B.id, d, keep);
  if (typeof room === "string") return say(`No base here. ${room}`);
  founding = true;
  try {
    const name =
      given ??
      (await askName(
        `Found a base on ${B.name}, ${latLon(room.dir)}`,
        `${B.name} ${ownSites().filter((s) => s.body === B.id).length + 1}`,
        "Plant the plaque",
      ));
    if (
      !name ||
      gen !== simGen ||
      !evaSnap() ||
      evaId !== who.id ||
      !canFound()
    )
      return;
    const id = newId();
    const p = norm(add(at, scale(ahead, 0.8)));
    const site = {
      id,
      name,
      body: B.id,
      dir: room.dir,
      height: room.height,
      agency: live.world.agency.id,
    };
    crewView.play(who.id, "plant");
    credit(who.id, "flags");
    taught([who.id], "flag", B.id);
    crewView.plant({
      body: B.id,
      at: scale(p, B.radius + surfaceHeight(B.id, p, B.radius)),
      face: cross(ahead, d),
      by: who.id,
      name: `The plaque of ${name}`,
      color: getAccent(),
      plaque: {
        site: id,
        t,
        text: `${name}\n${live.world.agency.name}\nFounded by ${who.name}\n${B.name}, ${latLon(d)}`,
      },
    });
    clearDebrisAt(B.id, room.dir, WALK);
    live.world.sites.push(site);
    (live.world.stock ??= {})[id] = newStock();
    sitesChanged();
    void tripDone();
    const north = norm(sub([0, 1, 0], scale(d, d[1])));
    const way = sub(room.dir, d);
    const a = Math.atan2(dot(way, cross(north, d)), dot(way, north));
    showMsg(
      `${name} is founded. Its pad is ${fmtDist(room.far)} to the ${["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"][(Math.round((a * 4) / Math.PI) + 8) % 8]}`,
    );
  } finally {
    founding = false;
  }
}

/** Gone back to before they were founded: these bases never were. */
export function unfound(t: number) {
  takeBackLying(t); // what was put down since never was, what was picked up lies again
  let fell = false;
  for (const s of live.world.sites) {
    const k = live.world.stock?.[s.id];
    if (!k) continue;
    takeBack(k, t);
    const b = takesMaterial(s) ? afford(k, s.built ?? []) : s.built;
    if (s.built && b !== s.built) {
      s.built = b;
      fell = true;
    }
  } // what was built of it goes too
  if (fell) {
    tellSites();
    live.keep();
  }
  if (live.world.routes) {
    live.world.routes = live.world.routes.filter(
      (r) => r.t <= t || live.all.some((v) => inUse(v, r.id)),
    );
  }
  const gone = crewView
    .plaques()
    .filter((f) => f.plaque.t > t)
    .map((f) => f.plaque.site);
  for (const s of live.world.sites)
    if (
      ((s.founded ?? -Infinity) > t ||
        cameToNothing(s, live.world.stock?.[s.id])) &&
      !gone.includes(s.id)
    )
      gone.push(s.id);
  dropRoutes(gone); // (also the wishes of the routes that went just now)
  if (!gone.length) return;
  crewView.dropPlaques(gone);
  live.world.sites = live.world.sites.filter((s) => !gone.includes(s.id));
  keepSite();
  tellSites();
  live.settle();
}
export function evaButtons(o: EvaSnap): EvaButton[] {
  const id = o.id;
  const who = crewMember(id)!;
  const b: EvaButton[] = [];
  const on = (
    key: string,
    label: string,
    act: () => void,
    x: Partial<EvaButton> = {},
  ) => {
    b.push({ key, label, act, ...x });
  };
  if (welder.holding) {
    const does = welder.does;
    if (does) on("Enter", does, () => welder.click(), { hot: true });
    on("Q", "Turn left", () => welder.turnBy(-1));
    on("E", "Turn right", () => welder.turnBy(1));
    on("V", "Put back", () => welder.back());
    if (welder.canPack) on("H", "Pack it", () => welder.pack());
    on("R", "Jetpack", () => evaDo("pack", id), { on: o.pack });
    return b;
  }
  if (o.mode !== "swim" && o.mode !== "tumble")
    on("U", "Welding tool", () => welder.toggle(), { on: welder.on });
  const build = id === evaId ? buildHereLabel() : null;
  if (build) on("build", build, () => void buildHere(), { hot: true }); // (every letter has its use out here: pressed only)
  if (o.hatch) on("B", "Climb in", () => evaDo("board", id), { hot: true });
  else {
    const x = otherSeat(o);
    const to = x.i?.v.name ?? x.theirs?.name;
    if (to) on("B", `Climb into ${to}`, evaBoard, { hot: true });
  }
  if (hullGrab.on) b.push(...hullGrab.buttons());
  else if (o.mode === "ladder") on("F", "Let go", () => evaDo("grab", id));
  else if (o.grab)
    on("F", "Grab ladder", () => evaDo("grab", id), { hot: true });
  else if (o.ledge)
    on("F", "Climb up", () => evaDo("ledge", id), { hot: true });
  else b.push(...hullGrab.buttons()); // the same key, F
  if (o.mode === "ground" || o.hull || o.mode === "ladder") {
    on("Space", o.mode === "ladder" ? "Jump off" : "Jump", () =>
      evaDo("jump", id),
    );
  }
  if (o.fix) {
    on(
      "J",
      o.fix === "own"
        ? "Repack own parachute"
        : o.fix === "chute"
          ? o.fixing !== undefined
            ? `Stop (${Math.ceil(o.fixing)} s to go)`
            : o.fixName === "Parachute"
              ? "Repack ship's parachute"
              : "Untangle parachute"
          : o.fix === "engine"
            ? `Reprime ${o.fixName}`
            : o.fix === "tire" || o.fix === "part"
              ? `Mend ${o.fixName!.toLowerCase()}` // ("wheel", or "leg" for a spent damper)
              : "Patch hull",
      () => evaDo("fix", id),
      { hot: true },
    );
  } else if (o.needs) {
    on(
      "J",
      `${o.needs.name} needs ${o.needs.expert ? "an experienced engineer" : o.needs.job === "engineer" ? "an engineer" : "a scientist"}`,
      () => evaDo("fix", id),
    );
  }
  if (o.line) {
    // (lit once they are some way off)
    const hot = (o.apart ?? 0) > 30 || !!o.line.reel;
    const reel = !!o.line.reel;
    if (o.mode !== "ladder")
      on(
        "reel",
        reel ? "Stop reeling in" : "Reel in",
        () => evaDo("reel", id),
        {
          on: reel,
          hot,
        },
      );
    on("line", "Disconnect", () => evaDo("line", id), { hot });
  } else if (o.clip) on("line", "Clip on line", () => evaDo("line", id));
  on("R", "Jetpack", () => evaDo("pack", id), { on: o.pack });
  if (o.mode === "free" && o.pack && o.drift !== null && !o.hull)
    on("X", "Match ship", () => evaDo("match", id));
  if (id === evaId && story?.near())
    on("I", "Read the log", () => story?.readNear());
  if (
    o.mode === "free" &&
    !o.hull &&
    (o.ready || o.chute > 0) &&
    BODIES[o.body].atmosphere &&
    len(o.r) - BODIES[o.body].radius < BODIES[o.body].railsFloor
  ) {
    on(
      "P",
      o.chute > 0 ? "Stow parachute" : "Parachute",
      () => evaDo("chute", id),
      { on: o.chute > 0 },
    );
  }
  b.push(inventoryButton(id));
  on("L", "Light", () => evaDo("lamp", id), { on: o.lamp });
  if (welder.on) return b; // the rest can wait
  if (o.mode === "ground") {
    if (id === evaId && canFound()) on("O", "Found a base", () => void found());
    {
      const f = crewView.nearFlag(o.body, evaGround(o).at);
      if (!f?.plaque)
        on("G", f ? "Take flag down" : "Plant flag", () => evaField("flag"));
    }
    on("T", "Take sample", () => evaField("sample"));
  }
  for (const a of crewExtras()) on(a.key, a.label, () => doExtra(a));
  on("Y", "Report", () => evaField("report"));
  on("N", "Wave", () => crewView.play(who.id, "wave"));
  return b;
}
/** On the watch, for a hose that is out: what goes through it, which way, and letting go. (The page has a bar for it, ui/hoseBar.ts.) */
function hoseButtons(): EvaButton[] {
  const l = hoseNow();
  if (!l || welder.holding) return [];
  const { next, turn } = l;
  return [
    ...(next ? [{ key: "hoseWhat", label: `Hose: ${l.says}`, act: next }] : []),
    { key: "hoseWay", label: l.way, act: turn },
    { key: "hoseOff", label: "Let go of hose", act: () => hose.release() },
  ];
}
let onWrist: GadgetNow | null = null;
let wristAt = 0;
/** What the gadget on a wrist shows of whoever is outside: how they are, and all they can do now. Asked every frame. */
export function gadgetNow(): GadgetNow | null {
  const open = inventory.headset?.watch();
  if (open) return open;
  const back = canRecoverHere()
    ? [{ key: "recover", label: "Recover", act: () => void recover() }]
    : [];
  const o = evaSnap();
  // (in a seat, their own inventory is all there is on it)
  if (!o) {
    const id = appMode === "flight" && cockpit.on && !mapMode && whoGoes();
    return (onWrist =
      id || back.length
        ? {
            gauges: [],
            buttons: [...(id ? [inventoryButton(id)] : []), ...back],
          }
        : null);
  }
  if (onWrist && performance.now() - wristAt < 250) return onWrist;
  wristAt = performance.now();
  const d = evaUI.now;
  return (onWrist = {
    gauges: d
      ? [
          {
            icon: GAUGE_ICONS.o2,
            text: d.o2 === null ? "Open air" : d.o2Left,
            level: d.o2 ?? 1,
            low: lowAir(d),
          },
          {
            icon: GAUGE_ICONS.fuel,
            text: `${Math.round(d.fuel * 100)}%`,
            level: d.fuel,
            low: lowFuel(d),
          },
        ]
      : [],
    buttons: [...back, ...hoseButtons(), ...evaButtons(o)].map((b) => ({
      ...b,
      icon: STEADY.find((x) => x.key === b.key)?.icon,
    })),
  });
}
export function crewMenu(id: string) {
  const who = crewMember(id)!;
  const o = snap?.crew.out.find((x) => x.id === id);
  const on =
    !o &&
    !snap?.crew.aboard.some((c) => c.id === id) &&
    [...live.idle.values()].find((i) =>
      [...(i.v.state.crew?.aboard ?? []), ...(i.v.state.crew?.out ?? [])].some(
        (c) => c.id === id,
      ),
    );
  const rows: MenuRow[] = on
    ? [
        { kind: "info", text: `Of ${on.v.name}` },
        {
          kind: "button",
          label: `Fly ${on.v.name}`,
          act: () => {
            partMenu.hide();
            void switchTo(on.v.id);
          },
        },
      ]
    : !o
      ? [
          { kind: "info", text: "Aboard" },
          {
            kind: "button",
            label: outWord(),
            act: () => {
              partMenu.hide();
              evaSelect(id);
            },
          },
        ]
      : id !== evaId
        ? [
            {
              kind: "button",
              label: "Take over",
              act: () => {
                partMenu.hide();
                evaSelect(id);
              },
            },
          ]
        : [
            ...evaButtons(o)
              .filter((b) => b.hot || MENU_KEYS.has(b.key))
              .map((b): MenuRow => ({
                kind: "button",
                label: b.label,
                on: b.on,
                // (the base builder is pointed at, and a base's name typed: an agent has save_base and found_base)
                player: b.key === "build" || b.key === "O",
                act: () => {
                  partMenu.hide();
                  b.act();
                },
              })),
          ];
  return {
    title: who.name,
    sub: who.role[0].toUpperCase() + who.role.slice(1),
    // (the hose's bar stands beside it, and the tether's buttons are in the bar of somebody outside)
    asks: [
      ...hoseButtons(),
      ...(o && id === evaId
        ? // (and what is otherwise only in the bar: flag, sample, report, their inventory)
          evaButtons(o).filter((b) =>
            ["line", "reel", "G", "T", "Y", "`"].includes(b.key),
          )
        : []),
    ],
    rows: [
      ...rows,
      ...(o && id === evaId && canRecoverHere()
        ? [
            {
              kind: "button" as const,
              label: "Recover",
              act: () => {
                partMenu.hide();
                void recover();
              },
            },
          ]
        : []),
      ...inventoryRow(snap!, id),
      ...(o && id === evaId
        ? [
            {
              ...evaUI.paletteRow(),
              act: () => (partMenu.hide(), evaUI.setShown(true)),
              player: true, // (only shows more on the screen)
            },
          ]
        : []),
    ],
  };
}
