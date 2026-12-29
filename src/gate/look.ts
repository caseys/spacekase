/**
 * look.ts: what a walled mod reads (the plan's 2.6 and "What our mods need", row 1): the game tells it in news, and the one
 * command `read` gives the present copy for the first read.
 *
 * What it is for: a mod outside the page can't look into the game, so what it may know is sent, only to a mod that listens
 * and only when it changed. Nothing is sent a frame: one beat a second looks at what somebody listens to.
 * What it owns: the news `ships`, `bodies`, `sites`, `stores`, `design`, `earned`, `season`, `now`, `crew`, `docked`, `power`, `parts`, `joints` and `buttons`, the command `read`,
 * the beat, and the news `flight_ended` (told by the game, main.ts, when a flight ends). main.ts says where each comes from (`lookFrom`).
 *
 * Every news has one field named as it is, so that `ctx.world.ships` is that field; `now` and `season` hold their own.
 * A field left out says there is none (no ship flown, nothing earned).
 */
import type {
  BodyView,
  ButtonView,
  CrewView,
  DockedView,
  JointView,
  PartView,
  PowerView,
  SiteView,
} from "../plugins/api";
import type { Earned } from "../plugins/narration";
import type { ShipView } from "../plugins/shipViews";
import type { Design } from "../vessel/shipPlan";
import { add, heardBy, tell } from "./door";
import type { Carried } from "./items";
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
  "crew",
  "docked",
  "power",
  "parts",
  "joints",
  "buttons",
  "carried",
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
        "The star, planets and moons: { id, name, radius, mu, space, low, to_orbit, land_cost, trip_cost: { leave, enter }, solid, soi, position: [x, y, z] (m, root frame, for `time`), parent: the id of what it goes round or null, orbit: { a, period, phase0, e?, i?, Om?, w? } round its parent or none, turn: { phase, period, tilt?, tiltTurn? } }",
      ),
    },
    about:
      "The star, planets and moons and where they are, once a second when they changed.",
  },
  sites: {
    in: {
      time,
      sites: typedList<SiteView>(
        "The launch sites: { id, name, body, position: [x, y, z] (m, root frame), buildings: [{ id, kind, name, north, east, faces, open?, pad?, runway?: { long, wide } }] }. north and east are m from the middle of the pad; pad: a ship can start from it",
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
  crew: {
    in: {
      crew: typedList<CrewView>(
        "Everybody hired: { id, name, role, level (1 to 5), state: free, resting, aboard, outside or away, ship?: the ship they are on, part?, seat?: where they sit on the ship flown }",
      ),
    },
    about:
      "Who is hired and where they are, once a second when it changed: hired, boarding, going out, resting and lost all show here.",
  },
  docked: {
    in: {
      docked: typedList<DockedView>(
        "The joints that hold the ship flown together with others: { part, parent, ships: the names of the two, grabbed: held by a grabber, not by ports }. To part them: use_part with that part, control Undock (or Let go)",
      ),
    },
    about:
      "Which ships are docked into the one flown and at which parts, once a second when it changed. Empty when it is by itself or none is flown.",
  },
  power: {
    in: {
      power: maybe(
        typed<PowerView>(
          "The battery and what goes in and out: { charge, cap (Wh), make, use (W), sun (light on the panels, 1 at Tellus), level: 0 fine, 1 saving, 2 critical, 3 flat }",
        ),
      ),
    },
    about:
      "The electricity of the ship flown, once a second when it changed. Empty when it has no use for any, or none is flown.",
  },
  parts: {
    in: {
      parts: typedList<PartView>(
        "The parts still on the ship flown: { part: its number, id: in the catalog, name, kind, faults: those of `faults` it can have }",
      ),
    },
    about:
      "The parts of the ship flown, once a second when they changed: after staging, docking or a loss the list is another. Empty when none is flown. What a part can do is told by read_parts, in words.",
  },
  joints: {
    in: {
      joints: typedList<JointView>(
        "The hinges, turntables, pistons and swivels of the ship flown, and each piece of its arms: { part, kind, at, to, speed?, min?, max?, unit, moving, stuck: too heavy for it, control? }. To move one: use_part with its part, its control and the value",
      ),
    },
    about:
      "The robotic joints of the ship flown and where each is, once a second when it changed. Empty when it has none, or none is flown.",
  },
  buttons: {
    in: {
      buttons: typedList<ButtonView>(
        "The action buttons that do something now: { n, name, on: it is in state B, or on its way there }",
      ),
    },
    about:
      "The action buttons (the Auto tab) of the ship flown, once a second when they changed. To press one: press_button.",
  },
  carried: {
    in: {
      carried: maybe(
        typed<Carried>(
          "{ people: [{ who (name), things: [{ id, name, count }] }], lockers: [{ part (index), name, slots, volume (liters), things }] }: the people of the ship flown, aboard and outside, with what they wear, pocket and hold, and its lockers",
        ),
      ),
    },
    about:
      "What the ship flown and its people carry, once a second when it changed. Empty when no ship is flown.",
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

/** One of them as it is now, for a mod on the page (src/plugins/ui.ts). */
export function lookNow(name: Look): Record<string, any> {
  if (!host) throw new Error("The game is still loading");
  return host[name]();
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

/** The finer reason for what the sim says of a destroyed ship, where it can be told. */
export function whyDestroyed(reason: string) {
  if (
    reason === "burnup" ||
    reason === "pad" ||
    reason.startsWith("burned up ")
  )
    return "burnt";
  if (reason === "aero") return "broke up";
  if (reason.startsWith("a tank burst")) return "blew up";
  if (/^(impact|fell over and hit|hit the ground) at /.test(reason))
    return "crashed";
}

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
    why: {
      type: "string",
      enum: ["recovered", "crashed", "burnt", "blew up", "broke up", "left"],
      description:
        "The finer reason. crashed: hit the ground or water too hard; burnt: heat; blew up: a tank burst; broke up: the air tore it apart; recovered and left: as in how. Left out when it was destroyed some other way",
      optional: true,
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
      "The present copy of ships, bodies, sites, stores, design, earned, season, now, crew, docked, power, parts, joints, buttons or carried, as the news of that name would carry it: for the first read, before any news has come.",
  },
  (args) => {
    return lookNow(args.what as Look);
  },
);

// The questions the game puts to the mods before an action (asks.ts; hiring: app/crewCommands.ts). A mod's line: ctx.ship.before.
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
    "A ship is about to go to the pad: a mod may refuse with a reason, or change who flies. Asked once, the game waits for the answer.",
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
    "A ship is about to be recovered: a mod may refuse with a reason. Nothing can be changed (the credits are the ledger's). Asked once, the game waits for the answer.",
});

add({
  name: "before_dock",
  kind: "question",
  group: "fly",
  in: {
    ship: { type: "string", description: "The ship flown" },
    with: { type: "string", description: "The ship it is about to join" },
    grabbed: {
      type: "boolean",
      description: "A grabber takes hold, instead of two ports",
    },
  },
  about:
    "The ship flown is about to join another: a mod may refuse with a reason, and they stay apart until they have been away from each other. Asked once, the game waits for the answer.",
});

add({
  name: "before_eva",
  kind: "question",
  group: "fly",
  in: {
    ship: { type: "string", description: "The ship they leave" },
    who: { type: "string", description: "Who goes out" },
    role: { type: "string", description: "Their role" },
    how: {
      type: "string",
      enum: ["exit", "walk"],
      description: "exit: onto the ground or a ladder; walk: into space",
    },
  },
  about:
    "Somebody is about to go outside: a mod may refuse with a reason. Never asked about a bail out. Asked once, the game waits for the answer.",
});

add({
  name: "before_hire_crew",
  kind: "question",
  group: "build",
  in: {
    crew: { type: "number", description: "How many are hired already" },
  },
  about:
    "A recruit is about to be hired: a mod may refuse with a reason. Who comes is chance, and not known yet. Asked once, the game waits for the answer.",
});

add({
  name: "before_build",
  kind: "question",
  group: "build",
  in: {
    site: { type: "string", description: "The launch site's name" },
    kinds: {
      type: "array",
      items: { type: "string" },
      description:
        "What is to be put up, by kind (as list_buildings has them); a mod's own is `<mod>.<name>`",
    },
  },
  about:
    "New buildings are about to be put up at a launch site: a mod may refuse with a reason. Not asked when one is moved or removed. Asked once, the game waits for the answer.",
});
