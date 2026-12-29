/// <reference lib="webworker" />
import { setImpacts } from "../terrain/impacts";
import { compile } from "../vessel/craft";
import { shock } from "./gusts";
import { still } from "./thermals";
import { EXAMPLES } from "../vessel/stock";
import { isOnline, playOnline } from "../plugins/choices";
import { goLive } from "../plugins/live";
import { setSites } from "../terrain/sites";
import { setTowers } from "./surroundings";
import { setDepots } from "./pumps";
import { isOrder, locksControl, tokenOf } from "./blackout";
import { ChuteWarp } from "./warp";
import { LEAP, local, steer, timeAt, type Beat } from "./beat";
import { BODIES, surfaceVelocity, useLevel } from "./bodies";
import { atBody, qAtWorld, turnedFor } from "./axis";
import { propagate } from "./kepler";
import { AWAY, GONE } from "../world/course";
import { Flight } from "./flight";
import { setDebrisAwake } from "./crowd";
import { answered, asksTo } from "../gate/modules";
import { sendValue } from "./valueMsg";
import { clearValues } from "./values";
import { Giver } from "./handoff";
import type {
  AdriftMsg,
  BackMsg,
  SavedMsg,
  ToSim,
  Word,
  WordMsg,
} from "./protocol";
import { add, conj, len, qmul, scale, sub, type Quat, type Vec3 } from "./vec";

const TICK_HZ = 60;
let flight = new Flight(compile(EXAMPLES[0]));
let gen = 0;
let beat: Beat | null = null;
let off = 0;
let frozen = false;
/** A new flight the page has not been told of yet. */
let untoldFlight = false;
/** The page says nobody is at the controls (a passenger's sim, of the pilot). */
let told = false;
/** When the page last said it was there, ms (0: it doesn't). */
let here = 0;
/** When the last turn was, by the clock, which goes on while a computer sleeps. */
let wall = Date.now();
/** It has gone on with nobody at the controls, and the page hasn't heard that its own player is back. */
let wasAlone = false;
/** s still to be run for a flight loaded late, once what is near it is here; and whether its order to cut is still the old page's. */
let due = 0;
let oldCut = false;
/** In comms blackout (the page says so with its controls): a crewless ship takes no orders. */
let dark = false;
/**
 * What a loaded flight waits to hear. "all" that is near it, however long that takes, if it stands: it may stand on another ship
 * or a relic, and would fall into it meanwhile. In the air only what is known now ("some"). The page answers the states it is
 * told (app/solid.ts, meetNear), and asks the player if it takes long.
 */
let unmet: "all" | "some" | null = null;

// A part module given as data asks its mod for `work` on the page: the ask goes there, the answer comes back as "work".
asksTo((w) =>
  self.postMessage({
    type: "plugin",
    plugin: "modules",
    name: "work_wanted",
    data: w,
  }),
);

