/**
 * Leaving a ship and taking another, and the way to the pad and back. main.ts hands in what it takes (wireSwitching).
 *
 * A ship that is drawn whole, or is part of the one flown (docking, undocking), is taken in place: no loading picture,
 * effects stay, and the view slides over.
 */
import {
  type Craft,
  type Compiled,
  compile,
  cloneCraft,
  fitted,
  honest,
  wasOf,
  missingParts,
  type CCrew,
} from "../vessel/craft";
import { type Pod, crewMember, isGuest, seatAll } from "../crew/roster";
import { type StartAt, type FlightSave, type DockWith } from "../sim/protocol";
import {
  swapping,
  startAt,
  setWheelsUp,
  snap,
  intro,
  evaId,
  float,
  vr,
  setStayInside,
  menu,
  appMode,
  editor,
  earning,
  live,
  mapMode,
  chase,
  setSimGen,
  simGen,
  setSnap,
  browsing,
  queue,
  targetShip,
  setTargetPart,
  setTargetShip,
  news,
  setTarget,
  setHopping,
  setQueue,
  setQueueVer,
  queueVer,
  fleet,
  infraOn,
  zoomIn,
  shots,
} from "./ctx";
import { lockedWhy } from "../gate/page";
import { send, showMsg, tellHere, tellDepots, type Begins } from "./simLink";
import { theFrame } from "./framePose";
import {
  backToSafe,
  keepSafe,
  wireSafe,
  removeLabel,
  putBack,
  unlessShared,
} from "./safe";
import { startsSeated } from "./vrSeat";
import { inside, setWarp, setCamQSet, camGlide, camSlide } from "./viewState";
import {
  whereIs,
  pushed,
  shipName,
  engineerAt,
  baseUnder,
  booksAt,
  balanceAt,
  bringTo,
} from "./othersView";
import { pump } from "../world/stock";
import { fmtKg } from "../vessel/resources";
import { canBuild, givenBack, type Takes } from "../world/yard";
import { online } from "./online";
import { titleScreen } from "../plugins/title";
import { savedCrafts } from "../editor/designs";
import { ask } from "../ui/worlds";
import { installed } from "../plugins/manifests";
import {
  siteById,
  type Placed,
  type Spot,
  offSpot,
  spotsOf,
  PAD,
} from "../terrain/sites";
import { BODIES, bodyPos } from "../sim/bodies";
import { haveModels } from "../render/models";
import { type Idle, crewed } from "../world/live";
import { defaultView } from "./defaultView";
import { showSpots } from "../ui/spots";
import { askPredictor, newNode, unsettle } from "./targeting";
import { type Track, carryOn } from "../sim/idle";
import { type Vec3, add, scale, sub } from "../sim/vec";
import { type When, launchTime } from "./launching";
import { voice } from "../audio/voice";
import {
  type Vessel,
  type Before,
  type Mark,
  type Revert,
} from "../world/store";
import { atBody } from "../sim/axis";
import { fmtTime } from "../ui/hud";
import {
  fateFor,
  recaller,
  putAway,
  takeLate,
  toMark,
  type Fate,
} from "./leaving";
import { dropShip, newSite } from "./ownShips";
import { leftAlone } from "../world/castaways";
import { setEvaWant } from "./evaControls";
import { unfound } from "./evaMenus";
import { elements } from "../sim/kepler";
import { takeOverBy, isNear } from "./takeOver";
import { renamed } from "../vessel/catalog";
import { askLaunch } from "../gate/asks";
import { readyAt, chosenSpot } from "./launchSpot";
import { asBuilt } from "../vessel/asBuilt";
import { spotReady, unhurt } from "./padRepair";
import { placeShip, addPlaceSettings } from "./place";
import { closeView } from "./builderMap";
import { tellSites, look, alone, pauseWorld, noteFlight } from "./openWorld";
import { toggleMenu } from "./gameMenu";
import { toggleMap } from "./keyboard";
import { closeMap } from "./builderMap";
import { saveOf, worldTime, needSite } from "./worldNow";

