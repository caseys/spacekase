import type { Parts } from "../../src/gate/surface";
import type { FlightState, MapTab } from "../../src/plugins/api";
import { Ascent, type Wish } from "./ascent";
import {
  biElliptic,
  bodyOf,
  flyPlanes,
  flyTrip,
  hohmann,
  inOrbit,
  planesCost,
  type Body,
  type Cost,
  type Trip,
} from "./modes";
import { canLaunch, flyLaunch, launchFor, type Launch } from "./launch";
import { GaveUp, Pilot, Taken } from "./pilot";
import { canMeetUp, flyRendezvous } from "./rendezvous";
import { isShip, planMeeting, plannedCost, type Meeting } from "./meeting";

// The autopilot: a tab in the map's palette with a choice of modes, each offered only when it can be used. To orbit waits for
// the launch and flies the ship up (ascent.ts); the others fly from orbit (modes.ts, pilot.ts). Any flight key takes the
// ship back.
//
// Runs in a wall, as any added mod would: `ctx` only. It is bundled into the one script a wall takes (scripts/bundleMod.mjs).

declare const ctx: Parts;

/** The keys that fly the ship: pressing one takes it back. */
const FLIES =
  /^(Key[WASDQEZXFTRHNIJKLB]|Shift(Left|Right)|Control(Left|Right)|Space)$/;
/** Going up this fast, m/s, it has left the ground. */
const UP = 3;

type ModeId =
  | "orbit"
  | "launch"
  | "planes"
  | "hohmann"
  | "bielliptic"
  | "best"
  | "phasing"
  | "intercept"
  | "rendezvous";
const NAMES: Record<ModeId, string> = {
  orbit: "To orbit",
  launch: "Launch to target",
  planes: "Match planes",
  hohmann: "Hohmann transfer",
  bielliptic: "Bi-elliptic",
  best: "Best transfer",
  phasing: "Phasing",
  intercept: "Intercept",
  rendezvous: "Rendezvous",
};
const ABOUT: Record<ModeId, string[]> = {
  orbit: [
    "Switch it on and launch. It steers, stages, plans the burn at the top and flies it, until the ship is in orbit.",
    "An orbit can't lean less than the latitude it is launched from. 90° goes over the poles, more than that goes west.",
  ],
  launch: [
    "Waits on the pad until it turns under the target's orbit with the target a little ahead, launches, and flies up into that orbit's plane, a little below and behind. Intercept or Phasing does the rest.",
  ],
  planes: [
    "One burn where the two orbits cross, at the cheaper of the two crossings. The orbit's highest and lowest points stay as they are.",
  ],
  hohmann: [
    "Two burns, half an orbit apart: out (or in) to the new height, then round there.",
  ],
  bielliptic: [
    "Three burns: far out first, then to the new height, then round there. Cheaper than Hohmann only when one orbit is about 12 times the other or more, and much slower.",
  ],
  best: ["Works out both transfers and flies the cheaper."],
  phasing: [
    "The slow, cheap way to the target: a little lower or higher for as many orbits as it takes to catch up, then the burn that stops beside it.",
  ],
  rendezvous: [
    "Closes in on the target: stops the drift, comes nearer, slower as it gets close, and holds still 30 m off its docking port, lined up. Docking is yours.",
    "Small changes with RCS, big ones with the main engine.",
  ],
  intercept: [
    "The fast way to the target: the cheapest way there within three orbits, then the burn that stops beside it. Offset: how far short of it, behind and below.",
  ],
};

const km = (m: number) =>
  m >= 1e6
    ? `${(m / 1e6).toFixed(m >= 1e7 ? 0 : 1)} Mm`
    : `${Math.round(m / 1000)} km`;
