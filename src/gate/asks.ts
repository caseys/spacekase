/**
 * asks.ts: the game's questions to the mods before a launch, a recovery, docking, going outside and building (the plan's slice 6).
 *
 * What it is for: main.ts calls `askLaunch` and `askRecover` where the player's (or an agent's) action begins; they put the
 * arguments together, call `before` (before.ts) and turn the answer into what the game does. Nobody registered: no wait.
 * What it owns: the arguments of the questions and what a change does. A refusal's line is told to the player by the
 * caller, in the game's own message style: "<mod>: <reason>".
 */
import { showMsg, tellHere } from "../app/simLink";
import { appMode, live, simGen } from "../app/ctx";
import { seat } from "../app/crewCommands";
import { roster, seating } from "../crew/roster";
import { siteById } from "../terrain/sites";
import { cloneCraft, type Craft } from "../vessel/craft";
import { partDef } from "../vessel/catalog";
import type { Earning } from "../world/earning";
import type { Vessel } from "../world/store";
import { uiHooks } from "../plugins/ui";
import { titleScreen } from "../plugins/title";
import { ask, asked, dialogOpen } from "../ui/worlds";
import { awake } from "../waiting";
import { before, setAskPage } from "./before";

/** ms (awake) after which the card, closed or not yet shown for another, is shown (again). The wait goes on either way. */
const AGAIN = 20_000;
/** The card of a long wait, as the flight's own "Waiting for …": closed, it goes on waiting. Returns its way down. */
function waits(line: string) {
  let box: typeof asked = null;
  const show = () => {
    if (dialogOpen()) return clock.again();
    const closed = ask(line, "", ["Keep waiting"]);
    const mine = (box = asked);
    void closed.then(() => {
      if (box !== mine) return;
      box = null;
      clock.again();
    });
  };
  const clock = awake(AGAIN, show);
  show();
  return () => {
    clock.off();
    const b = box;
    box = null;
    if (b && asked === b) b.pick(0);
  };
}
/** main.ts calls it: what before.ts needs of the page. */
export const startAsks = () =>
  setAskPage({
    now: () => [simGen, live?.world, appMode, titleScreen.covers],
    waits,
  });

/** Asks the mods about an action that they can only refuse. True: one did, and the player has been told. */
export async function stopped(name: string, args: Record<string, unknown>) {
  const r = await before(name, args);
  if (r.ok) return false;
  if (r.say) showMsg(r.say); // ("": the same is being asked already)
  return true;
}

/** The names of those in a design's seats now. */
const flyers = (c: Craft) => {
  const by = new Map(roster().map((x) => [x.id, x.name]));
  return seating(c).flatMap((p) =>
    p.seats.flatMap((id) => by.get(id ?? "") ?? []),
  );
};

/** The parts of a design in a plain form for a mod: the id, what it is, and the kinds of its modules. */
const partsOf = (c: Craft) =>
  c.parts.map((p) => {
    const d = partDef(p.part);
    return { id: d.id, kind: d.kind, modules: Object.keys(d.modules ?? {}) };
  });

/** What the last launch was refused with, for the agent that asked (go_to_pad); said once. */
let refused = "";
export const launchRefusal = () => {
  const s = refused;
  refused = "";
  return s;
};

/**
 * Asks the mods before a ship goes to the pad. True: stopped, and the player has been told ("<mod>: <reason>"); false: go
 * on (the crew of `c` may have been changed).
 */
export async function askLaunch(
  c: Craft,
  when: string | undefined,
  price: number,
): Promise<boolean> {
  refused = "";
  const crew = flyers(c);
  const r = await before(
    "before_launch",
    {
      ship: c.name,
      site: siteById(live.world.site).name,
      crew,
      ...(when && { when }),
      price,
      parts: partsOf(c),
    },
    undefined,
    // Tried on a copy: a crew that can't fly drops the change (told in the mod's log), never the launch.
    (ch) => {
      if (!Array.isArray(ch.crew)) return null;
      try {
        seat(cloneCraft(c), ch.crew as string[]);
        return null;
      } catch (e) {
        return e instanceof Error ? e.message : String(e);
      }
    },
  );
  if (!r.ok) {
    refused = r.say;
    if (r.say) tellHere(r.say); // ("" : the same launch is being asked already)
    return true;
  }
  const now = r.args.crew as string[];
  if (now.length === crew.length && now.every((n, i) => n === crew[i]))
    return false;
  try {
    seat(c, now);
    return false;
  } catch (e) {
    tellHere(
      `The crew a mod chose can't fly: ${e instanceof Error ? e.message : String(e)}`,
    );
    return true;
  }
}

/** What the news `launch` says: the design, its name, the site and who flies. */
export const launched = (c: Craft) => {
  const by = new Map(roster().map((x) => [x.id, x.name]));
  const crew = Object.values(c.crew ?? {}).flatMap((s) =>
    s.flatMap((id) => by.get(id ?? "") ?? []),
  );
  return {
    craft: cloneCraft(c),
    ship: c.name,
    site: siteById(live.world.site).name,
    ...(crew.length && { crew }),
  };
};

const crewOf = (v: Vessel) => (v.state.crew?.aboard ?? []).map((c) => c.name);

/** Tells the news `flight_ended` for a ship taken out of the world here, if the flight ends with it (`ending`). */
export const ended = (
  v: Vessel,
  home: boolean,
  ending: boolean,
  back: number,
) => {
  const crew = crewOf(v);
  if (ending)
    uiHooks.emit("flight_ended", {
      ship: v.name,
      how: home ? "recovered" : "left",
      why: home ? "recovered" : "left",
      ...(home && { back }),
      ...(crew.length && { crew }),
    });
};

/**
 * A ship is taken out of the world, home or not (nothing comes back if not): asks the mods, then takes the credits (a mod can't change them: the ledger takes only the amount it works out itself). Null: refused, and the player has
 * been told. Else what came back.
 */
export async function recovered(v: Vessel, home: boolean, earning: Earning) {
  if (!home) return 0;
  const r = await before("before_recover", {
    ship: v.name,
    back: earning.owed(v),
    crew: crewOf(v),
  });
  // (gone in the wait, by another way out: nothing more to take)
  if (r.ok) return live.all.includes(v) ? earning.home(v) : null;
  if (r.say) showMsg(r.say);
  return null;
}
