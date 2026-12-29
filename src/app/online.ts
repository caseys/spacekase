import type { OurList } from "../plugins/modRegistry";
import type { QuadTerrain } from "../render/terrain";
import type { Matrix4, Object3D, Scene, Vector3 } from "three/webgpu";
import type { VrView } from "../render/vr";
import type { Still } from "../render/crewView";
/**
 * Where the shared online world plugs in. The game is whole without it: src/online/ may be missing, and then `online` is
 * undefined and there are only worlds of one's own. The game never imports anything from src/online/ itself; that folder
 * imports what it likes of the game, and gets the rest as a Game from main.ts.
 */
import type {
  ControlInput,
  EvaSnap,
  FlightSave,
  Snapshot,
} from "../sim/protocol";
import type { Pose, Track } from "../sim/idle";
import type { Quat, Vec3 } from "../sim/vec";
import type { Between, Standing } from "../progress/ledger";
import type { When } from "./launching";
import type { radioShack } from "./shack";
import type { CCrew, Craft, Compiled, CPort } from "../vessel/craft";
import type { Pack } from "../ksp/pack";
import type { ShipView } from "../plugins/shipViews";
import type { MapInfoData } from "../ui/mapInfo";
import type { MenuRow } from "../ui/partMenu";
import type { OnOffer } from "../ui/findMods";
import type { Foot, Row } from "../ui/worlds";
import type { Other, Others } from "../world/others";
import type {
  BrowserStore,
  Contents,
  Vessel,
  World,
  WorldSite,
} from "../world/store";

/** Two free ports that could meet, the ship's own and the other's. */
export interface Pair {
  mine: CPort;
  theirs: CPort;
  /** From their port to mine, their axis, and mine, as they are in the world. */ d: Vec3;
  axis: Vec3;
  own: Vec3;
  gap: number;
  rel: Vec3;
  speed: number;
  rate: number;
  at: Vec3;
}
/** A ship there is to dock with: one's own, or another agency's whose player is there and linked to this one. */
export interface Mate {
  craft: Compiled;
  state: Pick<FlightSave, "stageIdx" | "lost" | "mods">;
  at(t: number): Pose | null;
  free: CPort[];
}
/** Another player's ship, as its own browser tells where it is. */
export interface Linked {
  at(t: number): {
    body: number;
    r: Vec3;
    v: Vec3;
    q: Pose["q"];
    stage: number;
    throttle: number;
  } | null;
  readonly last: { landed: boolean; w: Vec3 } | null;
}

