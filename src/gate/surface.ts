/**
 * surface.ts: what a mod sees, one line to an ability (the plan's 2.6).
 *
 * What it is for: the gate's table says what the game can do; this says where a mod finds it. One line has the part of
 * `ctx` it belongs to, the spelling (read, hear, ask or hold), the gate's name and an example from a mod of ours. The parts in the worker (src/wall/ctx.ts) and on the page (src/plugins/ui.ts), their
 * types, `mod.d.ts` and the reference of /modding are all made from these lines and the table's entries.
 * What it owns: the lines, the types made from them, the check that every entry open to mods has one, and `modTypes`.
 *
 * A new ability: its entry in the table, and one line here, nothing else (a file of its own adds its entries' types to `Values` and
 * `News` itself, src/gate/types.ts). Written in the mod as the gate's name in camelCase
 * (`use_part` is `usePart`); the one more word in a line is for where the plan names it otherwise. The `api` number a line
 * came with is not written here: the docs say it is the game's own (PLUGIN_API) when the line is new, and scripts/modSince.json
 * keeps it for the older ones (scripts/modDocs.mjs).
 */
import type { SimEvents } from "../plugins/api";
import type { News, Values } from "./types";
import type { FlightState } from "../plugins/api";
import type { Entry } from "./table";
import type { Field } from "./shape";
import type { Vec3 } from "../sim/vec";

/** The parts of `ctx`. */
export type Part =
  | "ship"
  | "world"
  | "clock"
  | "hangar"
  | "physics"
  | "kept"
  | "sound"
  | "screen"
  | "mod";
/** read: a property, the last copy. hear: news. ask: a command. hold: a value. before: a question the game puts to the mod before an action. */
export type Spelling = "read" | "hear" | "ask" | "hold" | "before";

export type Camel<S extends string> = S extends `${infer A}_${infer B}`
  ? `${A}${Capitalize<Camel<B>>}`
  : S;
/** `use_part` as `usePart`. */
export const camel = (s: string) =>
  s.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());

export interface Line<
  P extends Part = Part,
  A extends Spelling = Spelling,
  G extends string = string,
  N extends string = string,
> {
  part: P;
  as: A;
  /** The entry's name in the gate. */
  gate: G;
  /** A line of a mod of ours that uses it. */
  example: string;
  /** What it is called in the part. */
  name: N;
}
/** One line. `name`: only where it is not the gate's name in camelCase. */
const line = <
  const P extends Part,
  const A extends Spelling,
  const G extends string,
  const N extends string = Camel<G>,
>(
  part: P,
  as: A,
  gate: G,
  example: string,
  name?: N,
): Line<P, A, G, N> => ({
  part,
  as,
  gate,
  example,
  name: (name ?? camel(gate)) as N,
});

// The sim's own news, for the ship. (One example for all: what they say is in the table.)
const sim = [
  "airIn",
  "airOut",
  "autoStep",
  "batteryBack",
  "batteryEmpty",
  "broken",
  "burnout",
  "checkpoint",
  "chuteTorn",
  "clampRelease",
  "countdown",
  "deluge",
  "destroyed",
  "dock",
  "eva",
  "gave",
  "gear",
  "got",
  "hazard",
  "ignition",
  "liftoff",
  "loaded",
  "moved",
  "overheat",
  "pickedUp",
  "poured",
  "putDown",
  "rcs",
  "rcsEmpty",
  "soi",
  "split",
  "sunrise",
  "sunset",
  "surfaced",
  "thingLost",
  "tornOff",
  "umbilical",
  "undock",
  "unloaded",
  "ventStop",
  "winch",
] as const;
const simLines = sim.map((n) =>
  line("ship", "hear", n, `ctx.ship.on("${n}", (e) => log(e))`),
);

