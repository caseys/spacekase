/**
 * The narrator: it says what matters, and comes back to it if the player hasn't noticed. It has no lines of its own. A
 * moment brings its lines, and this keeps the time (src/app/narratorPlan.ts has the rules and the numbers). What has
 * been said is kept with the world, so that it is said once, and a reload or going back in time doesn't say it again.
 */
import { audio } from "../audio/engine";
import { voice } from "../audio/voice";
import { anyCard } from "../ui/cards";
import { appMode, browsing, live, snap } from "./ctx";
import {
  after,
  isNew,
  merge,
  next,
  readTallies,
  type Going,
  type Sitting,
  type Tally,
} from "./narratorPlan";
import { messageShown } from "./simLink";
import { caption, captionShown } from "../ui/messages";
import { happened } from "../plugins/commands";

/** What is said, and, if there is one, a recording of it (an address). Its words show as a caption; without one, whether captions are on or not. */
export interface Line {
  say: string;
  voice?: string;
}
/** Something to wonder about, or to do. over: it needs no more said. */
export interface Moment {
  id: string;
  first: Line;
  /** Up to three, each plainer than the one before. */
  more: readonly Line[];
  /** At a later sitting, if it is still not over. */
  back: Line;
  over(): boolean;
}

const KEY = "core:narrator";
const LOCAL = "spacecase.narrator.v1";
/** At most this many seconds of play are counted between two looks, for a page left in the background. */
const SLICE = 1;

const active = new Map<string, Moment>();
/** What was said in this session: a world that goes back in time forgets, this doesn't. */
const heard = new Map<string, Tally>();
/** The world these are of: in another nothing has been said yet. */
let world = "";
let sit: Sitting | null = null;
let seen = 0;
let saved = 0;
let last = 0;
let wasLanded = false;
/** ms until which a recording plays. */
let talkingUntil = 0;

function load(): Sitting {
  const now = Date.now();
  try {
    const r: Record<string, unknown> | null = JSON.parse(
      localStorage.getItem(LOCAL) ?? "null",
    );
    const n = (k: string) =>
      typeof r?.[k] === "number" && Number.isFinite(r[k]) ? r[k] : 0;
    if (r && !isNew(n("seen"), now)) {
      seen = n("seen");
      return {
        start: n("start"),
        reminders: n("reminders"),
        since: n("since"),
        flights: n("flights"),
      };
    }
  } catch {
    /* a new sitting */
  }
  return { start: now, reminders: 0, since: 0, flights: 0 };
}
function store() {
  saved = performance.now();
  try {
    localStorage.setItem(LOCAL, JSON.stringify({ ...sit, seen }));
  } catch {
    /* no room, or not allowed */
  }
}

function sameWorld() {
  if (live.world.id === world) return;
  world = live.world.id;
  active.clear();
  heard.clear();
}
const kept = (): Record<string, Tally> => readTallies(live.world.data?.[KEY]);
const tallyOf = (id: string) => merge(kept()[id], heard.get(id));
function write(id: string, t: Tally | null) {
  heard.delete(id);
  const data = (live.world.data ??= {});
  const at = readTallies(data[KEY]);
  if (t) {
    heard.set(id, t);
    at[id] = t;
  } else delete at[id];
  const out: Record<string, number[]> = {};
  for (const [k, v] of Object.entries(at)) out[k] = [v.n, v.at, v.began];
  if (Object.keys(out).length) data[KEY] = out;
  else delete data[KEY];
  live.keep();
}

/** Something that goes unsaid is no loss: nothing here may stop the game. */
function play(url: string, say: string) {
  if (!audio.ready) return caption(say, "", 0, true);
  void fetch(url)
    .then((r) => r.arrayBuffer())
    .then((b) => audio.ctx!.decodeAudioData(b))
    .then((buf) => {
      const src = audio.ctx!.createBufferSource();
      const g = audio.ctx!.createGain();
      src.buffer = buf;
      g.gain.value = 2.2;
      src.connect(g).connect(audio.voiceBus);
      src.start();
      voice.gives = { until: audio.ctx!.currentTime + buf.duration + 1.5, src };
      audio.duckSong(buf.duration);
      talkingUntil = performance.now() + buf.duration * 1000 + 1500;
      caption(say, "", buf.duration + 1.5);
    })
    .catch(() => caption(say, "", 0, true));
}

