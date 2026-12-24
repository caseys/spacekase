# Making an add-on for %NAME%

%NAME% is a rocket game in the browser, at https://%HOST%. An add-on (a "mod") changes or extends it. This page is enough to make one. To fly the game instead, read /agents/SKILL.md.

For people: https://%HOST%/modding. Types for an editor: https://%HOST%/modding/mod.d.ts. Everything below the first mod is made from the game's code as this page is served, so it is never behind; where it differs from the prose, it is right.

## What a mod is

A folder with a `plugin.json` and, as you need them:

- Data folders, no code: `parts/`, `models/` (.glb), `paints/`, `sounds/`, `songs/`, `decor/`, `crew/`, `suits/`, `gear/`, `scenery/`, `worlds/`, `buildings/`, `changes/`, `air/`, `flames/`. Their formats are at the end of this page.
- Code, as plain JavaScript: `ui.js`. No `import`, no `export`: it runs as it is, in a wall with no access to the page, with `ctx` in reach. If you write TypeScript, bundle it first: `npx esbuild ui.ts --bundle --format=iife --outfile=ui.js`.

A mod a player adds runs only in the player's own worlds, never in the online world, and the player is asked once before its code runs. A script that throws is switched off until the next launch. Its `console.log` shows in the browser's developer console, in the wall's frame (choose that frame in the console's context list). When a mod refuses an action, the player sees a short message: "<mod name>: <your reason>".

## Your first mod

<!-- prettier-ignore-start -->
<!--first--><!--/first-->
<!-- prettier-ignore-end -->

## The interface

One object, `ctx`, in nine parts by what they are about. Every part uses the same four spellings:

| To   | Write                            | Is                                                          |
| ---- | -------------------------------- | ----------------------------------------------------------- |
| read | `ctx.world.ships`                | the last copy the game sent: a plain property, never a call |
| hear | `ctx.world.on("ships", fn)`      | news; gives back the function that stops it                 |
| ask  | `await ctx.world.ground(places)` | a command: its answer, or a refusal thrown with the reason  |
| hold | `ctx.physics.set("wind", table)` | a value; `null` takes it back                               |

- A read is empty until its first copy comes, so start your work in `ctx.mod.on("begin", …)`, which the game tells once the mod's kept data is there.
- Whatever can be read can be heard under the same name.
- Names are the game's own words, written `usePart` for `use_part`.
- A part you have no permission for is there, and refuses with the reason. Permissions are the groups `look`, `own` and `show` (always allowed) and `fly`, `physics`, `build`, `delete` and `files`, which `plugin.json` asks for: `"can": ["fly"]`.
- Rates are limits per mod; over one, a call is refused with the reason.
- A mod's own values fall away with it. Keep data with `ctx.kept.world` (this world) and `ctx.kept.settings` (every world), then `ctx.kept.save()`.

<!-- prettier-ignore-start -->
<!--glance--><!--/glance-->
<!-- prettier-ignore-end -->

## Every line, by part

Each row: the line, what it takes or gives, its permission group, its rate, what it is, and an example from a mod of ours.

<!-- prettier-ignore-start -->
<!--reference--><!--/reference-->
<!-- prettier-ignore-end -->

## Trying it

1. Open https://%SANDBOX%/?start=pad, where worlds of one's own are and code from added mods runs. This gives a ship on the pad in a world that is never saved.
2. Open the menu, then **Mods**, and add your folder (or a zip, or a web address).
3. Reload if the game says so. Fly or build to see it.
4. What is wrong with `plugin.json`, a data file or the code is shown in the Mods list beside the mod, and in the console.

If a mod stops the game from loading, open the game with `?mods=off` at the end of the address. Every mod is off, and the Mods list still works.

## Sharing

Put the folder on the web as it is and give people its address, which they add under **Mods**. `plugin.json` lists every file in `files`, because a web folder can't be looked through. The site must send `Access-Control-Allow-Origin: *` (GitHub Pages does). The address must be `https://`, or `http://localhost` while you work. The game fetches and checks everything once, then runs from its own copy; **Update** fetches it again. Limits: 400 files and 64 MB, or 5000 files and 512 MB from a zip.

# File formats

The files of a mod as TypeScript types (`src/plugins/formats.ts`). `?` marks a field that may be left out. The game's own checks win, and the Mods list says what is wrong with a file.

<!-- prettier-ignore-start -->
<!--formats--><!--/formats-->
<!-- prettier-ignore-end -->