/** Every ability open to mods, by part. */
export const surface = [
  // ---- ship: the ship flown
  line(
    "ship",
    "before",
    "before_test",
    'ctx.ship.before("test", (a) => ({ refuse: "No" }))',
    "test",
  ),
  line(
    "ship",
    "before",
    "before_launch",
    'ctx.ship.before("launch", (a) => a.crew.length > 1 ? { refuse: "Solo flights only" } : undefined) (code-starter)',
    "launch",
  ),
  line(
    "ship",
    "before",
    "before_recover",
    'ctx.ship.before("recover", (a) => a.crew.length ? undefined : { refuse: "Nobody aboard" })',
    "recover",
  ),
  line("ship", "read", "figures", "ctx.ship.figures?.altitude (autopilot)"),
  line(
    "ship",
    "before",
    "before_dock",
    'ctx.ship.before("dock", (a) => a.grabbed ? { refuse: "Ports only" } : undefined)',
    "dock",
  ),
  line(
    "ship",
    "before",
    "before_eva",
    'ctx.ship.before("eva", (a) => a.role === "rookie" ? { refuse: "Not yet" } : undefined)',
    "eva",
  ),
  line("ship", "read", "stores", "ctx.ship.stores (isru)"),
  line("ship", "read", "carried", "ctx.ship.carried?.lockers"),
  line(
    "ship",
    "hear",
    "itemUsed",
    'ctx.ship.on("itemUsed", (e) => ctx.screen.message({ text: `${e.who} used ${e.id}` }))',
  ),
  line(
    "ship",
    "ask",
    "give_item",
    'await ctx.ship.giveItem({ item: "mymod.flare", to: "Ada", count: 2 })',
  ),
  line(
    "ship",
    "ask",
    "take_item",
    'await ctx.ship.takeItem({ item: "mymod.flare", from: "Ada" })',
  ),
  line("ship", "read", "docked", "ctx.ship.docked.length"),
  line("ship", "read", "power", "ctx.ship.power?.charge"),
  line(
    "ship",
    "read",
    "parts",
    'ctx.ship.parts.filter((p) => p.faults.includes("panel")) (gremlins)',
  ),
  line(
    "ship",
    "read",
    "joints",
    "ctx.ship.joints.filter((j) => j.moving).length",
  ),
  line(
    "ship",
    "read",
    "buttons",
    "ctx.ship.buttons.find((b) => b.n === 1)?.on",
  ),
  line(
    "ship",
    "hear",
    "launch",
    'ctx.ship.on("launch", () => reset()) (stuck)',
  ),
  // (the news is `ship_stage` in the gate, a command's name being "stage"; the part hears it as "stage")
  line(
    "ship",
    "hear",
    "ship_stage",
    'ctx.ship.on("stage", () => count++) (recorder)',
    "stage",
  ),
  line(
    "ship",
    "hear",
    "touchdown",
    'ctx.ship.on("touchdown", (e) => land(e)) (recorder)',
  ),
  line("ship", "hear", "burnDone", 'ctx.ship.on("burnDone", () => next())'),
  line(
    "ship",
    "hear",
    "flight_ended",
    'ctx.ship.on("flightEnded", (e) => say(`${e.ship}: ${e.why ?? e.how}`))',
  ),
  line("ship", "hear", "inside", 'ctx.ship.on("inside", () => hide())'),
  line(
    "ship",
    "hear",
    "partMenuFor",
    'ctx.ship.on("partMenuFor", (e) => ctx.ship.set("partMenu", rows(e))) (liveries)',
  ),
  line(
    "ship",
    "hear",
    "autoStageFor",
    'ctx.ship.on("autoStageFor", (e) => ctx.ship.set("autoStage", { stages: stagesOf(e.craft) }))',
  ),
  line(
    "ship",
    "hear",
    "crewActionsFor",
    'ctx.ship.on("crewActionsFor", (e) => ctx.ship.set("crewActions", acts(e)))',
  ),
  ...simLines,
  line("ship", "ask", "stage", "await ctx.ship.stage() (autopilot)"),
  line(
    "ship",
    "ask",
    "throttle",
    "await ctx.ship.throttle({ percent: 100 }) (autopilot)",
  ),
  line(
    "ship",
    "ask",
    "sas",
    'await ctx.ship.sas({ mode: "hold" }) (autopilot)',
  ),
  line(
    "ship",
    "ask",
    "hold_stick",
    "await ctx.ship.holdStick({ seconds: 1, pitch: 20 })",
  ),
  line(
    "ship",
    "ask",
    "point_nose",
    "await ctx.ship.pointNose({ pitch: 90, heading: 90 }) (autopilot)",
  ),
  line(
    "ship",
    "ask",
    "use_part",
    'await ctx.ship.usePart({ part: 3, control: "engine", value: 1 })',
  ),
  line("ship", "ask", "read_parts", "await ctx.ship.readParts({ part: 3 })"),
  line("ship", "ask", "list_parts", "await ctx.ship.listParts()"),
  line(
    "ship",
    "ask",
    "go_outside",
    'await ctx.ship.goOutside({ name: "Bibb" })',
  ),
  line("ship", "ask", "climb_in", 'await ctx.ship.climbIn({ name: "Bibb" })'),
  line(
    "ship",
    "ask",
    "move_to",
    'await ctx.ship.moveTo({ name: "Bibb", to: "hatch" }) (agent)',
  ),
  line(
    "ship",
    "ask",
    "weld",
    'await ctx.ship.weld({ do: "take", part: "4" }) (agent)',
  ),
  line(
    "ship",
    "ask",
    "found_base",
    'await ctx.ship.foundBase({ name: "Tranquility" }) (agent)',
  ),
  line(
    "ship",
    "ask",
    "press_button",
    "await ctx.ship.pressButton({ button: 1 }) (agent)",
  ),
  line(
    "ship",
    "ask",
    "flight_state",
    "const s = await ctx.ship.flightState() (autopilot)",
  ),
  line(
    "ship",
    "ask",
    "translate",
    "await ctx.ship.translate({ seconds: 1, forward: 50 }) (agent)",
  ),
  line(
    "ship",
    "ask",
    "open_menu",
    'await ctx.ship.openMenu({ menu: "ships" }) (agent)',
  ),
  line(
    "ship",
    "ask",
    "answer_question",
    'await ctx.ship.answerQuestion({ button: "Yes" }) (agent)',
  ),
  line("ship", "ask", "go_to_pad", "await ctx.ship.goToPad() (agent)"),
  line("ship", "ask", "recover", "await ctx.ship.recover() (agent)"),
  line(
    "ship",
    "ask",
    "fly_ship",
    'await ctx.ship.flyShip({ name: "Station" }) (agent)',
  ),
  line(
    "ship",
    "ask",
    "move_fuel",
    'await ctx.ship.moveFuel({ to: "Station", percent: 100 }) (agent)',
  ),
  line(
    "ship",
    "ask",
    "set_target",
    'await ctx.ship.setTarget({ name: "Selene" })',
  ),
  line(
    "ship",
    "ask",
    "plan_circularize",
    'await ctx.ship.planCircularize({ at: "apoapsis" }) (autopilot)',
  ),
  line("ship", "ask", "plan_burn", "await ctx.ship.planBurn() (autopilot)"),
  line(
    "ship",
    "ask",
    "change_burn",
    "await ctx.ship.changeBurn({ in_seconds: 30 })",
  ),
  line("ship", "ask", "delete_burn", "await ctx.ship.deleteBurn() (autopilot)"),
  line("ship", "ask", "auto_burn", "await ctx.ship.autoBurn() (autopilot)"),
  line(
    "ship",
    "ask",
    "plan_to_target",
    'await ctx.ship.planToTarget({ what: "Selene" }) (autopilot)',
  ),
  line(
    "ship",
    "ask",
    "plan_land",
    'await ctx.ship.planLand({ pass: "later" })',
  ),
  line(
    "ship",
    "ask",
    "launch_windows",
    "const w = await ctx.ship.launchWindows() (autopilot)",
  ),
  line(
    "ship",
    "ask",
    "close_in",
    "const c = await ctx.ship.closeIn() (autopilot)",
  ),
  line("ship", "ask", "flaps", 'await ctx.ship.flaps({ to: "full" })'),
  line(
    "ship",
    "ask",
    "check_fuel",
    "await ctx.ship.checkFuel({ need: 4500 }) (autopilot)",
  ),
  line("ship", "ask", "dock_with_target", "await ctx.ship.dockWithTarget()"),
  line("ship", "ask", "plan_return", "await ctx.ship.planReturn()"),
  line("ship", "ask", "transfer_windows", "await ctx.ship.transferWindows()"),
  line(
    "ship",
    "ask",
    "plan_transfer",
    "await ctx.ship.planTransfer({ window: 1 })",
  ),
  line(
    "ship",
    "hold",
    "control",
    'ctx.ship.set("control", { throttle: 0.5 }) (autopilot)',
  ),
  line(
    "ship",
    "hold",
    "stage_lock",
    'ctx.ship.set("stageLock", { reason: "Not yet" }) (stuck)',
  ),
  line("ship", "hold", "auto_stage", 'ctx.ship.set("autoStage", { stages })'),
  line(
    "ship",
    "hold",
    "no_control",
    'ctx.ship.set("noControl", { why: "Asleep" })',
  ),
  line(
    "ship",
    "hold",
    "blackout",
    'ctx.ship.set("blackout", { length: 2700 }) (comms)',
  ),
  line(
    "ship",
    "hold",
    "dock_lock",
    'ctx.ship.set("dockLock", { reason: "Quarantine" })',
  ),
  line(
    "ship",
    "hold",
    "no_revert",
    'ctx.ship.set("noRevert", { reason: "This flight counts" })',
  ),
  line(
    "clock",
    "hold",
    "warp_limit",
    'ctx.clock.set("warpLimit", { most: 4, reason: "Watch the ascent" })',
  ),
  line(
    "hangar",
    "hold",
    "prices",
    'ctx.hangar.set("prices", { parts: { tank: 0.5 } })',
  ),
  line(
    "hangar",
    "hear",
    "saved",
    'ctx.hangar.on("saved", (e) => log(e.name, e.replaced))',
  ),
  line("screen", "hear", "said", 'ctx.screen.on("said", (e) => log(e.text))'),
  line(
    "ship",
    "hold",
    "crew_actions",
    'ctx.ship.set("crewActions", { actions }) (isru)',
  ),
  line(
    "ship",
    "hold",
    "part_menu",
    'ctx.ship.set("partMenu", { rows: { [index]: [{ kind: "button", id: "boost", label: "Boost" }] } })',
  ),
  line(
    "ship",
    "hold",
    "auto_steps",
    'ctx.ship.set("autoSteps", { steps: [{ id: "ping", label: "Ping" }] })',
  ),
  line(
    "ship",
    "hear",
    "autoStepRun",
    'ctx.ship.on("autoStepRun", (e) => e.id === "ping" && ctx.screen.message({ text: "Ping" }))',
  ),

  // ---- world: what is out there
  line(
    "world",
    "ask",
    "read",
    'await ctx.world.read({ what: "ships" }) (reach)',
  ),
  line("world", "read", "ships", "ctx.world.ships.length (reach)"),
  line(
    "world",
    "read",
    "bodies",
    'ctx.world.bodies.find((b) => b.name === "Home") (reach)',
  ),
  line("world", "read", "sites", "ctx.world.sites (reach)"),
  line("world", "read", "season", "ctx.world.season?.name (holidays)"),
  line(
    "world",
    "read",
    "crew",
    'ctx.world.crew.filter((c) => c.state === "free").length',
  ),
  line(
    "world",
    "before",
    "before_hire_crew",
    'ctx.world.before("hireCrew", (a) => a.crew >= 8 ? { refuse: "The bunks are full" } : undefined)',
    "hireCrew",
  ),
  line(
    "world",
    "before",
    "before_build",
    'ctx.world.before("build", (a) => a.kinds.includes("tower") ? { refuse: "No towers" } : undefined)',
    "build",
  ),
  line(
    "world",
    "ask",
    "read_ground",
    "await ctx.world.ground({ latitude: 10, longitude: 20 }) (isru)",
    "ground",
  ),
  line(
    "world",
    "ask",
    "read_season",
    "await ctx.world.seasonAt({ latitude: 40 }) (holidays)",
    "seasonAt",
  ),
  line("world", "ask", "solar_system", "await ctx.world.solarSystem() (reach)"),
  line("world", "ask", "read_map", "await ctx.world.readMap() (agent)"),
  line("world", "ask", "list_sites", "await ctx.world.listSites() (agent)"),
  line(
    "world",
    "ask",
    "create_site",
    'await ctx.world.createSite({ name: "Camp", latitude: 10, longitude: 20 }) (agent)',
  ),
  line(
    "world",
    "ask",
    "rename_site",
    'await ctx.world.renameSite({ site: "Camp", name: "Base" })',
  ),
  line(
    "world",
    "ask",
    "remove_site",
    'await ctx.world.removeSite({ site: "Camp" })',
  ),
  line("world", "ask", "list_buildings", "await ctx.world.listBuildings()"),
  line(
    "world",
    "ask",
    "read_base",
    'await ctx.world.readBase({ site: "Camp" })',
  ),
  line("world", "ask", "save_base", "await ctx.world.saveBase({ base })"),
  line("world", "ask", "list_crew", "await ctx.world.listCrew() (agent)"),
  line("world", "ask", "hire_crew", "await ctx.world.hireCrew() (agent)"),
  line(
    "world",
    "ask",
    "mission_record",
    "await ctx.world.missionRecord() (agent)",
  ),
  line("world", "hold", "weather", 'ctx.world.set("weather", { rain: 0.6 })'),
  line(
    "world",
    "hold",
    "snow_lights",
    'ctx.world.set("snowLights", { colors: [0xff2a2a, 0x22dd55], much: 0.3 }) (holidays)',
  ),
  line(
    "world",
    "hold",
    "ground_sparkle",
    'ctx.world.set("groundSparkle", { on: true })',
  ),
  line("world", "hold", "soil", 'ctx.world.set("soil", { by_body }) (isru)'),
  line(
    "world",
    "hear",
    "soilFor",
    'ctx.world.on("soilFor", (e) => ctx.world.set("soil", find(e))) (isru)',
  ),

  // ---- clock: time
  line("clock", "read", "now", "ctx.clock.time (reminders)", "time"),
  line("clock", "read", "now", "ctx.clock.warp > 1", "warp"),
  line(
    "clock",
    "hear",
    "alarm",
    'ctx.clock.on("alarm", (a) => ding(a.text)) (reminders)',
  ),
  line(
    "clock",
    "ask",
    "add_alarm",
    'await ctx.clock.addAlarm({ text: "Burn", in_seconds: 600 }) (reminders)',
  ),
  line(
    "clock",
    "ask",
    "delete_alarm",
    "await ctx.clock.deleteAlarm({ id }) (reminders)",
  ),
  line(
    "clock",
    "ask",
    "list_alarms",
    'await ctx.clock.addAlarm({ text: "Burn", in_seconds: 60 }) (reminders)',
  ),
  line(
    "clock",
    "ask",
    "warp",
    "await ctx.clock.setWarp({ rate: 10 }) (autopilot)",
    "setWarp",
  ),
  line(
    "clock",
    "ask",
    "wait_until",
    'await ctx.clock.waitUntil({ until: ["burnout"], seconds: 15 }) (autopilot)',
  ),
  line(
    "clock",
    "ask",
    "warp_to",
    "await ctx.clock.warpTo({ what: 'morning' }) (autopilot)",
  ),
  line(
    "clock",
    "hold",
    "calendar",
    'ctx.clock.set("calendar", { through: 0.9 }) (holidays)',
  ),

  // ---- hangar: building
  line("hangar", "read", "design", "ctx.hangar.design?.problems (reach)"),
  line("hangar", "read", "earned", "ctx.hangar.earned?.credits (reach)"),
  line(
    "hangar",
    "hear",
    "hangar",
    'ctx.hangar.on("hangar", () => open()) (wardrobe)',
  ),
  line("hangar", "ask", "list_ships", "await ctx.hangar.listShips() (agent)"),
  line(
    "hangar",
    "ask",
    "read_ship",
    'await ctx.hangar.readShip({ name: "Lark" }) (agent)',
  ),
  line(
    "hangar",
    "ask",
    "save_ship",
    "await ctx.hangar.saveShip({ ship }) (agent)",
  ),
  line(
    "hangar",
    "ask",
    "change_ship",
    "await ctx.hangar.changeShip({ as: 'Lark 2', changes }) (agent)",
  ),
  line(
    "hangar",
    "ask",
    "delete_ship",
    'await ctx.hangar.deleteShip({ name: "Lark" })',
  ),

  line(
    "hangar",
    "ask",
    "read_buttons",
    'await ctx.hangar.readButtons({ ship: "Pathfinder I" }) (agent)',
  ),
  line(
    "hangar",
    "ask",
    "set_buttons",
    'await ctx.hangar.setButtons({ buttons: { 1: { name: "Lights", does: [{ part: 3, action: "lamp" }] } } }) (agent)',
  ),
  line("hangar", "ask", "read_program", "await ctx.hangar.readProgram()"),
  line(
    "hangar",
    "ask",
    "learn_step",
    'await ctx.hangar.learnStep({ step: "docking" })',
  ),
  line(
    "hangar",
    "ask",
    "upgrade_building",
    'await ctx.hangar.upgradeBuilding({ building: "assembly" })',
  ),
  line(
    "hangar",
    "ask",
    "turn_down_job",
    "await ctx.hangar.turnDownJob({ job })",
  ),

  // ---- physics: the values of the plan's 3.1
  line(
    "physics",
    "hold",
    "partRate",
    'ctx.physics.set("partRate", { factor: 0.5, what: "power" })',
  ),
  line(
    "physics",
    "hold",
    "faults",
    'ctx.physics.set("faults", { parts: { 3: "engine" }, why: "Gremlins" })',
  ),
  line(
    "physics",
    "hold",
    "air_density",
    'ctx.physics.set("airDensity", { body: 1, factor: 2 })',
  ),
  line(
    "physics",
    "hold",
    "air_sound",
    'ctx.physics.set("airSound", { body: 1, factor: 0.5 })',
  ),
  line(
    "physics",
    "hold",
    "air_turbulence",
    'ctx.physics.set("airTurbulence", { body: 1, factor: 0 })',
  ),
  line(
    "physics",
    "hold",
    "wind",
    'ctx.physics.set("wind", { body: 1, table }) (holidays)',
  ),
  line(
    "physics",
    "hold",
    "thrust",
    'ctx.physics.set("thrust", { factor: 1.2 })',
  ),
  line(
    "physics",
    "hold",
    "fuel_flow",
    'ctx.physics.set("fuelFlow", { factor: 0.8 })',
  ),
  line("physics", "hold", "drag", 'ctx.physics.set("drag", { factor: 0.5 })'),
  line(
    "physics",
    "hold",
    "heating",
    'ctx.physics.set("heating", { factor: 0 })',
  ),
  line(
    "physics",
    "hold",
    "wheel_torque",
    'ctx.physics.set("wheelTorque", { factor: 2 })',
  ),
  line(
    "physics",
    "hold",
    "rcs_thrust",
    'ctx.physics.set("rcsThrust", { factor: 2 })',
  ),
  line(
    "physics",
    "hold",
    "turn_rate",
    'ctx.physics.set("turnRate", { factor: 2 })',
  ),
  line(
    "physics",
    "hold",
    "heat_limit",
    'ctx.physics.set("heatLimit", { number: 2e6 })',
  ),
  line(
    "physics",
    "hold",
    "stress_limit",
    'ctx.physics.set("stressLimit", { number: 2e6 })',
  ),
  line(
    "physics",
    "hold",
    "chute_limit",
    'ctx.physics.set("chuteLimit", { number: 2e4 })',
  ),
  line(
    "physics",
    "hold",
    "landing_speed",
    'ctx.physics.set("landingSpeed", { number: 12, on: "rock" })',
  ),
  line(
    "physics",
    "hold",
    "landing_tilt",
    'ctx.physics.set("landingTilt", { number: 20, on: "rock" })',
  ),

  // ---- kept: the mod's own data
  line(
    "kept",
    "read",
    "kept_world",
    "ctx.kept.world.launches = (ctx.kept.world.launches ?? 0) + 1; ctx.kept.save() (stuck)",
    "world",
  ),
  line(
    "kept",
    "read",
    "kept_settings",
    "ctx.kept.settings.volume ?? 1 (recorder)",
    "settings",
  ),
  line("kept", "ask", "kept", "await ctx.kept.load()", "load"),
  line(
    "kept",
    "ask",
    "kept_on",
    'const mine = await ctx.kept.on({ ship: "Lark" })',
    "on",
  ),
  line(
    "kept",
    "ask",
    "keep_on",
    'await ctx.kept.keepOn({ base: "Home island" }, { visits: 3 })',
  ),
  line(
    "kept",
    "ask",
    "download",
    'await ctx.kept.download({ name: "flight.csv", text }) (recorder)',
  ),

  // ---- sound: sound and music
  line("sound", "read", "now", "if (ctx.sound.singing) return", "singing"),
  line(
    "sound",
    "ask",
    "play_sound",
    'await ctx.sound.play({ id: "chime" }) (reminders)',
    "play",
  ),
  line(
    "sound",
    "ask",
    "play_song",
    'await ctx.sound.song({ file: "tune.mp3" }) (holidays)',
    "song",
  ),
  line(
    "sound",
    "hold",
    "sounds",
    'ctx.sound.set("swap", { swap: { thud: "soft" } })',
    "swap",
  ),
  line(
    "sound",
    "hold",
    "music",
    'ctx.sound.set("mood", { songs }) (holidays)',
    "mood",
  ),
  line(
    "sound",
    "hear",
    "mood",
    'ctx.sound.on("mood", (e) => pick(e.state)) (holidays)',
  ),

  // ---- screen: what the player sees
  line("screen", "read", "now", "if (ctx.screen.shown) tick()", "shown"),
  line(
    "screen",
    "read",
    "now",
    "ctx.screen.closed (why commands are closed)",
    "closed",
  ),
  line(
    "screen",
    "hear",
    "press",
    'ctx.screen.on("press", (e) => pressed(e.id)) (autopilot)',
  ),
  line(
    "screen",
    "hear",
    "title",
    'ctx.screen.on("title", () => dress()) (holidays)',
  ),
  line(
    "screen",
    "hear",
    "key",
    'ctx.screen.on("key", (e) => press(e.code)) (autopilot)',
  ),
  line(
    "screen",
    "hear",
    "mapOverlayFor",
    'ctx.screen.on("mapOverlayFor", (e) => paint(e.body))',
  ),
  line(
    "screen",
    "ask",
    "message",
    'await ctx.screen.message({ text: "Done" }) (reminders)',
  ),
  line(
    "screen",
    "ask",
    "narrate",
    'await ctx.screen.narrate({ id: "stuck", first: { say: "Stuck?", file: "stuck" }, back, over }) (stuck)',
  ),
  line(
    "screen",
    "ask",
    "narrate_end",
    'await ctx.screen.narrateEnd({ id: "stuck" }) (stuck)',
  ),
  line(
    "screen",
    "ask",
    "blast",
    'await ctx.screen.blast({ latitude: 10, longitude: 20, up: 800, kg: 5000, why: "meteor" })',
  ),
  line(
    "screen",
    "ask",
    "show_map",
    "await ctx.screen.showMap({ open: true }) (agent)",
  ),
  line(
    "screen",
    "ask",
    "set_camera",
    'await ctx.screen.setCamera({ view: "orbit" }) (agent)',
  ),
  line("screen", "ask", "lights", "await ctx.screen.lights() (agent)"),
  line("screen", "ask", "screenshot", "await ctx.screen.screenshot() (agent)"),
  line(
    "screen",
    "ask",
    "shot",
    'await ctx.screen.shot({ name: "flyby", seconds: 5, eye: [[-20, 6, 12], [30, 4, 12]] })',
  ),
  line(
    "screen",
    "hold",
    "camera",
    'ctx.screen.set("camera", { position, rotation, fov: 60 }) (recorder)',
  ),
  line("screen", "hold", "map_lines", 'ctx.screen.set("mapLines", { lines })'),
  line(
    "screen",
    "hold",
    "map_tabs",
    'ctx.screen.set("mapTabs", { tabs }) (autopilot)',
  ),
  line(
    "screen",
    "hold",
    "map_overlay",
    'ctx.screen.set("mapOverlay", { by_body })',
  ),
  line(
    "screen",
    "hold",
    "readouts",
    'ctx.screen.set("readings", { rows })',
    "readings",
  ),
  line(
    "screen",
    "hold",
    "panels",
    'ctx.screen.set("panel", { panels })',
    "panel",
  ),
  line(
    "screen",
    "hold",
    "scene",
    'ctx.screen.set("scene", { things: [{ id: "fan", model: "fan.glb", on: { part: 0 }, plays: { clip: "spin" } }] })',
  ),
  line(
    "screen",
    "hold",
    "pictures",
    'ctx.screen.set("pictures", { images }) (comms)',
  ),
  line(
    "screen",
    "hold",
    "map_orbits",
    'ctx.screen.set("mapOrbits", { orbits })',
  ),
  line(
    "screen",
    "hold",
    "cockpit_pages",
    'ctx.screen.set("cockpitPage", { pages }) (comms)',
    "cockpitPage",
  ),
  line(
    "screen",
    "hold",
    "sign",
    'ctx.screen.set("sign", { text: "Autopilot: climbing · Take the controls", id: "take" }) (autopilot)',
  ),
  line("screen", "hold", "keys", 'ctx.screen.set("keys", { codes: ["KeyX"] })'),
  line(
    "screen",
    "hold",
    "hide_messages",
    'ctx.screen.set("hideMessages", { containing: ["Welcome"] })',
  ),
  line(
    "screen",
    "hold",
    "navball_face",
    'ctx.screen.set("navballFace", { picture: "ball" })',
  ),
  line(
    "screen",
    "hold",
    "part_models",
    'ctx.screen.set("partModels", { models })',
  ),

  // ---- mod: itself. (`id`, `can` and `command` are in the worker and on the page; `begin` is the game's word.)
  line("mod", "hear", "begin", 'ctx.mod.on("begin", () => start()) (stuck)'),
  line(
    "mod",
    "ask",
    "options",
    "JSON.parse(await ctx.mod.options()).stations (comms)",
  ),
  line(
    "mod",
    "hold",
    "numbers",
    'ctx.mod.set("numbers", { values: { on: flying ? 1 : 0 } })',
  ),
  line(
    "mod",
    "hear",
    "end",
    'ctx.mod.on("end", () => ctx.kept.save()) (comms)',
  ),
] as const;
export type Lines = typeof surface;
const plain: readonly Line[] = surface;

