/**
 * shipCommands.ts: the game's commands for ships as they are written down (src/vessel/shipPlan.ts): the parts there
 * are, the ships kept, a new one or a changed one, off to the pad, and over to another ship of the world. Nothing here
 * needs a flight.
 */
import type { Command } from "../plugins/api";
import {
  craftNames,
  deleteCraft,
  keepCrafts,
  saveCraft,
  savedCraft,
} from "../editor/designs";
import {
  PARTS,
  categoryOf,
  engineIn,
  partDef,
  type PartDef,
} from "../vessel/catalog";
import {
  cantFly,
  cloneCraft,
  ispNow,
  missingParts,
  type Craft,
  flownLimit,
  setLimit,
} from "../vessel/craft";
import { SHIP_LIMITS } from "../vessel/limits";
import { feedsAt, letsThrough, setFeedsAt } from "../vessel/feed";
import { cleanText } from "../vessel/shipFile";
import { preflight } from "../vessel/preflight";
import { aboutShip, fromPlan, toPlan } from "../vessel/shipPlan";
import { aboutStock, EXAMPLES, STOCK, stockFor } from "../vessel/stock";
import { earns } from "../progress/program";
import { siteById } from "../terrain/sites";
import type { Caller } from "../gate/door";
import type { DataOn } from "../gate/own";
import { ask, asked, dialogOpen, listUp, shutList } from "../ui/worlds";
import { cardsAsking, pressCard } from "../ui/cards";
import { crewCommands, seat, siteNamed } from "./crewCommands";
import { roster } from "../crew/roster";
import { crewMenu } from "./evaMenus";
import { toggleMenu } from "./gameMenu";
import { online } from "./online";
import { siteList, shipList } from "./ownShips";
import { flightList, flyAgain } from "./routes";
import {
  appMode,
  changing,
  control,
  live,
  partMenu,
  simGen,
  snap,
} from "./ctx";
import { launchRefusal } from "../gate/asks";
import { WHEN, sunAtPad, type When } from "./launching";
import { onTheWay } from "./safe";

/** What this needs of main.ts. */
export interface ShipHooks {
  /** As from the list of ships: into the builder, and to the pad. */
  launch: (c: Craft, when?: When) => void;
  /** Out of what looks out from the builder: the map, the Infra tab. */
  closeView: () => void;
  /** The site launched from, from now on. */
  chooseSite: (id: string) => void;
  /** As "Fly" in the list of ships. refused: told why not. */
  fly: (id: string, refused: (why: string) => void) => unknown;
}

/** Not for a mod or an agent to answer: what is the player's alone (ui/worlds.ts). */
export const onlyPlayer = (q: NonNullable<typeof asked>) => q.player;
/** A mod's or the agent's wish to delete (or to replace) is put to the player first; no answer in 30 seconds is Keep. Throws if kept. */
export async function deleteAsked(
  who: Caller | undefined,
  what: string,
  verb: "delete" | "replace" = "delete",
) {
  if (who?.who !== "mod" && who?.who !== "agent") return;
  // ("Keep" first: the player's next Enter lands on it)
  const q = ask(
    `${who.id} wants to ${verb} ${what}`,
    "",
    ["Keep", verb === "delete" ? "Delete" : "Replace"],
    { player: true },
  );
  const mine = asked;
  const timer = setTimeout(() => {
    if (asked === mine) mine?.pick(0);
  }, 30000);
  const i = await q;
  clearTimeout(timer);
  if (i !== 1) throw new Error("The player kept it");
}

/** A mod's data on a saved ship: it goes with the design (src/gate/own.ts). */
export async function shipDataOf(name: string): Promise<DataOn> {
  const c = savedCraft(name);
  if (!c)
    throw new Error(
      `The player has no ship "${name}": a stock ship holds no data, so save a copy first`,
    );
  return { data: (c.data ??= {}), keep: () => saveCraft(c) };
}