/** What it takes of main.ts. */
export interface SwitchingHooks {
  withCrew: (c: Craft, pods?: Pod[]) => Compiled;
  launch: (
    c: Craft,
    made: Compiled,
    from:
      | {
          start: StartAt;
          t: number;
          site: string;
          spot?: string | undefined;
          fill?: number | undefined;
        }
      | {
          save: FlightSave;
          say: string;
          joined?: "dock" | "undock" | undefined;
          who?: DockWith | undefined;
        },
    padIntro: boolean,
    begins?: Begins,
  ) => void;
  /** Holds the picture as it is until the next flight is drawn (app/inOut.ts). False: it can't be drawn just now. */
  holdPicture: () => boolean;
  setApp: (m: "flight" | "editor") => void;
  goHangar: () => Promise<void>;
}
let main: SwitchingHooks;

/** Have what this ship is drawn from here before it is flown; it says so if that takes a while. */
async function ready(c: Craft) {
  const say = setTimeout(
    () => showMsg(`Getting the parts of ${c.name} ready`),
    400,
  );
  await haveModels(c.parts.map((p) => p.part)).finally(() => clearTimeout(say));
}

// ---- Leaving a ship and taking another: stuck, letGo, resume, flyOn, switchTo ----

/** Why the ship being flown can't be left to itself just now (null: it can). */
export function stuck(but?: string): string | null {
  if (!snap) return "Still loading";
  if (snap.mode === "destroyed") return null;
  if (snap.thrust > 0) return "Cut the engines before you leave this ship";
  if (snap.pad && snap.pad.held && snap.pad.seq >= 0)
    return "Countdown in progress";
  if (snap.ground && snap.mode === "flight")
    return "Wait until the ship has come to rest";
  if (pushed(snap))
    return "You can leave a ship on the ground, or coasting above the air";
  const off =
    snap.mode === "landed" &&
    snap.crew.out.find(
      (o) =>
        o.id !== but &&
        !isGuest(o.id) &&
        (o.mode === "free" || o.mode === "tumble"),
    );
  return off
    ? `${crewMember(off.id)?.name ?? "Someone"} is still in the air`
    : null;
}
export const fateOf = (v: Vessel) =>
  fateFor(v, live.world.revert, pathFrom, !!snap?.drive);
const pathFrom = (save: FlightSave) =>
  askPredictor<Track>({ kind: "track", save });
let leaving!: {
  putBack: (v: Vessel) => Promise<Vessel>;
  fateOf: (v: Vessel) => Promise<Fate>;
  whereIs: (v: Vessel) => string;
  worldBack: (b: Before) => void;
  resume: (
    v: Vessel,
    say: string,
    joined?: "dock" | "undock",
    who?: DockWith,
  ) => void;
};
export let recall!: {
  first(): Promise<boolean>;
  toBuilder(): Promise<void>;
  tell(): Promise<void>;
};

/** The target goes with the ship that is left. */
function forget() {
  setTarget(null);
  setTargetShip(null);
  setTargetPart(null);
}

/** Nobody flies the present ship any more. False: the player would rather stay with it. The world may have gone back: look ships up again. */
export async function letGo(): Promise<boolean> {
  await pauseWorld();
  const v = live.active;
  if (!v) {
    forget();
    return true;
  }
  if (appMode === "editor") {
    const put = await putAway(v, live, leaving);
    if (put) forget();
    return put;
  }
  if (v.state.mode === "flight" && !snap?.drive) {
    // what is on wheels stops by itself
    const n = await ask(
      `${v.name} is still in the air`,
      "Leave it now and nobody is at the controls: it will most likely be lost.",
      [`Back to ${v.name}`, "Leave it"],
      { anyone: true },
    );
    if (n !== 1) {
      setWarp(0);
      return false;
    }
  }
  live.leave();
  forget();
  return true;
}

