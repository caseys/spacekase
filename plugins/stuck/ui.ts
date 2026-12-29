import type { Earned, UiPlugin } from "../../src/plugins/api";

/** Seconds of play with nothing earned or learned, while the goal is out of reach, before a hand is offered. */
const GOOD_WHILE = 15 * 60;
/** Seconds between two looks at what has been earned. */
const LOOK = 2;
const ID = "stuck";

/** What is short, in a few words (empty: not money and not science, but something is missing). */
const shortOf = (g: NonNullable<Earned["goal"]>) =>
  [g.short.credits > 0 && "money", g.short.science > 0 && "science"]
    .filter(Boolean)
    .join(" and ");

export default (p: UiPlugin) => {
  const { ship, hangar, kept, screen, mod } = p.ctx;
  let idle = 0;
  let begun = false;
  /** What the narrator was last told, so that it is told again only when the words change. */
  let told = "";

  const out = (e: Earned | null | undefined) =>
    e?.goal?.lacks.length ? e.goal : null;
  /** It starts over: what was said of it is forgotten. at: what has come of play so far, kept with the world, so that a reload changes nothing. */
  const stop = (at: number) => {
    void screen.narrateEnd({ id: ID });
    kept.world.at = at;
    kept.save();
    begun = false;
    idle = 0;
    told = "";
  };
  /** The moment as the goal and the help stand now: said again (it changes its lines and nothing else) when they change. */
  const say = () => {
    const g = out(hangar.earned);
    const help = hangar.earned?.help ?? null;
    const name = g?.name ?? "that";
    const what = g && shortOf(g);
    const moment = {
      id: ID,
      first: {
        say: what
          ? `We're short of ${what} for the ${name}.`
          : `Something is still missing for the ${name}.`,
      },
      more: [
        {
          say: !help
            ? "Nothing on the board pays what we're short of, not yet."
            : help.kind === "job"
              ? "There's a job going that pays."
              : "There's something we could do that pays.",
        },
        { say: help ? `That's "${help.name}".` : "There's no hurry." },
        {
          say: help
            ? "It's in the Program panel, with the other jobs."
            : "The Program panel lists the jobs, and what can be learned.",
        },
      ],
      back: { say: `Still short for the ${name}, as before.` },
    };
    const now = JSON.stringify(moment);
    if (now === told) return;
    told = now;
    void screen.narrate(moment);
  };

  // Nothing is done without a goal: only then it is clear what is out of reach.
  const look = () => {
    if (document.hidden) return; // a tab left in the background is not play
    if (!ship.figures && !hangar.design) return;
    idle += LOOK;
    const e = hangar.earned;
    if (!e) return;
    if (e.progress !== kept.world.at) return stop(e.progress);
    if (!out(e)) {
      // The goal is met: the moment is over.
      if (begun) void screen.narrateEnd({ id: ID });
      idle = 0;
      begun = false;
      told = "";
    } else if (begun) say();
    else if (idle >= GOOD_WHILE) {
      begun = true;
      say();
    }
  };
  let timer: ReturnType<typeof setInterval> | null = null;
  const start = () => {
    timer ??= setInterval(look, LOOK * 1000);
  };
  mod.on("begin", start);
  ship.on("launch", start);
  hangar.on("hangar", start);
};
