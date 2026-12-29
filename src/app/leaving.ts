import { LS_WORLD, online } from "./online";
import { inTime } from "../ui/firstSplash";
import { BODIES, surfaceVelocity } from "../sim/bodies";
import { lasting, low, type Track } from "../sim/idle";
import { elements } from "../sim/kepler";
import type { FlightSave } from "../sim/protocol";
import { len, sub } from "../sim/vec";
import { ask } from "../ui/worlds";
import type { LiveWorld } from "../world/live";
import {
  marksOf,
  type Before,
  type Mark,
  type Revert,
  type Vessel,
} from "../world/store";
import { fmtDist } from "../ui/hud";
import { sayLine } from "../ui/messages";
import { giveBack } from "./switching";

/** What becomes of the ship last flown when another is taken from the title or the builder. */
export interface Fate {
  track: Track | null;
  /** It stays where it is. Else it goes back to the checkpoint `to`, or to before its launch, or (in the shared world, where nothing else is undone) to where it was safe last, or is recovered if there is no way back (null). */
  stays: boolean;
  to: Mark | "launch" | "safe" | null;
}
/** Coasting through space to another world, or past one: no bad place to open the game at, whatever comes later. */
const coasts = (s: FlightSave, track: Track | null) =>
  s.mode === "rails" &&
  !!track &&
  (track.stop === null ||
    track.patches[track.patches.length - 1].body !== s.body);
/** What Continue goes back to, once it is too late to go on with the flight itself (null: it goes on with the ship as it is). */
const backTo = (v: Vessel, { track, stays, to }: Fate): Fate["to"] =>
  stays || coasts(v.state, track) ? null : to;
const nameOf = (v: Vessel, to: NonNullable<Fate["to"]>) =>
  to === "safe" ? v.safe!.label : to === "launch" ? "Launch pad" : to.label;

let late: { id: string; to: NonNullable<Fate["to"]> } | null = null;
/** The world has just been opened, with this ship last flown. left: when the page was last in flight with it (Date.now()). */
export async function judgeLeft(
  v: Vessel | null,
  fateOf: (v: Vessel) => Promise<Fate>,
  left: number,
) {
  if (!v || inTime(left)) return;
  const to = backTo(v, await fateOf(v));
  if (to) late = { id: v.id, to };
}
/** Where this ship is to go back to instead of being flown on, if the flight was left too long ago. Told once. */
export function takeLate(v: Vessel | null): Fate["to"] {
  const to = late && late.id === v?.id ? late.to : null;
  late = null;
  return to;
}
/** rolling: it is on wheels, and stops by itself. */
export async function fateFor(
  v: Vessel,
  revert: Revert | null,
  path: (s: FlightSave) => Promise<Track>,
  rolling: boolean,
): Promise<Fate> {
  // Somebody on their own is never asked about: they come down by themself.
  if (v.person) return { track: null, stays: true, to: null };
  const pathOf = async (s: FlightSave) =>
    s.mode === "landed" ? null : path(s);
  const track = await pathOf(v.state);
  if (rolling || lasting(v.state, track))
    return { track, stays: true, to: null };
  if (online?.playing())
    return { track, stays: false, to: v.safe ? "safe" : null };
  if (revert?.vessel !== v.id) return { track, stays: false, to: null };
  // Not every checkpoint is a place to stay: some were taken on the way past a world.
  for (const m of [...marksOf(revert)].reverse())
    if (lasting(m.save, await pathOf(m.save)))
      return { track, stays: false, to: m };
  return { track, stays: false, to: "launch" };
}
/** On its wheels and still, though the sim still has it as flying. */
export const standing = (s: FlightSave) =>
  s.mode === "flight" &&
  !!Object.keys(s.press ?? {}).length &&
  len(sub(s.v, surfaceVelocity(BODIES[s.body], s.r))) < 1;