// ---- Parts ------------------------------------------------------------------------------------------
/** Lines of the parts list in one answer. */
const MOST = 60;
const wide = (r: number) => tidy(2 * r);
const tidy = (v: number) => String(Math.round(v * 100) / 100);
function places(d: PartDef): string {
  const stack = [d.top && "top", d.bottom && "bottom"].filter(Boolean);
  const all = [
    stack.length === 2 ? "stacks" : stack[0] && `stacks by its ${stack[0]}`,
    d.srf && "goes on sides",
    d.srfTarget && "takes sides",
  ];
  return all.filter(Boolean).join(", ");
}
function partLine(d: PartDef): string {
  const e = d.engine && engineIn(d.engine);
  const width =
    d.rTop === d.rBot
      ? `${wide(d.rBot)} m wide`
      : `${wide(d.rTop)} m wide above, ${wide(d.rBot)} below`;
  const facts = [
    d.top || d.bottom ? width : "",
    `${tidy(d.h)} m high`,
    `${tidy(d.mass)} kg${d.prop ? ` + ${tidy(d.prop)} kg propellant` : ""}`,
    e &&
      `${tidy(e.thrustVac / 1000)} kN, Isp ${ispNow(e).ispVac.toFixed(0)} s (${ispNow(e).ispSL.toFixed(0)} at sea level)`,
    d.crew && `${d.crew.seats} crew`,
    places(d),
  ];
  return `${d.id}: ${d.name}; ${facts.filter(Boolean).join("; ")}`;
}
/** Those the builder offers, and not every version of each. */
const offered = () => PARTS.filter((d) => !d.hidden && !d.alien && !d.base);
function listParts(search: string, width?: number): string {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const found = offered().filter(
    (d) =>
      words.every((w) =>
        `${d.id} ${d.name} ${d.kind} ${categoryOf(d)}`
          .toLowerCase()
          .includes(w),
      ) &&
      (width === undefined ||
        ((d.top || d.bottom) &&
          [d.rTop, d.rBot].some((r) => Math.abs(2 * r - width) < 0.06))),
  );
  if (!found.length) {
    const kinds = [...new Set(offered().map(categoryOf))];
    throw new Error(
      `No such part. Try a word of: ${kinds.join(", ")}; or leave "search" out`,
    );
  }
  const more = found.length - MOST;
  return [
    ...found.slice(0, MOST).map(partLine),
    ...(more > 0 ? [`... and ${more} more: search for less`] : []),
  ].join("\n");
}

// ---- Ships ------------------------------------------------------------------------------------------
function shipOf(name: string): Craft {
  const c = savedCraft(name) ?? EXAMPLES.find((e) => e.name === name);
  if (!c) throw new Error(`There is no ship "${name}": see list_ships`);
  const gone = missingParts(c);
  if (gone.length)
    throw new Error(`"${name}" has parts that aren't here: ${gone.join(", ")}`);
  return c;
}
const report = (c: Craft) => {
  const { lines, wrong } = aboutShip(c);
  return [...lines, ...wrong.map((w) => `WARNING: ${w}`)].join("\n");
};
/** A ship a plan can't say: its parts, numbered. */
const byHand = (c: Craft) =>
  c.parts
    .map((p) =>
      [
        `${p.id}: ${p.part}`,
        p.parent >= 0 ? `on ${p.parent} (${p.node})` : "the first part",
        p.stage >= 0 && `stage ${p.stage + 1}`,
        p.limit !== undefined && `limit ${tidy(flownLimit(p)! * 100)}`,
        feedsAt(p, c.parts) && "fuel_through",
        p.paint && `paint ${p.paint}`,
      ]
        .filter(Boolean)
        .join(", "),
    )
    .join("\n");