/** What is waited for, an order or a save, has its answer whatever happens; and the page has the state an order led to first. */
self.onmessage = (ev: MessageEvent<ToSim>) => {
  const m = ev.data;
  const token = tokenOf(m);
  if (token === undefined) {
    try {
      take(m);
    } catch (e) {
      const failed = String((e as Error)?.message ?? e);
      if (m.type === "save")
        self.postMessage({
          type: "saved",
          id: m.id,
          save: null,
          failed,
        } satisfies SavedMsg);
      throw e;
    }
    return;
  }
  let word: Word = { ok: false, why: "Something went wrong in the flight" };
  try {
    word = take(m) ?? { ok: true };
    say();
  } finally {
    self.postMessage({ type: "word", token, ...word } satisfies WordMsg);
  }
};
function take(m: ToSim): Word | void {
  // What has happened up to now, and what has been set, goes before the save it is in.
  if ((untold || touched) && m.type === "save") say();
  if (!ROUTINE.has(m.type)) touched = true;
  if (dark && isOrder(m) && locksControl(true, flight.crew.aboard.length > 0))
    return { ok: false, why: "No signal: it can't hear you" };
  switch (m.type) {
    case "setWarp":
      if (!Number.isFinite(m.rate)) break; // (else the clock is no number, for good)
      chuteWarp.chose(flight, m.rate);
      flight.warp = m.rate;
      break;
    case "flownEva":
      chuteWarp.flown = m.id;
      break;
    case "next":
      frameAt = performance.now() + m.gap;
      ({ looks } = m);
      break;
    case "share":
      giver = new Giver(m.memory, (x) => self.postMessage(x));
      break;
    case "freeze":
      frozen = m.on;
      break;
    case "calm":
      still.on = m.on;
      break;
    case "debrisAwake":
      setDebrisAwake(m.most);
      break;
    case "shock":
      Object.assign(shock, { hard: m.strength, until: flight.t + m.s });
      break;
    case "unmanned":
      told = m.on;
      break;
    case "here":
      here = Date.now();
      break;
    case "input": {
      const { type: _t, ...input } = m;
      if (here) here = Date.now();
      if (moved(input)) touched = true;
      if (
        (["pitch", "yaw", "roll", "tx", "ty", "tz", "throttle"] as const).some(
          (k) => Math.abs((input[k] ?? 0) - (flight.pilot[k] ?? 0)) > 0.05,
        )
      )
        chuteWarp.steered("");
      dark = !!input.dark;
      if (dark && locksControl(true, flight.crew.aboard.length > 0))
        Object.assign(input, {
          pitch: 0,
          yaw: 0,
          roll: 0,
          tx: 0,
          ty: 0,
          tz: 0,
        });
      flight.setInput(input);
      break;
    }
    case "missed":
      due = Math.min(m.s, AWAY);
      flight.engines.cutAfter(m.cut);
      oldCut = !!m.cut;
      break;
    case "cut":
      oldCut = false;
      flight.engines.cutAfter(m.order);
      break;
    case "stage":
      if (m.direct) return flight.stageDirect();
      if (!m.auto) return flight.stageNext();
      flight.stageByItself();
      break;
    case "pad":
      flight.launch.padAct(m.act);
      break;
    case "reset":
      gen = m.gen;
      frameAt = 0; // the page waits for the first of it
      untoldFlight = true;
      shock.until = -Infinity;
      flight.crowd.clear();
      flight.crowd.loose.clear();
      if ("save" in m) {
        flight.restore(m.save, m.say);
        unmet = m.save.mode === "landed" ? "all" : "some";
      } else {
        flight.reset(m.start, m.t, m.site, m.spot, m.fill, m.mono);
        unmet = null;
      }
      if ("save" in m && m.joined) flight.modules.joined(m.joined, m.who);
      due = 0;
      oldCut = false;
      owesNothing();
      break;
    case "moveTo":
      flight.moveTo(m.site, m.spot);
      break;
    case "sites":
      setSites(m.sites);
      break;
    case "impacts":
      setImpacts(m.impacts);
      break;
    case "depots":
      setDepots(m.depots);
      break;
    case "towers":
      setTowers(m.towers);
      break;
    case "level":
      useLevel(m.level, m.earn);
      setDepots(m.earn ? null : {});
      break;
    case "save":
      self.postMessage({
        type: "saved",
        id: m.id,
        save: flight.mode === "destroyed" ? null : flight.save(),
        depot: flight.pumps.unreported(),
        harms: m.leaving && {
          list: flight.crowd.harmed(flight.t, {
            gone: flight.mode === "destroyed",
          }),
          t: flight.t,
        },
      } satisfies SavedMsg);
      break;
    case "limit":
      flight.limit = m.limit;
      break;
    case "setCraft":
      clearValues(); // the page sends what holds to each new flight
      flight = new Flight(m.craft);
      owesNothing();
      break;
    case "stopSpin":
      flight.attitude.stopSpin();
      break;
    case "gear":
      flight.wheels.toggleGear();
      break;
    case "rcs":
      flight.toggleRcs();
      break;
    case "warpTo":
      chuteWarp.chose(flight, Infinity); // (no rate: any such is a choice)
      flight.warpTo(m.t);
      break;
    case "skipTo":
      flight.skipTo(m.t);
      break;
    case "teleport":
      unmet = null;
      past.length = 0;
      if (m.who === undefined) flight.teleport(m.to, m.t);
      else {
        flight.skipTo(m.t);
        flight.crew.teleport(m.who, m.to);
      }
      break;
    case "put":
      put(m);
      break;
    case "beat":
      ({ beat, off } = m);
      break;
    case "follow":
      follow(m.of);
      break;
    case "switched":
      flight.switches.follow(m.as, m.craft);
      break;
    case "adopt":
      flight.restore(m.save, "");
      unmet = null; // (the page that runs it knows what it stands on)
      past.length = 0;
      pull = null;
      // Ahead to where the page that runs it is now (a few ticks).
      for (let n = 0; beat && n < 30; n++) {
        if (flight.t + stepReal / 2 >= timeAt(beat, local() + off)) break;
        flight.tick(stepReal);
      }
      owesNothing();
      break;
    case "module":
      flight.modules.moduleAct(m.part, m.module, m.action, m.on, m.value);
      break;
    case "press":
      flight.buttons.pressed(m.n, m.on, m.rows);
      break;
    case "stow":
      if (!(m.id && flight.crew.pocket(m.id, m.sample)))
        flight.modules.stow(m.sample);
      break;
    case "carry":
      return flight.crew.carry(m);
    case "hose":
      flight.crew.tell({
        type: "poured",
        what: m.what,
        amount: Math.sign(m.amount) * flight.docked.shift(m.what, m.amount),
        token: m.token,
      });
      break;
    case "spend":
      return flight.crew.spend(m);
    case "grant":
      return flight.crew.grant(m);
    case "target":
      flight.target = m.at;
      break;
    case "beam":
      flight.power.beam = m.w || undefined;
      break;
    case "grid":
      if (flight.mode === "landed" || !m.grid)
        flight.power.join(m.grid ?? undefined, m.part);
      break;
    case "fill":
      flight.pumps.fill(m.on, m.into);
      break;
    case "transfer":
      flight.pumps.transfer(m.from, m.to, m.on, m.upto);
      break;
    case "load":
      flight.pumps.load(m.resource, m.kg, m.from);
      break;
    case "dump":
      flight.pumps.dump(m.resource, m.to, m.kg);
      break;
    case "online":
      playOnline();
      break;
    case "value":
      sendValue(m);
      break;
    case "work":
      answered(m);
      break;
    case "addMod":
      goLive(m.id, m.mod);
      break;
    case "evaInput": {
      const { type: _t, id, ...i } = m;
      if (len(i.move) > 0.05 || i.climb || i.jump) chuteWarp.steered(id);
      flight.crew.setInput(id, i);
      break;
    }
    case "posts":
      flight.crew.setPosts(m.body, m.list);
      break;
    case "eva":
      if (m.act === "vent") {
        const { crew } = flight;
        crew.cabin.opens("", false, crew.aboard.length > 1);
      } else flight.crew.act(m.id, m.act);
      break;
    case "stand":
      flight.crew.stand(m.id, m.at, m.face);
      break;
    case "train":
      flight.crew.train(m.id, m.level);
      if (m.rad !== undefined) flight.unwell.setRad(m.id, m.rad);
      break;
    case "mend":
      flight.crew.mendInside(m.id, m.part);
      break;
    case "seat":
      flight.crew.move(m.id, m.part, m.seat);
      break;
    case "board":
      flight.crew.seatGuests(m.part, m.people);
      break;
    case "unboard":
      flight.crew.putOff(m.ids);
      break;
    case "join":
      flight.crew.join(m);
      break;
    case "float":
      flight.crew.float(m.id, m.part);
      break;
    case "hit":
      flight.wear.hit(m);
      break;
    case "near":
      flight.crowd.up = m.up;
      flight.crowd.set(m.list, flight.t);
      flight.crowd.domes.set(m.domes);
      if (unmet === "some" || (unmet && m.all)) {
        unmet = null;
        flight.mayHang();
      }
      break;
    case "poses":
      flight.crowd.poses(m.list);
      break;
    case "sea":
      flight.sea.waves = m.waves;
      break;
    case "hulls":
      flight.joints.shapes(m.hulls);
      flight.crowd.forget();
      break;
    case "bumped":
      flight.meeting.bumped(m.bump);
      break;
    case "harmed":
      if (m.burn) flight.engineHeat.word(m.parts, m.burn === "yes");
      else flight.meeting.harmed(m.parts, m.gone, m.by);
      break;
    case "moor":
      flight.docked.moor(m.dock, m.orbit, m.q, m.push);
      break;
    case "give":
      flight.docked.give(m.to, m.what, m.amount, m.deal);
      break;
    case "get":
      flight.docked.get(m.parcel);
      break;
    case "settled":
      flight.docked.settled(m.given, m.waiting);
      break;
    case "engine":
    case "engineMode":
    case "feeds":
    case "fuelUse":
    case "restage":
    case "stageAs":
    case "lights":
      flight.switches.set(m);
      break;
    case "chute":
      if (m.cut) flight.chutes.cutChute(m.part);
      else flight.chutes.deployChute(m.part);
      break;
  }
}

