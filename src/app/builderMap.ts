/**
 * The map and the launch site, from the builder. main.ts hands in what it takes (wireBuilderMap).
 */
import { askedAbout, before } from "../gate/before";
import { register } from "./presence";
import {
  type Craft,
  type Compiled,
  compile,
  cloneCraft,
  missingParts,
} from "../vessel/craft";
import { type StartAt, type FlightSave, type DockWith } from "../sim/protocol";
import {
  setOrbitView,
  programPanel,
  canvas,
  snap,
  appMode,
  editor,
  partMenu,
  earning,
  live,
  baseView,
  camera,
  mapMode,
  mapFocus,
  chase,
  infra,
  setSimGen,
  simGen,
  setSnap,
  browsing,
  changing,
  picker,
  setZoomIn,
  baseFov,
  infraOn,
  placing,
  toPicker,
  notebook,
  setBrowsing,
  setToPicker,
  setPickedShip,
  setInfraOn,
  setBaseHost,
  setInfra,
  baseHost,
} from "./ctx";
import { send } from "./simLink";
import { online } from "./online";
import { siteById, HOME, fromPad } from "../terrain/sites";
import { loadCurrentCraft } from "../editor/editor";
import { BODIES, bodyPos } from "../sim/bodies";
import { focusBody } from "./targeting";
import { shipList, siteList, setPlacing, noSiteOn } from "./ownShips";
import { type Vec3, norm, add } from "../sim/vec";
import { worksOf, raiseFor, raiseEntry, worksWanted } from "../progress/ledger";
import { billToPay } from "../progress/parts";
import { FIRSTS } from "../progress/steps";
import { story } from "./story";
import { viewOver, cantLevel } from "../world/sites";
import { onAnyPad } from "./launching";
import { EXAMPLES } from "../vessel/stock";
import { atWorld } from "../sim/axis";
import { setCamQSet } from "./viewState";
import { type Built } from "../terrain/base";
import { type Means } from "../world/building";
import {
  takesMaterial,
  engineerAt,
  baseBy,
  booksAt,
  balanceAt,
  aboardAt,
  settleAboard,
} from "./othersView";
import { mendBuilding } from "./padRepair";
import { left, newStock } from "../world/stock";
import { cameToNothing, newId, type WorldSite } from "../world/store";
import { roomFor, hasGround, WALK } from "../world/sites";
import { clearDebrisAt } from "./wrecks";
import { crewMember } from "../crew/roster";
import { showMsg } from "./simLink";
import { flyOn } from "./switching";
import { sitesChanged, dropSite } from "./ownShips";
import { ownSites } from "./worldNow";
import { atBody } from "../sim/axis";
import { len, sub, dot, cross, scale } from "../sim/vec";
import { fmtDist } from "../ui/hud";
import { type BaseHost } from "../editor/baseRules";
import { InfraTab } from "../editor/infraTab";
import { clearGround, tellSites, look, alone } from "./openWorld";
import { toggleMap } from "./keyboard";
import { worldTime, needSite, homeOnly } from "./worldNow";
import { showLoading } from "./inOut";

/** What it takes of main.ts. */
export interface BuilderMapHooks {
  launch: (
    c: Craft,
    made: Compiled,
    from:
      | { start: StartAt; t: number; site: string; spot?: string | undefined }
      | {
          save: FlightSave;
          say: string;
          joined?: "dock" | "undock" | undefined;
          who?: DockWith | undefined;
        },
    padIntro: boolean,
  ) => void;
  setApp: (m: "flight" | "editor") => void;
  goHangar: () => Promise<void>;
}
let main: BuilderMapHooks;
let mapBar!: HTMLDivElement;
export function barText(say?: string) {
  mapBar.querySelector("span")!.textContent =
    say ??
    (placing
      ? needSite()
        ? "Your first launch site: tap flat ground. Near the sea is nice, any will do"
        : "Tap the ground where you want the pad"
      : live.idle.size
        ? "Pick a ship to fly, or a launch site"
        : "No ships yet: what you launch shows up here");
  mapBar.querySelectorAll("button")[2].textContent = placing
    ? "Cancel"
    : toPicker
      ? "Back to ships"
      : "Builder";
}
export function openMap() {
  return alone(async () => {
    if (browsing || appMode !== "editor") return;
    partMenu.hide();
    const c = loadCurrentCraft();
    await live.shelve();
    setBrowsing(true);
    setToPicker(!!picker?.open);
    setPlacing(homeOnly()); // before the first site the map is for choosing it
    barText();
    document.body.classList.add("browsing");
    main.launch(
      c,
      compile(c),
      { start: "pad", t: live.world.t, site: live.world.site },
      false,
    );
    send({ type: "setWarp", rate: 0 });
    void look();
    while (!snap) await new Promise((r) => setTimeout(r, 16));
    if (!mapMode) toggleMap();
    // The globe turns about its middle, not about the pad the view looks out from.
    focusBody(siteById(live.world.site).body);
    chase.dist = BODIES[mapFocus].radius * 6;
    if (placing) toFriend();
  });
}