/** What the online part needs of main.ts. */
export interface Game {
  /** Opened by a ?start= shortcut: nothing is kept, and nobody logged in. */ shortcut: boolean;
  shelf(): BrowserStore | null;
  worldTime(): number;
  alone(f: () => Promise<void>): Promise<void>;
  pauseWorld(): Promise<void>;
  noteFlight(): Promise<boolean>;
  /** True: it is saved, or they chose to go on all the same (applying.ts leftFirst). False: they stay, and nothing goes on. */
  leaveWorld(): Promise<boolean>;
  saveOf(): Promise<FlightSave | null>;
  track(save: FlightSave): Promise<Track>;
  look(): unknown;
  /** Only this tab has that world open from now on (false: another has). */
  mineAlone(id: string): Promise<boolean>;
  openElsewhere(id: string): Promise<boolean>;
  openAs(id: string): Promise<void>;
  /** Said once there is someone to read it. */
  tellLater(title: string, text: string): void;
  ownSites(): WorldSite[];
  keepSite(): void;
  sitesChanged(): void;
  atBase(): WorldSite | undefined;
  /** At the radio in a shack of one's own base. */
  atRadio(): boolean;
  shipViews(): ShipView[];
  shipName(id: string): string | null;
  agencyName(id: string): string;
  whereOther(o: Other, t: number): string;
  showOther(o: Other, body: number): Promise<void>;
  shipList(): void;
  updateApproaches(): void;
  pushed(s: Snapshot): boolean;
  portPair(id: string, only?: [CPort, CPort]): Pair | null;
  tiltOf(p: Pair): number;
  lineUp(id: string): void;
  startDocking(id: string): void;
  stopDocking(say?: string): void;
  /** The ship whose port isn't to take hold again until it has been out of reach. */
  letBe(id: string): boolean;
  setLetBe(id: string): void;
  /** The title screen and the menu show who is logged in, and the worlds there are. */
  titleAgain(): void;
  tellAccount(): void;
  openTitleSettings(): void;
  /** Nobody flies the ship flown here any more, if the player agrees (false: they don't). */
  letGo(): Promise<boolean>;
  /** Riding along (src/online/rideAlong.ts): the ship of theirs on the screen, with everybody in it. host: its key. */
  rideIn(
    c: Craft,
    crew: CCrew[],
    save: FlightSave,
    host: string,
  ): Promise<void>;
  /** Who is drawn aboard the ship flown, and the seat one looks out from. */
  showCrew(ids: string[], mine: number): void;
  /** Somebody else's person can be drawn here from now on. */
  have(id: string): void;
  /** The beaming tunnel, where one waits while there is no ship to show one in (app/tunnelView.ts): on, or off again. */
  tunnel(on: boolean, o?: { who?: string; then?: () => void }): void;
  /** The ship ridden in has gone quiet: s left before one beams out (null: all is well again). app/lostLine.ts. */
  lostLine(left: number | null, who?: string): void;
  /** Where somebody outside is drawn, in the scene (null: they aren't). */
  whereOut(id: string): Vector3 | null;
  /** That one of ours, who is outside, is played from now on. */
  takeOver(id: string): void;
  /** The headset, if there is one. */
  vr(): VrView | null | undefined;
  /** The cabin of the ship flown: at a screen its scene is drawn over the world. stand: where it is in the world. */
  cockpit: {
    readonly scene: Scene;
    stand(part: Object3D): Matrix4;
    /** How the screens that swing stand (Cockpit.swings); what is heard is checked there. */
    get swings(): number[];
    set swings(a: unknown);
  };
  /** The view from in there is what is on the screen. */
  inside(): boolean;
  /** The eyes the game is seen with, in the scene. */
  eyes(): Matrix4;
  /** With nobody flying: to one's base. */
  toBase(): unknown;
  /** Fly that ship of one's own again. */
  flyAgain(id: string): Promise<unknown>;
}

/** Docking with ships of other agencies. key: agency/ship. */
export interface Docking {
  /** Docked with the one flown, or with something that is. */
  holds(key: string): boolean;
  /** The port takes hold of nothing while it waits for their answer. */
  readonly busy: boolean;
  /** The ship of theirs this one may come in to. */
  readonly coming: string | null;
  expects(key: string): boolean;
  waiting(key: string): boolean;
  mate(key: string): Mate | null;
  latch(key: string, mine: CPort, theirs: CPort): void;
  offer(key: string, p: Pair): void;
  /** Asked, and once they say yes it flies in by itself. */
  askAndFly(key: string): void;
  rows(key: string): MenuRow[];
  /** For a port of the ship being flown (none: nobody else's ship is on it). */
  portRows(part: number): MenuRow[];
  /** Letting go of each ship of theirs that holds the one flown. */
  undockRows(): MenuRow[];
  /** What a ship of one's own is docked to, by name. */
  partners(v: Vessel): string[];
}
/** Own worlds, kept with the account too. */
export interface Kept {
  /** Asked what the account has. False: no answer in ms, though it may still come. */
  look(ms: number): Promise<boolean>;
  worlds(): Pick<World, "id" | "name" | "saved">[];
  /** The account has it, or may have: it hasn't answered yet. */
  there(id: string): boolean;
  /** Brought up to date here, before it is opened, or the player is told why not. */
  settle(id: string, name: string, shelf: BrowserStore): Promise<void>;
  /** It was changed other than by playing. */
  changed(c: Contents): void;
  /** Those only on another device so far: they come here when they are opened. */
  away(
    h: {
      here(id: string): boolean;
      chosen: string | undefined;
      pick(w: { id: string; name: string }): unknown;
    },
    again: () => void,
  ): Row[];
  /** Where else it is deleted, said after "gone for good". */
  goneToo(id: string): string;
  /** Under the list of worlds. again: shows it anew. */
  foot(again: () => void): Foot[];
  /** False: it is still there, and the player has been told why. */
  remove(id: string): Promise<boolean>;
  /** Where else it is, for the list of worlds. */
  note(id: string): string | undefined;
}