// ---- the types, from the lines --------------------------------------------------------------------------------
type L = Lines[number];
type Of<P extends Part, A extends Spelling> = Extract<L, { part: P; as: A }>;
/** What a read has that is no news: the figures are the sim's own, and what a mod keeps is its own. */
interface Apart {
  figures: FlightState | null;
  kept_world: Record<string, any>;
  kept_settings: Record<string, any>;
}
/** What a hear carries, by gate name: the sim's own event, or what the news entry's shape says (`News`). */
type Info<G> = G extends keyof SimEvents
  ? SimEvents[G]
  : G extends keyof News
    ? News[G]
    : unknown;
/**
 * What the page tells its mods besides the sim's own events (the plugins' `p.on`, UiEventMap): the news of each `hear` line, by
 * gate name, as its entry's shape says. (`ship_stage` is told as `stage`, which the sim's is.)
 */
export type PageNews = {
  [
    L in Of<Part, "hear"> as Exclude<L["gate"], keyof SimEvents | "ship_stage">
  ]: Info<L["gate"]>;
};
/** What a read is: the field of its news that it is named for, else all of it (`stores`, `season`). */
type Read<G, N> = G extends keyof News
  ? N extends keyof News[G]
    ? News[G][N]
    : News[G]
  : G extends keyof Apart
    ? Apart[G]
    : unknown;
