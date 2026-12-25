---
name: fly-%SLUG%
description: Play %NAME%, the rocket game at https://%HOST%, for someone or with them - design ships, pick a crew, launch, reach orbit, fly to moons and planets, build bases, and take pictures. Use when asked to fly, launch, build or explore in %NAME%.
---

# Flying in %NAME%

%NAME% is a game about building rockets and flying them, at https://%HOST%. The game runs in a browser tab and gives that tab tools of its own, by WebMCP (`document.modelContext`). There is no server to connect to, no key and no login: open the page and the tools are there.

They work in a world of the player's own, never in the shared online world.

To make an add-on for the game rather than fly it, read /agents/MODDING.md. Its end lists every command, value and news the game has, and the format of every file.

## Getting the tools

Use whichever of these you have.

**agent-browser, from a command line.** It switches WebMCP on by itself.

```
npm install -g agent-browser && agent-browser install
agent-browser --headed open "https://%SANDBOX%/?start=pad"
agent-browser webmcp list
agent-browser webmcp list go_to_pad --json
agent-browser webmcp invoke flight_state '{}'
```

Keep `--headed`: the player wants to watch.

**agent-browser, as an MCP server.** Start it as `npx -y agent-browser mcp --tools core,webmcp`, with `AGENT_BROWSER_HEADED=true` so that the player can watch. The player's guide to setting it up is at https://%HOST%/agents#connect.

**A browser of your own that knows WebMCP**, such as the one in the ChatGPT desktop app. Open the game there; there is nothing to switch on.

**An agent inside the player's own Chrome or Edge.** The agent has to support WebMCP. In Chrome 149 or newer there is nothing to switch on. In Edge, or if Chrome has no tools, the player switches on `edge://flags/#enable-webmcp-testing` (`chrome://flags/#enable-webmcp-testing` in Chrome), restarts the browser and opens the game.

If there are no tools, give the game ten seconds to load and look again. If there are still none, WebMCP is off, or the player has switched the mod **AI pilot (MCP)** off in the menu, under **Mods**.

## Which world

- `https://%SANDBOX%/?start=pad`: a ship on the pad, in a world that is never saved. Best for trying things.
- `https://%SANDBOX%/?start=orbit`: the same, already in orbit.
- `https://%SANDBOX%/`: the player's own worlds, which are kept in their browser. A new browser has none of them. Ask before you change or delete anything there.

## How it goes

- Every answer ends with the ship as it is now, so you rarely need `flight_state`. Read it each time.
- `NOT DONE:` means nothing happened, and says why.
- `since last:` is what happened since your last call.
- `THE GAME ASKS:` wants `answer_question`. If it is the player's to decide, ask them.
- The game does not wait while you think, unless you say `take_turns {"on": true}` first: then time passes only while an order is carried out, so nothing goes wrong between two calls. Do it before every flight you steer yourself.
- Use `wait_until` to let time pass: it watches for you, and with `then` it acts at that very moment. It gives up after 15 seconds at most; call it again to go on.
- In long coasts, use `warp_to`, then wait for `warp <= 1`.
- `point_nose` turns the nose once and holds it there. To follow the path, use `sas` with `prograde`.
- The player can take the ship back with any flight key. Then only commands that change nothing work, until they give it back.

## Letting the autopilot do it

`autopilot_to_orbit {"on": true, "altitude_km": 85, "inclination": 0}` on the pad, then `throttle {"percent": 100}` and `stage`. It takes the ship at liftoff, steers, stages, and makes the orbit round. `wait_until {"until": ["autopilot.on < 1"]}`, again and again; then look whether it is in orbit. Give no other orders meanwhile. To fly by hand:

## From the pad to orbit

Home is Tellus. Its air ends at 70 km. This gets the ship Pathfinder I to orbit:

1. `go_to_pad {"name": "Pathfinder I"}`, if no ship is on the pad.
2. `throttle {"percent": 100}`, then `stage`. The engines light after a countdown.
3. Lean over bit by bit, always with heading 90 (east). `point_nose` at pitch 75 from 1 km up, 60 from 5 km, 45 from 12 km, 25 from 25 km, 10 from 40 km. Between them: `wait_until {"until": ["altitude > 5000", "burnout", "apoapsis > 85000"]}`.
4. On `burnout`, `stage` at once. The sign of an empty stage is `thrust_to_weight 0.00` with the throttle open: `fuel` is already the next stage's.
5. At `apoapsis > 85000`, `throttle {"percent": 0}`.
6. `plan_circularize {"at": "apoapsis"}`, `auto_burn {"on": true}`, `warp_to {"what": "burn"}`, then wait for `burnDone`. If `periapsis` is still under 70 km, do this step again.

With `auto_burn` on, the ship stages by itself when a stage runs dry during a burn: don't `stage` then, or you drop the next engine too.

Before you `stage`, read `next stage:`. Staging too early drops an engine that still has fuel.

## To a moon and back

From a low orbit, Selene takes about 1,300 m/s to reach, 380 to stay in orbit there and 380 to come home; landing and going back up takes about 1,700 more. Wait for a cheap time to leave: some cost far more than 1,300. Look at `delta_v` first. For the whole trip from the pad, choose or design a big ship: reaching orbit alone takes about 4,400 m/s. Pathfinder L lands there and comes home, Mule and Magpie go one way, Pathfinder II and H go into orbit there and back.

1. From a low orbit: `set_target {"name": "Selene"}`, then `plan_to_target {"what": "intercept"}`. Try `planes` first if it asks for that.
2. `auto_burn`, `warp_to {"what": "burn"}`, and wait for `burnDone`.
3. `warp_to {"what": "next_body"}`, then `plan_circularize {"at": "periapsis"}`, and burn as before.
4. `plan_return` plans the way home, down into the air of Tellus.

For another planet: `set_target`, then `transfer_windows`, then `plan_transfer`.

## Meeting another ship

1. In orbit round the same body: `set_target {"name": "Station"}`. Every answer then has the target's orbit, how far off it is and how fast it closes.
2. If `target orbit` leans by more than a degree, `autopilot_fly {"mode": "planes"}` first.
3. `autopilot_fly {"mode": "intercept"}` is fast, `"phasing"` slow and cheap. Both come beside it. Wait for `autopilot.on < 1` after each mode.
4. Within 10 km, `autopilot_fly {"mode": "rendezvous"}` closes in and holds 30 m off.
5. `dock_with_target` flies the last stretch to its port, on the RCS thrusters; `{"on": false}` stops it. It takes a minute or two. `wait_until {"until": ["dock"]}` ends when the ships are joined, `undock` when they part.

`autopilot_fly` also changes a round orbit: `{"mode": "best", "altitude_km": 200}`.

## Landing on a moon

There is no air to slow you, and no autopilot for it. Every answer has your `latitude` and `longitude`: `read_ground` tells how high and steep the ground ahead is.

1. From a low orbit, burn retrograde (`plan_burn` with a negative `prograde`) until `periapsis` is about 5 km over the ground, half an orbit before the place.
2. Near that low point, `sas {"mode": "retrograde"}` and full throttle until `speed` is nearly gone. Braking takes about `speed` divided by (`thrust_to_weight` times the gravity there, which `solar_system` tells) seconds: begin half of that before the place.
3. Put the legs out: `read_parts` names them, `use_part` with `Landing legs` `on` does it.
4. Then come down on the throttle, still on `retrograde`: about 50 m/s at 1 km, 10 at 100 m, under 3 at the ground. `wait_until {"until": ["touchdown"], "then": "throttle", "then_args": {"percent": 0}}`.
5. `go_outside` and `climb_in` take somebody out and in. If they aren't near enough to the hatch, a short push of the jetpack brings them there.