/** A catalog of KSP mods, and how they get on with players. */
/** A mod of the catalog, in its latest version. url: there is a copy to fetch; if not, the player gets it from its author: the zip (from), or its page. */
export interface KspMod {
  name: string;
  version: string;
  page: string;
  url: URL | null;
  from?: string;
  /** Bytes. */ size: number;
}
export interface KspMods {
  /** To pick from. take: fetch this zip, and open it as if it had been dropped. page: the player is to get it from its author, whose page this opens. */
  offers?: (
    take: (zip: { url: URL; name: string }) => void,
    page: (mod: { id: string; name: string; page: string }) => void,
  ) => Promise<OnOffer[]>;
  /** This zip was opened and its parts tried out (null: there is nothing in it for here). */
  tried(zip: File, pack: Pack | null): Promise<void>;
  /** The mods this zip takes things from. url: there is a copy to fetch; if not, the player gets it from its author's page. */
  needs(zip: File): Promise<KspMod[]>;
  /** What it takes models from that isn't fetched along, as sentences: the player is told. */
  skipped?(zip: File): Promise<string[]>;
  /** Bytes: bigger zips are neither fetched nor kept with the account. */
  limit: number;
  /** The player's mods are kept with their account. */
  keeps(): boolean;
  /** It is in the game now, as this mod. */
  added(zip: File, mod: string): Promise<void>;
  /** Of the mods the player has from the catalog, by their ids here: those that are there in a newer version. */
  newer(): Promise<Map<string, KspMod>>;
  /** The fewest mods that have these parts (KSP's names) or worlds (bodyName, ksp/worlds/names.ts) between them, those with the most first. parts: which of them it is there for. */
  who(names: string[]): Promise<(KspMod & { parts: string[] })[]>;
  /** Those of the catalog that CKAN calls this, by that. */
  find(ids: string[]): Promise<Map<string, KspMod>>;
  /** What CKAN calls a mod the player has, if it is known. */
  idOf(mod: string): string | undefined;
  /** The player took this mod away. */
  removed(mod: string): void;
  /** The mods the account has that this device hasn't, converted here again with the same parts. Returns how many came back (0: none, or not logged in). */
  restore(
    say: (text: string, done: number, of: number) => void,
    stop?: AbortSignal,
  ): Promise<number>;
  /** Asks the player how this mod works out, if it is one of the catalog's. */
  ask(mod: string): (() => void) | null;
}

/** The registry of mods made for this game. */
export interface OurMods {
  /** What is listed, and what was taken off. */ list(): Promise<OurList>;
  /** Send one in; for an admin, see to those that were. */ submit(): void;
}

/** What the first time in the shared world needs of main.ts. */
export interface Start {
  shack: ReturnType<typeof radioShack>;
  /** In a headset, where the map can't be shown. */
  headset(): boolean;
  friendBase(): { body: number; dir: Vec3 } | null;
  /** The map, waiting for a tap on the ground. */
  newSite(): Promise<void>;
  addSite(
    body: number,
    at: { dir: Vec3; height: number },
    name: string,
  ): string;
  chooseSite(id: string): void;
  launch(c: Craft, when: When): void;
  /** Whoever is outside is the one played. */
  be(id: string | null): void;
  /** The loading screen over the game. */
  cover(on: boolean): void;
  /** The ground of each world, by body. */
  terrains: ReadonlyMap<number, QuadTerrain>;
}
export interface FirstPlay {
  /** The glider everybody is given stands outside, and one begins at the radio. again: with no opening film. */
  fly(again?: boolean): Promise<void>;
  /** Who one is, and a place for a base first. */
  begin(): Promise<void>;
}