type HearName<P extends Part> = Of<P, "hear" | "read">["name"];
type HoldName<P extends Part> = Of<P, "hold">["name"];
type BeforeName<P extends Part> = Of<P, "before">["name"];
type GateOf<P extends Part, A extends Spelling, N> = Extract<
  L,
  { part: P; as: A; name: N }
>["gate"];
type Held<G> = G extends keyof Values ? Values[G] : unknown;

type Reads<P extends Part> = {
  readonly [X in Of<P, "read"> as X["name"]]: Read<X["gate"], X["name"]>;
};
type Hears<P extends Part> = [HearName<P>] extends [never]
  ? unknown
  : {
      /** Hear news. Gives back the function that stops it. */
      on<N extends HearName<P>>(
        name: N,
        fn: (info: Info<GateOf<P, "hear" | "read", N>>) => void,
      ): () => void;
    };
type Asks<P extends Part> = {
  readonly [X in Of<P, "ask"> as X["name"]]: (
    args?: Record<string, unknown>,
  ) => Promise<any>;
};
type Holds<P extends Part> = [HoldName<P>] extends [never]
  ? unknown
  : {
      /** Hold a value from now on; `null` takes it back. */
      set<N extends HoldName<P>>(
        name: N,
        is: Held<GateOf<P, "hold", N>> | null,
      ): void;
    };
