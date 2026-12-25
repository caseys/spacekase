# Contributing

Bug reports, ideas and pull requests are welcome. For anything big, open an issue first, so nobody builds something that doesn't fit.

You may not need to change the game at all: parts, paints, sounds and behaviour can be added with a mod. See `plugins/README.md`. A mod can live in your own repository, under any license you like.

## How the project is run

By the seat of its pants. Casey decides what gets in, and how. There is no roadmap yet.

- **Every change needs a review by Fable**, Anthropic's Claude model, before it is taken in. Have it review your change, fix what it finds, and put its review in the pull request.
- **Your work may end up in the online game too.** That is what the contributor agreement below is for.
- **What is released here stays open.** The license can't be taken back from a version that is out.

## Running it

```bash
npm install
npm run dev
```

## Before a pull request

Run these. Every pull request is checked with them too, and before each commit a git hook does the same for the files in it, and puts right what it can (`npm install` turns it on).

| Command         | What it proves                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run build` | `src/` and `plugins/` type-check, and the game bundles.                                                                                                                                                                                                                                                                                                                                                            |
| `npm test`      | The simulation, in node. A ship saved and restored flies on exactly as before; a ship left alone is where the formula and its published course say; and a few more.                                                                                                                                                                                                                                                |
| `npm run lint`  | ESLint (its recommended rules and typescript-eslint's), Prettier (its defaults) and knip have nothing to say: style, unsafe TypeScript, unused files and exports. FTA scores no file over 165 for complexity; the few that are over it are listed in `lint/fta.mjs`, with some room to grow, and are split in jobs of their own. There are no style rules beside these. `npm run lint:fix` puts right what it can. |

Nothing tests the page itself. If you changed what is drawn or how it is played, try it in the browser: `/?start=pad` and `/?start=orbit` skip the builder.

The scripts in `test/fly/` (`node test/fly/run.mjs <name>`) print measurements and assert nothing. Use them to compare numbers before and after a change to the flight code. Two of them, `planes` and `flyplane`, read craft files from a Kerbal Space Program installation, and need `KSP_SHIPS` set to its `Ships` folder.

What each check covers, case by case, is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), under "How the checks prove things".

Keep a pull request to one thing, and say how you tried it out.

## License of contributions

You keep the copyright to what you write. By submitting a contribution you confirm that you have the right to, and you license it under the same terms as the rest of the code: the GNU Affero General Public License, version 3, with the additional permissions for mods and app stores in [LICENSING.md](LICENSING.md).

The online version of SpaceKase is built from this game and isn't open source. So a change can only be taken in here with the [contributor agreement](CONTRIBUTOR_AGREEMENT.md), which lets the project's owner use your work there too. You agree by putting its sentence in your pull request.

The agreement is still a draft. Until it is final, pull requests are welcome and get looked at, but can't be merged.

If you'd rather not agree, your change can still be a mod, or a version of your own.

If your contribution includes someone else's work, or any art, sound or music, say where it comes from and what its license is.