async function keep(
  c: Craft,
  replace: boolean,
  who: Caller | undefined,
): Promise<string> {
  const was = savedCraft(c.name);
  if (was && !replace)
    throw new Error(
      `There is a ship "${c.name}" already: give another name, or "replace": true to write over it`,
    );
  if (was) {
    await deleteAsked(who, c.name, "replace");
    deleteCraft(c.name);
  }
  const [kept] = await keepCrafts([c]);
  return `Saved as "${kept.name}"\n${report(c)}`;
}
function nameOf(text: string): string {
  const name = cleanText(text, SHIP_LIMITS.name);
  if (!name) throw new Error("The ship needs a name");
  return name;
}
/** Changes to single parts, by number: what a ship built by hand can be given. */
function alter(c: Craft, changes: Record<string, unknown>) {
  for (const [id, x] of Object.entries(changes)) {
    const p = c.parts.find((q) => String(q.id) === id);
    if (!p) throw new Error(`The ship has no part ${id}`);
    const { limit, stage, fuel_through, ...odd } = (x ?? {}) as Record<
      string,
      unknown
    >;
    if (Object.keys(odd).length)
      throw new Error(
        'Only "limit", "stage" and "fuel_through" of a part can be changed',
      );
    if (fuel_through !== undefined) {
      if (typeof fuel_through !== "boolean" || !letsThrough(partDef(p.part)))
        throw new Error(
          '"fuel_through" must be true or false, of a decoupler or docking port',
        );
      setFeedsAt(p, fuel_through, c.parts);
    }
    if (limit !== undefined) {
      if (typeof limit !== "number" || !(limit >= 0 && limit <= 100))
        throw new Error('"limit" must be a number from 0 to 100');
      setLimit(p, limit / 100);
    }
    if (stage !== undefined) {
      if (!Number.isInteger(stage) || (stage as number) < 1 || p.stage < 0)
        throw new Error(
          `"stage" must be a whole number from 1, of a part that has one`,
        );
      p.stage = (stage as number) - 1;
    }
  }
}

// ---- To the pad ---------------------------------------------------------------------------------------
/** The longest an answer waits for the ship to stand there, ms. */
const PATIENCE = 12_000;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A ship that waits to be launched, and wasn't the one flown before. */
const ready = (before: string | undefined) =>
  !!snap && !!live.active && !live.active.flown && live.active.id !== before;
/** Until it stands there, the game has a question or nothing more comes of it ("no"), or the wait runs out ("late"). */
async function there(
  before: string | undefined,
): Promise<"ready" | "no" | "late"> {
  const until = performance.now() + PATIENCE;
  let still = 0;
  while (!asked && still < 10) {
    if (performance.now() >= until) return "late";
    await pause(100);
    if (ready(before)) return "ready";
    still = changing ? 0 : still + 1;
  }
  return "no";
}
const NOT_THERE =
  "isn't on the pad yet: the game is still at it, so ask again with flight_state";
/** What to say of a ship that is ready. */
function readyText(): string {
  const site = siteById(live.world.site);
  const crew = snap!.crew.aboard.map((c) => `${c.name} (${c.role})`);
  const dark = sunAtPad(site, live.world.t) < 0;
  return `Ready at ${site.name}, by ${dark ? "night" : "day"}, with ${crew.join(", ") || "nobody aboard"}`;
}
/** The title covers the game until somebody goes in. */
const goIn = () =>
  document
    .querySelector<HTMLButtonElement>('#splash .sp-start[data-go="hangar"]')
    ?.click();

/** To another ship of this world, as the list of ships does: until it is flown, or the game has a question. */
/** A turn point_nose ordered is flown only while the ship is: left now, it would be left turning, short of where it was sent. */
function stillTurning() {
  if (
    appMode === "flight" &&
    snap?.mode !== "landed" &&
    snap?.mode !== "destroyed" &&
    control.sas === "target" &&
    control.course
  )
    throw new Error(
      'The ship is still turning where point_nose sent it: wait until "pointed", then leave it',
    );
}

