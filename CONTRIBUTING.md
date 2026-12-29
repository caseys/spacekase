# Contributing

Bug reports, ideas and pull requests are welcome. For anything big, open an issue first, so nobody builds something that doesn't fit.

You may not need to change the game at all: parts, paints, sounds and behaviour can be added with a mod. See `plugins/README.md`. A mod can live in your own repository, under any license you like.

## How the project is run

By the seat of its pants. Casey decides what gets in, and how. There is no roadmap yet.

- **Every change needs a review by Fable**, Anthropic's Claude model, before it is taken in. Have it review your change, fix what it finds, and put its review in the pull request.
- **You choose whether the online game may use your work.** Without that it goes into the `community` branch: see [Where your change goes](#where-your-change-goes).
- **What is released here stays open.** The license can't be taken back from a version that is out.

## Running it

```bash
npm install
npm run dev
```

## Before a pull request

Run these. GitHub runs them on every pull request too.

| Command         | What it proves                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run build` | `src/` and `plugins/` type-check, and the game bundles.                                                                                                                                                                                                                                                                                                                                                            |
| `npm test`      | The simulation, in node. A ship saved and restored flies on exactly as before; a ship left alone is where the formula and its published course say; and a few more.                                                                                                                                                                                                                                                |
| `npm run lint`  | ESLint (its recommended rules and typescript-eslint's), Prettier (its defaults) and knip have nothing to say: style, unsafe TypeScript, unused files and exports. FTA scores no file over 165 for complexity; the few that are over it are listed in `lint/fta.mjs`, with some room to grow, and are split in jobs of their own. There are no style rules beside these. `npm run lint:fix` puts right what it can. |

Nothing tests the page itself. If you changed what is drawn or how it is played, try it in the browser: `/?start=pad` and `/?start=orbit` skip the builder.

The scripts in `test/fly/` (`node test/fly/run.mjs <name>`) print measurements and assert nothing. Use them to compare numbers before and after a change to the flight code. Two of them, `planes` and `flyplane`, read craft files from a Kerbal Space Program installation, and need `KSP_SHIPS` set to its `Ships` folder.

What each check covers, case by case, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), under "How the checks prove things".

Keep a pull request to one thing, and say how you tried it out.

## Where your change goes

SpaceKase Online is made from `main` and isn't open source. It pays for much of the work on this game, so we hope you let it use your change. But that is up to you, for each pull request, with one box in its form.

| Your choice                   | Where it goes | What that means                                                                                                              |
| ----------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| SpaceKase Online may use it   | `main`        | It is in this game, in the online one and in the apps. You agree to the [online agreement](CONTRIBUTOR_AGREEMENT.md) for it. |
| It may not, or you didn't say | `community`   | It is under this project's public license alone. The online game and the apps we give out never have it.                     |

- **`community` is the whole game:** everything in `main`, with these changes on top. `main` is merged into it regularly. To play it, check it out and run it as above.
- **Both are reviewed the same way,** and Casey decides what is merged into either.
- **You can change your mind later** and let the online game use it: say so in the pull request. Whoever else wrote part of it has to agree as well.
- **The online agreement is still a draft.** Until it is final, nothing by others goes into `main`. A change meant for it can wait, or go into `community` first.
- **A mod needs none of this.** It can live in your own repository, under your own license.

## License of contributions

You keep the copyright to what you write. By submitting a contribution you confirm that you have the right to, and you license it under the same terms as the rest of the code: the GNU Affero General Public License, version 3, with the additional permissions for mods and app stores in [LICENSING.md](LICENSING.md).

If your contribution includes someone else's work, or any art, sound or music, say where it comes from and what its license is.