/** Said once for each part that has a stand-in: its name, and its mod's where that is known. */
const told = new Set<string>();
function tellStandIns(c: Craft) {
  const all = [...c.parts, ...(c.loose ?? []).flatMap((l) => l.parts)];
  const names = [...new Set(all.flatMap((p) => wasOf(p) ?? []))].filter(
    (n) => !told.has(n),
  );
  if (!names.length) return;
  const each = names.map((n) => {
    told.add(n);
    const mod = installed.get(n.split(".", 1)[0])?.name;
    return mod ? `${n} (${mod})` : n;
  });
  void ask(
    "Parts that aren't here",
    `${c.name} is missing ${each.join(", ")}. Plain blocks stand in: the real parts are back when their mod is.`,
    ["OK"],
  );
}

/**
 * Could a ship about this world be taken in place? Not if the picture is of somewhere else (the builder, the map, a view
 * on its way from it, the launch's camera move), nor from a wreck, which would be gone.
 */
const inSight = (body: number) =>
  appMode === "flight" &&
  !!snap &&
  snap.mode !== "destroyed" &&
  snap.body === body &&
  !mapMode &&
  !browsing &&
  !infraOn &&
  !intro &&
  !zoomIn &&
  !swapping;

/** The view goes over to the ship in state s from where the last picture had it. Not in a headset, whose view is the player's own. */
function takeView(s: FlightSave) {
  shots.director.changing();
  camGlide.cut();
  if (vr?.on || inside() || float.id) return;
  const f = theFrame;
  // The ship's root at the moment of that picture, and what the view looked at, seen from it.
  const root = add(bodyPos(f.B, f.t), add(s.r, scale(s.v, f.t - s.t)));
  const looked = add(f.focus, scale(f.nose, f.evaS ? 0 : camSlide));
  camGlide.come(sub(looked, root));
}

/** The ship is being flown from where it is. */
export function resume(
  v: Vessel,
  say: string,
  joined?: "dock" | "undock",
  who?: DockWith,
) {
  const c = live.craftOf(v)!;
  // Nothing to go back to with this one: then no checkpoint is taken (or promised) in orbit either.
  if (live.world.revert?.vessel !== v.id) {
    live.world.revert = null;
    v.state = { ...v.state, orbited: true };
  }
  live.begin(v);
  void keepSafe(v);
  // There is nothing to fly by a beacon but the people round it; nor where all of them have got out.
  const lost = leftAlone(c, v.state)?.id;
  const wasInside = !!joined && inside();
  const here =
    inSight(v.state.body) &&
    (!!joined || !!fleet.partsOf(v.id)) &&
    main.holdPicture();
  if (here) takeView(v.state);
  main.launch(
    c,
    crewed(compile(c), v.state),
    { save: v.state, say, joined, who },
    false,
    here ? "here" : "elsewhere",
  );
  if (lost) setEvaWant(lost);
  setStayInside(wasInside || startsSeated(vr));
  tellStandIns(c);
  // The target is this ship's own: none, if it has no plan.
  const p = v.plan;
  voice.resume(v.id, p?.trip ?? null);
  const aimed = p?.ship != null && shipName(p.ship) !== null ? p.ship : null;
  if (aimed !== targetShip) setTargetPart(null);
  setTarget(p && p.target !== null && BODIES[p.target] ? p.target : null);
  setTargetShip(aimed);
  if (p) {
    if (p.hop && v.state.mode !== "landed") {
      setHopping({
        ...p.hop,
        key: "",
        why: "",
        on: true,
        up: true,
        asked: 0,
        gen: -1,
      });
    }
    setQueue(
      p.nodes.map((n) => {
        const m = { ...newNode(n, n.kind, n.recipe), hand: n.hand };
        return n.post
          ? {
              ...m,
              begun: true,
              fresh: false,
              D: n.post.dv,
              post: {
                ...n.post,
                el: elements(n.post.r, n.post.v, BODIES[n.post.body].mu),
              },
            }
          : { ...m, fresh: n.t > v.state.t };
      }),
    );
    setQueueVer(queueVer + 1);
    if (queue.length) unsettle(0);
  }
  void look();
}