/** Choosing the first launch site, the map goes down to where a friend has theirs, else to Home island. Any other place is as good. */
function toFriend() {
  const f = online?.friendBase(noSiteOn);
  const at = f ?? HOME;
  focusBody(at.body);
  setOrbitView(viewOver(at.body, norm(at.dir), worldTime()));
  if (!f) return;
  barText(`${f.name} is here. Choose a spot near them if you like`);
}

/** Out of the map or the Infra tab, to the builder. */
export function closeView() {
  if (infraOn) closeInfra();
  else if (browsing) closeMap(false);
}
export function closeMap(back = true) {
  if (!browsing || !snap) return;
  setBrowsing(false);
  setPlacing(false);
  document.body.classList.remove("browsing");
  if (mapMode) toggleMap();
  setZoomIn(null);
  setPickedShip(null);
  partMenu.hide();
  setSimGen(simGen + 1);
  setSnap(null); // that flight was only a place to look from
  live.unshelve();
  main.setApp("editor");
  if (toPicker && back) picker!.again();
  setToPicker(false);
}

// ---- The launch site, from the builder ----

/** Like the map, this looks out from a craft on the pad with the clock stopped; here it isn't even drawn. */
export let infraCalm = 0; // s the ground has been ready; the view is dark until then
export const setInfraCalm = (v: typeof infraCalm) => (infraCalm = v);
export function openInfra() {
  return alone(async () => {
    if (browsing || appMode !== "editor") return;
    gave.clear();
    partMenu.hide();
    await live.shelve();
    const site = siteById(infraSite());
    const there = onAnyPad(site);
    const theirs = there && live.craftOf(there.v);
    const mine = loadCurrentCraft();
    const c =
      theirs && !missingParts(theirs).length
        ? theirs
        : mine.parts.length
          ? mine
          : cloneCraft(EXAMPLES[0]); // the tower fits what stands there
    setBrowsing(setInfraOn(true));
    infraCalm = 0;
    document.body.classList.add("browsing", "infra");
    main.launch(
      c,
      compile(c),
      { start: "pad", t: live.world.t, site: site.id },
      false,
    );
    if (mapMode) toggleMap();
    setZoomIn(null);
    send({ type: "setWarp", rate: 0 });
    void look();
    editor.showInfra(infra.root, infra.handBar, infra.viewBar);
    showLoading(true);
    camera.fov = INFRA_FOV;
    camera.updateProjectionMatrix();
    infra.open();
    while (!snap) await new Promise((r) => setTimeout(r, 16));
  });
}

/** The middle of the view: a place on the ground, anywhere round the pad. */
export function infraFocus(t: number): Vec3 {
  const s = siteById(infraSite());
  const B = BODIES[s.body];
  return add(
    bodyPos(B, t),
    atWorld(
      B,
      t,
      fromPad(s, [B.radius + s.ground, infra.look.n, -infra.look.e]),
    ),
  );
}
/** To the sun in the Infra view: that of 10 in the morning, whatever the hour and wherever the base is. */
export function infraSun(t: number): Vec3 {
  const s = siteById(infraSite());
  // (Up, north, west: 50° up in the east-southeast.)
  return atWorld(BODIES[s.body], t, norm(fromPad(s, [0.77, -0.3, -0.56])));
}
const INFRA_FOV = 26; // narrow, from far off: nearly a plan drawn at an angle
export function closeInfra() {
  if (!infraOn || !snap) return;
  infra.close();
  setBrowsing(setInfraOn(false));
  document.body.classList.remove("browsing", "infra");
  showLoading(false);
  camera.fov = baseFov;
  camera.updateProjectionMatrix();
  setCamQSet(false);
  partMenu.hide();
  setSimGen(simGen + 1);
  setSnap(null);
  live.unshelve();
  clearGround();
  main.setApp("editor");
  letBaseGo();
}
/** No longer in the builder for a ship's sake. Nothing built and nothing brought: no base was begun. */
function letBaseGo() {
  const s = live.world.sites.find((x) => x.id === from?.site);
  const was = from?.was;
  from = null;
  sessionStorage.removeItem(OPEN);
  if (!s || !cameToNothing(s, live.world.stock?.[s.id])) return;
  if (was && live.world.site === s.id) live.world.site = was;
  dropSite(s.id);
}
export function buildAt(id: string, list: Built[]) {
  booksAt(id); // what stood there has worked up to now
  const s = live.world.sites.find((s) => s.id === id)!;
  s.built = list;
  if (takesMaterial(s)) settleAboard(id, list, gave);
  tellSites();
  live.keep();
}