/** A ship has gone up: where it was at world time t (about its body), what burned (kg), and whether on the ground. */
export interface Crash {
  /** The ship. */
  id: string;
  t: number;
  body: number;
  r: Vec3;
  v: Vec3;
  fuel: number;
  ground: boolean;
  /** Vessel.debris, with nobody aboard or out: it is seen going, and not said. */
  debris?: true;
}
/** Somebody else's line: the ship it is made fast to, its foot and turn in the view, and where on it (as EvaSnap.line.at). */
export interface Tied {
  craft: Compiled;
  state: Pick<FlightSave, "stageIdx" | "mods">;
  mid: Vec3;
  q: Quat;
  on: Vec3;
}

export interface Online {
  /** Once, as main.ts starts. Nothing else here is called before. */
  wire(game: Game): void;
  /** What this page speaks to the server (WIRE), and whether it is the app's own, which updates as apps do (updating.ts). */
  readonly speaks: { wire: number; app: boolean };
  /** Everyone else, as far as they have told. */
  readonly others: Others;

  // ---- The world being played ----
  /** It is the shared one. */
  playing(): boolean;
  /** Nobody there knows of this agency yet. */
  newcomer(): boolean;
  /** Why not, for the player (null: go ahead). */
  cantLaunch(c: Craft): string | null;
  /** Why two can't be one ship, after "that is" (null: they can). */
  cantJoin(a: Craft, b: Craft): string | null;
  cantBuildSite(): string | null;
  /** Why credits can't be handed over, or taken, as that entry of the list says (null: they can). */
  between(x: Standing, e: Between): string | null;
  /** The server there knows of fuel that is paid for at depots. */
  fuels(): boolean;
  /** The player turns off a switch that is on because that agency has it on (plugins/choices.ts). */
  turnOffFrom(agency: string, key: string): void;

  /** One is a guest here, in somebody else's ship or world: how one leaves (null: one isn't). What becomes of the ship is its pilot's to say. */
  leaves(): (() => void) | null;
  /** Another player's ship within reach of somebody outside, to climb into (null: none). */
  theirSeat(o: EvaSnap): { key: string; name: string } | null;
  /** Up into it: they are asked, if they keep it locked. */
  climbIn(o: EvaSnap, key: string): void;
  /** Riding along, having walked over from one's own ship: that one, to climb back into (null: none). */
  homeAgain(): string | null;
  /** Theirs who sit in a ship of theirs that is met: where they are drawn (to: into the view's axes). */
  seatedTheirs(
    t: number,
    to: (body: number, r: Vec3) => Vec3,
  ): Map<string, Still>;
  /** Theirs outside who are on a line, to a ship of theirs that is met. */
  tiedTheirs(t: number, to: (body: number, r: Vec3) => Vec3): Map<string, Tied>;
  /** Somebody else is in the ship flown here, and plays along. */
  joined(): boolean;
  /** One of one's own has gone up: whoever is about is told. */
  crashed(c: Crash): void;

