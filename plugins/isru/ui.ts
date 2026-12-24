import type {
  MenuRow,
  ModCtx,
  Readout,
  UiPlugin,
  Values,
} from "../../src/plugins/api";
import { pct } from "./deposits";
import { findOre, lookNear } from "./find";
import { mapPage } from "./page";
import { Survey, handScan, survey, swath } from "./survey";

const kg = (m: number) =>
  m < 1000
    ? `${Math.round(m)} kg`
    : `${(m / 1000).toFixed(m < 10_000 ? 2 : 1)} t`;

export default (p: UiPlugin) => {
  const { ship, world, screen, kept } = p.ctx;
  let map: Survey | null = null;
  let of: object | null = null;
  let last: number | null = null;
  let save = 0; // s until the survey may be kept again
  const known = () => {
    if (of !== kept.world) {
      of = kept.world;
      map = new Survey(kept.world);
    }
    return map!;
  };
  // What the map looks at, as the game asked for it: the answers stay until it asks again.
  const overlays: Values["map_overlay"]["by_body"] = {};
  const soils: Values["soil"]["by_body"] = {};
  const menus: Record<number, MenuRow[]> = {};

  screen.on("mapOverlayFor", ({ body }) => {
    overlays[body.id] = known().picture(body);
    screen.set("mapOverlay", { by_body: { ...overlays } });
  });

  p.on("soilFor", ({ body, places }, ctx) => {
    const found = lookNear(body, places, (at) => ctx.ground(body.id, at).water);
    // What a lab says is as good as having stood there: it goes on the ore map.
    const m = known();
    for (const x of [found.here[found.here.length - 1], found.ore, found.ice])
      if (x && x.rich >= 0.01) m.mark(body, x.place);
    if (m.flush()) kept.save();
    soils[body.id] = found;
    world.set("soil", { by_body: { ...soils } });
  });

  // The ORE MAP page: painted again when what it shows changes, looked at four times a second.
  let near = false;
  let pageNow = "";
  const refreshPage = (ctx: ModCtx) => {
    const me = ctx.world.ships.find((s) => s.flying);
    if (!me) {
      if (pageNow) screen.set("cockpitPage", null);
      pageNow = "";
      return;
    }
    const page = mapPage(known(), me, ctx, near, () => {
      near = !near;
      refreshPage(ctx);
    });
    if (page.version === pageNow) return;
    pageNow = String(page.version);
    screen.set("cockpitPage", { pages: [page] });
  };

  p.on("partMenuFor", ({ index, part }, ctx) => {
    const d = part.modules?.["isru.scanner"];
    const f = ctx.flight;
    const me = ctx.world.ships.find((s) => s.flying);
    const o = me?.over(ctx.clock.time);
    const b = o && ctx.world.bodies.find((x) => x.id === o.body);
    if (!d || !f || !o || !b) delete menus[index];
    else {
      const open = (f.mods?.[index]?.deploy?.at ?? 1) >= 1;
      const s = me!.landed
        ? "It scans from orbit"
        : swath(d as any, o.altitude, b.radius);
      menus[index] = [
        {
          kind: "info",
          text: !open
            ? "Open it to scan"
            : f.power?.dead
              ? "No power"
              : typeof s === "string"
                ? s
                : `Scanning ${Math.round((s * b.radius) / 1000)} km to each side`,
        },
        {
          kind: "info",
          text: `${pct(known().share(b.id))} of ${b.name} scanned. An orbit over the poles sees all of it`,
        },
      ];
    }
    ship.set("partMenu", { rows: { ...menus } });
  });

  ship.on("crewActionsFor", ({ name, standing, body, place }) => {
    ship.set("crewActions", {
      actions: !standing
        ? []
        : [
            {
              key: "K",
              label: "Scan for ore",
              gesture: "kneel",
              act: () => {
                const { here, hint } = handScan(body, place);
                const m = known();
                if (here.rich < 0.01)
                  return void screen.message({
                    text: `${name}'s scanner finds no ore here`,
                  });
                m.mark(body, place);
                if (m.flush()) kept.save();
                void screen.message({
                  text: `${name}'s scanner: ${pct(here.rich)} ore, ${pct(here.fuel)} of it fuel. ${hint ? `Better: ${hint}` : "Nothing better near here"}`,
                });
              },
            },
          ],
    });
  });

  const aboard = (ctx: ModCtx) => {
    const s = ctx.flight?.stores;
    return s?.room.ore
      ? {
          room: s.room.ore,
          kg: (s.kg["isru.fuel-ore"] ?? 0) + (s.kg["isru.oxidizer-ore"] ?? 0),
        }
      : null;
  };
  p.command({
    name: "find_ore",
    description:
      "Where the best ground to mine is, of what has been scanned: how much of it is ore, where it is, how high and steep, and how far from the ship.",
    readOnly: true,
    anywhere: true,
    input: {
      body: {
        type: "string",
        optional: true,
        description: "Which world: the one the ship is at, if left out",
      },
      within_km: {
        type: "number",
        optional: true,
        min: 1,
        description: "Only this near to the ship, along the ground",
      },
    },
    run: ({ body, within_km }, ctx) =>
      findOre(
        known(),
        ctx,
        body as string | undefined,
        within_km as number | undefined,
      ),
  });
  p.reading("ore", "ore aboard, kg", (ctx) => aboard(ctx)?.kg ?? null);
  p.reading("ore_full", "how full the ore tanks are, %", (ctx) => {
    const a = aboard(ctx);
    return a && (a.kg / a.room) * 100;
  });

  /** The ORE row under the staging panel, or none. */
  const oreRow = (ctx: ModCtx): Readout[] | null => {
    const s = ctx.flight?.stores;
    const room = s?.room.ore;
    if (!s || !room) return null;
    const fuel = s.kg["isru.fuel-ore"] ?? 0;
    const oxidizer = s.kg["isru.oxidizer-ore"] ?? 0;
    const all = fuel + oxidizer;
    const made = Object.values(ctx.flight?.works ?? {}).reduce(
      (m, w) => m + Math.max(0, w.rates.propellant ?? 0),
      0,
    );
    return [
      {
        label: "ORE",
        value: kg(all),
        level: all / room,
        note:
          made > 0.05
            ? `+${made.toFixed(0)} kg/h fuel`
            : all > 0.5
              ? `${Math.round((fuel / all) * 100)}% fuel`
              : "empty",
        title: `Fuel ore ${kg(fuel)}, oxidizer ore ${kg(oxidizer)}, room for ${kg(room)}`,
      },
    ];
  };
  let rowsNow = "";

  // Four times a second: the survey, then what the page and the readout show.
  const LOOK = 0.25;
  const look = (ctx: ModCtx) => {
    if (!ctx.flight) return;
    save -= LOOK;
    const t = ctx.clock.time;
    const from = last === null || last > t ? t : last;
    last = t;
    const m = known();
    const say = survey(m, ctx, from, t);
    if (say) void screen.message({ text: say });
    if (save <= 0 && m.flush()) {
      save = 10;
      kept.save();
    }
    // The ore map goes on being drawn while it is looked at, and a world first scanned shows at once.
    for (const [id, was] of Object.entries(overlays)) {
      const b = ctx.world.bodies.find((x) => x.id === Number(id));
      const now = b ? m.picture(b) : was;
      if (b && now !== was) {
        overlays[b.id] = now;
        screen.set("mapOverlay", { by_body: { ...overlays } });
      }
    }
    refreshPage(ctx);
    const rows = oreRow(ctx);
    const key = JSON.stringify(rows);
    if (key !== rowsNow) {
      rowsNow = key;
      screen.set("readings", rows && { rows });
    }
  };
  let timer: ReturnType<typeof setInterval> | null = null;
  const start = (_: unknown, ctx: ModCtx) => {
    timer ??= setInterval(() => look(ctx), LOOK * 1000);
  };
  p.on("begin", start);
  p.on("launch", (_, ctx) => {
    last = null;
    start(_, ctx);
  });
};