type Befores<P extends Part> = [BeforeName<P>] extends [never]
  ? unknown
  : {
      /**
       * Be asked before an action the player or an agent starts. Give back nothing (go), `{ refuse: "why" }` (the player is
       * told "<mod>: why") or `{ change: { … } }` where the action allows; the game waits for your answer, and the player sees that it does.
       * Gives back the function that stops it.
       */
      before<N extends BeforeName<P>>(
        name: N,
        fn: (args: any) => unknown,
      ): () => void;
    };
type Mine<P extends Part> = P extends "world"
  ? {
      /** Where a ship, site or body is at a time, m, root frame: worked out here from the last `ships`, `sites` and `bodies` (read them first), with no message. */
      positionAt(
        thing: { position?: Vec3; orbit?: unknown } | { radius: number },
        time: number,
      ): Vec3;
    }
  : P extends "kept"
    ? {
        /** Send `world` and `settings` to be kept: once a second at most. */
        save(): void;
      }
    : P extends "mod"
      ? {
          readonly id: string;
          readonly can: readonly string[];
          /** A command of the mod's own, as "<id>.<name>": for an AI agent, which sees it in its tool list. fn gives words or data. */
          command(
            name: string,
            fn: (args: Record<string, unknown>) => unknown,
            opts?: {
              description?: string;
              input?: Record<
                string,
                {
                  type: "number" | "string" | "boolean" | "array" | "object";
                  description?: string;
                  optional?: boolean;
                  enum?: string[];
                  min?: number;
                  max?: number;
                }
              >;
              readOnly?: boolean;
            },
          ): () => void;
        }
      : unknown;