/** On with the ship last flown. */
export function flyOn() {
  const to = takeLate(live.active);
  if (to === "safe") return backToSafe();
  if (to && !lockedWhy("no_revert")) return goBack(to); // (locked: flown on as it is)
  return alone(async () => {
    const v = live.active;
    if (!v) return;
    if (!live.craftOf(v) || missingParts(live.craftOf(v)!).length) {
      return void showMsg(`${v.name} has parts of a mod that isn't on`);
    }
    await ready(live.craftOf(v)!);
    Object.assign(chase, defaultView("surface"));
    setCamQSet(false);
    resume(v, `Back on ${v.name}`);
  });
}
export function switchTo(id: string) {
  closeView();
  if (live.active?.id === id)
    return appMode === "editor" ? flyOn() : Promise.resolve();
  return alone(async () => {
    let i = live.idle.get(id);
    const why = appMode === "flight" ? stuck() : null;
    if (!i) return;
    if (why) return void showMsg(why);
    if (!i.craft)
      return void showMsg(`${i.v.name} has parts of a mod that isn't on`);
    if (live.falling(i, worldTime())) {
      return void showMsg(
        i.v.auto
          ? `${i.v.name} is flying itself: take over once it coasts`
          : `${i.v.name} is coming down: it is too late to take over`,
      );
    }
    const near = appMode === "flight" && isNear(id);
    if (!(await letGo())) return;
    i = live.idle.get(id);
    if (!i) return void showMsg("That ship isn't there any more");
    // Nobody flies the one left now: it would be drawn twice until resume(), so the picture is held from here.
    if (inSight(i.v.state.body) && fleet.partsOf(id)) main.holdPicture();
    await ready(live.craftOf(i.v)!);
    const t = live.world.t;
    i.v.state = carryOn(
      i.v.state,
      i.track ??
        (i.v.state.mode === "landed"
          ? null
          : await askPredictor<Track>({ kind: "track", save: i.v.state })),
      t,
    );
    if (mapMode) toggleMap();
    resume(i.v, `Now flying ${i.v.name}`);
    if (!near) {
      Object.assign(chase, defaultView("surface"));
      setCamQSet(false);
    }
    void live.save();
  });
}
export async function comingDown(i: Idle, at: number) {
  const B = BODIES[i.track!.patches[i.track!.patches.length - 1].body];
  const s = Math.max(0, at - worldTime());
  const what = `${i.v.name} reaches ${B.atmosphere ? `the air of ${B.name}` : `the surface of ${B.name}`} in ${fmtTime(s)}`;
  if (stuck()) return showMsg(`${what}. You can't leave this ship now`);
  if (
    (await ask(
      "A ship is coming down",
      `${what}. With nobody at the controls it will most likely be lost.`,
      [`Fly ${i.v.name}`, "Leave it"],
      { anyone: true },
    )) === 0
  ) {
    void switchTo(i.v.id);
  }
}

// ---- To the pad, and back to it ----

/** As alone(), for what leads to a ship: in VR, back to the page if it didn't. */
const toShip = (go: () => Promise<void>) => {
  const done = alone(go);
  if (vr) {
    void Promise.resolve(done).then(() => {
      if (appMode !== "flight" && titleScreen.covers)
        vr!.leave("no ship to see");
    });
  }
  return done;
};

// ---- What a ship built at a base is built of (world/yard.ts) ----

/** A ship on the pad that never left, at a base that works: what goes back to it when another takes its place. */
function neverLeft(v: Vessel | null) {
  const base = v && !v.flown ? baseUnder(v) : undefined;
  const c = base && live.craftOf(v!);
  return c ? { id: base.id, ...givenBack(compile(c), v!.state) } : undefined;
}
/** What building it at this base takes, or why it can't be. undefined: nothing is taken there. */
async function yardFor(id: string, was: Craft, back?: Takes) {
  const b = booksAt(id);
  if (!b) return;
  const { craft } = asBuilt(fitted(was));
  await ready(craft);
  const { name, built } = b.site;
  return canBuild(name, built, compile(craft), b.stock, back);
}
/** What a ship is built of goes out of a base's books (-1), or back into them (1). */
function book(id: string, x: Takes, way: 1 | -1) {
  bringTo(id, way * x.material);
  const b = booksAt(id);
  if (!b) return;
  pump(b.stock, worldTime(), way * x.propellant);
  live.keep();
  const now = balanceAt(id)!;
  tellDepots({ [id]: { fuel: now.fuel, room: now.tank - now.fuel } }, true);
}