async function flyShip(h: ShipHooks, name: string): Promise<string> {
  if (asked) throw new Error("The game has a question: answer it first");
  if (changing) throw new Error("The game is busy: try again");
  const v = live.all.find((s) => s.name === name);
  if (!v)
    throw new Error(`There is no ship "${name}" in this world: see read_map`);
  if (v === live.active && appMode === "flight")
    throw new Error(`You are flying ${name} already`);
  stillTurning();
  goIn();
  let why = "";
  let over = false;
  void Promise.resolve(h.fly(v.id, (w) => (why = w))).finally(
    () => (over = true),
  );
  const flown = () =>
    appMode === "flight" && live.active?.id === v.id && snap?.gen === simGen;
  const until = performance.now() + PATIENCE;
  // (over, and not the one flown: nothing more comes of it)
  while (!asked && performance.now() < until) {
    if (over && (flown() || live.active?.id !== v.id)) break;
    await pause(100);
  }
  if (why) throw new Error(why);
  if (over && flown()) return `Now flying ${name}`;
  if (asked) return "The game has a question first";
  throw new Error(`${name} isn't flown yet: see what the game said`);
}

/** Somebody of this flight or aboard a ship of this world, by name. */
function crewNamed(name: string): string | undefined {
  const who = roster().find((c) => c.name.toLowerCase() === name)?.id;
  const there = [
    snap?.crew,
    ...[...live.idle.values()].map((i) => i.v.state.crew),
  ]
    .flatMap((c) => [...(c?.aboard ?? []), ...(c?.out ?? [])])
    .some((c) => c.id === who);
  return appMode === "flight" && snap && there ? who : undefined;
}
const MENUS: Record<string, (() => void) | undefined> = {
  game: () => toggleMenu(true),
  ships: shipList,
  sites: siteList,
  supply_runs: flightList,
};
/** Opens a menu where the player does, in place of whichever was open. */
function openMenu(name: string) {
  const at = name.trim().toLowerCase();
  const who = crewNamed(at);
  if (!Object.hasOwn(MENUS, at) && !who)
    throw new Error(
      `There is no menu "${name}". There are: ${Object.keys(MENUS).join(", ")}, or somebody of this flight, by name`,
    );
  if (at === "supply_runs" && !flyAgain())
    throw new Error("This world has no supply runs");
  if (at !== "game" && !who && online?.leaves())
    throw new Error("Not from somebody else's ship");
  goIn();
  shutList();
  partMenu.hide();
  toggleMenu(false); // (it does nothing if the menu is shut)
  if (who)
    partMenu.show(innerWidth / 2, innerHeight / 4, () =>
      appMode === "flight" && snap ? crewMenu(who) : null,
    );
  else MENUS[at]!();
}

const NAME = { type: "string", description: "The ship's name" } as const;
const FORMAT = `A ship is {"name", "stack", "sides"}.
"stack": the parts from top to bottom, each an id or {"part": id, "id": your name for it, "limit": percent of an engine's thrust (a solid motor's from 50), "auto_open": true for a parachute that opens by itself on the way down, "fuel_through": true for a decoupler or docking port that lets fuel through}. Without that, engines can't use the fuel in tanks on the other side of a decoupler or port. Neighbors should be equally wide: adapters go between.
"sides": what goes round a part, each {"on": the part, by its id or your name for it, "part": id, "count": how many, evenly round, "up": m above the bottom of that part (its middle if left out), "turn": degrees}. A side decoupler can have a "stack" of its own: the booster it carries.
Places and stages are worked out: engines from the bottom up, decouplers with the stage above them, parachutes last.
A crewed rocket, top down: parachute, capsule, heat shield, decoupler, tank, engine, decoupler, tank, engine.
Example: {"name":"Pathfinder","stack":["chute.main","pod.capsule","shield.S","dec.S","tank.k2",{"part":"eng.e9","limit":60},"dec.S",{"part":"tank.k6","id":"first"},{"part":"eng.k1","limit":50}],"sides":[{"on":"first","part":"fin.delta","count":4,"up":0.7,"turn":45}]}`;