function span(s: number) {
  if (!Number.isFinite(s)) return "";
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400)
    return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)}`;
  return `${(s / 86400).toFixed(1)} d`;
}

/** To orbit is switched on, and waits for the ship to leave the ground. */
let ready = false;
/** It was going up when last heard of. */
let climbing = false;
let flying: AbortController | null = null;
let mode: ModeId | null = null;
/** The mode the tab shows: what Go flies. */
let chosen: ModeId | null = null;
/** What it is doing now. */
let doing = "";
/** To orbit: what the player set; null: what is usual for the world the ship is at. */
let altitude: number | null = null;
let inclination: number | null = null;
/** Transfers: how high, m; null: the target's orbit, or twice as high as now. */
let height: number | null = null;
let world = "";
/** Intercept: how far short of the target, m. */
let offset = 50;
/** What Intercept or Phasing has planned (mode, offset, target), or is planning (with "…"); why it couldn't. */
let planned = "";
let unplanned: string | null = null;
/** Launch to target: the moment found, and for which target. */
let moment: { for: string; is: Launch | null } | null = null;

const figures = (): FlightState | null => ctx.ship.figures ?? null;
const say = (text: string) => void ctx.screen.message({ text }).catch(() => {});
/** The sign that it is flying and what it is at: a press takes the ship back. */
let signed: string | null = null;
function sign(what: string | null) {
  if (what === signed) return;
  signed = what;
  ctx.screen.set(
    "sign",
    what === null
      ? null
      : { text: `Autopilot: ${what} · Take the controls`, id: "take" },
  );
}

const stop = () => {
  flying?.abort();
  flying = null;
  ready = false;
  doing = "";
  sign(null);
  publish();
};
const tell = (what: string) => {
  doing = what;
  sign(what);
};

function here(s: FlightState | null) {
  const body = s && ctx.world.bodies?.find((b) => b.name === s.body);
  if (!s || !body) return null;
  if (body.name !== world) {
    world = body.name;
    altitude = inclination = height = null;
  }
  const least = Math.ceil((body.space * 1.06) / 1000);
  const lean = Math.abs(s.latitude);
  return {
    body,
    least, // km
    usual: Math.ceil((body.space * 1.2) / 1000),
    latitude: Math.sin((lean * Math.PI) / 180) < 0.01 ? 0 : Math.ceil(lean),
  };
}

// ---- The transfers' height ----------------------------------------------------------------------
/** The target's orbit, as one height: between its highest and lowest points. */
const theirs = (s: FlightState) =>
  s.target_apoapsis !== null && s.target_periapsis !== null
    ? (s.target_apoapsis + s.target_periapsis) / 2
    : null;
const heightNow = (s: FlightState) =>
  height ?? theirs(s) ?? s.apoapsis! + s.periapsis!;
function trips(s: FlightState, B: Body) {
  const r2 = B.radius + heightNow(s);
  const h = hohmann(s, B, r2);
  const b = biElliptic(s, B, r2);
  return { h, b: b && b.dv < h.dv ? b : null, all: b };
}

// ---- Flying -------------------------------------------------------------------------------------
async function fly(s: FlightState) {
  const at = here(s);
  if (!at) return stop();
  const wish: Wish = {
    altitude: (altitude ?? at.usual) * 1000,
    inclination: inclination ?? at.latitude,
  };
  stop();
  const mine = (flying = new AbortController());
  publish();
  let done: string | null = null;
  const ascent = new Ascent(ctx, wish, mine.signal, tell);
  try {
    done = await ascent.fly();
  } catch (e) {
    if (!(e instanceof GaveUp || e instanceof Taken)) throw e;
    if (e instanceof GaveUp) done = `Autopilot off: ${e.message}`;
    await ascent.letGo();
  } finally {
    if (flying === mine) stop();
  }
  if (done) say(done);
}
/** The moment to launch to the target; looked for again when that is another, or once it has gone by. */
function launchNow(s: FlightState): Launch | null {
  const key = `${s.body} ${s.target}`;
  const past = moment?.is && moment.is.at < s.world_time + 15;
  if (moment?.for !== key || past) moment = { for: key, is: launchFor(ctx, s) };
  return moment.is;
}
async function toTarget(s: FlightState) {
  const l = launchNow(s);
  if (!l) return;
  stop();
  const mine = (flying = new AbortController());
  const pilot = new Pilot(ctx, mine.signal, tell);
  let ascent: Ascent | null = null;
  let done: string | null = null;
  try {
    ascent = await flyLaunch(pilot, l);
    done = await ascent.fly();
  } catch (e) {
    if (!(e instanceof GaveUp || e instanceof Taken)) throw e;
    if (e instanceof GaveUp) done = `Autopilot off: ${e.message}`;
    if (ascent) await ascent.letGo();
    // (stopped while it waited)
    else await ctx.clock.setWarp({ rate: 1 }).catch(() => {});
  } finally {
    if (flying === mine) stop();
  }
  if (done) say(done);
}
async function inSpace(id: ModeId, s: FlightState) {
  const B = bodyOf(ctx, s);
  if (!inOrbit(s) || !B) return;
  stop();
  const mine = (flying = new AbortController());
  const pilot = new Pilot(ctx, mine.signal, tell);
  let done: string | null = null;
  try {
    await pilot.look();
    if (id === "rendezvous") {
      await flyRendezvous(pilot, (place) =>
        ctx.ship.set("control", place && { place }),
      );
      done = "Your turn: dock with RCS";
    } else if (id === "intercept" || id === "phasing") {
      if (planned !== meetKey(id, s) || !pilot.s.burns) {
        tell("Planning");
        const no = await planMeeting(
          ctx,
          id,
          isShip(ctx, s) ? offset : null,
          mine.signal,
        );
        if (no) throw new GaveUp(no);
        await pilot.look();
      }
      planned = "";
      await pilot.flyBurns();
      done = isShip(ctx, s) ? "Beside it: Rendezvous next" : "There";
    } else if (id === "planes") {
      tell("Planning");
      await flyPlanes(pilot);
      done = "Planes matched";
    } else {
      const t = trips(s, B);
      const trip: Trip =
        id === "bielliptic" ? (t.all ?? t.h) : id === "best" && t.b ? t.b : t.h;
      if (id === "best")
        say(
          t.b
            ? `Bi-elliptic: ${Math.round(t.b.dv)} m/s, Hohmann ${Math.round(t.h.dv)}`
            : `Hohmann: ${Math.round(t.h.dv)} m/s${t.all ? `, bi-elliptic ${Math.round(t.all.dv)}` : ""}`,
        );
      await flyTrip(pilot, trip);
      done = `In orbit at ${km(heightNow(s))}`;
    }
  } catch (e) {
    if (!(e instanceof GaveUp || e instanceof Taken)) throw e;
    if (e instanceof GaveUp) done = `Autopilot off: ${e.message}`;
    await pilot.letGo();
  } finally {
    if (flying === mine) stop();
  }
  if (done) say(done);
}
function go(id: ModeId, s: FlightState) {
  if (id === "launch") return void toTarget(s);
  if (id !== "orbit") return void inSpace(id, s);
  stop();
  if (s.situation === "flying" || s.situation === "coasting") void fly(s);
  else ready = true;
}

// ---- What can be done now ---------------------------------------------------------------------------
function offered(s: FlightState): ModeId[] {
  const out: ModeId[] = [];
  if (s.situation === "on the pad" || s.situation === "flying")
    out.push("orbit");
  if (canLaunch(ctx, s)) out.push("launch");
  const B = bodyOf(ctx, s);
  if (inOrbit(s) && B) {
    if (planesCost(s)) out.push("planes");
    out.push("hohmann");
    if (trips(s, B).all) out.push("bielliptic");
    out.push("best");
    if (s.target_apoapsis !== null) out.push("intercept", "phasing");
  }
  if (s.situation === "coasting" && isShip(ctx, s) && canMeetUp(s)) {
    out.push("rendezvous");
  }
  return out;
}
function costOf(id: ModeId, s: FlightState): Cost | null {
  const B = bodyOf(ctx, s);
  if (!inOrbit(s) || !B) return null;
  if (id === "planes") return planesCost(s);
  const t = trips(s, B);
  if (id === "hohmann") return t.h;
  if (id === "bielliptic") return t.all;
  if (id === "best") return t.b ?? t.h;
  if ((id === "intercept" || id === "phasing") && planned === meetKey(id, s))
    return plannedCost(s);
  return null;
}
const meetKey = (id: Meeting, s: FlightState) => `${id} ${offset} ${s.target}`;
/** Plans Intercept or Phasing once for what is chosen now, so the tab can tell what it costs. */
function prepare(id: Meeting, s: FlightState) {
  const key = meetKey(id, s);
  if (planned === key || planned === `${key}…`) return;
  planned = `${key}…`;
  unplanned = null;
  publish();
  void planMeeting(ctx, id, isShip(ctx, s) ? offset : null).then((no) => {
    if (planned !== `${key}…`) return;
    planned = no ? "" : key;
    unplanned = no;
    publish();
  });
}

/** A row of the tab, as a wall says it: where something is done with it, an `id`, pressed as news. */
interface Row {
  kind: string;
  [field: string]: unknown;
}

/** How high a transfer goes, on a slider 0 to 100 that grows: from just above the air to most of the way out of the body's pull. */
function reach(space: number, B: Body) {
  const low = space * 1.06;
  // Up to where a bi-elliptic transfer still has room to go further out (farOut).
  const high = Math.min(B.soi * 0.3, B.radius * 400) - B.radius;
  return {
    toH: (v: number) => low * (high / low) ** (v / 100),
    toV: (h: number) => (100 * Math.log(h / low)) / Math.log(high / low),
  };
}

function settings(id: ModeId, s: FlightState): Row[] {
  const at = here(s);
  if (!at) return [];
  if (id === "orbit")
    return [
      {
        kind: "slider",
        id: "altitude",
        label: "Altitude",
        value: altitude ?? at.usual,
        min: at.least,
        max: at.least * 8,
        step: 1,
        unit: " km",
        done: true,
      },
      {
        kind: "slider",
        id: "inclination",
        label: "Inclination",
        value: inclination ?? at.latitude,
        min: at.latitude,
        max: 180 - at.latitude,
        step: 1,
        unit: "°",
        done: true,
      },
    ];
  if (id === "launch") {
    const l = launchNow(s);
    if (!l) return [{ kind: "info", text: "No moment to launch found" }];
    const rows: Row[] = [
      { kind: "value", label: "Launch in", value: span(l.at - s.world_time) },
      { kind: "value", label: "Orbit", value: km(l.wish.altitude) },
      {
        kind: "value",
        label: "Target ahead by",
        value: `${Math.round(l.lead)}°`,
      },
    ];
    if (l.off > 0.5)
      rows.push({
        kind: "value",
        label: "Off its plane",
        value: `${l.off.toFixed(1)}°`,
        tone: l.off > 3 ? "warn" : undefined,
      });
    return rows;
  }
  const B = bodyOf(ctx, s);
  if (id === "intercept" && inOrbit(s) && isShip(ctx, s))
    return [
      {
        kind: "slider",
        id: "offset",
        label: "Offset",
        value: offset,
        min: 20,
        max: 500,
        step: 10,
        unit: " m",
        done: true,
      },
    ];
  if (id !== "hohmann" && id !== "bielliptic" && id !== "best") return [];
  if (!inOrbit(s) || !B) return [];
  const { toH, toV } = reach(at.body.space, B);
  const value = Math.max(0, Math.min(100, toV(heightNow(s))));
  // In words, one for each step of the slider; where it stands, the height as it is.
  const words = Array.from({ length: 201 }, (_, i) => km(toH(i / 2)));
  words[Math.round(value * 2)] = km(toH(value));
  const rows: Row[] = [
    {
      kind: "slider",
      id: "to",
      label: "To",
      value,
      min: 0,
      max: 100,
      step: 0.5,
      words,
      done: true,
    },
  ];
  const t = theirs(s);
  if (t !== null)
    rows.push({
      kind: "button",
      id: "target",
      label: `Target's orbit · ${km(t)}`,
      on: height === null,
    });
  return rows;
}

