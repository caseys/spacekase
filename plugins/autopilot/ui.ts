import type {
  FlightState,
  MapTab,
  MenuRow,
  ModCtx,
  UiPlugin,
} from "../../src/plugins/api";
import { Ascent, GaveUp, Taken, type Wish } from "./ascent";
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
import { Pilot } from "./pilot";
import { canMeetUp, flyRendezvous } from "./rendezvous";
import { isShip, planMeeting, plannedCost, type Meeting } from "./meeting";
import { sign } from "./sign";

// The autopilot: a tab in the map's palette with a choice of modes, each offered only when it can be used. To orbit waits for
// the launch and flies the ship up (ascent.ts); the others fly from orbit (modes.ts, pilot.ts). Any flight key takes the
// ship back.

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

export default (p: UiPlugin) => {
  /** To orbit is switched on, and waits for the ship to leave the ground. */
  let ready = false;
  let flying: AbortController | null = null;
  let mode: ModeId | null = null;
  /** What it is doing now. */
  let doing = "";
  /** To orbit: what the player set; null: what is usual for the world the ship is at. */
  let altitude: number | null = null;
  let inclination: number | null = null;
  /** Transfers: how high, m; null: the target's orbit, or twice as high as now. */
  let height: number | null = null;
  let world = -1;
  /** Intercept: how far short of the target, m. */
  let offset = 50;
  /** What Intercept or Phasing has planned (mode, offset, target), or is planning (with "…"); why it couldn't. */
  let planned = "";
  let unplanned: string | null = null;
  /** Launch to target: the moment found, and for which target. */
  let moment: { for: string; is: Launch | null } | null = null;

  const stop = () => {
    flying?.abort();
    flying = null;
    ready = false;
    doing = "";
    shown.hide();
    if (seen) publish(seen);
  };
  const shown = sign(stop);
  const tell = (what: string) => {
    doing = what;
    shown.show(what);
  };

  function here(ctx: ModCtx) {
    const me = ctx.world.ships.find((s) => s.flying);
    const body = me && ctx.world.bodies.find((b) => b.id === me.body);
    if (!me || !body) return null;
    if (body.id !== world) {
      world = body.id;
      altitude = inclination = height = null;
    }
    const least = Math.ceil((body.space * 1.06) / 1000);
    const { place } = me.over(ctx.clock.time);
    const latitude = Math.ceil((Math.abs(Math.asin(place[1])) * 180) / Math.PI);
    return {
      body,
      least, // km
      usual: Math.ceil((body.space * 1.2) / 1000),
      latitude: Math.abs(place[1]) < 0.01 ? 0 : latitude,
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
  async function fly(ctx: ModCtx) {
    const at = here(ctx);
    if (!at) return stop();
    const wish: Wish = {
      altitude: (altitude ?? at.usual) * 1000,
      inclination: inclination ?? at.latitude,
    };
    stop();
    const mine = (flying = new AbortController());
    let say: string | null = null;
    const ascent = new Ascent(ctx, wish, mine.signal, tell);
    try {
      say = await ascent.fly();
    } catch (e) {
      if (!(e instanceof GaveUp || e instanceof Taken)) throw e;
      if (e instanceof GaveUp) say = `Autopilot off: ${e.message}`;
      await ascent.letGo();
    } finally {
      if (flying === mine) stop();
    }
    if (say) void ctx.screen.message({ text: say });
  }
  /** The moment to launch to the target; looked for again when that is another, or once it has gone by. */
  function launchNow(ctx: ModCtx): Launch | null {
    const key = `${world} ${ctx.ship.figures?.target}`;
    const past = moment?.is && moment.is.at < (ctx.flight?.t ?? 0) + 15;
    if (moment?.for !== key || past) moment = { for: key, is: launchFor(ctx) };
    return moment.is;
  }
  async function toTarget(ctx: ModCtx) {
    const l = launchNow(ctx);
    if (!l) return;
    stop();
    const mine = (flying = new AbortController());
    const pilot = new Pilot(ctx, mine.signal, tell);
    let ascent: Ascent | null = null;
    let say: string | null = null;
    try {
      ascent = await flyLaunch(pilot, l);
      say = await ascent.fly();
    } catch (e) {
      if (!(e instanceof GaveUp || e instanceof Taken)) throw e;
      if (e instanceof GaveUp) say = `Autopilot off: ${e.message}`;
      if (ascent) await ascent.letGo();
      else await ctx.commands.run("warp", { rate: 1 }); // stopped while it waited
    } finally {
      if (flying === mine) stop();
    }
    if (say) void ctx.screen.message({ text: say });
  }
  async function inSpace(ctx: ModCtx, id: ModeId) {
    const s = ctx.ship.figures;
    const B = bodyOf(ctx);
    if (!inOrbit(s) || !B) return;
    stop();
    const mine = (flying = new AbortController());
    const pilot = new Pilot(ctx, mine.signal, tell);
    let say: string | null = null;
    try {
      await pilot.look();
      if (id === "rendezvous") {
        await flyRendezvous(pilot, (place) =>
          ctx.ship.set("control", place && { place }),
        );
        say = "Your turn: dock with RCS";
      } else if (id === "intercept" || id === "phasing") {
        if (planned !== meetKey(ctx, id) || !pilot.s.burns) {
          tell("Planning");
          const no = await planMeeting(ctx, id, isShip(ctx, s) ? offset : null);
          if (no) throw new GaveUp(no);
          await pilot.look();
        }
        planned = "";
        await pilot.flyBurns();
        say = isShip(ctx, s) ? "Beside it: Rendezvous next" : "There";
      } else if (id === "planes") {
        tell("Planning");
        await flyPlanes(pilot);
        say = "Planes matched";
      } else {
        const t = trips(s, B);
        const trip: Trip =
          id === "bielliptic"
            ? (t.all ?? t.h)
            : id === "best" && t.b
              ? t.b
              : t.h;
        if (id === "best")
          void ctx.screen.message({
            text: t.b
              ? `Bi-elliptic: ${Math.round(t.b.dv)} m/s, Hohmann ${Math.round(t.h.dv)}`
              : `Hohmann: ${Math.round(t.h.dv)} m/s${t.all ? `, bi-elliptic ${Math.round(t.all.dv)}` : ""}`,
          });
        await flyTrip(pilot, trip);
        say = `In orbit at ${km(heightNow(s))}`;
      }
    } catch (e) {
      if (!(e instanceof GaveUp || e instanceof Taken)) throw e;
      if (e instanceof GaveUp) say = `Autopilot off: ${e.message}`;
      await pilot.letGo();
    } finally {
      if (flying === mine) stop();
    }
    if (say) void ctx.screen.message({ text: say });
  }
  function go(ctx: ModCtx, id: ModeId) {
    if (id === "launch") return void toTarget(ctx);
    if (id !== "orbit") return void inSpace(ctx, id);
    stop();
    const f = ctx.flight;
    if (f && !f.ground && f.mode !== "landed" && !f.pad?.held) void fly(ctx);
    else ready = true;
  }

  // ---- What can be done now ---------------------------------------------------------------------------
  function offered(ctx: ModCtx): ModeId[] {
    const s = ctx.ship.figures;
    const out: ModeId[] = [];
    if (!s) return out;
    if (s.situation === "on the pad" || s.situation === "flying")
      out.push("orbit");
    if (canLaunch(ctx)) out.push("launch");
    const B = bodyOf(ctx);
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
  function costOf(ctx: ModCtx, id: ModeId): Cost | null {
    const s = ctx.ship.figures;
    const B = bodyOf(ctx);
    if (!inOrbit(s) || !B) return null;
    if (id === "planes") return planesCost(s);
    const t = trips(s, B);
    if (id === "hohmann") return t.h;
    if (id === "bielliptic") return t.all;
    if (id === "best") return t.b ?? t.h;
    if (
      (id === "intercept" || id === "phasing") &&
      planned === meetKey(ctx, id)
    )
      return plannedCost(s);
    return null;
  }
  const meetKey = (ctx: ModCtx, id: Meeting) =>
    `${id} ${offset} ${ctx.ship.figures?.target}`;
  /** Plans Intercept or Phasing once for what is chosen now, so the tab can tell what it costs. */
  function prepare(ctx: ModCtx, id: Meeting) {
    const key = meetKey(ctx, id);
    if (planned === key || planned === `${key}…`) return;
    planned = `${key}…`;
    unplanned = null;
    publish(ctx);
    void planMeeting(
      ctx,
      id,
      isShip(ctx, ctx.ship.figures!) ? offset : null,
    ).then((no) => {
      if (planned !== `${key}…`) return;
      planned = no ? "" : key;
      unplanned = no;
      publish(ctx);
    });
  }

  function settings(ctx: ModCtx, id: ModeId): MenuRow[] {
    const at = here(ctx);
    if (!at) return [];
    if (id === "orbit")
      return [
        {
          kind: "slider",
          label: "Altitude",
          value: altitude ?? at.usual,
          min: at.least,
          max: at.least * 8,
          step: 1,
          unit: " km",
          set: (v) => {
            altitude = v;
            publish(ctx);
          },
        },
        {
          kind: "slider",
          label: "Inclination",
          value: inclination ?? at.latitude,
          min: at.latitude,
          max: 180 - at.latitude,
          step: 1,
          unit: "°",
          set: (v) => {
            inclination = v;
            publish(ctx);
          },
        },
      ];
    if (id === "launch") {
      const l = launchNow(ctx);
      if (!l) return [{ kind: "info", text: "No moment to launch found" }];
      const rows: MenuRow[] = [
        {
          kind: "value",
          label: "Launch in",
          value: span(l.at - (ctx.flight?.t ?? l.at)),
        },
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
    const s = ctx.ship.figures;
    const B = bodyOf(ctx);
    if (id === "intercept" && inOrbit(s) && isShip(ctx, s))
      return [
        {
          kind: "slider",
          label: "Offset",
          value: offset,
          min: 20,
          max: 500,
          step: 10,
          unit: " m",
          set: () => {},
          done: (v) => {
            offset = v;
            prepare(ctx, "intercept");
          },
        },
      ];
    if (id !== "hohmann" && id !== "bielliptic" && id !== "best") return [];
    if (!inOrbit(s) || !B) return [];
    // How high, on a scale that grows: from just above the air to most of the way out of the body's pull.
    const low = at.body.space * 1.06;
    // Up to where a bi-elliptic transfer still has room to go further out (farOut).
    const high = Math.min(B.soi * 0.3, B.radius * 400) - B.radius;
    const toH = (v: number) => low * (high / low) ** (v / 100);
    const toV = (h: number) => (100 * Math.log(h / low)) / Math.log(high / low);
    const rows: MenuRow[] = [
      {
        kind: "slider",
        label: "To",
        value: Math.max(0, Math.min(100, toV(heightNow(s)))),
        min: 0,
        max: 100,
        step: 0.5,
        show: (v) => km(toH(v)),
        set: (v) => {
          height = toH(v);
          publish(ctx);
        },
      },
    ];
    const t = theirs(s);
    if (t !== null)
      rows.push({
        kind: "button",
        label: `Target's orbit · ${km(t)}`,
        on: height === null,
        act: () => {
          height = null;
          publish(ctx);
        },
      });
    return rows;
  }

  // ---- The tab ------------------------------------------------------------------------------------------
  /** The tab as it is now, or null where there is no ship to fly. */
  function tabFor(ctx: ModCtx): MapTab | null {
    const at = ctx.commands.closed ? null : here(ctx);
    if (!at) return null;
    const can = offered(ctx);
    if (!flying && !ready && mode && !can.includes(mode)) mode = null;
    const id = mode ?? can[0] ?? null;
    const rows: MenuRow[] = [];
    if (flying || ready) {
      rows.push(
        { kind: "heading", text: NAMES[id ?? "orbit"] },
        {
          kind: "info",
          text: ready ? "Waiting for the launch" : doing || "Flying",
          tone: "good",
        },
      );
      const s = ctx.ship.figures;
      if (s && !ready)
        rows.push(
          { kind: "value", label: "Burns left", value: `${s.burns}` },
          {
            kind: "value",
            label: "Δv left",
            value: `${Math.round(s.delta_v)} m/s`,
          },
        );
      rows.push({ kind: "button", label: "Stop", act: stop });
    } else if (!id) {
      rows.push({ kind: "info", text: "Nothing to do from here" });
    } else {
      rows.push({
        kind: "choice",
        label: "Mode",
        value: id,
        options: can.map((m) => ({ id: m, name: NAMES[m] })),
        set: (v) => {
          mode = v as ModeId;
          if (mode === "intercept" || mode === "phasing") prepare(ctx, mode);
          publish(ctx);
        },
        about: [...ABOUT[id], "Any flight key takes the ship back."],
      });
      rows.push(...settings(ctx, id));
      if (id === "intercept" || id === "phasing") {
        if (unplanned)
          rows.push({ kind: "info", text: unplanned, tone: "warn" });
        else if (planned.endsWith("…"))
          rows.push({ kind: "info", text: "Working it out" });
      }
      const c = costOf(ctx, id);
      if (c)
        rows.push({
          kind: "value",
          label: Number.isFinite(c.time) ? `Δv · ${span(c.time)}` : "Δv",
          value: `${Math.round(c.dv)} m/s`,
        });
      // The other transfer beside it, so it is plain which pays.
      const B = bodyOf(ctx);
      const s = ctx.ship.figures;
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
        label: id === "orbit" ? "Go: launch when ready" : "Go",
        on: true,
        act: () => {
          mode = id;
          go(ctx, id);
          publish(ctx);
        },
      });
    }
    return { title: "Autopilot", rows };
  }

  // Said when something in it changes: the player's choices, what the autopilot does, what it has planned; and a few times a
  // second while a ship is flown, for the figures that move (Δv left, what is offered).
  let seen: ModCtx | null = null;
  let timer = 0;
  function publish(ctx: ModCtx) {
    const tab = tabFor(ctx);
    p.ctx.screen.set("mapTabs", tab ? { tabs: [tab] } : null);
  }
  /** Keeps the tab said while this is the ship's page. */
  function watch(ctx: ModCtx) {
    seen = ctx;
    timer ||= window.setInterval(() => seen && publish(seen), 500);
    publish(ctx);
  }
  p.on("launch", (_, ctx) => {
    stop();
    watch(ctx);
  });

  // Come back to a ship already on the pad or in flight, with no launch to tell of it: told as each flight starts.
  p.when("time > -1", (_, ctx) => watch(ctx));

  p.ctx.hangar.on("hangar", () => {
    stop();
    p.ctx.screen.set("mapTabs", null);
  });
  // The player has launched: from the map, where the switch is, back to the ship.
  p.ctx.ship.on("countdown", () => {
    if (ready) void p.ctx.screen.showMap({ open: false });
  });
  p.when(`climb > ${UP}`, (_, ctx) => {
    if (ready) void fly(ctx);
  });
  p.ctx.screen.on("key", ({ code }) => {
    if (flying && FLIES.test(code)) stop();
  });

  p.reading("on", "1 while it is switched on or flies, 0 once it is off", () =>
    ready || flying ? 1 : 0,
  );
  p.command({
    name: "to_orbit",
    was: "switch",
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
    run: (a, ctx) => {
      const at = here(ctx);
      if (!at) throw new Error("No ship is being flown");
      watch(ctx);
      if (a.altitude_km !== undefined) {
        if ((a.altitude_km as number) < at.least)
          throw new Error(
            `Here an orbit has to be ${at.least} km high or more`,
          );
        altitude = a.altitude_km as number;
      }
      if (a.inclination !== undefined) inclination = a.inclination as number;
      if (!a.on) stop();
      else go(ctx, "orbit");
      mode = "orbit";
      return ready
        ? "The autopilot is on and waits for the launch"
        : flying
          ? "The autopilot has the ship"
          : "The autopilot is off";
    },
  });
  p.command({
    name: "fly",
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
    run: (a, ctx) => {
      const id = a.mode as ModeId;
      if (a.offset_m !== undefined) offset = a.offset_m as number;
      if (!offered(ctx).includes(id))
        throw new Error(`${NAMES[id]} can't be flown from here`);
      if (a.altitude_km !== undefined)
        height = (a.altitude_km as number) * 1000;
      mode = id;
      watch(ctx);
      go(ctx, id);
      return `The autopilot flies ${NAMES[id]}`;
    },
  });
};
