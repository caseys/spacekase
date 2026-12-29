# Architecture

A map for someone who has not seen the code. It says what runs where, what the parts say to each other, and where the rules are. Every path is relative to the repository root.

The game as it is played at its own address has a part more, the shared online world, which is kept in a repository of its own. Here it is only a place to plug in (section 1, "The online part").

## 1. Processes, and who owns what

| Process                | Starts in                                                                                                                   | Owns                                                                                                                                                                                                            |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The page (main thread) | `src/boot.ts`, then `src/main.ts`                                                                                           | The renderer, scene and camera, all menus and input, sound, the world being played, and the store it is saved in.                                                                                               |
| Sim worker             | `src/sim/worker.ts`                                                                                                         | One `Flight` (`src/sim/flight.ts`): the ship being flown, its crew outside, and other ships it has pushed. Nothing else changes flight state. Its pieces (engines, wear, wheels and so on) are files beside it. |
| Predict worker         | `src/sim/predictWorker.ts`                                                                                                  | Nothing lasting. It works out paths ahead, closest approaches, transfer windows, landing verdicts, and the tracks of coasting ships.                                                                            |
| Idle worker            | `src/sim/idleWorker.ts`                                                                                                     | A second `Flight`, made when first needed: it flies a ship nobody is flying once that ship meets air or ground, until it rests, is gone, or coasts clear.                                                       |
| Picture workers        | `src/terrain/chunkWorker.ts`, `src/terrain/atlasWorker.ts`, `src/render/nearOceanWorker.ts`, `src/render/milkyWayWorker.ts` | Terrain tiles, each body's data map, the open sea, the star background.                                                                                                                                         |
| Pack worker            | `src/ksp/packWorker.ts`                                                                                                     | Opens and converts a KSP pack from the player's disk.                                                                                                                                                           |
| Service worker         | `src/offline/sw.js`                                                                                                         | The cache that lets the game run without a connection. `vite.config.ts` writes it to `/sw.js` in a build; `src/offline/keep.ts` registers it, in builds only. It leaves the addresses of the online part alone. |

Mods, and AI agents through the mod `plugins/agent/`, fly by named commands: `src/plugins/commands.ts` keeps the list, the log of what happened and the waits (looked at for every snapshot), `src/app/commands.ts`, `src/app/flightCommands.ts`, `src/app/spaceCommands.ts` (targets and transfers), `src/app/mapCommands.ts` (the map as JSON), `src/app/pictureCommands.ts`, `src/app/shipCommands.ts`, `src/app/crewCommands.ts` and `src/app/baseCommands.ts` have the game's own (ships are written down in the form of `src/vessel/shipPlan.ts`), and `src/app/flightState.ts` works out the numbers they answer with. The host refuses them all in the online world.

### The page: `src/main.ts`

`main.ts` is the composition root: it makes the scene, the workers and the world, and calls the pieces in `src/app/` in their order (its header lists them). The state they share is in `src/app/ctx.ts`; its frame loop is in named phases (`src/app/frame*.ts`). `src/app/screens.ts` gives each screen an address (`#build/crew`, `#fly/map`), so that Back, Forward and Reload go by screens.

- It builds the renderer and the scene, starts the sim and predict workers, and makes the long-lived objects: the builder (`src/editor/editor.ts`), the world in memory (`src/world/live.ts`), and other agencies' ships (`src/world/others.ts`).
- It opens a world. The game starts in the builder. With `?start=pad`, `?start=orbit` or `?start=moon` it starts in flight, in a world that is never saved.
- It reads the keyboard, touch and VR controllers into one `ControlInput`, and sends orders to the sim.
- It takes each snapshot from the sim and keeps the latest.
- It draws a frame from that snapshot.
- It notes the flight into the world every ten seconds, when the page is hidden, and at liftoff, staging, touchdown and checkpoints.

### The online part: `src/online/`

The game is whole without the shared online world, and that folder may be missing. `src/app/online.ts` is the one place where they meet:

- `online` is what the game may ask of the online part (the interface `Online`). Without the folder it is `undefined`, so the game writes `online?.…` and has to make sense without an answer.
- `Game` is what `main.ts` hands the online part, once, in `online.wire(…)`. Everything else it imports from the game itself.
- `src/app/findOnline.ts` looks whether the folder is there. `main.ts` imports it last, so the online part loads once the rest of the game has.
- What has to happen before the game loads is asked through `src/app/first.ts`, by `boot.ts`: whether the page stays at this address, which world opens, and whether mods with code (`src/plugins/code.ts`) may run here. Without the folder they may.
- Nothing in `src/` or `plugins/` outside that folder imports from it: lint refuses it.

A story plugs in the same way, through `src/app/story.ts` and `findStory.ts`: something to find, with steps and deeds of its own (`addRules` in `src/progress/steps.ts`).

`boot.ts` loads the mods a player added before it imports `main.ts`, because the set of parts is settled as the game's files load.

## 2. From a key press to a frame

1. A `keydown` listener adds the key to a set. Some keys act at once (stage, gear, map, warp); the rest are read each frame.
2. At the start of a frame, the controls are read into `ControlInput` (pitch, yaw, roll, throttle, SAS mode, RCS translation, brake, lights). It is posted to the sim as `{ type: 'input', ... }`, and only when it differs from the last one sent.
3. An order (stage, gear, an engine switch, a part's module) is posted as its own `ToSim` message. A plugin can cut orders off (no signal): then the player is told and the ship keeps what it was told before.
4. The sim worker runs a timer twice as often as its 60 Hz tick. Each time, it adds the real time that passed (at most 0.25 s) and calls `flight.tick(1/60)` once for each sixtieth of a second owed, up to 8 at a time within 12 ms (3 where the page doesn't look by itself); what doesn't fit is dropped. In a meeting with another player, a ship more than 0.02 s behind gets a tick more for each one owed, and one that far ahead has every other one left out at most, to keep both ships on one clock; the tick's length never changes. On rails or landed and over a second behind, it jumps there.
5. Inside a tick, `Flight.step` applies time warp and the limits on it, then advances the ship by its mode:
   - `landed`: it turns with the planet.
   - `rails`: it follows its Kepler orbit exactly. How fast time may go there, and at rest, follows from its period or the day (`src/sim/warp.ts`).
   - `flight`: forces are integrated with RK4 in fixed substeps. Warp is capped at `PHYSICS_WARP_MAX` (4).
   - `destroyed`.
6. After the ticks, the worker gives one `Snapshot` to the page, in memory that both see, for which every answer of the game's addresses carries two headers (`deploy/worker.js`: the page's, and the files its workers start from) (a page that is offered none, as in the Linux app, or that needs every step gets the same numbers by message), or as a whole by message when more than its numbers has changed (`src/sim/handoff.ts`) (where frames come slower than ticks, only those near the next frame: the page says when with `next`): where the ship is, its mode, and everything the page shows. It carries `events`, the things that happened since the last one (`SimEvent`), for sounds and effects.
7. The page drops a snapshot whose `gen` is not the current flight's. Otherwise it keeps it with the time it arrived, passes its events on, and tells peers.
8. Each animation frame, the page extrapolates the latest snapshot to now, on a smoothed clock that never runs backwards: along the orbit on rails, with the planet's turn when landed, by `v·dt` in flight.
9. It picks the focus point (the ship, someone outside, or a body in the map), places everything relative to it, and updates, in this order: orbit lines, the pad and site, other ships, effects, shadows, the camera, terrain and bodies, sky and light, markers, the navball and HUD. Then it renders. The plugin hook `frame` fires at the start of every frame.

A frame that throws is logged as "A frame failed". Sixty in a row stop the game with a message and a reload ("Stopped:" in the console).

## 3. How a world is saved

The page writes the flight into the world and calls `store.save(...)`. `store` is a `WorldStore` (`src/world/store.ts`): here a `BrowserStore`, which is IndexedDB. One call is one transaction, with only what changed.

## 4. The contracts

| File                  | Between                       | What it fixes                                                                                                                      |
| --------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `src/sim/protocol.ts` | Page and sim worker           | `ToSim` (every order), `Snapshot` (the state each tick), `SimEvent`, and `FlightSave` (a moment of a flight that can be restored). |
| `src/world/store.ts`  | The game and its saved worlds | `World`, `Vessel`, `Design`, the `WorldStore` interface, and the world file (`toFile`, `fromFile`, `format: 1`).                   |

Notes on each:

- **protocol.ts.** A `Vessel` in a world holds a `FlightSave`. So a field of `FlightSave` is in every save there is: add optional fields, and keep reading old ones.
- **store.ts.** `fromFile` refuses a file whose `format` is not 1, and rebuilds the crew from only what the game itself writes. `whole()` puts right a world saved by an older version. `ORBITS` is the version of the planets' distances; `src/world/moved.ts` brings older worlds along.

Another interface matters to people outside: `src/plugins/api.ts`, the plugin hooks. Adding to it is safe. Renaming or removing breaks mods.

## 5. Units and frames of reference

**Units.** SI throughout: metres, seconds, kilograms, newtons, kelvin, radians. Electricity is in Wh and W. All simulation maths is in 64-bit doubles (`src/sim/vec.ts`).

**Vectors and quaternions.** `Vec3` is `[x, y, z]`. `Quat` is `[x, y, z, w]`.

**Time.** `t` is simulation time in seconds. A world has one clock. Online, each agency has its own clock, and a `Stretch` begins at `t0` on its owner's clock. The server's own times (`now`, `sent`) are milliseconds since 1970.

**Stars.** A star from a mod that goes round nothing has no parent but a fixed `spot`. Helios is the origin, and its frame also carries what is between the stars. Never take the origin for the sun: ask `sunAt` or `starOf` (`src/sim/bodies.ts`), and `src/render/suns.ts` for the picture. The black hole (`HOLE`) counts as a star: `src/render/blackHole.ts` draws it.

**Worlds.** `BODIES[n]` looks a planet or moon up by its number; `WORLDS` is the list to go through. The number isn't a place in the list: the game's own have 0 to 21 for good, those from mods a large one made from `<mod>.<file>`. The files reach every thread before `src/sim/bodies.ts` loads (`src/sim/added.ts`) and are checked in `src/sim/worldFile.ts`. A saved number may have no world, when its mod is off: `src/world/aside.ts` puts what is there aside. Height pictures are too big to go that way: the page reads them before the game loads and sends them to each worker ahead of its first work (`src/terrain/pictures.ts`).

**The inertial frame.** Axes that do not turn. `bodyPos(body, t)` is a body's position in it, relative to the star at the root (`src/sim/bodies.ts`). Never write into the array it returns: callers share it.

**`r`, `v`: body-relative, inertial.** A ship's position and velocity are relative to the body whose sphere of influence it is in (`body`, an index into `BODIES`), in inertial axes. They do not turn with the planet. `r` is the bottom of the ship's stack. `reframe()` moves `r` and `v` from one body to another.

**Spin.** Every body turns about +Y. Its angle at time `t` is `spin(b, t) = spinPhase + 2π·t / rotationPeriod`, in the same sense as three.js `rotation.y`. `rotY(v, a)` turns a vector by `a` about +Y.

**`pf`, `qpf`: planet-fixed.** Place and attitude in the frame that turns with the body. They hold a landed ship still on the ground. With `a = spin(body, t)`:

- `r = rotY(pf, a)` and `pf = rotY(r, −a)`
- `q = qY(a) · qpf` and `qpf = qY(−a) · q`
- `v = surfaceVelocity(body, r)`

A launch site's `dir`, and a ground stretch's `pf`, are planet-fixed too.

**Attitude.** `q` turns the ship's own axes into inertial axes. The ship's +Y is its nose. In RCS translation, x is right, y is along the nose, z is toward the belly. Body rates are x pitch, y roll, z yaw, in rad/s.

**Heights.** A height (`gh`, a stretch's `h`, a site's `height`) is metres above the body's mean radius.

**The picture.** The GPU works in 32-bit floats, so nothing is drawn at its world position. Each frame has a focus point: the ship's centre in flight, a body's centre in the map. Every object is placed at world − focus, worked out in doubles first. This is the floating origin.

**Scale.** `SYSTEM_SCALE` in `src/config.ts` is 0.1: planets have a tenth of the real radius, with real surface gravity. A day on the home planet is 6 hours and a year is 120 days.

## 6. Invariants

Things the code relies on. A change that breaks one is a bug, even if nothing fails at once.

2. **A browser only ever moves its own ships.** Another player's ship has mass and stops yours, but only its owner's browser moves it (`src/sim/crowd.ts`).
3. **Old saves keep loading.** The world file is `format: 1`. New fields of `World`, `Vessel` and `FlightSave` are optional, and the reader says what an absent one means.
4. **A ship saved and restored carries on as if it had never left.** `npm test` flies both for 20 s and compares them (section 8).
5. **Ships nobody flies are not simulated.** One on the ground turns with its planet and one coasting follows its orbit; both are exact at any time (`src/sim/idle.ts`).
6. **Ships never pass through each other.** A step is never longer than the gap over the closing speed (`src/sim/crowd.ts`).
7. **Every thread has the same ground and the same planets.** Launch sites level the ground, so each worker that asks for heights is told the list (`setSites`). Each worker that works with orbits is told the world's level (`useLevel`).
8. **A snapshot belongs to one flight.** `gen` goes up with every reset; the page drops what is older.
9. **Storage names keep the old name `spacerace`.** IndexedDB databases, localStorage keys, buckets and Workers. Nobody sees them, and changing them would lose what is kept there (`game.json`).
10. **The plugin API only grows.**
11. **What a player sets on a ship as it flies has one owner, the sim** (`src/sim/switches.ts`): engines, their limits and modes, fuel routes, drain order, stages, lights. A control sends an order and shows `Snapshot.switches`; the page's `craft` and `flown` are brought up to that in one place (`follow` in `src/app/switched.ts`). Never write a copy beside the order.

## 7. Where the rules live

| Rule                                 | Written in                                                                                                       | Enforced in                                                                 |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| What an agency has earned and spent  | `src/progress/ledger.ts`: a list of entries, in order. Everything else (`standing`) is worked out from it.       | `wrong` in the ledger.                                                      |
| What a ship costs, and what it needs | `src/progress/bill.ts` (`billWith`), from a price table. `src/progress/parts.ts` makes the table from the parts. | `Earning.needs` in `src/world/earning.ts`.                                  |
| Prices and rewards themselves        | `src/progress/steps.ts`                                                                                          | The same checks.                                                            |
| Saved worlds                         | `src/world/store.ts`                                                                                             | `BrowserStore.save` is one IndexedDB transaction. `fromFile` checks a file. |
| Launch sites                         | `src/world/sites.ts`, `src/terrain/sites.ts`                                                                     | On ground, at the ground's height, not too close to another, never moved.   |

## 8. How the checks prove things

| Check                          | What runs                                                                                                                                        | What it proves                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `npm run build`                | `tsc --noEmit`, then `vite build`                                                                                                                | `src/` and `plugins/` type-check, and the game bundles.                                          |
| `npm test`                     | `test/*.test.ts`, bundled by Vite, run in node.                                                                                                  | See below.                                                                                       |
| `npm run lint`                 | ESLint and Prettier, putting right what they can, over the whole repo; knip over `src` and `plugins`; FTA (`npm run lint:check` changes nothing) | Style, unsafe TypeScript, and unused files and exports.                                          |
| `node test/fly/run.mjs <name>` | One script from `test/fly/`, in node                                                                                                             | Nothing by itself: the scripts print measurements and assert nothing. They are not type-checked. |

There is no browser test and no CI.

**`npm test`.** Each case names in its comment the bug that it alone catches.

- _Saved and restored_ (five starts: on the pad, counting down, under thrust, coasting, docked to another agency's ship). A flight is saved, written to a world file, read back and restored. Both copies then fly 20 s. They must agree to 1 cm, 1 mm/s and 10 g of propellant. This catches a field missing from `FlightSave`, or a pose kept in the wrong frame.
- _Left to itself_ (three starts). A ship warped 40,000 s ahead by the sim must be within 0.5 m of where `src/sim/idle.ts` puts it by formula, and of where its `Course` tells other players it is.
- _Home from every moon._ The return burn arrives at the height meant.
- _Air never pushes a ship along._ Catches a wrong sign in lift or drag.
- _Nobody runs out of science._ In every order of learning, the rewards still pay for another step.
- _Head-on in orbit._ Two ships meeting at orbital speed on long frames are both wrecked: neither steps through the other.

## 9. Glossary

The code uses short plain words. These are the ones that mean something exact.

| Word          | Meaning                                                                                                                                             | Where                                           |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| agency        | A player's space program. Ships and sites belong to one. Online, one per account in each solar system.                                              | `Agency` in `world/store.ts`                    |
| site          | A launch site. The home site first; more can be built.                                                                                              | `terrain/sites.ts`, `world/sites.ts`            |
| design        | A frozen copy of a ship as built, named by its hash. Ships point at designs.                                                                        | `Design` in `world/store.ts`                    |
| vessel        | A ship in a world: a design, a `FlightSave`, and what it is doing.                                                                                  | `Vessel` in `world/store.ts`                    |
| course        | Where a ship is, was and will be, as everyone may know it.                                                                                          | `Course` in `world/track.ts`, `world/course.ts` |
| stretch       | One part of a course: on the ground, coasting, under power, or gone.                                                                                | `Stretch` in `world/track.ts`                   |
| track         | A coasting ship's path from here, worked out ahead.                                                                                                 | `Track` in `sim/idle.ts`                        |
| rails         | The flight mode of a coasting ship: it follows its orbit exactly.                                                                                   | `FlightMode`                                    |
| idle          | A ship nobody is flying.                                                                                                                            | `sim/idle.ts`                                   |
| awake         | An idle ship the sim is simulating for now, because something moved it.                                                                             | `sim/crowd.ts`                                  |
| clock         | An agency's own time, in seconds. Not the server's.                                                                                                 | `AgencyNews`                                    |
| meeting, beat | Two ships close together on one clock, and the formula of that clock.                                                                               | `src/sim/beat.ts`                               |
| berth         | Docked to another agency's ship: the orbit they share, and how far this ship is from it.                                                            | `Berth` in `world/track.ts`                     |
| moored        | The same, as the sim and a save hold it.                                                                                                            | `vessel/moor.ts`                                |
| parcel        | Something a ship handed to another agency's ship. The server keeps it until it is signed for.                                                       | `vessel/parcel.ts`, `vessel/cargo.ts`           |
| deal          | A trade or sale: two halves that happen together or not at all.                                                                                     | `Deal` in `progress/ledger.ts`                  |
| entry         | One line of the ledger: something earned or spent.                                                                                                  | `Entry` in `progress/ledger.ts`                 |
| standing      | What follows from the ledger: money, science, steps learned, deeds done.                                                                            | `standing()`                                    |
| deed          | Something done for the first time, which pays once.                                                                                                 | `FIRSTS` in `progress/steps.ts`                 |
| step          | One thing to learn in the tree; it opens parts.                                                                                                     | `STEPS` in `progress/steps.ts`                  |
| job           | Paid work on offer.                                                                                                                                 | `progress/jobs.ts`                              |
| errand        | Where a job is.                                                                                                                                     | `world/errands.ts`                              |
| bill          | What a design costs and which steps it needs.                                                                                                       | `progress/bill.ts`                              |
| rules, table  | The price of every part,                                                                                                                            | `progress/parts.ts`, `progress/bill.ts`         |
| mark          | A checkpoint of the flight that can be gone back to. In `SHIP_LIMITS.marks` it means something else: parts listed as broken off or open.            | `Mark` in `world/store.ts`                      |
| revert        | Going back to a mark or to the launch.                                                                                                              | `Revert`                                        |
| hop           | A suborbital flight from one place to another on a world without air, in two burns.                                                                 | `sim/suborbital.ts`                             |
| route         | A trip flown once that can be flown again by itself.                                                                                                | `world/routes.ts`                               |
| stock         | Material at a base away from home.                                                                                                                  | `world/stock.ts`                                |
| shield        | A bubble round a ship that keeps other players' ships off.                                                                                          | `sim/crowd.ts`                                  |
| stand-in      | A plain grey body of the same size, kind and weight, shown for a modded part that only its owner has, or flown where a part is missing.             | `vessel/standIn.ts`                             |
| level         | Two things. Of a world: how its orbits are laid out (`easy`, `standard`, `hard`); it never changes. Of a base or a crew member: how far it has got. | `sim/bodies.ts`; `progress/ledger.ts`           |
| gen           | The number of the current flight in the sim.                                                                                                        | `Snapshot.gen`                                  |

## 10. Which is which: files with the same name

| Name              | One                                                                             | The other                                                                |
| ----------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `sites.ts`        | `src/terrain/`: the launch sites there are, and the ground levelled under them. | `src/world/`: where a site may go.                                       |
| `base.ts`         | `src/terrain/`: what stands round a pad, as data.                               | `src/render/`: the same, drawn.                                          |
| `watch.ts`        | `src/progress/`: notices deeds and jobs done.                                   | `src/science/`: counts radiation taken.                                  |
| `works.ts`        | `src/modules/`: converters and radiators.                                       | `src/ksp/`: fills those from KSP part files.                             |
| `parts.ts`        | `src/plugins/`: the part hooks of the plugin API.                               | `src/progress/`: what a part costs. Each mod may also have a `parts.ts`. |
| `cockpit.ts`      | `src/render/`: the inside view.                                                 | `src/audio/`: the sounds of its controls.                                |
| `cockpitPages.ts` | `src/render/`: what the cockpit's screens show.                                 | `src/plugins/`: a mod's own page on them.                                |
| `float.ts`        | `src/ui/`: floating through a ship's modules.                                   | `src/audio/`: the sounds of that.                                        |
| `mods.ts`         | `src/ui/`: the list of mods and their switches.                                 | `src/crew/`: crew, suits and gear from mods.                             |
| `lights.ts`       | `src/modules/`: lights that can be switched.                                    | `src/ksp/`: KSP's animated colours, converted.                           |
| `counter.ts`      | `src/modules/`: the radiation counter part.                                     | `src/audio/`: its clicks.                                                |
| `notebook.ts`     | `src/science/`: what is known of each world.                                    | `src/ui/`: the panel that shows it.                                      |
| `program.ts`      | `src/progress/`: where the ledger is kept with the world.                       | `src/ui/`: the panel that shows it.                                      |
| `power.ts`        | `src/sim/`: what fills and drains a battery.                                    | `src/vessel/`: what a part does with electricity.                        |
| `landing.ts`      | `src/sim/`: can this ship land where its path ends?                             | `src/audio/`: the height calls on the way down.                          |
| `eva.ts`          | `src/sim/`: the crew outside the ship (aboard: `aboard.ts`).                    | `src/ui/`: their faces and panel on screen.                              |
| `kspPack.ts`      | `src/plugins/`: converts a pack in a worker and keeps it.                       | `src/ui/`: the "Add a mod" field: address, zip or folder.                |

Two more that are easy to confuse:

- `src/world/live.ts` is the world in memory. `src/world/store.ts` is where it is saved.
- `src/sim/idle.ts` is the formula for ships nobody flies. `src/sim/idleWorker.ts` is for when the formula ends.