/** One part of `ctx`. */
export type PartOf<P extends Part> = Reads<P> &
  Hears<P> &
  Asks<P> &
  Holds<P> &
  Befores<P> &
  Mine<P>;
/** The nine parts. */
export type Parts = { readonly [P in Part]: PartOf<P> };

// ---- the check -----------------------------------------------------------------------------------------------
/**
 * In dev: what is wrong between the table and the lines, as text for the console, or "". Every entry open to mods
 * needs a line, and every line an entry of its kind (a read may be news or a value kept). `take_turns` is the agent's alone: it
 * stops the game between two calls of whoever plays, and a mod isn't who plays.
 */
export function unlisted(entries: Entry[], all: readonly Line[] = plain) {
  const by = new Map(entries.map((e) => [e.name, e]));
  const none = entries
    .filter(
      (e) =>
        e.group !== "account" &&
        !e.name.includes(".") &&
        e.name !== "take_turns",
    )
    .filter((e) => !all.some((l) => l.gate === e.name))
    .map((e) => e.name);
  const kinds = {
    hear: "news",
    ask: "command",
    hold: "value",
    before: "question",
  } as const;
  const bad = all
    .filter((l) => {
      const e = by.get(l.gate);
      return l.as === "read"
        ? l.gate !== "figures" && !e && l.part !== "kept"
        : e?.kind !== kinds[l.as];
    })
    .map((l) => `${l.part}.${l.name} (${l.as} of "${l.gate}")`);
  return [
    none.length &&
      `Open to mods, with no line in surface.ts: ${none.join(", ")}`,
    bad.length &&
      `Lines in surface.ts with no such entry of their kind: ${bad.join(", ")}`,
  ]
    .filter(Boolean)
    .join("\n");
}

