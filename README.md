![A pilot in a yellow suit floats beside a station, above a blue planet](public/share.jpg)

# SpaceKase

Build a rocket from parts, launch it, reach orbit, and fly on to the moons and planets of a made-up solar system, one tenth the size of the real one. Kerbal Space Program ships and mods can come along.

SpaceKase runs in the browser, or as an app on your computer. Your own worlds stay on your computer, and in the app they need no connection.

## Get the app

| Computer                | Download                                                                                                          |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Mac, with Apple silicon | [SpaceKase_aarch64.dmg](https://github.com/caseys/spacekase/releases/latest/download/SpaceKase_aarch64.dmg)       |
| Windows, 64-bit         | [SpaceKase_x64-setup.exe](https://github.com/caseys/spacekase/releases/latest/download/SpaceKase_x64-setup.exe)   |
| Linux, 64-bit           | [SpaceKase_amd64.AppImage](https://github.com/caseys/spacekase/releases/latest/download/SpaceKase_amd64.AppImage) |

- It is an early version, and keeps itself up to date.
- **Windows** may warn of an unknown publisher, as the installer isn't signed yet: "More info", then "Run anyway".
- **Linux:** make the file executable, then open it.

## What is open

This repository is the whole game for worlds of your own. **SpaceKase Online**, with its shared world, is made from it and is only at [spacekase.modcard.app](https://spacekase.modcard.app). That online part isn't open source. The downloads above have it inside, for those who log in; an app that you build from here has the open game alone.

The code is TypeScript, built with Vite. The picture is drawn with three.js (WebGPU renderer). The flight simulation runs in a web worker. Mods add parts, paints, sounds and behavior through a plugin API.

## Run it

You need Node (22.18 or newer) and npm.

```bash
npm install
npm run dev        # the game, served by Vite; the address is printed
npm run build      # type check (tsc --noEmit), then a production build into dist/
```

The game opens in the builder. Three shortcuts skip it, in a world that is not saved: `/?start=pad`, `/?start=orbit` and `/?start=moon`. `/?mods=off` starts with every mod off.

## Check it

```bash
npm test               # the simulation tests, in node: no browser needed
npm run lint           # ESLint, Prettier, knip and FTA
npm run lint:fix       # ESLint and Prettier put right what they can
```

- `npm test` bundles the files `test/*.test.ts` with Vite and runs them in node.
- `npm run lint` keeps its tools in `lint/`, with a `package.json` of their own. The first run installs them there, and so does the first after their list changes.
- `node test/fly/run.mjs <name>` runs one of the flight scripts in `test/fly/` without a browser, for example `far`. They print numbers to compare. They assert nothing.

What each check proves is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), under "How the checks prove things".

## Folder map

| Path                                                  | What is there                                                                                                         |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `src/main.ts`, `src/boot.ts`                          | The page: scene, input, menus, the frame loop. `boot.ts` is the way in.                                               |
| `src/sim/`                                            | The simulation: `Flight`, orbits, bodies, and the workers that run them. `protocol.ts` is its contract with the page. |
| `src/render/`, `src/terrain/`                         | What is drawn, and the ground under it (height, launch sites, tiles).                                                 |
| `src/vessel/`, `src/editor/`, `src/modules/`          | Parts and ships as data, the builder, and what parts can do.                                                          |
| `src/world/`                                          | Worlds: in memory, and saved in the browser.                                                                          |
| `src/progress/`, `src/science/`, `src/crew/`          | Money and science rules, radiation and the notebook, the crew.                                                        |
| `src/ui/`, `src/audio/`, `src/music/`, `src/offline/` | Panels, sound, music, and the service worker.                                                                         |
| `src/plugins/`, `plugins/`, `src/ksp/`                | The plugin API, the mods that ship with the game, and the converter for KSP parts.                                    |
| `test/`, `lint/`, `scripts/`                          | Tests and flight scripts, lint tools, asset generators.                                                               |
| `app/`                                                | The app: a window for the game on computers, made with Tauri. It has a [readme](app/README.md) of its own.            |
| `public/`, `*.html`, `game.json`                      | Art and sound, the pages, and the game's name and address.                                                            |

## Read next

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): the processes, the contracts, units and frames, the invariants, and a glossary.
- [plugins/README.md](plugins/README.md): how to write a mod.
- [CONTRIBUTING.md](CONTRIBUTING.md): how to send a change, and how the project is run.

## License

The code is under the GNU Affero General Public License, version 3, with two additional permissions, for mods and for app stores. You may host and share an unchanged copy under the name SpaceKase; a changed version needs a name and logo of its own. The art, sounds and voices come with the game, but aren't under this license: they can't be used in anything else, and a changed version needs its own. The voices are licensed from ElevenLabs, and nobody may clone them. The terms are in [LICENSING.md](LICENSING.md); the full license text is in [LICENSE](LICENSE).