  // ---- Opening and leaving ----
  /** The world is somebody else's own, and shown here: nothing is kept, and there is no title. */
  visiting(): boolean;
  firstPlay(h: Start): FirstPlay;
  /** "Who are you?", with the choice known picked already. to: who they are then (left out: that one, in the world open). */
  chooseAstronaut(
    to?: (s: { id: string; name: string }) => void,
  ): Promise<void>;
  /** To the title screen, if that is at another address (false: it is here). */
  toList(): boolean;
  /** The settings' Character tab, brought up to date. */
  characterTab(into: HTMLElement): void;
  /** The Friends pane's part on who is visiting, brought up to date. */
  friendsTab(into: HTMLElement): void;
  /** Worlds kept at another address of the game are fetched from there. tell: the player, if they couldn't be. */
  bringOver(tell: (title: string, text: string) => void): Promise<void>;
  /** Worlds of one's own are kept at this address. */
  ownHere(): boolean;
  /** Where they aren't: the way to them. */
  wayToOwn(open: () => void): Row[];
  /** The player has deleted a design. */
  designGone(name: string, design: unknown): void;
  /** Flight school is about to open: goes on for members only, once its files are here (fetch). */
  schoolFirst(fetch: () => Promise<void>): Promise<void>;
  /** The shared world, if it is the one chosen (null: it isn't, or can't be opened: its title says why). */
  enter(): Promise<Contents | null>;
  /** It is the one this browser opens next. */
  chosen(): boolean;
  /** How logging in went, if that is where the page comes from. */
  greet(): void;
  /** For the title screen, the first time. */
  welcome(): string;
  /** What the list of all agencies calls this one (undefined: it isn't on it). */
  nameOf(id: string): string | undefined;
  /** Where a friend has their base, to begin near it (null: there is none). no: why there can't be a site on that world. */
  friendBase(
    no: (body: number) => string | null,
  ): { body: number; dir: Vec3; name: string } | null;
  /** The world is saved and the page may go: what others keep of it is sent first. */
  leaving(): Promise<void>;
  /** The title is up (or was passed over). */
  opened(title: boolean): Promise<void>;
  readonly kept: Kept;
  /** The shared world among the others. again: show them anew. */
  row(again: () => void): Promise<Row | null>;
  /** Who is logged in, on the title's button for it. */
  titleAccount(b: HTMLButtonElement): void;
  /** A link that invites into one's agency (null: there is none to invite into). */
  invitation(): Promise<string | null>;
  accountRow(into: HTMLElement): void;
  callSettings(): HTMLElement;
  readonly kspMods: KspMods;
  readonly ourMods: OurMods;

  // ---- Flying beside others ----
  snapshot(s: Snapshot): void;
  /** Whoever rides along may steer too: added to one's own controls. */
  steer(c: ControlInput): void;
  bumped(bumps: Snapshot["bumps"]): void;
  /** Harm between the ship flown and other players', as the sim worked it out: the server hears of it. */
  harmed(harms: Snapshot["harms"], t: number): void;
  /** Nothing does damage between this agency's ships and one's own now, whatever the shields. */
  unharmed(agency: string): boolean;
  /** The server has a say in harm between owners: what another's flame burns waits for its word. */
  harmAsked(): boolean;
  adrift(): void;
  wentBack(): void;
  readonly dock: Docking;
  together(agency: string): boolean;
  closeOf(agency: string, ship: string): Linked | null;
  /** Its player has dropped out: it is carried on for a while, its shield up. */
  away(agency: string, ship: string): boolean;
  /** The same of the ship one rides in. */
  pilotAway(): boolean;
  massOf(agency: string): number;
  /** The player doesn't want to see what it calls things. */
  hides(agency: string): boolean;
  /** In the menu of a ship of theirs: talking to them, and what is known of them. */
  shipRows(o: Other, t: number): MenuRow[];
  agencyList(): void;
  /** For the menu in a headset: answering and hanging up, and the agencies to call. */
  vrAgencies(): { label: string; note?: string; go(): void }[];
  aboutAgency(id: string, t: number): Pick<MapInfoData, "tgtRows" | "act">;
  /** For the map's target list. */
  readonly targets: {
    ships: { i: string; name: string; ship: true }[];
    agencies: { i: string; name: string; agency: true }[];
  };
}

/** Where the ship flown online was last noted, and when: reloaded, it goes on by the time missed (openWorld.ts). */
export const LS_DROPPED = "spacerace.dropped.v1";
/** Which world this browser opens next. */
export const LS_WORLD = "spacerace.world.v1";
/** In place of a world's id there: the shared one. */
export const ONLINE = "online";

/** Set before main.ts runs (app/findOnline.ts): nothing may read it while the files are still loading. */
export let online: Online | undefined;
export const setOnline = (v: Online | undefined) => (online = v);
