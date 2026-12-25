# plugins/

Our own mods, one folder each: `plugins/<id>/`, with a `plugin.json` and, as it needs, `ui.ts` or `ui.js` and data folders (`parts/`, `paints/`, `models/` and so on).

**How to make a mod, and everything a mod can see and do, is the /modding page** (`modding.html`), made from the code as the game is built or served (`scripts/modDocs.mjs`; none of it is kept in git); for agents, `/agents/MODDING.md` (`public/agents/MODDING.md` has what is written by hand); for editors, `/modding/mod.d.ts`. Don't write that here.

What is about this repo:

- A folder's `id` in `plugin.json` must match its name.
- `registry.json` lists the mods players are offered, with name, author and description. A folder that isn't in it loads only under `npm run dev`, and the Mods list marks it "Not in the registry". Add a mod to ship it.
- `"enabled"` in `plugin.json` is only the starting choice (on, unless `false`).
- Our mods are written in TypeScript (`ui.ts`) with the same `ctx` a mod sees; the walled ones are plain `ui.js`, or typed modules with `main.ts` as their entry, bundled to one script (`scripts/bundleMod.mjs`; autopilot). Where a line of `ctx` is used by one, `src/gate/surface.ts` names it as the line's example, and the docs show it.
- A new ability for mods is its gate entry (a value's shape written there is also its TypeScript type) and a line in `src/gate/surface.ts`, nothing else: the docs, `mod.d.ts` and the types are made from them. `npm run docs` says what the docs found; before `PLUGIN_API` goes up, `npm run docs -- --freeze <the old number>` writes the api number of the lines so far into `scripts/modSince.json`.
- Open the game with `?mods=off` at the end of the address if a mod stops it loading.
- Example mods for players to download are in `public/modding/` (`starter/`, `crew-starter/`, `code-starter/`, `replace-starter/`), and in `spacerace-example-mods.zip` there, which is zipped by hand. The guide also shows the whole code of `reach`, `recorder`, `reminders`, `snacks`, `gremlins` and `iron` as samples: keep them easy to read.