/** A ship that never left goes: what it was built of goes back to the base. took: what a launch that is undone took. */
export function giveBack(v: Vessel | null, took = neverLeft(v)) {
  if (took && booksAt(took.id)) book(took.id, took, 1);
}

/** when: the time of day, if it is chosen already. */
/** from: the launch site to go from, if not the chosen one. lent: the club puts it there, so no mod is asked. */
export function rollOut(c: Craft, when?: When, from?: string, lent = false) {
  c = renamed(cloneCraft(c));
  if (needSite()) return newSite();
  vr?.go();
  return toShip(async () => {
    const no = online?.cantLaunch(c);
    if (no) return tellHere(no);
    const paid = earning.on ? earning.needs(c, from) : null;
    if (paid?.say.length)
      return tellHere(`${c.name} can't be launched. ${paid.say.join(". ")}`);
    if (!lent && (await askLaunch(c, when, paid?.price ?? 0))) return;
    // Refused before the ship it takes the place of is gone.
    const at = siteById(from ?? live.world.site).id;
    const old = neverLeft(live.active);
    const cant = lent
      ? undefined
      : await yardFor(at, c, old?.id === at ? old : undefined);
    if (cant && "why" in cant) return tellHere(cant.why);
    let agreed = 1; // the share of its propellant the player has said will do
    /** True: the depot can't fill it, and they would rather not. */
    const tooLittle = async (x: Takes | undefined) => {
      if ((x?.fill ?? 1) >= agreed - 1e-3) return false;
      agreed = x!.fill!;
      const n = await ask(
        "Not enough propellant",
        `The depot at ${siteById(at).name} has ${fmtKg(x!.propellant)} of the ${fmtKg(x!.of!)} of propellant it takes. Launch with tanks that full?`,
        ["Launch", "Cancel"],
        { anyone: true },
      );
      return n !== 0;
    };
    if (await tooLittle(cant)) return;
    // One that never left stands there until this one takes its place for certain.
    const stands = live.active && !live.active.flown ? live.active : null;
    const instead = swapping && !!stands;
    const was = live.active;
    if (stands) {
      await pauseWorld();
      await live.shelve();
      forget();
    } else if (!(await letGo())) return;
    const back = neverLeft(stands);
    setSimGen(simGen + 1);
    setSnap(null); // the last flight no longer keeps the clock
    /** Called off: the builder, with the last ship still there to fly on. */
    const off = () => {
      const i = was && live.idle.get(was.id);
      const last = i?.v;
      if (last?.state.mode === "landed") live.standing(i!, live.world.t);
      if (swapping && last) return resume(last, `Back on ${last.name}`);
      if (last) live.begin(last);
      if (appMode !== "editor") main.setApp("editor");
    };
    const site = siteById(from ?? live.world.site);
    if (!(await readyAt(site, c, engineerAt(site), (t) => news.push(t))))
      return off();
    // A pad that was repaired has cost something since.
    const short = earning.on ? earning.needs(c, site.id).say : [];
    if (short.length) {
      tellHere(`${c.name} can't be launched. ${short.join(". ")}`);
      return off();
    }
    await look();
    // (asked already for the one whose place this takes)
    const t = await launchTime(site, when ?? (instead ? "now" : undefined));
    if (t === null) return off();
    if (t !== live.world.t) {
      live.world.t = t;
      await look();
    }
    vr?.go(); // again, if a question brought the player back to the page
    const takes = lent
      ? undefined
      : await yardFor(site.id, c, back?.id === site.id ? back : undefined); // the books have moved on
    if (takes && "why" in takes) {
      tellHere(takes.why);
      return off();
    }
    if (await tooLittle(takes)) return off();
    if (stands) {
      earning.home(stands);
      giveBack(stands, back);
      live.drop(stands.id);
    }
    if (takes) book(site.id, takes, -1);
    const took = takes && {
      id: site.id,
      material: takes.material,
      propellant: takes.propellant,
      ...(takes.fill !== undefined && { fill: takes.fill }),
    };
    if (await begin(c, "pad", site.id, chosenSpot(site, c), took))
      showMsg(`A sponsor pays for ${c.name}`);
  });
}

