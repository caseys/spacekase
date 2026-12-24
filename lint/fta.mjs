// FTA gives each file one score for how complex it is: lower is better, and more than 165 is refused.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const CAP = 165;

// Files that are over the cap, each with some room above its score (about 10%), so that work on them for another reason
// goes through. One that has used up its room is split in a job of its own, by subject; until then its number may be raised,
// by whoever decides that here, not to get a commit through. Take the line out once the file is under the cap.
const over = {};

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const scores = new Map(
  JSON.parse(
    execFileSync(
      process.execPath,
      [
        here("node_modules/fta-cli/index.js"),
        ".",
        "--json",
        "--config-path",
        here("fta.json"),
      ],
      { cwd: here(".."), encoding: "utf8", maxBuffer: 1 << 26 },
    ),
  ).map((f) => [f.file_name, f.fta_score]),
);
if (!scores.size) throw new Error("FTA found no files");

const wrong = [];
for (const [file, score] of scores) {
  const room = over[file];
  if (score > (room ?? CAP))
    wrong.push(
      `${file}: complexity ${score.toFixed(1)}, at most ${room ?? CAP}. ${
        room
          ? "It is owed a split of its own. Don't move code out to pass: tell whoever you work for."
          : "Split it up, by subject."
      }`,
    );
}
for (const file in over)
  // (Without the online part, its files aren't there at all.)
  if (scores.has(file) && !(scores.get(file) > CAP))
    console.log(
      `${file}: no longer over ${CAP}. Its line in lint/fta.mjs can go.`,
    );

for (const line of wrong) console.error(line);
process.exitCode = wrong.length ? 1 : 0;
