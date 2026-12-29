# Making an add-on for %NAME%

%NAME% is a rocket game in the browser, at https://%HOST%. An add-on (a "mod") changes or extends it. This page is enough to make one. To fly the game instead, read /agents/SKILL.md.

For people: https://%HOST%/modding. Types for an editor: https://%HOST%/modding/mod.d.ts. Everything below the first mod is made from the game's code as this page is served, so it is never behind; where it differs from the prose, it is right.

## What a mod is

A folder with a `plugin.json` and, as you need them:

- Data folders, no code: `parts/`, `models/` (.glb), `paints/`, `sounds/`, `songs/`, `decor/`, `crew/`, `suits/`, `gear/`, `items/`, `scenery/`, `worlds/`, `buildings/`, `changes/`, `air/`, `flames/`. Their formats are at the end of this page.
- Code, as plain JavaScript: `ui.js`. No `import`, no `export`: it runs as it is, in a wall with no access to the page, with `ctx` in reach. If you write TypeScript, bundle it first: `npx esbuild ui.ts --bundle --format=iife --outfile=ui.js`.

A mod a player adds runs only in the player's own worlds, never in the online world, and the player is asked once before its code runs. An error in one of its handlers is logged and the mod goes on; code that stops answering, or keeps failing, is started again, and after a few times the player is told and it stays off (the guide below has the rules). Its `console.log` shows in the browser's developer console, in the wall's frame (choose that frame in the console's context list). When a mod refuses an action, the player sees a short message: "<mod name>: <your reason>".

## Your first mod

<!-- prettier-ignore-start -->
<!--first--><!--/first-->
<!-- prettier-ignore-end -->

## The interface

One object, `ctx`, in nine parts by what they are about. Every part uses the same spellings:

| To       | Write                            | Is                                                                  |
| -------- | -------------------------------- | ------------------------------------------------------------------- |
| read     | `ctx.world.ships`                | the last copy the game sent: a plain property, never a call         |
| hear     | `ctx.world.on("ships", fn)`      | news; gives back the function that stops it                         |
| ask      | `await ctx.world.ground(places)` | a command: its answer, or a refusal thrown with the reason          |
| hold     | `ctx.physics.set("wind", table)` | a value; `null` takes it back                                       |
| be asked | `ctx.ship.before("launch", fn)`  | a question before a rare action: give back `{ refuse }`, or nothing |

- A read is empty until its first copy comes, so start your work in `ctx.mod.on("begin", …)`, which the game tells once the mod's kept data is there.
- `begin` comes once each time the mod starts, in the middle of a flight too. `setInterval` and `setTimeout` work as anywhere.
- Commands that read (`readParts`, `listParts`) answer in words, for agents. For data, use a read: `ctx.ship.parts`, `ctx.ship.figures` (its fields: FlightState, at the end). But `flightState`, `launchWindows` and `closeIn` answer with data.
- Before an autopilot of yours flies, ask `ctx.ship.checkFuel`: short, it fails with what is lacking, and the player is shown it as for the game's own.
- Whatever can be read can be heard under the same name.
- Names are the game's own words, written `usePart` for `use_part`.
- A part you have no permission for is there, and refuses with the reason. Permissions are the groups `look`, `own` and `show` (always allowed) and `fly`, `physics`, `build`, `delete` and `files`, which `plugin.json` asks for: `"can": ["fly"]`.
- Rates are limits per mod; over one, a call is refused with the reason.
- A mod's own values fall away with it. Keep data with `ctx.kept.world` (this world) and `ctx.kept.settings` (every world), then `ctx.kept.save()`.

<!-- prettier-ignore-start -->
<!--glance--><!--/glance-->
<!-- prettier-ignore-end -->

<!-- prettier-ignore-start -->
<!--guide--><!--/guide-->
<!-- prettier-ignore-end -->

## Every line, by part

Each row: the line, what it takes or gives, its permission group, its rate, what it is, and an example from a mod of ours.

<!-- prettier-ignore-start -->
<!--reference--><!--/reference-->
<!-- prettier-ignore-end -->

## Trying it

1. Open https://%SANDBOX%/?start=pad, where worlds of one's own are and code from added mods runs. This gives a ship on the pad in a world that is never saved. The shortcut always works on a local copy (`npm run dev`), and on the sandbox once signed in as a member.
2. Open the menu, then **Mods**, **Find mods**, and under **Your own** add your folder (or a zip, or a web address).
3. Reload if the game says so. Fly or build to see it.
4. To go on working on it, let the game watch the folder (Chrome or Edge), or serve it at `http://localhost`: a saved `ui.js` runs at once, without a reload.
5. What is wrong with `plugin.json`, a data file or the code is shown in the Mods list beside the mod, and in the console. **Mod development details** in Settings, Development adds each error with its line.

If a mod stops the game from loading, open the game with `?mods=off` at the end of the address. Every mod is off, and the Mods list still works.

## Sharing

Put the folder on the web as it is and give people its address, which they add under **Mods**, **Find mods**, **Your own**. `plugin.json` lists every file in `files`, because a web folder can't be looked through. The site must send `Access-Control-Allow-Origin: *` (GitHub Pages does). The address must be `https://`, or `http://localhost` while you work. The game fetches and checks everything once, then runs from its own copy; **Update** fetches it again. While the game runs a mod loads nothing from any other site: its pictures, models and sounds are the files it lists, a model holds its own textures, and its code can't open an address at all. Limits: 400 files and 64 MB, or 5000 files and 512 MB from a zip. **Export** writes a zip, and the address of a GitHub repo works under **Your own** too (there a branch works).

To get a mod on the game's list:

1. Put its folder in a public GitHub repo (at the top or in a folder), with `plugin.json` and every file in `files`. No Git LFS. At most 400 files and 64 MB.
2. List what it does in `can`. Anything not listed is refused.
3. Tag a release, such as `v1.0.0`. Not a branch, and no slash in the tag's name.
4. In the game: **Mods**, **Find mods**, **Submit your mod** (a login, no membership). Paste `github.com/you/your-mod/tree/v1.0.0`, plus `/folder` if it is in one. At most 5 may wait.
5. We approve it, or refuse it with a reason, shown under **Submit your mod**.

For a new version, submit a new tag. Never move or edit a listed tag: changed files are not added. An id belongs to the repo that has it listed; `ksp-` ids and those of the game's own mods are taken.

# File formats

The files of a mod as TypeScript types (`src/plugins/formats.ts`). `?` marks a field that may be left out. The game's own checks win, and the Mods list says what is wrong with a file.

<!-- prettier-ignore-start -->
<!--formats--><!--/formats-->
<!-- prettier-ignore-end -->