/** Was the last tick owed left out? */
let leftOut = false;
/** How many ticks the one owed is worth: 1, but in a meeting whatever keeps it with the others' (2, or 0 for every other one at most). */
function pace(): number {
  if (!beat || flight.warp !== 1 || flight.mode === "destroyed") return 1;
  const want = timeAt(beat, local() + off - acc);
  // After a pause, or somebody else's nonsense. Nobody is moved that far without being asked.
  if (!(Math.abs(want - flight.t) <= LEAP)) {
    beat = null;
    self.postMessage({ type: "adrift" } satisfies AdriftMsg);
    return 1;
  }
  const go = steer(
    flight.t + stepReal, // (where this tick takes it: want is read with the tick already counted)
    want,
    flight.mode === "rails" || flight.mode === "landed",
  );
  if (go.jump !== null) return flight.skipTo(go.jump) ? 1 : 2;
  leftOut = go.by < 0 && !leftOut;
  return leftOut ? 0 : 1 + Math.max(0, go.by);
}

// ---- Ahead of another page that runs this ship (src/online/rideAlong.ts) ----
interface Was {
  t: number;
  r: Vec3;
  v: Vec3;
  q: Quat;
  w: Vec3;
}
/** What it was in the last second, by its time, as it has been put right since. */
const past: Was[] = [];
let following = false;
/** How far it is still off the other, to be taken away little by little. */
let pull: { dr: Vec3; dv: Vec3; da: Vec3; dw: Vec3 } | null = null;
/** Off by more than this, it is put there at once. */
const FAR = { r: 20, v: 2, a: 0.17 };
/** The share of what is left taken away each tick: most of it within 0.2 s. */
const EASE = 0.15;
/** The turn from a to b, as an axis whose length is the angle, about the world's axes. */
function turnOf(a: Quat, b: Quat): Vec3 {
  let e = qmul(b, conj(a));
  if (e[3] < 0) e = e.map((x) => -x) as Quat;
  const s = Math.hypot(e[0], e[1], e[2]);
  if (s < 1e-9) return [0, 0, 0];
  return scale([e[0], e[1], e[2]], (2 * Math.atan2(s, e[3])) / s);
}
function follow(of: Extract<ToSim, { type: "follow" }>["of"]) {
  following = !!of;
  if (!of) {
    past.length = 0;
    pull = null;
    return;
  }
  if (
    of.mode !== flight.mode ||
    of.body !== flight.body.id ||
    of.mode === "landed" ||
    of.mode === "destroyed" ||
    of.docked
  )
    return;
  // What it was at that time here.
  let mine = past[0];
  for (const p of past)
    if (Math.abs(p.t - of.t) < Math.abs(mine.t - of.t)) mine = p;
  if (!mine || Math.abs(mine.t - of.t) > 0.05) return;
  const d = {
    dr: sub(of.r, mine.r),
    dv: sub(of.v, mine.v),
    da: turnOf(mine.q, of.q),
    dw: sub(of.w, mine.w),
  };
  if (len(d.dr) > FAR.r || len(d.dv) > FAR.v || len(d.da) > FAR.a) {
    move(d, 1);
    pull = null;
  } else pull = d;
}
/** Moved by a share of d, and what it was along with it. */
function move(d: NonNullable<typeof pull>, f: number) {
  if (flight.mode === "landed" || flight.mode === "destroyed") return;
  const dr = scale(d.dr, f);
  const dv = scale(d.dv, f);
  const da = scale(d.da, f);
  const dw = scale(d.dw, f);
  const a = len(da);
  const R: Quat =
    a > 1e-9
      ? [...scale(da, Math.sin(a / 2) / a), Math.cos(a / 2)]
      : [0, 0, 0, 1];
  flight.nudge(dr, dv, R, dw);
  for (const p of past) {
    p.r = add(p.r, dr);
    p.v = add(p.v, dv);
    p.q = qmul(R, p.q);
    p.w = add(p.w, dw);
  }
}
/** See ToSim 'put'. */
function put(m: Extract<ToSim, { type: "put" }>) {
  if (flight.mode === "destroyed" || flight.docked.dock) return;
  const B = BODIES[m.body];
  const { r, v } = m.rest
    ? { r: turnedFor(B, m.r, m.t, flight.t), v: m.v }
    : propagate(m.r, m.v, flight.t - m.t, B.mu);
  past.length = 0;
  pull = null;
  if (!m.rest && flight.mode !== "landed" && flight.body.id === m.body)
    return flight.nudge(
      sub(r, flight.r),
      sub(v, flight.v),
      [0, 0, 0, 1],
      [0, 0, 0],
    );
  const s = flight.save();
  const { limit, message, messageId, warp } = flight;
  flight.restore(
    {
      ...s,
      body: m.body,
      r,
      v: m.rest ? surfaceVelocity(B, r) : v,
      mode: m.rest ? "landed" : s.mode === "landed" ? "flight" : s.mode,
      pf: m.rest ? atBody(B, s.t, r) : undefined,
      qpf: m.rest ? (s.qpf ?? qmul(conj(qAtWorld(B, s.t)), s.q)) : undefined,
      pad: null,
    },
    "",
  );
  Object.assign(flight, { limit, message, messageId, warp });
}
function remember() {
  if (!following) return;
  if (pull) {
    move(pull, EASE);
    pull = {
      dr: scale(pull.dr, 1 - EASE),
      dv: scale(pull.dv, 1 - EASE),
      da: scale(pull.da, 1 - EASE),
      dw: scale(pull.dw, 1 - EASE),
    };
    if (len(pull.dr) < 1e-4 && len(pull.da) < 1e-6) pull = null;
  }
  const { t, r, v, q, w } = flight;
  past.push({ t, r: [...r], v: [...v], q: [...q] as Quat, w: [...w] });
  if (past.length > TICK_HZ) past.shift();
}