// ---- The tab ------------------------------------------------------------------------------------------
/** The tab as it is now, or null where there is no ship to fly. */
function tabFor(s: FlightState | null) {
  if (!s || !here(s)) return null;
  const can = offered(s);
  if (!flying && !ready && mode && !can.includes(mode)) mode = null;
  const id = (chosen = mode ?? can[0] ?? null);
  const rows: Row[] = [];
  if (flying || ready) {
    rows.push(
      { kind: "heading", text: NAMES[id ?? "orbit"] },
      {
        kind: "info",
        text: ready ? "Waiting for the launch" : doing || "Flying",
        tone: "good",
      },
    );
    if (!ready)
      rows.push(
        { kind: "value", label: "Burns left", value: `${s.burns}` },
        {
          kind: "value",
          label: "Δv left",
          value: `${Math.round(s.delta_v)} m/s`,
        },
      );
    rows.push({ kind: "button", id: "stop", label: "Stop" });
  } else if (!id) {
    rows.push({ kind: "info", text: "Nothing to do from here" });
  } else {
    rows.push({
      kind: "choice",
      id: "mode",
      label: "Mode",
      value: id,
      options: can.map((m) => ({ id: m, name: NAMES[m] })),
      about: [...ABOUT[id], "Any flight key takes the ship back."],
    });
    rows.push(...settings(id, s));
    if (id === "intercept" || id === "phasing") {
      if (unplanned) rows.push({ kind: "info", text: unplanned, tone: "warn" });
      else if (planned.endsWith("…"))
        rows.push({ kind: "info", text: "Working it out" });
    }
    const c = costOf(id, s);
    if (c)
      rows.push({
        kind: "value",
        label: Number.isFinite(c.time) ? `Δv · ${span(c.time)}` : "Δv",
        value: `${Math.round(c.dv)} m/s`,
      });
    // The other transfer beside it, so it is plain which pays.
    const B = bodyOf(ctx, s);
    if ((id === "bielliptic" || id === "best") && B && inOrbit(s)) {
      const t = trips(s, B);
      const other =
        id === "bielliptic" || t.b
          ? { name: "Hohmann", dv: t.h.dv }
          : t.all && { name: "Bi-elliptic", dv: t.all.dv };
      if (other)
        rows.push({
          kind: "value",
          label: other.name,
          value: `${Math.round(other.dv)} m/s`,
          tone: c && other.dv < c.dv ? "good" : undefined,
        });
    }
    rows.push({
      kind: "button",
      id: "go",
      label: id === "orbit" ? "Go: launch when ready" : "Go",
      on: true,
    });
  }
  return { title: "Autopilot", rows };
}

