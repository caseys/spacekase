/**
 * look.ts: what a walled mod reads (the plan's 2.6 and "What our mods need", row 1): the game tells it in news, and the one
 * command `read` gives the present copy for the first read.
 *
 * What it is for: a mod outside the page can't look into the game, so what it may know is sent, only to a mod that listens
 * and only when it changed. Nothing is sent a frame: one beat a second looks at what somebody listens to.
 * What it owns: the news `ships`, `bodies`, `sites`, `stores`, `design`, `earned`, `season` and `now`, the command `read`,
 * the beat, and the news `flight_ended` (told by the game, main.ts, when a flight ends). main.ts says where each comes from (`lookFrom`).
 *
 * Every news has one field named as it is, so that `ctx.world.ships` is that field; `now` and `season` hold their own.
 * A field left out says there is none (no ship flown, nothing earned).
 */
import type { BodyView, SiteView } from "../plugins/api";
import type { Earned } from "../plugins/narration";
import type { ShipView } from "../plugins/shipViews";
import type { Design } from "../vessel/shipPlan";
import { add, heardBy, tell } from "./door";
import { maybe, typed, typedList, type NewsOf, type Shape } from "./shape";
import type { Entry } from "./table";

/** The names of what is told. A command and a news can't share a name, so none of these is a command's (`stage` is). */
export const LOOKS = [
  "ships",
  "bodies",
  "sites",
  "stores",
  "design",
  "earned",
  "season",
  "now",
] as const;
export type Look = (typeof LOOKS)[number];
/** Where each comes from: its info as the entry's shape says, `{}` for none. */
export type LookHost = Record<Look, () => object>;

const time = {
  type: "number",
  description: "The world's clock, s, that the places hold for",
} as const;

/** Each shape is the one place its fields are written: the types of what a mod is told come from it (`News`). */
const SHAPES = {
  ships: {
    in: {
      time,
      ships: typedList<ShipView>(
        "The 200 nearest ships, the one flown first: { id, name, flying, body, landed, crewed, powered, parts, and either orbit or position }. A coasting ship has orbit: its way as pieces { body, t0, r0: [x, y, z], v0: [x, y, z] } (state at t0, m and m/s from the body's centre), and no position: use ctx.world.positionAt. Others have position: [x, y, z] (m, root frame, for `time`). parts: those that carry a mod's own module (as comms.antenna): { index, id, modules, state }",
      ),
    },
    about:
      "The ships in the world, once a second when they changed, and only to a mod that listens. Read it once with `read` first. Where a ship is at any time comes from ctx.world.positionAt, with no more messages.",
  },
  bodies: {
    in: {
      time,
      bodies: typedList<BodyView>(
        "The star, planets and moons: { id, name, radius, mu, space, solid, soi, position: [x, y, z] (m, root frame, for `time`), parent: the id of what it goes round or null, orbit: { a, period, phase0, e?, i?, Om?, w? } round its parent or none, turn: { phase, period, tilt?, tiltTurn? } }",
      ),
    },
    about:
      "The star, planets and moons and where they are, once a second when they changed.",
  },
  sites: {
    in: {
      time,
      sites: typedList<SiteView>(
        "The launch sites: { id, name, body, position: [x, y, z] } (m, root frame)",
      ),
    },
    about:
      "The launch sites and where they are, once a second when they changed.",
  },
  stores: {
    in: {
      kg: maybe(
        typed<Record<string, number>>("kg of each resource aboard, by name"),
      ),
      room: maybe(typed<Record<string, number>>("Room by kind of store, kg")),
      works: maybe(
        typed<
          Record<
            string,
            { a: number; text: string[]; rates: Record<string, number> }
          >
        >(
          "What drills and processors do, by part index: { a: how hard 0 to 1, text: lines, rates: kg/h by resource }",
        ),
      ),
    },
    about:
      "What the ship flown carries and what works aboard, once a second in flight when it changed. Empty when no ship is flown.",
  },
  design: {
    in: {
      design: maybe(
        typed<Design>(
          "The ship in the builder: { craft: { name, parts: [{ id, part (the part's id in the catalog), parent, stage, ... }] }, mass (kg), delta_v (m/s), stages: [{ name, delta_v, thrust_to_weight, thrust_to_weight_sea, burn }], problems: [words] }",
        ),
      ),
    },
    about:
      "The ship in the builder, when it changes. Empty outside the builder.",
  },
  earned: {
    in: {
      earned: maybe(
        typed<Earned>(
          "{ credits, science, goal, help, progress }: what has been earned and what the goal lacks",
        ),
      ),
    },
    about:
      "What has been earned, when it changes. Empty in a world where nothing is earned.",
  },
  season: {
    in: {
      name: {
        type: "string",
        enum: ["spring", "summer", "fall", "winter"],
        optional: true,
        description:
          "The season where the ship is (Home Island when none is flown)",
      },
      through: {
        type: "number",
        optional: true,
        min: 0,
        max: 1,
        description: "How far through it",
      },
    },
    about:
      "The season where the ship is, when it changes. Empty on a world without seasons.",
  },
  now: {
    in: {
      time,
      warp: {
        type: "number",
        description: "The time warp now, as a rate (1 is real time)",
      },
      shown: {
        type: "boolean",
        description: "The page is shown: the player is looking",
      },
      closed: {
        type: "string",
        optional: true,
        description:
          "Why commands are closed now (the online world); left out: open",
      },
      singing: { type: "boolean", description: "A song is playing" },
    },
    about:
      "The time, warp, whether the page is shown, whether commands are closed and whether a song plays: once a second when any changed.",
  },
} as const satisfies Record<Look, { in: Shape; about: string }>;