/** When the page draws next, ms: where that is slower than the sim steps, it has a use for the last step before it only. */
let frameAt = 0;
/** And looks by itself for what is new. */
let looks = true;
let giver: Giver | null = null;
/** ms between two looks at the time (the timer below), and what a step or a message may be late by. */
const TURN = 1000 / TICK_HZ / 2;
const LATE = 4;
/** Is there sure to be another step in time for the page's next frame? */
const another = (now: number) =>
  now + Math.ceil((Math.max(0, stepReal - acc) * 1000) / TURN + 0.1) * TURN <
  frameAt - LATE;
let toldAt = -Infinity;
/** What the page goes by when it changes, however briefly. */
let toldOf = "";
const turn = () => `${flight.mode} ${flight.grounded} ${flight.wheels.rolling}`;
/** The sim has gone on since the page was last told. What happened meanwhile (events, bumps, pieces gone) waits in the flight for the next telling. */
let untold = false;
/** An order has come since then: it may show even where time stands still. */
let touched = false;
/** What the page sends all the time, and changes nothing it is shown while time stands still (controls that are moved do: moved). */
const ROUTINE = new Set<ToSim["type"]>([
  "next",
  "input",
  "cut",
  "near",
  "poses",
  "freeze",
  "here",
]);
let held: Record<string, unknown> = {};
/** Are the controls held otherwise than they were? */
function moved(input: object) {
  const was = held;
  held = input as typeof held;
  for (const k in held)
    if (typeof held[k] !== "object" && held[k] !== was[k]) return true;
  return false;
}
/** ms after which it is told again, though nothing has changed: what waits for something, or is told on to a passenger, goes by snapshots. */
const AGAIN = 100;
/** Tells the page how things are, if it has a use for it. A game that stands still says the same over and over: then only now and again. (Not in the shared world: the page draws the other players as snapshots come.) */
function tell() {
  if (!giver) return; // (the page has said nothing yet)
  const now = performance.now();
  const still = (unmet || flight.effWarp === 0) && !isOnline();
  if (
    still ? !touched && now - toldAt < AGAIN : another(now) && turn() === toldOf
  ) {
    untold = true;
    flight.crowd.tidy(flight.body, flight.t);
  } else say();
}
function say() {
  giver?.give({ ...flight.snapshot(), gen }, looks);
  toldAt = performance.now();
  toldOf = turn();
  untold = touched = false;
}

