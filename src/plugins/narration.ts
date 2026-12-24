import { earning, live } from "../app/ctx";
import type { Line, Moment } from "../app/narrator";
import { helpFor, progressOf, shortOf, type Help } from "../progress/help";

/** A line from a mod: its words, and, if it has one, a recording (an address). */
export interface NarratorLine {
  say: string;
  voice?: string;
}
/** Something to be told to the player, and told again if it is not taken up. */
export interface NarratorMoment {
  /** Yours alone: no other mod, and not the game, can touch it. */
  id: string;
  /** Said at once. */
  first: NarratorLine;
  /** Up to three more, each plainer than the one before, said at a quiet moment, well apart. */
  more?: readonly NarratorLine[];
  /** Said first when the player comes back at a later sitting and it is still not over. */
  back: NarratorLine;
  /** Is it over? Then nothing more is said. */
  over(): boolean;
}
/** What has been earned in a world where progress is earned. */
export interface Earned {
  credits: number;
  science: number;
  /** The design worked towards (null: none), and what it still lacks. lacks is in words, one each; none: it can be launched. short: credits, and science for the steps still to be learned. */
  goal: {
    name: string;
    lacks: string[];
    short: { credits: number; science: number };
  } | null;
  /** The one thing to do now that pays what the goal is short of, and can be done with what is learned (null: none). */
  help: Help | null;
  /** How many things have come of play: jobs and firsts done, steps learned, ships brought home that paid. Only goes up. */
  progress: number;
}

const MOST = 200;
const line = (l: NarratorLine | undefined): Line => ({
  say: String(l?.say ?? "").slice(0, MOST),
  ...(typeof l?.voice === "string" ? { voice: l.voice } : {}),
});

/** What a mod can ask of the narrator. Its moments are its own: they go by "mod/<its id>/<name>". */
export const narratorFor = (
  narrator: {
    begin(m: Moment): void;
    end(id: string): void;
  },
  plugin: string,
  attempt: (what: string, run: () => void) => void,
) => {
  const own = (id: string) => `mod/${plugin}/${String(id).slice(0, 40)}`;
  return {
    begin(m: NarratorMoment) {
      narrator.begin({
        id: own(m.id),
        get first() {
          return line(m.first);
        },
        get more() {
          return (m.more ?? []).slice(0, 3).map(line);
        },
        get back() {
          return line(m.back);
        },
        over() {
          let over = true;
          attempt("narrator over", () => {
            over = !!m.over();
          });
          return over;
        },
      });
    },
    end: (id: string) => narrator.end(own(id)),
  };
};

let last: { at: number; world: string; is: Earned | null } | null = null;
/** What has been earned, or null where nothing is (worlds of one's own). Worked out at most once a second: it goes through all that was ever earned. */
export function earned(): Earned | null {
  const at = performance.now();
  const world = live?.world?.id ?? "";
  if (last?.world !== world || at - last.at > 1000)
    last = { at, world, is: workOut() };
  return last.is;
}
function workOut(): Earned | null {
  if (!earning?.on) return null;
  const x = earning.now;
  const g = earning.goal;
  const need = g && earning.needs(g);
  const short = need && shortOf(x, need.price, need.sponsor, need.steps);
  return {
    credits: x.money,
    science: x.science,
    goal:
      g && need && short
        ? {
            name: g.name,
            lacks: earning.goalNeeds?.say ?? [],
            short: { credits: short.credits, science: short.science },
          }
        : null,
    help: short ? helpFor(live.world.agency.id, x, short) : null,
    progress: progressOf(earning.program.list),
  };
}
