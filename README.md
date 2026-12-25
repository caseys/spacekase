# SpaceKase

SpaceKase is a rocket-building and orbital-flight game that runs in the browser. You build a ship from parts, launch it, reach orbit, and fly on to the moons and planets of a made-up solar system that is one tenth the size of the real one. Worlds are kept in the browser.

The code is TypeScript, built with Vite. The picture is drawn with three.js (WebGPU renderer). The flight simulation runs in a web worker. Mods add parts, paints, sounds and behaviour through a plugin API.

This is the open game. **SpaceKase Online** is the same game with a shared online world, and is only at [spacekase.modcard.app](https://spacekase.modcard.app). The online part isn't open source; everything else is here.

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
- `npm run lint` keeps its tools in `lint/`, with a `package.json` of their own. The first run installs them there, and so does the first after their list changes. It also runs before every commit, on the files in it, and puts right what it can: `npm install` turns that hook on.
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

## Licence

The code is under the GNU Affero General Public License, version 3, with two additional permissions, for mods and for app stores. You may host and share an unchanged copy under the name SpaceKase; a changed version needs a name and logo of its own. The art, sounds and voices come with the game, but aren't under this license: they can't be used in anything else, and a changed version needs its own. The voices are licensed from ElevenLabs, and nobody may clone them. The terms are in [LICENSING.md](LICENSING.md); the full licence text is in [LICENSE](LICENSE).
