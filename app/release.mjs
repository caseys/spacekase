// Makes a version of the app to give out: npm run release, on a computer of each kind. The version is in package.json.
//   TAURI_SIGNING_PRIVATE_KEY=<file with the key for updates> npm run release        (it asks for the key's password)
// In release/<version>/ are then the app, the update, and updates.json: what the apps out there look at (src-tauri/src/updates.rs).
// Another computer's is added to it if that folder is brought along. It sends nothing anywhere.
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
if (!process.env.TAURI_SIGNING_PRIVATE_KEY)
  stop("Where is the key for updates? TAURI_SIGNING_PRIVATE_KEY=<file>");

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
const to = join(here, "release", version);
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
const list = join(to, "updates.json");
const before = existsSync(list) ? JSON.parse(readFileSync(list, "utf8")) : {};
const all = {
  version,
  pub_date: new Date().toISOString(),
  platforms: {
    ...before.platforms,
    [`${os}-${arch}`]: {
      signature: readFileSync(`${update}.sig`, "utf8").trim(),
      url: `${downloads.replace("{version}", version)}${named(update)}`,
    },
  },
};
writeFileSync(list, `${JSON.stringify(all, null, 2)}\n`);
console.log(
  `${name} ${version}, for ${Object.keys(all.platforms).join(", ")}: ${to}`,
);
