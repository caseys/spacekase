// Makes a version of the app to give out: npm run release, on a computer of each kind. The version is in package.json.
//   TAURI_SIGNING_PRIVATE_KEY=<file with the key for updates> npm run release        (it asks for the key's password)
// In release/<version>/ are then the app, the update, and updates.json: what the apps out there look at (src-tauri/src/updates.rs).
// Another computer's is added to it if that folder is brought along. It sends nothing anywhere, but with
//   npm run release -- --draft
// the files also go to GitHub, as a draft of a release that only who works on the repository sees, until it is published there. The
// game goes along, for the builds for Windows and Linux (.github/workflows/app.yml puts those into the same draft). After them
//   npm run release -- --finish
// signs what they made, puts them on the list, and takes the game out again. Then the draft is ready to be looked at.
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";

const here = import.meta.dirname;
const read = (f) => JSON.parse(readFileSync(join(here, f), "utf8"));
const stop = (say) => {
  console.error(say);
  process.exit(1);
};
const { version } = read("package.json");
const { name, downloads } = read("app.json");
const conf = read("src-tauri/tauri.conf.json");
if (!conf.plugins.updater.pubkey)
  stop("There is no key for updates in src-tauri/tauri.conf.json: README.md");
// (building takes the file's name from there; signing takes it only as -f, and not both)
const { TAURI_SIGNING_PRIVATE_KEY: key, ...env } = process.env;
if (!key)
  stop("Where is the key for updates? TAURI_SIGNING_PRIVATE_KEY=<file>");

const run = (what, args) =>
  execFileSync(what, args, { cwd: here, stdio: "inherit" });
const [, repo] = downloads.match(/github\.com\/([^/]+\/[^/]+)\//) ?? [];
const to = join(here, "release", version);
const list = join(to, "updates.json");
/** Puts updates for some kinds of computers on the list: each with its file, which has its signature beside it. */
function onList(some) {
  const before = existsSync(list) ? JSON.parse(readFileSync(list, "utf8")) : {};
  const all = {
    version,
    pub_date: new Date().toISOString(),
    platforms: { ...before.platforms },
  };
  for (const [kind, f] of Object.entries(some))
    all.platforms[kind] = {
      signature: readFileSync(join(to, `${f}.sig`), "utf8").trim(),
      url: `${downloads.replace("{version}", version)}${f}`,
    };
  writeFileSync(list, `${JSON.stringify(all, null, 2)}\n`);
  console.log(
    `${name} ${version}, for ${Object.keys(all.platforms).join(", ")}: ${to}`,
  );
}
const GAME = "game.tar.gz";
const of = ["--repo", repo];

if (process.argv.includes("--finish")) {
  const kinds = {
    "windows-x86_64": "*-setup.exe",
    "linux-x86_64": "*.AppImage",
  };
  mkdirSync(to, { recursive: true });
  const some = {};
  for (const [kind, like] of Object.entries(kinds)) {
    const had = ["-D", to, "--clobber"];
    run("gh", [
      ...["release", "download", `v${version}`, "-p", like],
      ...[...of, ...had],
    ]);
    const f = readdirSync(to).find((x) => x.endsWith(like.slice(1)));
    execFileSync(
      "npx",
      [
        ...["tauri", "signer", "sign", "-f", key, "--app-version", version],
        join(to, f),
      ],
      { cwd: here, stdio: "inherit", env },
    );
    some[kind] = f;
  }
  onList(some);
  run("gh", ["release", "upload", `v${version}`, ...of, "--clobber", list]);
  run("gh", ["release", "delete-asset", `v${version}`, GAME, ...of, "--yes"]);
  process.exit(0);
}

const draft = process.argv.includes("--draft");
const mac = process.platform === "darwin";
if (draft && mac)
  for (const x of ["SIGNING_IDENTITY", "API_KEY", "API_ISSUER", "API_KEY_PATH"])
    if (!env[`APPLE_${x}`]) stop(`APPLE_${x} is missing: README.md`);

const began = Date.now();
execFileSync(
  "npx",
  ["tauri", "build", "--config", '{"bundle":{"createUpdaterArtifacts":true}}'],
  { cwd: here, stdio: "inherit" },
);

const target =
  process.env.CARGO_TARGET_DIR ?? join(here, "src-tauri", "target");
const bundle = join(target, "release", "bundle");
const made = readdirSync(bundle, { recursive: true })
  .map((f) => join(bundle, f))
  .filter(
    (f) =>
      /\.(dmg|exe|msi|AppImage|deb|rpm|tar\.gz|sig)$/.test(f) &&
      statSync(f).mtimeMs > began,
  );
// Without Apple's yes (notarized) other people's Macs refuse to open it.
if (draft && mac)
  try {
    execFileSync(
      "xcrun",
      ["stapler", "validate", join(bundle, "macos", `${name}.app`)],
      { stdio: "inherit" },
    );
  } catch {
    stop("Apple hasn't checked this app: README.md");
  }
// The download round it is looked at by itself too, which building leaves out.
if (draft && mac)
  for (const f of made.filter((x) => x.endsWith(".dmg"))) {
    const { APPLE_API_KEY_PATH, APPLE_API_KEY, APPLE_API_ISSUER } = env;
    run("xcrun", [
      ...["notarytool", "submit", f, "--wait", "--key", APPLE_API_KEY_PATH],
      ...["--key-id", APPLE_API_KEY, "--issuer", APPLE_API_ISSUER],
    ]);
    run("xcrun", ["stapler", "staple", f]); // (fails if Apple said no)
  }
mkdirSync(to, { recursive: true });
const arch = { arm64: "aarch64", x64: "x86_64" }[process.arch];
const os = { darwin: "darwin", win32: "windows", linux: "linux" }[
  process.platform
];
/** The Mac's update has no version in its name. */
const named = (f) =>
  basename(f).replace(
    /^(\w+)\.app\.tar\.gz/,
    `$1_${version}_${arch}.app.tar.gz`,
  );
for (const f of made) copyFileSync(f, join(to, named(f)));

// Which of them the app fetches: in Windows its installer.
const update = made.find((f) =>
  ({
    darwin: /\.app\.tar\.gz$/,
    windows: /-setup\.exe$/,
    linux: /\.AppImage$/,
  })[os].test(f),
);
if (!update || !made.includes(`${update}.sig`))
  stop("No signed update came of it");
onList({ [`${os}-${arch}`]: named(update) });

if (draft) {
  if (!repo) stop("downloads in app.json is no release on GitHub");
  run("tar", ["-czf", join(to, GAME), "game"]);
  execFileSync(
    "gh",
    [
      ...["release", "create", `v${version}`, "--repo", repo, "--draft"],
      ...["--title", `${name} ${version}`, "--generate-notes"],
      ...readdirSync(to).map((f) => join(to, f)),
    ],
    { stdio: "inherit" },
  );
}