export function shipCommands(h: ShipHooks): Command[] {
  const reading: Command[] = [
    {
      name: "list_parts",
      description:
        "The parts ships are built of, with their sizes, weights and engines' figures. Search, or the list is long.",
      readOnly: true,
      input: {
        search: {
          type: "string",
          optional: true,
          description:
            'Words in the name, id or kind, such as "tank", "engine", "decoupler", "parachute", "shield", "pod"',
        },
        width: {
          type: "number",
          optional: true,
          description: "Only what stacks at this width, m, such as 1.8 or 2.4",
        },
      },
      run: ({ search, width }) =>
        listParts(
          (search as string | undefined) ?? "",
          width as number | undefined,
        ),
    },
    {
      name: "list_ships",
      description: "The player's ships, and those that come with the game.",
      readOnly: true,
      run: () =>
        [
          "The player's:",
          ...craftNames().sort(),
          "With the game:",
          ...stockFor(earns(live.world)).map(
            (s) => `${s.craft.name}: ${aboutStock(s)}`,
          ),
          "Also with the game, not in the player's own list here:",
          ...STOCK.filter((s) => !stockFor(earns(live.world)).includes(s)).map(
            (s) => `${s.craft.name}: ${aboutStock(s)}`,
          ),
        ].join("\n"),
    },
    {
      name: "read_ship",
      description:
        "One ship, in the form save_ship takes, with its figures. One that form can't say (planes, rovers, what was built by hand at odd places) comes as a list of numbered parts, for change_ship.",
      readOnly: true,
      input: { name: NAME },
      run: ({ name }) => {
        const c = shipOf(name as string);
        const plan = toPlan(c);
        return `${plan ? JSON.stringify(plan) : `Built by hand:\n${byHand(c)}`}\n${report(c)}`;
      },
    },
  ];
  const writing: Command[] = [
    {
      name: "save_ship",
      group: "build",
      description: `Make a ship, or write over one. The answer has its figures, stage by stage, and what looks wrong.\n${FORMAT}`,
      input: {
        ship: { type: "object", description: "The ship" },
        replace: {
          type: "boolean",
          optional: true,
          description: "Write over the player's ship of this name",
        },
      },
      run: ({ ship, replace }, who) => keep(fromPlan(ship), !!replace, who),
    },
    {
      name: "change_ship",
      group: "build",
      description:
        "Change single parts of a ship by their numbers, and keep it under a new name. For ships built by hand, which save_ship can't write.",
      input: {
        name: NAME,
        as: { type: "string", description: "The changed ship's name" },
        changes: {
          type: "object",
          description:
            'By part number: {"7": {"limit": 60}, "9": {"stage": 2}}. limit: percent; stage: 1 fires first; fuel_through: true or false, a decoupler or docking port',
        },
        replace: {
          type: "boolean",
          optional: true,
          description: "Write over the player's ship of that name",
        },
      },
      run: ({ name, as, changes, replace }, who) => {
        const c = cloneCraft(shipOf(name as string));
        alter(c, changes as Record<string, unknown>);
        c.name = nameOf(as as string);
        return keep(c, !!replace, who);
      },
    },
    {
      name: "delete_ship",
      group: "delete",
      description:
        "Delete one of the player's ships for good. Only if the player asked for it, or you made it.",
      input: { name: NAME },
      run: async ({ name }, who) => {
        if (!savedCraft(name as string))
          throw new Error(`The player has no ship "${name as string}"`);
        await deleteAsked(who, name as string);
        deleteCraft(name as string);
        return "Deleted";
      },
    },
  ];
  const going: Command[] = [
    {
      name: "go_to_pad",
      description:
        'Put a ship on the launch pad, crewed, ready for "stage". The ship flown until now is left as it is, or recovered if it never flew. The game may have a question: use "answer_question".',
      input: {
        name: NAME,
        crew: {
          type: "array",
          items: { type: "string" },
          optional: true,
          description:
            'Who flies, by name, the first seat first; the other seats stay empty. ["nobody"]: no one. Left out: whoever is free',
        },
        site: {
          type: "string",
          optional: true,
          description: "The launch site's name, if not the one chosen now",
        },
        when: {
          type: "string",
          enum: [...WHEN],
          optional: true,
          description:
            "The time of day there. day and night: the world's clock goes on to the next one. Left out: the game asks if it is night",
        },
      },
      run: async ({ name, crew, site, when }) => {
        if (asked) throw new Error("The game has a question: answer it first");
        if (changing) throw new Error("The game is busy: try again");
        const c = cloneCraft(shipOf(name as string));
        const why = cantFly(c);
        if (why) throw new Error(why);
        if (crew) seat(c, crew as string[]);
        const at = site === undefined ? null : siteNamed(site as string);
        stillTurning();
        goIn();
        h.closeView();
        if (at && at !== live.world.site) h.chooseSite(at);
        const before = live.active?.id;
        h.launch(c, when as When | undefined);
        const warnings = preflight(c).map((w) => `\nWARNING: ${w}`);
        const got = await there(before);
        if (got === "ready") return readyText() + warnings.join("");
        if (asked)
          return live.active?.flown
            ? `The game has a question first, about ${live.active.name}, which you are still flying: the new ${c.name} is not on the pad until it is answered`
            : "The game has a question first";
        const no = launchRefusal();
        if (no) throw new Error(`Refused: ${no}`);
        if (got === "late")
          return `The new ${c.name} ${NOT_THERE}. Don't launch it again${warnings.join("")}`;
        throw new Error("It isn't on the pad: see what the game said");
      },
    },
    {
      name: "fly_ship",
      description:
        'Fly another of the ships in this world: "read_map" names them. The one flown until now carries on by itself. Refused while it still turns after point_nose, while its engines burn, in a countdown, moving on the ground or in the air, or with somebody still floating outside. The game may have a question: use "answer_question".',
      input: { name: NAME },
      run: ({ name }) => flyShip(h, name as string),
    },
    {
      name: "open_menu",
      description:
        'Open a menu where the player does, to read its buttons and press one with "answer_question": "game" (the game\'s own: Builder, Launch pad, back to the ship, the ways back), "ships" (this world\'s ships), "sites" (the launch sites, and from there the supply runs), "supply_runs", or the name of somebody of this flight (their menu: out, over to them, the hose, the line, Recover). Its "Close" or "Resume" shuts it.',
      input: {
        menu: {
          type: "string",
          description: '"game", "ships", "sites", "supply_runs" or a name',
        },
      },
      run: async ({ menu }) => {
        if (asked) throw new Error("The game has a question: answer it first");
        if (dialogOpen() && !listUp())
          throw new Error(
            "A box is open on the screen: the player has to close it",
          );
        openMenu(menu as string);
        // (what a menu holds may be drawn a frame later)
        await pause(200);
        return (menu as string).trim().toLowerCase() === "game"
          ? "Open. The game is paused until you press Resume or Close"
          : "Open";
      },
    },
    {
      name: "answer_question",
      was: "answer",
      description:
        "Answer what the game asks, or press a button of a card or an open menu on the screen, by one of the buttons it gave. What it says is the player's, only they can answer.",
      input: {
        button: { type: "string", description: "The button, word for word" },
      },
      run: async ({ button }) => {
        if (!asked) {
          if (pressCard(button as string)) return "Answered";
          const cards = cardsAsking();
          const open = cards.filter((c) => !c.player);
          throw new Error(
            !cards.length
              ? "The game asks nothing now"
              : open.length
                ? `The buttons are: ${open.flatMap((c) => c.buttons.map((b) => b.label)).join(", ")}`
                : "That one is for the player to answer",
          );
        }
        if (onlyPlayer(asked))
          throw new Error("That one is for the player to answer");
        const i = asked.buttons.indexOf(button as string);
        if (i < 0)
          throw new Error(`The buttons are: ${asked.buttons.join(", ")}`);
        const before = live.active?.id;
        asked.pick(i);
        const got = await there(before);
        const coming = onTheWay();
        if (coming) return `Answered. ${coming}`;
        if (got === "ready") return readyText();
        return got === "late" ? `Answered. The ship ${NOT_THERE}` : "Answered";
      },
    },
  ];
  return [...reading, ...writing, ...crewCommands, ...going].map((c) => ({
    ...c,
    anywhere: true,
  }));
}