// Said when something in it changes: the player's choices, what the autopilot does, what it has planned; and a few times a
// second, for the figures that move (Δv left, what is offered).
let numbered: number | null = null;
function publish() {
  const on = ready || flying ? 1 : 0;
  if (on !== numbered) {
    numbered = on;
    ctx.mod.set("numbers", {
      values: { on },
      about: { on: "1 while it is switched on or flies, 0 once it is off" },
    });
  }
  const tab = tabFor(figures());
  // (a row's `id` stands where the types have a function)
  ctx.screen.set("mapTabs", tab ? { tabs: [tab as unknown as MapTab] } : null);
}

// (the world is told from the first look on: so looked at at once)
void ctx.world.ships;
void ctx.world.bodies;
publish();
setInterval(publish, 500);

ctx.screen.on("press", (e) => {
  const { id, value } = e as { id: string; value?: string | number };
  const s = figures();
  if (id === "stop" || id === "take") return stop();
  if (!s) return;
  if (id === "go" && chosen) {
    mode = chosen;
    go(mode, s);
  } else if (id === "mode") {
    mode = value as ModeId;
    if (mode === "intercept" || mode === "phasing") prepare(mode, s);
  } else if (id === "altitude") altitude = value as number;
  else if (id === "inclination") inclination = value as number;
  else if (id === "offset") {
    offset = value as number;
    prepare("intercept", s);
  } else if (id === "to") {
    const at = here(s);
    const B = bodyOf(ctx, s);
    if (at && B) height = reach(at.body.space, B).toH(value as number);
  } else if (id === "target") height = null;
  publish();
});