/** Where it was left, in words. where: what the list of ships says. */
function leftAt(v: Vessel, { track, stays }: Fate, where: string): string {
  const s = v.state;
  if (stays && s.mode !== "flight") return where;
  const B = BODIES[s.body];
  const up = len(s.r) - B.radius;
  const high = `${fmtDist(up)} up`;
  const still = len(sub(s.v, surfaceVelocity(B, s.r))) < 1;
  // (held on the cable by its wheels, it has no weight on them yet)
  if (standing(s) || (still && low(s))) return `On the ground on ${B.name}`;
  if (up < B.railsFloor) return `Flying over ${B.name}, ${high}`;
  if (track && track.stop !== null) {
    const last = BODIES[track.patches[track.patches.length - 1].body];
    return last === B
      ? `Coming down on ${B.name}, ${high}`
      : `On its way to ${last.name}`;
  }
  const el = elements(s.r, s.v, B.mu);
  return el.e >= 1
    ? `Flying past ${B.name}, ${high}`
    : `Orbiting ${B.name}, ${fmtDist(el.periapsis - B.radius)} × ${fmtDist(el.apoapsis - B.radius)}`;
}
/** Where to with a ship that can't stay? 1: where its fate says. 2: it is left to fly on. Else the player would rather fly it. */
function askAway(v: Vessel, fate: Fate, where: string) {
  const { to } = fate;
  const [what, button] =
    to === "safe"
      ? [
          `It can go back to where it was safe last: ${v.safe!.label}.`,
          "Put it back",
        ]
      : to === "launch"
        ? [
            "It can go back to the hangar, as if it had never been launched: what it did on this flight is undone.",
            "To the hangar",
          ]
        : to
          ? [
              `It can go back to its last safe checkpoint, "${to.label}": what you did since is undone.`,
              "To the checkpoint",
            ]
          : [
              "It can be recovered: its crew come home, and the ship is gone.",
              "Recover it",
            ];
  return ask(
    `${v.name} can't stay where it is`,
    `${leftAt(v, fate, where)}. ${what} Or leave it to fly on with nobody at the controls.`,
    [`Back to ${v.name}`, button, "Leave it"],
  );
}
/** For the menu's Go to, in flight: what leaving does to a ship that can't stay where it is ("": it stays). */
export const recallNote = (v: Vessel, f: Fate) =>
  f.stays
    ? ""
    : f.to
      ? `${v.name} can't stay here. Leaving puts it back: ${nameOf(v, f.to)}`
      : `${v.name} can't stay here. Leaving recovers it`;
/** For the title: the ship, where it is with whom, and what launching another means for it. fate: null if it isn't the one last flown. */
export function leftLines(
  v: Vessel,
  fate: Fate | null,
  where: string,
  onPad: boolean,
  /** As the title says it once it is too late to go on with the flight. */
  gone = late?.id === v.id,
): string[] {
  // (somebody on their own is named already)
  const crew = v.person
    ? []
    : [...(v.state.crew?.aboard ?? []), ...(v.state.crew?.out ?? [])].map(
        (c) => c.name,
      );
  const who =
    crew.length > 3
      ? `${crew.length} crew`
      : crew.join(", ").replace(/, ([^,]*)$/, " and $1");
  const lines = [
    v.name,
    (fate ? leftAt(v, fate, where) : where) + (who && `, with ${who}`),
  ];
  if (!fate || onPad) return lines;
  const { stays, to } = fate;
  const back = backTo(v, fate);
  if (back)
    return [
      ...lines,
      `${gone ? "Continue" : "Continue soon to fly on. After a minute and a half it"} goes back to: ${nameOf(v, back)}`,
    ];
  const then = stays
    ? "stays where it is"
    : to === "safe"
      ? `can go back to: ${v.safe!.label}`
      : to === "launch"
        ? "can go back to the hangar"
        : to
          ? `can go back to its checkpoint: ${to.label}`
          : "can be recovered";
  return [...lines, `If you launch another ship, this one ${then}`];
}
/** For the title, where nobody was flying. */
export const builderLines = (world: string, ships: number) => [
  world,
  `In the builder${ships ? `, with ${ships} ${ships === 1 ? "ship" : "ships"} out there` : ""}`,
];
/** Once the world is back at a checkpoint: the ship as it was then. */
export function toMark(r: Revert, v: Vessel, to: Mark) {
  v.state = structuredClone(to.save);
  r.marks = marksOf(r).filter((m) => m.t <= to.t); // what came after hasn't happened
}
/** From the builder or the title: nobody flies the ship last flown any more, and one that can't stay where it is goes where the player says. False: they would rather fly it. */
export async function putAway(
  v: Vessel,
  live: LiveWorld,
  h: {
    fateOf(v: Vessel): Promise<Fate>;
    whereIs(v: Vessel): string;
    worldBack(b: Before): void;
    putBack(v: Vessel): Promise<Vessel>;
    resume(v: Vessel, say: string): void;
  },
  /** Gone back without asking (the menu's Go to has said so). */
  recall = false,
): Promise<boolean> {
  const fate = await h.fateOf(v);
  // (left too long ago, it has gone back already as far as the player was told)
  const gone = takeLate(v);
  const n = fate.stays
    ? 2
    : gone || recall
      ? 1
      : await askAway(v, fate, h.whereIs(v));
  const { to } = fate;
  if (n === 2) {
    live.leave();
    return true;
  }
  if (n !== 1) {
    h.resume(v, `Back on ${v.name}`);
    return false;
  }
  if (to === "safe") {
    live.begin(await h.putBack(v));
    live.leave();
    void live.save();
  } else if (!to) {
    live.drop(v.id, { t: live.world.t, why: "Recovered" });
    live.world.revert = null; // or going back would bring it home twice
  } else {
    const r = live.world.revert!;
    h.worldBack(to === "launch" ? r.launch : to);
    if (to === "launch") {
      giveBack(null, r.took); // as if never launched
      live.world.revert = null;
    } else toMark(r, live.idle.get(r.vessel)!.v, to);
    void live.save();
  }
  return true;
}