const chuteWarp = new ChuteWarp();
let last = performance.now();
let acc = 0;
const stepReal = 1 / TICK_HZ;
/** A new flight, or one just brought up to date, starts from now: the time that took isn't owed. */
function owesNothing() {
  wall = Date.now();
  acc = 0;
  last = performance.now();
}
/** The most ticks at a time. A computer that can't keep up gets slow motion, not a burst of ticks and then nothing to see; in a meeting, pace asks for the ticks to catch up with. */
const MOST_TICKS = 8;
/** And where the page doesn't look by itself: its autopilot, whoever steers along and the poses it sends all go by what it was last told. */
const FEW_TICKS = 3;
/** ms of a turn that catching up may take: another tick is begun only if one like the last still fits. The first one owed always runs, with the one more a meeting may ask for it. */
const BUDGET = 12;

/** s of flight run at once with nobody at the controls: what was missed while the page slept. */
function missed(s: number) {
  flight.unmanned = wasAlone = true;
  for (let n = Math.round(s * TICK_HZ); n > 0; n--) flight.tick(stepReal);
}
/** Is somebody at the controls? A game asleep, or one whose page is held up, has nobody. */
function lookAfter() {
  const at = Date.now();
  const gap = at - wall;
  wall = at;
  const blocked = !!here && isOnline() && at - here > GONE;
  // (In a meeting, pace catches up; and one that only runs ahead of another has that one to go by.)
  if (
    gap > GONE &&
    isOnline() &&
    !frozen &&
    !unmet &&
    !beat &&
    !following &&
    flight.warp === 1
  )
    missed(Math.min(gap / 1000, AWAY));
  if (due && !frozen && !unmet) {
    missed(due);
    due = 0;
  }
  // (made, or never to be, it is let go: the page that gave it is no more, and one made would hold the throttle shut)
  if (oldCut && !due && !flight.engines.planned) {
    oldCut = false;
    flight.engines.cutAfter(null);
    wasAlone = true; // (the page has the throttle from before the cut: it is told again)
  }
  flight.unmanned = told || blocked;
  wasAlone ||= blocked;
}