function tell(line: Line) {
  happened("message", line.say);
  if (line.voice) play(line.voice, line.say);
  else caption(line.say, "", 0, true);
}

/** Somebody is talking already: nothing is said over it. */
export const talking = () =>
  performance.now() < talkingUntil ||
  !!(voice.cur && voice.cur.end > audio.ctx!.currentTime);

/** Is it a time to be told something? Not in a count, a launch, a landing or a burn, nor under warp, and nobody else is talking. */
function quiet(): boolean {
  const s = snap;
  if (appMode !== "flight" || browsing || !s) return false;
  const still =
    s.mode === "landed" ||
    s.mode === "rails" ||
    (s.mode === "flight" && s.density < 1e-9 && !s.ground);
  return (
    still &&
    (!s.pad || s.pad.seq < 0) &&
    s.thrust === 0 &&
    s.warp <= 1 &&
    s.warpTarget === null &&
    !anyCard()
  );
}

function pump() {
  if (!sit || !live?.world) return;
  const going: (Going & { began: number })[] = [];
  for (const [id, m] of active) {
    const tally = tallyOf(id);
    going.push({
      id,
      lines: 1 + m.more.length,
      tally,
      began: tally?.began ?? 0,
    });
  }
  going.sort((a, b) => a.began - b.began);
  const n = next(going, sit, quiet());
  if (!n) return;
  const m = active.get(n.id)!;
  // It waits for the message line to be free, else it would be written over what has just been said.
  if (messageShown() || captionShown() || talking()) return;
  const line =
    n.slot === "first" ? m.first : n.slot === "back" ? m.back : m.more[n.line];
  const t = tallyOf(n.id)!;
  write(n.id, after(t, n.slot));
  if (n.slot !== "first") sit.reminders++;
  sit.since = 0;
  sit.flights = 0;
  tell(line);
  store();
}

export const narrator = {
  /** The first line of it has been said, in this world. */
  said: (id: string) => !!live?.world && !!tallyOf(id)?.n,
  /** A moment begins, if it isn't over already. One that is going is kept as it is. */
  begin(m: Moment) {
    if (!live?.world || m.over()) return;
    sameWorld();
    sit ??= load();
    active.set(m.id, m);
    if (!tallyOf(m.id)) write(m.id, { n: 0, at: 0, began: Date.now() });
    pump();
  },
  /** Said at once, whatever goes on: it can't wait. Shown only, if somebody is talking. */
  now(line: Line) {
    tell(talking() ? { say: line.say } : line);
  },
  /** A moment is done with, and what was said of it is forgotten: it can begin afresh. */
  end(id: string) {
    if (!live?.world) return;
    sameWorld();
    if (!active.delete(id) && !tallyOf(id)) return;
    write(id, null);
  },
  /** A few times a second. */
  look() {
    const t = performance.now();
    const dt = Math.min(SLICE, (t - last) / 1000);
    last = t;
    const playing =
      appMode === "flight" && !browsing && !!snap && !document.hidden;
    if (!playing) return;
    sameWorld();
    sit ??= load();
    const now = Date.now();
    if (seen && isNew(seen, now))
      sit = { start: now, reminders: 0, since: 0, flights: 0 };
    seen = now;
    sit.since += dt;
    const landed = snap!.mode === "landed";
    if (wasLanded && !landed && !snap!.ground) sit.flights++;
    wasLanded = landed;
    for (const [id, m] of active) if (m.over()) active.delete(id);
    pump();
    if (t - saved > 5000) store();
  },
};