/** A new ship at the start of its flight, at the world's present time. True: a sponsor paid for it. */
export async function begin(
  was: Craft,
  start: StartAt,
  site: string,
  spot?: Spot,
  took?: Revert["took"],
) {
  const { craft: c, say } = asBuilt(fitted(was));
  if (say) showMsg(say);
  await ready(c);
  const before = live.before();
  const it = cloneCraft(c);
  main.launch(
    it,
    main.withCrew(it, seatAll(it)),
    { start, t: live.world.t, site, spot, fill: took?.fill },
    start === "pad",
  );
  setStayInside(startsSeated(vr));
  tellStandIns(c);
  const v = live.add(it.name, it, (await saveOf())!);
  v.flown = start !== "pad";
  const bought = earning.on ? earning.pay(v, site) : null;
  if (bought?.why) showMsg(`${v.name} wasn't paid for: ${bought.why}`);
  live.world.revert = unlessShared({
    vessel: v.id,
    site,
    ...(spot !== undefined && { spot }),
    craft: honest(it),
    launch: before,
    ...(took && { took }),
    marks: [],
    ...(typeof start !== "object"
      ? {}
      : "ground" in start
        ? { placedOn: start }
        : { placed: start }),
  });
  await keepSafe(v);
  void look();
  void live.save();
  navigator.storage?.persist?.().catch(() => {}); // or the browser may clear it out after a while
  return !!bought?.sponsor;
}

/** Take the ship to another pad or runway of its base. One that is damaged is repaired first. */
async function startFrom(s: Placed, p: Spot) {
  if (!(await spotReady(s, p, engineerAt(s), (t) => news.push(t)))) return;
  send({ type: "moveTo", site: s.id, spot: p });
  live.world.revert!.spot = p;
  setWheelsUp(true);
  setCamQSet(false);
  void noteFlight();
}

/** A ship that hasn't left can start from another pad or runway of its base. */
export function drawSpots() {
  const v = live.active;
  const s = siteById(live.world.revert?.site);
  const here =
    snap &&
    v &&
    !v.flown &&
    appMode === "flight" &&
    !browsing &&
    !mapMode &&
    !evaId &&
    !inside() &&
    !float.id &&
    !vr?.on &&
    !intro &&
    !swapping &&
    live.world.revert?.vessel === v.id &&
    s.id === live.world.revert.site &&
    s.body === snap.body &&
    !snap.crew.out.length &&
    (snap.pad?.seq ?? -1) < 0;
  if (!here) return showSpots(null);
  const at = atBody(BODIES[s.body], snap!.t, snap!.r);
  const near = (p: Spot, q: Vec3) =>
    offSpot(s, p, q, BODIES[s.body].radius) < 25;
  const all = spotsOf(s);
  const on = all.find((p) => p !== PAD && near(p, at)) ?? PAD;
  showSpots({
    site: s,
    on,
    taken: all.filter(
      (p) =>
        p !== on &&
        [...live.idle.values()].some(
          ({ v: { state } }) =>
            state.mode === "landed" &&
            state.body === s.body &&
            near(p, state.pf!),
        ),
    ),
    go: (p) => void startFrom(s, p),
  });
}