## Landing at home

1. From a low orbit, `plan_burn {"in_seconds": 60, "prograde": -55}` brings the path down into the air. After `plan_return` it already goes there.
2. When the burn is done, `stage` drops the engine, and `sas {"mode": "retrograde"}` turns the heat shield forward. Do both before the air, at 70 km.
3. `wait_until {"until": ["ground < 3000", "overheat"]}`, again and again, then `stage` for the parachute. It comes down slowly: `warp {"rate": 5}` helps. Wait for `touchdown`.

## Planes and rovers

A plane starts on the runway in plane mode, which keeps its wings level. `throttle {"percent": 100}` and `stage` start it. At the speed its description gives, `hold_stick {"seconds": 2, "pitch": 50}` lifts the nose; `turn` banks it, `brake` stops it on the ground. In the air, `point_nose` sets a small pitch or a heading near the present one; to turn further, bank with `turn` for a few seconds at a time. Land on the ground, not on the sea (`read_ground` tells which it is): come in slowly, 2 m/s down at the most, and lift the nose just before the wheels touch.

A rover's gas is `throttle`; `hold_stick {"seconds": 1, "turn": 40}` steers it and `{"seconds": 3, "brake": true}` stops it. Slow down before a turn.

## The map

`read_map {"around": "Selene"}` gives one body as JSON: its moons or planets, your ships, the launch sites, and what it goes round itself. Ask again with any name in the answer to look there. `in_seconds` shows where everything will be later.

## Alarms, ground and seasons

`add_alarm {"text": "Burn for Selene", "in_seconds": 3600, "warn_seconds": 60}` puts an alarm in the player's Reminders list: time warp stops at it, and `wait_until {"until": ["alarm"]}` ends there. `list_alarms` and `delete_alarm` look after them. `read_ground {"body": "Selene", "latitude": 10, "longitude": -30}` gives the height, whether sea covers it, and the slope, to choose where to land or build. `read_season` gives the season at a latitude.

## Parts and mining

`read_parts` lists what the parts of the ship can do, by number: drills, antennas, solar panels, engines, seats. `use_part {"part": 3, "control": "Drill", "value": "on"}` does it.

A ship has ten action buttons, each working several parts at once. `read_buttons` shows a design's, `set_buttons` replaces them all, and `press_button {"button": 1}` presses one in flight.

Mods add numbers of their own to the answers, and `wait_until` takes them too: `isru.ore` (kg aboard), `isru.ore_full` (%). `isru_find_ore` tells where the best ground is, of what has been scanned: a ship with an open ore scanner in an orbit over the poles does that. `comms_signal` tells how strong the signal to the ground is, and `comms_forecast` tells when the signal goes and comes back, which matters for a ship without a crew. To fill up on the ground: switch on `Drill` and `Make propellant` once it has landed, `warp`, and `wait_until {"until": ["isru.ore_full > 95", "fuel > 95"]}`. `read_parts` with the drill's number says how good the ground is.

## Building

- Ships are documents: `list_parts` and `read_ship` show the form, `save_ship` makes one, `change_ship` changes one. The answer says how far it can go and what is wrong with it.
- Crew and launch: `list_crew`, `hire_crew`, `list_sites`, and `go_to_pad` with a crew, a site and a time of day.
- Bases: `list_buildings`, `read_base`, `save_base`, `create_site`.

## Pictures

With agent-browser, use its own command, which saves a file: `agent-browser screenshot mission.png`. It shows the panels too.

The game's `screenshot` gives the view without panels, as an MCP image. agent-browser hands that on as a long line of text, so there write it to a file, and never read it:

```
agent-browser webmcp invoke screenshot '{}' > shot.txt
```

The picture is the base64 in `"data"`, a JPEG.

## Good manners

Say what you are about to do before a launch or a big burn, and tell the story as you go: it is a game, and someone is watching. Don't delete ships, sites or buildings unless you were asked to.