ctx.ship.on("launch", () => {
  climbing = false;
  stop();
});
ctx.hangar.on("hangar", () => stop());
// The player has launched: from the map, where the switch is, back to the ship.
ctx.ship.on("countdown", () => {
  if (ready) void ctx.screen.showMap({ open: false }).catch(() => {});
});
ctx.ship.on("figures", (is) => {
  const s = is as FlightState | null;
  const up = !!s && s.climb > UP;
  if (s && up && !climbing && ready) {
    void fly(s);
    publish();
  }
  climbing = up;
});
ctx.screen.on("key", ({ code }) => {
  if (flying && FLIES.test(code)) stop();
});

ctx.mod.command(
  "to_orbit",
  async (a) => {
    const now: FlightState | null = await ctx.ship.flightState();
    const at = here(now);
    if (!now || !at) throw new Error("No ship is being flown");
    if (a.altitude_km !== undefined) {
      if ((a.altitude_km as number) < at.least)
        throw new Error(`Here an orbit has to be ${at.least} km high or more`);
      altitude = a.altitude_km as number;
    }
    if (a.inclination !== undefined) inclination = a.inclination as number;
    if (!a.on) stop();
    else go("orbit", now);
    mode = "orbit";
    publish();
    return ready
      ? "The autopilot is on and waits for the launch"
      : flying
        ? "The autopilot has the ship"
        : "The autopilot is off";
  },
  {
    description:
      'Switch the autopilot on or off. On, it waits for the launch (throttle 100, then stage), and flies the ship to orbit: it steers, stages, and plans and flies the burn at the top. Wait for "autopilot.on < 1". Other orders meanwhile get in its way.',
    input: {
      on: { type: "boolean", description: "On or off" },
      altitude_km: {
        type: "number",
        optional: true,
        min: 1,
        description: "How high: a little above the air if left out",
      },
      inclination: {
        type: "number",
        optional: true,
        min: 0,
        max: 180,
        description:
          "How far the orbit leans over the equator, degrees: as little as it can if left out, 90 is over the poles",
      },
    },
  },
);
ctx.mod.command(
  "fly",
  async (a) => {
    const id = a.mode as ModeId;
    const now: FlightState | null = await ctx.ship.flightState();
    if (!now) throw new Error("No ship is being flown");
    if (a.offset_m !== undefined) offset = a.offset_m as number;
    if (!offered(now).includes(id))
      throw new Error(`${NAMES[id]} can't be flown from here`);
    if (a.altitude_km !== undefined) height = (a.altitude_km as number) * 1000;
    mode = id;
    go(id, now);
    publish();
    return `The autopilot flies ${NAMES[id]}`;
  },
  {
    description:
      'Fly one of the autopilot\'s modes. From the pad, with a target in orbit: "launch" (waits for the right moment, launches, and comes up in the target\'s plane, a little behind it). From orbit: "planes" (match the target\'s orbit plane), "hohmann", "bielliptic" or "best" (a transfer to another round orbit), "intercept" (fast) or "phasing" (slow, cheap) to come beside the target, "rendezvous" (within 10 km of a ship: close in and hold 30 m off it). Wait for "autopilot.on < 1".',
    input: {
      mode: {
        type: "string",
        enum: [
          "launch",
          "planes",
          "hohmann",
          "bielliptic",
          "best",
          "intercept",
          "phasing",
          "rendezvous",
        ],
        description: "Which",
      },
      altitude_km: {
        type: "number",
        optional: true,
        min: 1,
        description: "For a transfer: how high; the target's orbit if left out",
      },
      offset_m: {
        type: "number",
        optional: true,
        min: 20,
        max: 500,
        description:
          "For intercept of a ship: how far short of it, behind and below; 50 if left out",
      },
    },
  },
);