// ---- A base begun from a ship that stands there ----

/** The ship the builder was opened from, its base, and the launch site then. */
let from: { ship: string; site: string; was: string } | null = null;
/** The same for a page that is loaded again there: the ship and its base, which isn't saved while nothing is built. */
const OPEN = "spacerace.builderFrom";
async function openFor(ship: string, site: WorldSite) {
  from = { ship, site: site.id, was: live.world.site };
  sessionStorage.setItem(OPEN, JSON.stringify({ ship, site }));
  await openInfra();
  if (!infraOn) letBaseGo(); // (something else was going on)
}
/** The Infra tab by its address: a page loaded again goes on at the base it was at. */
export async function openInfraAgain() {
  const text = sessionStorage.getItem(OPEN);
  const x = text
    ? (JSON.parse(text) as { ship: string; site: WorldSite })
    : null;
  if (!x || live.active?.id !== x.ship) return openInfra();
  const site = live.world.sites.find((s) => s.id === x.site.id);
  await openFor(x.ship, site ?? begin(x.site));
}
function begin(s: WorldSite) {
  const site = { ...s, built: [] };
  live.world.sites.push(site);
  (live.world.stock ??= {})[site.id] = newStock();
  sitesChanged();
  return site;
}
/** The base in the builder: that ship's, else the launch site (which stays what it was meanwhile). */
export const infraSite = () => from?.site ?? live.world.site;
/** kg that ships standing there have given since the builder was opened, by ship: what isn't built with after all goes back aboard. */
const gave = new Map<string, number>();

/** Where the flown ship stands, if things can be built round it: flown to another world, with an engineer aboard or out by it. */
function standsReady() {
  if (appMode !== "flight" || browsing || snap?.mode !== "landed") return null;
  const B = BODIES[snap.body];
  if (!live.active?.flown || !takesMaterial(snap) || !hasGround(snap.body))
    return null;
  const c = snap.crew;
  if (
    ![...c.aboard, ...c.out].some((x) => crewMember(x.id)?.role === "engineer")
  )
    return null;
  const d = norm(atBody(B, snap.t, snap.r));
  return { B, d, near: baseBy(B.id, d) };
}
/** What the button says (null: there is none). */
export function buildHereLabel(): string | null {
  const at = standsReady();
  return at && (at.near ? `Build at ${at.near.name}` : "Build here");
}
/** The base builder, round the ship: at the base it stands by, or at a new one, which is real once something is built. */
export async function buildHere() {
  if (changing) return; // pressed twice
  const at = standsReady();
  const v = live.active;
  if (!at || !v || !snap) return;
  const { B, d, near } = at;
  let site = near;
  if (!site) {
    // Every ship and everyone on the ground round here keeps the ground they stand on.
    const t = snap.t;
    const by = (r: Vec3) => norm(atBody(B, t, r));
    const room = roomFor(B.id, d, [
      d,
      ...snap.crew.out.filter((x) => x.body === B.id).map((x) => by(x.r)),
      ...[...live.idle.values()]
        .filter((i) => i.v.state.mode === "landed" && i.v.state.body === B.id)
        .filter((i) => !live.clearable(i.v))
        .map((i) => by(live.pose(i, t).r)),
    ]);
    if (typeof room === "string") return showMsg(`No base here. ${room}`);
    clearDebrisAt(B.id, room.dir, WALK);
    const n = ownSites().filter((s) => s.body === B.id).length + 1;
    site = begin({
      id: newId(),
      name: `${B.name} ${n}`,
      body: B.id,
      dir: room.dir,
      height: room.height,
      agency: live.world.agency.id,
      founded: t,
      begun: true,
    });
  }
  await main.goHangar();
  await openFor(v.id, site);
}
/** For the builder: where the ship it was opened from stands, seen from the pad. */
export function shipAway(): { name: string; where: string } | null {
  const v = from && live.all.find((x) => x.id === from!.ship);
  const s = from && live.world.sites.find((x) => x.id === from!.site);
  if (!v?.state.pf || !s) return null;
  const up = norm(s.dir);
  const way = sub(norm(v.state.pf), up);
  const north = norm(sub([0, 1, 0], scale(up, up[1])));
  const a = Math.atan2(dot(way, cross(north, up)), dot(way, north));
  const to = [
    "north",
    "northeast",
    "east",
    "southeast",
    "south",
    "southwest",
    "west",
    "northwest",
  ][(Math.round((a * 4) / Math.PI) + 8) % 8];
  return {
    name: v.name,
    where: `${fmtDist(len(way) * BODIES[s.body].radius)} ${to} of the pad`,
  };
}
/** Out of the builder and on with that ship. */
export function backToShip() {
  if (!from) return closeInfra();
  closeInfra();
  void flyOn();
}