/** Put straight into orbit (src/app/place.ts). */
let placeHooks!: {
  alone: (f: () => Promise<void>) => Promise<void>;
  letGo: () => Promise<boolean>;
  noFlight: () => void;
  look: () => Promise<void>;
  begin: (
    was: Craft,
    start: StartAt,
    site: string,
    spot?: string,
  ) => Promise<boolean>;
  saved: () => Record<string, Craft>;
  showMsg: (said: string) => void;
  launchAt: (c: Craft, site: string) => unknown;
  leaveMap: () => void;
};
export const place = (first?: string) => placeShip(placeHooks, first);
/** "Place a ship here", on the map. */
export const placeHere = (body: number, at: Vec3) =>
  placeShip(placeHooks, undefined, { body, at });

/** As a passenger in another agency's ship: a copy of it here, with one of ours in that seat, never paid for or kept. */
export async function rideIn(
  c: Craft,
  crew: CCrew[],
  save: FlightSave,
  host: string,
) {
  await ready(c);
  main.launch(c, { ...main.withCrew(c, []), crew }, { save, say: "" }, false);
  live.add(c.name, c, save).guest = host;
}

/** The whole world as it was then, with nobody flying. */
function worldBack(b: Before) {
  online?.wentBack();
  setSimGen(simGen + 1);
  setSnap(null);
  live.back(b);
  // The ship gone back with starts again with nothing planned.
  delete live.idle.get(live.world.revert?.vessel ?? "")?.v.plan;
  forget();
  unfound(b.t);
  unhurt(b.t);
  if (earning.on) {
    tellSites();
    live.settle();
  } // a base may be what it was before it was raised
}
export function goBack(to: "launch" | Mark) {
  const held = lockedWhy("no_revert");
  if (held) return Promise.resolve(showMsg(held));
  return alone(async () => {
    const r = live.world.revert;
    const b = r && (to === "launch" ? r.launch : to);
    if (!r || !b) return;
    worldBack(b);
    if (to === "launch") {
      await begin(
        r.craft,
        r.placed ?? r.placedOn ?? startAt,
        r.site ?? live.world.sites[0].id,
        r.spot,
        r.took,
      );
      showMsg(
        r.placedOn
          ? "Back to where it was placed"
          : startAt === "pad" && !r.placed
            ? "Back on the launch pad"
            : "Back to the orbit start",
      );
      return;
    }
    const v = live.idle.get(r.vessel)!.v;
    await ready(live.craftOf(v)!);
    toMark(r, v, to);
    resume(v, `Back to: ${to.label}`);
    void live.save();
  });
}

export function wireSwitching(hooks: SwitchingHooks) {
  main = hooks;
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startSwitching() {
  wireSafe({
    shutMenu: () => toggleMenu(false),
    path: pathFrom,
    alone: alone,
    pauseWorld: pauseWorld,
    ready,
    resume,
    toBuilder: main.goHangar,
    recover: async (v, left, ending = true) => {
      const home = !left && removeLabel(v) === "Recover";
      const done = await dropShip(v, home, ending);
      if (appMode === "editor") editor.show();
      return done;
    },
    undo: () => void goBack("launch"),
    launch: (c) => {
      if (c) editor.load(c);
      editor.launchNow();
    },
  });
  leaving = {
    putBack,
    fateOf,
    whereIs: (v: Vessel) => whereIs(v),
    worldBack,
    resume,
  };
  recall = recaller(live, {
    ...leaving,
    flying: () => appMode === "flight",
    goHangar: main.goHangar,
    menu,
  });
  takeOverBy(switchTo);
}

/** And what runs further on. */
export function startSwitching2() {
  placeHooks = {
    alone,
    letGo,
    noFlight: () => {
      setSimGen(simGen + 1);
      setSnap(null);
    },
    look: look,
    begin,
    saved: savedCrafts,
    showMsg,
    launchAt: (c, site) => rollOut(c, undefined, site),
    leaveMap: () => {
      if (browsing) closeMap(false);
      else if (mapMode) toggleMap();
    },
  };
  addPlaceSettings(placeHooks, () => toggleMenu(false));
}