/** Leaves for the world with this id (ONLINE: the online one). Said if the browser has no room to remember which. */
export async function leaveFor(
  id: string,
  leavePage: (then: () => void) => Promise<void>,
) {
  let full = false;
  try {
    await leavePage(() => {
      try {
        localStorage.setItem(LS_WORLD, id);
      } catch (e) {
        full = true;
        throw e;
      }
    });
  } catch (e) {
    if (!full) throw e;
    await ask(
      "It can't be opened",
      "This browser is full, so it can't keep which world to open. Free some room, such as saved designs you don't need, and try again.",
      ["OK"],
    );
  }
}

/** The menu's Go to, in flight: a ship that can't stay where it is goes back before the game leaves flight, as Go to says. */
export function recaller(
  live: LiveWorld,
  h: Parameters<typeof putAway>[2] & {
    flying(): boolean;
    goHangar(): Promise<unknown>;
    menu: { open: boolean; setRecall(note: string): void };
  },
) {
  const flown = () => {
    const v = live.active;
    return h.flying() && v && !v.guest ? v : null;
  };
  return {
    /** True: it has gone back, and the game is in the builder. */
    async first(): Promise<boolean> {
      const v = flown();
      if (!v) return false;
      const fate = await h.fateOf(v);
      if (fate.stays) return false;
      await h.goHangar();
      if (live.all.includes(v)) {
        await putAway(v, live, { ...h, fateOf: async () => fate }, true);
        // (or it is "on the pad" next, with nobody having seen it go back)
        if (fate.to) sayLine(`${v.name} is back: ${nameOf(v, fate.to)}`);
      }
      return true;
    },
    /** To the builder: recalled there, or gone there as it is. */
    async toBuilder() {
      if (!(await this.first())) await h.goHangar();
    },
    /** What Go to says about the ship flown. */
    async tell() {
      const v = flown();
      h.menu.setRecall("");
      if (!v) return;
      const note = recallNote(v, await h.fateOf(v));
      if (h.menu.open && flown() === v) h.menu.setRecall(note);
    },
  };
}

/**
 * What there is to go on with in a world that isn't open, read from what is kept of it, for the title (ui/firstSplash.ts):
 * never nothing. pad: it is what Launch pad goes to. null: it isn't kept here.
 */
export async function leftKept(
  c: import("../world/store").Contents | null,
): Promise<{ say: string[]; pad?: boolean } | null> {
  if (!c) return null;
  const { fallen, active, name } = c.world;
  if (fallen?.safe)
    return {
      say: [fallen.name, `Lost. Continue puts it back: ${fallen.safe.label}`],
    };
  const v =
    c.vessels.find((x) => x.id === active) ?? c.vessels.find((x) => !x.flown);
  if (!v) return { say: builderLines(name, c.vessels.length) };
  const at = BODIES[v.state.body]?.name ?? "a world of a mod that is off";
  const where = !v.flown
    ? "On the pad"
    : v.state.pf
      ? `On ${at}`
      : `In flight at ${at}`;
  return { say: leftLines(v, null, where, false), pad: !v.flown };
}