let host: LookHost | null = null;
/** Last sent, as text, for each look somebody listens to: what a new listener's first change is judged against. */
const sent = new Map<Look, string>();

/** Says where each comes from, and starts the beat. Done once, by main.ts. */
export function lookFrom(h: LookHost) {
  host = h;
  setInterval(beat, 1000);
}

/** Once a second: what somebody hears and changed is told. A look nobody hears is not even worked out. */
function beat() {
  if (!host) return;
  for (const name of LOOKS) {
    if (!heardBy(name)) {
      sent.delete(name);
      continue;
    }
    let info: object;
    try {
      info = host[name]();
    } catch {
      continue; // (the game is still loading: the next beat)
    }
    const text = JSON.stringify(info);
    if (sent.get(name) === text) continue;
    sent.set(name, text);
    tell(name, info);
  }
}

for (const name of LOOKS)
  add({
    name,
    kind: "news",
    group: "look",
    in: SHAPES[name].in,
    about: SHAPES[name].about,
  });

const flightEnded = {
  name: "flight_ended",
  kind: "news",
  group: "look",
  in: {
    ship: {
      type: "string",
      description: "The name of the ship that was flown",
    },
    back: {
      type: "number",
      description: "Credits that came back for it, when it was recovered",
      optional: true,
    },
    crew: {
      type: "array",
      items: { type: "string" },
      description: "Who was aboard, by name; left out if nobody was",
      optional: true,
    },
    how: {
      type: "string",
      enum: ["recovered", "destroyed", "left"],
      description:
        "recovered: taken home from the ground of its home planet, which pays; destroyed: it was lost; left: given up where it lies, or taken out of the world elsewhere",
    },
  },
  about:
    "A flight is over: the ship was recovered, destroyed or left. Told when it happens, only to a mod that listens.",
} as const satisfies Entry;
declare module "./types" {
  interface News
    extends
      NewsOf<{ [K in Look]: { name: K; in: (typeof SHAPES)[K]["in"] } }[Look]>,
      NewsOf<typeof flightEnded> {}
}
add(flightEnded);

add(
  {
    name: "read",
    kind: "command",
    group: "look",
    in: {
      what: {
        type: "string",
        enum: [...LOOKS],
        description: "Which one: the same names as the news",
      },
    },
    rate: { perMinute: 60 },
    about:
      "The present copy of ships, bodies, sites, stores, design, earned, season or now, as the news of that name would carry it: for the first read, before any news has come.",
  },
  (args) => {
    if (!host) throw new Error("The game is still loading");
    const name = args.what as Look;
    return host[name]();
  },
);

// The questions the game puts to the mods before a launch and a recovery (asks.ts). A mod's line: ctx.ship.before.
add({
  name: "before_launch",
  kind: "question",
  group: "fly",
  in: {
    ship: { type: "string", description: "The ship's name" },
    site: { type: "string", description: "The launch site's name" },
    crew: {
      type: "array",
      items: { type: "string" },
      description: "Who flies, by name, seat by seat; empty if nobody",
    },
    when: {
      type: "string",
      enum: ["now", "day", "night"],
      description: "The time of day, if it was chosen",
      optional: true,
    },
    price: {
      type: "number",
      description: "What it cost to build, in credits",
    },
    parts: {
      type: "array",
      items: {
        type: "object",
        shape: {
          id: { type: "string", description: "The part's id in the catalog" },
          kind: {
            type: "string",
            description:
              "What it is: part, pod, tank, engine, solid, decoupler, radial, nose, adapter, leg, chute, fairing, light, rcs, mono, fin, dock or shield",
          },
          modules: {
            type: "array",
            items: { type: "string" },
            description: "The kinds of its modules, if it has any",
          },
        },
      },
      description:
        "The ship as it is launched (unsaved changes in the builder too), one entry for each part",
    },
  },
  out: {
    crew: {
      type: "array",
      items: { type: "string" },
      description:
        "Who flies instead, by name, seat by seat: people hired and free; [\"nobody\"]: no one. A crew that can't fly (a name not hired, somebody away or twice, more than the seats) drops the change: the launch goes with the crew it had, and the mod's log says why",
      optional: true,
    },
  },
  about:
    "A ship is about to go to the pad: a mod may refuse with a reason, or change who flies. Asked once, the game waits up to 250 ms.",
});

add({
  name: "before_recover",
  kind: "question",
  group: "build",
  in: {
    ship: { type: "string", description: "The ship's name" },
    back: {
      type: "number",
      description: "The credits that come back for it",
    },
    crew: {
      type: "array",
      items: { type: "string" },
      description: "Who was aboard, by name; empty if nobody",
    },
  },
  about:
    "A ship is about to be recovered: a mod may refuse with a reason. Nothing can be changed (the credits are the ledger's). Asked once, the game waits up to 250 ms.",
});