/** What there is to build with at a base (null: it takes no material). */
export function meansAt(id: string): Means | null {
  const s = live.world.sites.find((x) => x.id === id);
  return s && takesMaterial(s)
    ? {
        left: left(live.world.stock?.[id], s.built) + aboardAt(id),
        aboard: aboardAt(id),
        engineer: engineerAt(s),
      }
    : null;
}

export function wireBuilderMap(hooks: BuilderMapHooks) {
  main = hooks;
}

/** What of it runs once, as the page loads: main.ts calls it at its place in the order there. */
export function startBuilderMap() {
  register({ name: "infra", is: () => infraOn, leave: closeInfra });
  register({
    name: "sites",
    is: () => browsing && placing,
    leave: () => setPlacing(false),
  });
  register({ name: "map", is: () => browsing, leave: closeView });
  mapBar = document.createElement("div");
  mapBar.id = "mapbar";
  {
    const b = (text: string, act: () => void) => {
      const e = document.createElement("button");
      e.textContent = text;
      e.onclick = act;
      return e;
    };
    mapBar.append(
      document.createElement("span"),
      b("Ships", () => shipList()),
      b("Launch sites", () => siteList()),
      b("Builder", () => {
        if (placing && !toPicker && !homeOnly()) setPlacing(false);
        else closeMap();
      }),
      notebook.whenFull(b("Notebook", () => notebook.show())),
    );
  }
  document.body.append(mapBar);
  const mapFunds = document.createElement("div");
  mapFunds.id = "mapfunds";
  mapFunds.append(programPanel.button());
  document.body.append(mapFunds);

  /** The base at the launch site, for the Infra tab and the headset's table. */
  setBaseHost({
    built: () => siteById(infraSite()).built ?? [],
    build: (list) => buildAt(infraSite(), list),
    mayBuild: (kind) => {
      if (!askedAbout("before_build")) return null;
      const id = infraSite();
      return before("before_build", {
        site: siteById(id).name,
        kinds: [kind],
      }).then((r) =>
        // ("": nothing is built, nothing said; so too at another site than was asked about)
        infraSite() !== id ? "" : r.ok ? null : r.say,
      );
    },
    cantLevel: (b, list) => cantLevel(siteById(infraSite()), b, list),
    material: () => meansAt(infraSite()),
    balance: () => balanceAt(infraSite()),
    repair: (id) => mendBuilding(infraSite(), id),
    base: () => {
      if (!earning.on) return null;
      const x = earning.program.now;
      const id = infraSite();
      const goal = earning.goal;
      const bill =
        goal && !missingParts(goal).length ? billToPay(goal) : undefined;
      const aim = story?.aim();
      const want = worksWanted(
        x,
        id,
        [...(bill?.steps ?? []), ...((aim ? FIRSTS[aim].takes : null) ?? [])],
        bill,
      );
      return {
        works: worksOf(x, id),
        next: (work) => {
          const to = raiseFor(x, id, work);
          return to && { ...to, need: want.has(work) };
        },
      };
    },
    raise: (work) => {
      const e = raiseEntry(earning.program.now, worldTime(), infraSite(), work);
      const why = e ? earning.add(e) : "It goes no further";
      if (!why) {
        tellSites();
        live.settle();
      }
      return why;
    },
  } satisfies BaseHost);
  setInfra(
    new InfraTab(
      {
        ...baseHost,
        canvas,
        camera,
        toast: (m) => editor.say(m),
        leave: () => backToShip(),
        ship: () => shipAway(),
        name: () => siteById(infraSite()).name,
        ui: () => editor.root,
      },
      baseView,
    ),
  );
}