// ---- mod.d.ts ----------------------------------------------------------------------------------------------
const tsType = (f: Field): string =>
  f.or
    ? "string | number"
    : f.enum
      ? f.enum.map((e) => JSON.stringify(e)).join(" | ")
      : f.type === "array"
        ? f.items?.type === "array"
          ? "number[][]"
          : f.items?.type === "number"
            ? "number[]"
            : f.items?.shape
              ? `${tsShape(f.items.shape)}[]`
              : f.items?.type === "object"
                ? "unknown[]"
                : "string[]"
        : f.type === "object"
          ? f.shape
            ? tsShape(f.shape)
            : "unknown"
          : f.type;
const tsShape = (s: Entry["in"]): string =>
  s
    ? `{ ${Object.entries(s)
        .map(([k, f]) => `${k}${f.optional ? "?" : ""}: ${tsType(f)}`)
        .join("; ")} }`
    : "Record<string, never>";
const doc = (e: Entry | undefined, l: Line, api: number) =>
  `  /** ${(e?.about ?? "").replace(/\*\//g, "")}\n   * Example: ${l.example.replace(/\*\//g, "")}\n   * (api ${api}; gate: ${l.gate}) */\n`;

/**
 * @public scripts/modDocs.mjs makes it (/modding/mod.d.ts), as the game is built or served.
 * The text of `mod.d.ts`: the types a mod maker's editor uses, made from the lines and the table's entries (their
 * shapes and `about`). Plain text; `apiOf` says which `api` number a line came with.
 */