setInterval(() => {
  lookAfter();
  const now = performance.now();
  if (!frozen && !unmet) acc += Math.min(0.25, (now - last) / 1000);
  last = now;
  const most = looks ? MOST_TICKS : FEW_TICKS;
  acc = Math.min(acc, most * stepReal);
  let ran = 0;
  /** ms of this turn gone by the end of the last tick, and of the one before. */
  let spent = 0;
  let before = 0;
  const room = () => ran < most && (!ran || spent + (spent - before) <= BUDGET);
  while (acc >= stepReal && room()) {
    acc -= stepReal;
    // (the first owed gets its meeting's extra tick whatever it costs, or a slow ship would stay behind for good)
    for (
      let n = pace(), first = !ran;
      n > 0 && (room() || (first && ran < 2));
      n--
    ) {
      if (!following && !flight.unmanned) chuteWarp.step(flight, stepReal);
      flight.tick(stepReal);
      remember();
      ran++;
      before = spent;
      spent = performance.now() - now;
    }
  }
  acc = Math.min(acc, stepReal); // (what didn't fit is dropped)
  // (a new flight is told though the clock stands: the page has no ship until then, and takes no order that would let it run)
  if (untoldFlight) {
    untoldFlight = false;
    say();
  } else if (ran || (unmet && !frozen)) tell();
  if (wasAlone && !flight.unmanned && !told && !following) {
    wasAlone = false;
    say(); // (first: the page goes by the state as it is now)
    self.postMessage({
      type: "back",
      throttle: flight.engines.throttle,
    } satisfies BackMsg);
  }
}, TURN);
