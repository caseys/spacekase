// Puts the game inside the app: builds it as it is in this repository (npm run build there) and copies what the app needs to
// game/. --once: only if there is none yet.
import { execSync } from "node:child_process";
import { cpSync, existsSync, rmSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(import.meta.dirname, "..");
const dist = join(root, "dist");
const to = join(import.meta.dirname, "game");
// Only for a site: what is for search engines, its other pages with their films and pictures, what keeps the game for playing
// without a connection, and what the online server gives to members only (api/).
// (The watch's voice too: what speaks it is under the GPL, which an app store's terms don't go with.)
const SITE =
  /^(assets\/(watchVoiceWorker|espeakWorker|ort-)[^/]*|api|sw\.js|robots\.txt|sitemap\.xml|share\.jpg|(home|gift|keep|move|trailer|screenshots)\.html|media|voice-test)$/;

if (!process.argv.includes("--once") || !existsSync(join(to, "index.html"))) {
  execSync("npm run build", { cwd: root, stdio: "inherit" });
  rmSync(to, { recursive: true, force: true });
  cpSync(dist, to, {
    recursive: true,
    filter: (f) => !SITE.test(relative(dist, f)),
  });
  // What the app may do for it with an account (src-tauri/src/account.rs). A game without an online part has neither.
  for (const list of ["orders.json", "carried.json"]) {
    const from = join(root, "src/online", list);
    if (existsSync(from)) cpSync(from, join(to, "keep", list));
  }
}