export function modTypes(
  entries: Entry[],
  all: readonly Line[],
  apiOf: (l: Line) => number,
) {
  const by = new Map(entries.map((e) => [e.name, e]));
  const parts = [...new Set(all.map((l) => l.part))];
  const out = [
    "// The types of a mod's `ctx`. Made from src/gate/surface.ts and the gate's table: don't edit.",
    "",
  ];
  for (const part of parts) {
    const mine = all.filter((l) => l.part === part);
    const of = (as: Spelling) => mine.filter((l) => l.as === as);
    const body: string[] = [];
    for (const l of of("read"))
      body.push(
        `${doc(by.get(l.gate), l, apiOf(l))}  readonly ${l.name}: ${
          l.part === "kept" ? "Record<string, any>" : "any"
        };`,
      );
    const hears = [...of("hear"), ...of("read")];
    if (hears.length)
      body.push(
        "  /** Hear news. Gives back the function that stops it. */",
        ...hears.map(
          (l) =>
            `  on(name: ${JSON.stringify(l.name)}, fn: (info: ${
              by.get(l.gate)?.kind === "news"
                ? tsShape(by.get(l.gate)?.in)
                : "any"
            }) => void): () => void;`,
        ),
      );
    for (const l of of("ask")) {
      const e = by.get(l.gate);
      const optional = !e?.in || Object.values(e.in).every((f) => f.optional);
      body.push(
        l.gate === "keep_on"
          ? `${doc(e, l, apiOf(l))}  ${l.name}(on: { ship?: string; base?: string }, data: Record<string, any>): Promise<any>;`
          : `${doc(e, l, apiOf(l))}  ${l.name}(args${optional ? "?" : ""}: ${tsShape(e?.in)}): Promise<${e?.out ? tsShape(e.out) : "any"}>;`,
      );
    }
    if (of("before").length)
      body.push(
        '  /** Be asked before an action: give back nothing (go), { refuse: "why" } or { change: { ... } }; the game waits for your answer, and the player sees that it does. Gives back how to stop. */',
        ...of("before").map(
          (l) =>
            `  before(name: ${JSON.stringify(l.name)}, fn: (args: ${tsShape(by.get(l.gate)?.in)}) => unknown): () => void;`,
        ),
      );
    if (of("hold").length)
      body.push(
        "  /** Hold a value from now on; `null` takes it back. */",
        ...of("hold").map(
          (l) =>
            `${doc(by.get(l.gate), l, apiOf(l))}  set(name: ${JSON.stringify(l.name)}, is: ${tsShape(by.get(l.gate)?.in)} | null): void;`,
        ),
      );
    if (part === "world")
      body.push(
        "  /** Where a ship, site or body is at a time, m, root frame: worked out here from the last ships, sites and bodies (read them first), with no message. */",
        "  positionAt(thing: any, time: number): [number, number, number];",
      );
    if (part === "kept")
      body.push(
        "  /** Send `world` and `settings` to be kept: once a second at most. */",
        "  save(): void;",
      );
    if (part === "mod")
      body.push(
        "  readonly id: string;",
        "  readonly can: readonly string[];",
        '  /** A command of the mod\'s own, as "<id>.<name>": other mods and the agent can call it. fn gives words or data. */',
        "  command(name: string, fn: (args: Record<string, unknown>) => unknown, opts?: { description?: string; input?: Record<string, { type: string; description?: string; optional?: boolean; enum?: string[]; min?: number; max?: number }>; readOnly?: boolean }): () => void;",
      );
    out.push(
      `interface ${part[0].toUpperCase()}${part.slice(1)}Part {`,
      ...body,
      "}",
      "",
    );
  }
  out.push(
    "interface Ctx {",
    ...parts.map(
      (p) => `  readonly ${p}: ${p[0].toUpperCase()}${p.slice(1)}Part;`,
    ),
    "}",
    "declare const ctx: Ctx;",
    "",
  );
  return out.join("\n");
}
