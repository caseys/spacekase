import {
  build,
  defineConfig,
  runnerImport,
  type IndexHtmlTransformContext,
} from "vite";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { contents, markdown, reference } from "./scripts/modDocs";
import { filled as put, made } from "./scripts/modDocs.mjs";
import { marks } from "./scripts/media.mjs";
import { bundleMod } from "./scripts/bundleMod.mjs";
import {
  lowHeight,
  lowSpeed,
  SELENE,
  steepTo,
  thinTo,
  TELLUS,
  toOrbit,
} from "./src/sim/bodies";
import { flatAbove, levelBy, topOff } from "./src/sim/climb";
import { landCost, tripCost } from "./src/sim/transfer";
import { DIP_AIR } from "./src/sim/goHome";

/**
 * Content hashes of the files served from R2 (public/sfx, voice, models, basis), baked into the
 * build as __ASSET_HASHES__ ({ 'sfx/x.mp3': 'a1b2c3d4' }). assetUrl() adds them as ?v=, so a
 * changed file gets a new URL and the worker can cache every versioned URL forever.
 */
function assetHashes() {
  const root = fileURLToPath(new URL("./public", import.meta.url)),
    out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      if (n.startsWith(".")) continue;
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else
        out[relative(root, p).replaceAll("\\", "/")] = createHash("sha1")
          .update(readFileSync(p))
          .digest("hex")
          .slice(0, 10);
    }
  };
  for (const d of ["sfx", "voice", "models", "basis"]) {
    try {
      walk(join(root, d));
    } catch {
      /* none */
    }
  }
  return out;
}

/** What the walled page may do: nothing is fetched, no socket opened, no script brought in, nothing evaluated from text (plan 4.1). public/_headers says the same. */
const WALL_CSP =
  "default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob: data:; base-uri 'none'; frame-ancestors 'self'";

/** The wall page's script: src/wall/frame.ts bundled, as it goes between <script> and </script>. */
let wallBuilt: Promise<string> | undefined;
let building = false;
/**
 * (In a build it is made once: the page's rule names it by its hash, and the game carries it, so they must be the same. A dev
 * server makes it again each time: it may have been edited, and a page whose rule names the old one runs no mod at all.)
 */
const wallOnce = () => (building ? (wallBuilt ??= wallScript()) : wallScript());
async function wallScript() {
  const r = (await build({
    configFile: false,
    logLevel: "silent",
    publicDir: false,
    build: {
      write: false,
      minify: true,
      lib: { entry: "src/wall/frame.ts", formats: ["iife"], name: "wall" },
    },
  })) as { output: { code: string }[] } | { output: { code: string }[] }[];
  return (Array.isArray(r) ? r[0] : r).output[0].code.replace(
    /<\/script/gi,
    "<\\/script",
  );
}
/** The game page's rule must let the wall's script run too: a srcdoc frame (src/gate/walled.ts) is held to its parent's rule as well as its own. */
const scriptHash = (text: string) =>
  `'sha256-${createHash("sha256").update(text).digest("base64")}'`;
const wallHash = async () => scriptHash(await wallOnce());

/**
 * The game's page is cross-origin isolated, as the live one is (deploy/worker.js): only then may it and its workers have memory
 * together. (Not by Vite's own `headers`: it leaves them out where it answers that a file hasn't changed, and Safari then
 * starts no worker that has the file.)
 */
const isolated = () => {
  const use = (s: {
    middlewares: {
      use(
        fn: (
          req: unknown,
          res: { setHeader(k: string, v: string): void },
          next: () => void,
        ) => void,
      ): void;
    };
  }) => {
    s.middlewares.use((_, res, next) => {
      res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
      res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      next();
    });
  };
  return {
    name: "isolated",
    configureServer: use,
    configurePreviewServer: use,
  };
};
/**
 * Every built script got a new name on 2026-12-27, once: browsers keep one for good by its name, and those they had came without
 * the headers above, with which alone an isolated page starts a worker.
 */
const renamed = () => ({
  name: "renamed",
  augmentChunkHash: () => "isolated",
});
/** wall.html: its script is src/wall/frame.ts bundled into the page (the rule allows no script from an address), and in dev it gets the rule too. */
const wallPage = () => ({
  name: "wall-page",
  configureServer(s: {
    middlewares: {
      use(
        fn: (
          req: { url?: string },
          res: { setHeader(k: string, v: string): void },
          next: () => void,
        ) => void,
      ): void;
    };
  }) {
    s.middlewares.use((req, res, next) => {
      if (/^\/wall(\.html)?(\?|$)/.test(req.url ?? ""))
        res.setHeader("Content-Security-Policy", WALL_CSP);
      next();
    });
  },
  transformIndexHtml: {
    async handler(html: string, { path }: { path: string }) {
      if (path !== "/wall.html") return html;
      const code = await wallScript();
      return html.replace(
        /<script>\s*%WALL%\s*<\/script>/,
        () => `<script>${code}</script>`,
      );
    },
  },
});

/** In dev, what a headset sends of itself (online/headset.ts, render/pictures.ts) is printed here: it has no console. */
const headsetSays = () => ({
  name: "headset-says",
  configureServer(s: {
    middlewares: {
      use(
        fn: (req: { url?: string }, res: unknown, next: () => void) => void,
      ): void;
    };
  }) {
    s.middlewares.use((req, _, next) => {
      const said = /^\/(?:robots\.txt\?vr|vr-said\?text)=([^&]*)/.exec(
        req.url ?? "",
      );
      // (as sent, where it is not well formed)
      if (said)
        try {
          console.log(`headset: ${decodeURIComponent(said[1])}`);
        } catch {
          console.log(`headset: ${said[1]}`);
        }
      next();
    });
  },
});

/** /modding/ is the same page as /modding, and so for /agents, /trailer and /screenshots, as it is on Cloudflare; and /gift/ with anything after it. */
const moddingSlash = () => {
  // Braces: a function returned from configureServer is run as a later hook, and connect's use() returns one.
  const use = (s: {
    middlewares: {
      use(
        fn: (req: { url?: string }, res: unknown, next: () => void) => void,
      ): void;
    };
  }) => {
    s.middlewares.use((req, _, next) => {
      req.url = req.url
        ?.replace(
          /^\/(modding|agents|trailer|screenshots)\/?(?=\?|$)/,
          "/$1.html",
        )
        .replace(/^\/gift\/\w*(?=\?|$)/, "/gift.html");
      next();
    });
  };
  return {
    name: "modding-slash",
    configureServer: use,
    configurePreviewServer: use,
  };
};

const read = (f: string) =>
  readFileSync(fileURLToPath(new URL(`./${f}`, import.meta.url)), "utf8");
const game = JSON.parse(read("game.json")) as {
  name: string;
  title: [string, string];
  host: string;
  /** Where the source is, for those who play: the AGPL asks for it. Empty: it is still to come. */
  source: string;
  /** Where the desktop app is to be downloaded, for each kind of computer. Empty: there is none for it yet. */
  app?: Record<string, string>;
  /** Where money can be given for work on the open source game. */
  donate?: string;
  /** The invitation to the Discord server, to talk about the game. */
  discord?: string;
  /** The trailer at Cloudflare Stream, its address without what comes after the video's id. */
  stream?: string;
  /** Chrome's token for the WebMCP trial (plugins/agent). */
  trial?: string;
  // Only where there is an online world:
  sandbox?: string;
  online?: string;
  before?: string[];
  policies: { owner: string; contact: string; dated: string };
};
const apps = () => Object.entries(game.app ?? {}).filter(([, at]) => at);
/** The privacy page and the terms are drafts until it is known who stands behind them. */
const { owner, contact, dated } = game.policies,
  agreed = !!(owner && contact && dated);
/** The pages beside the game, by their address. */
const shared = game.online || game.host;
/** Where worlds of one's own are. */
const sandbox = game.sandbox || game.host;
const addresses = (hosts: string[]) =>
  [...new Set(hosts)].map((h) => `https://${h}`).join(" ");
const PAGES = [
  "about",
  "agents",
  "modding",
  ...(agreed ? ["privacy", "terms"] : []),
  "licenses",
];
const links = () =>
  PAGES.filter((p) => p !== "modding")
    .map((p) => `<a href="/${p}">${p[0].toUpperCase()}${p.slice(1)}</a>`)
    .concat(
      game.online
        ? [`<a href="https://${game.host}/#contribute">Contribute</a>`]
        : [],
      game.source ? [`<a href="${game.source}">Source</a>`] : [],
    )
    .join(" · ");
/** What the about page says of the source. */
const openSource = () => {
  const agpl = `<a href="https://www.gnu.org/licenses/agpl-3.0.html">GNU Affero General Public License, version 3</a>`;
  const [is, will, where] = game.source
    ? [
        "is open source",
        "You are",
        `The code is at <a href="${game.source}">${game.source.replace("https://", "")}</a>.`,
      ]
    : ["is going open source", "You will be", "The code will be on GitHub."];
  return `<p>${game.name} ${is}, under the ${agpl}. ${will} free to change it and share your own version, as long as you share its source too, under the same license. Mods can have any license you like. ${where}</p>`;
};

/** The licenses of what others made, which ask to be in every copy: the libraries in package.json with what they need, and code that is inside those or ours (src/pages/licenses/). */
function licenses() {
  const inside: [string, string, string][] = [
    [
      "espeak-ng",
      "Turns words into sounds for the watch's voice, in a file of its own",
      "espeak-ng",
    ],
    ["The watch's voice", "A Piper voice of our own", "watch-voice"],
    ["web-ocean", "The open sea is based on it", "web-ocean"],
    ["Shoreline", "The waves on the beach are based on it", "shoreline"],
    [
      "Inkwell WebGPU Flowers",
      "The petals of the meadows are from it",
      "inkwell-flowers",
    ],
    [
      "glsl-studies",
      "The strata of rings and the rims of pancake ice are based on it",
      "glsl-studies",
    ],
    ["Fire Pro", "The fireballs were recorded with it", "fire-pro"],
    ["Basis Universal", "Packs and unpacks textures", "basis"],
    ["KTX-Parse", "In three.js: reads textures", "ktx-parse"],
    ["zstddec", "In three.js: unpacks textures", "zstddec"],
    ["Zstandard", "In zstddec", "zstd"],
    ["meshoptimizer", "In three.js: unpacks models", "meshoptimizer"],
    ["libwebp", "Packs pictures of KSP mods", "libwebp"],
    ["LAME", "Packs sounds of KSP mods", "lame"],
    ["SMAA", "In three.js: smooths edges", "smaa"],
  ];
  const libraries = new Map<string, string>(),
    esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const add = (name: string) => {
    if (libraries.has(name)) return;
    const at = `node_modules/${name}`,
      own = readdirSync(
        fileURLToPath(new URL(`./${at}`, import.meta.url)),
      ).find((f) => /^licen[cs]e/i.test(f));
    // (some come without one: theirs is in src/pages/licenses/, under their name)
    const ours = `src/pages/licenses/${name}.txt`;
    if (!own && !existsSync(ours))
      throw new Error(
        `${name} has no license file: put it in src/pages/licenses/`,
      );
    libraries.set(name, read(own ? `${at}/${own}` : ours));
    Object.keys(
      (JSON.parse(read(`${at}/package.json`)) as { dependencies?: object })
        .dependencies ?? {},
    ).forEach(add);
  };
  Object.keys(
    (JSON.parse(read("package.json")) as { dependencies: object }).dependencies,
  ).forEach(add);
  return [
    ...[...libraries].map(([name, text]) => [name, "A library", text]),
    ...inside.map(([name, what, f]) => [
      name,
      what,
      read(`src/pages/licenses/${f}.txt`),
    ]),
  ]
    .map(
      ([name, what, text]) =>
        `<details><summary>${name}<span>${what}</span></summary><pre>${esc(text.trim())}</pre></details>`,
    )
    .join("\n    ");
}

/** A picture for shared links (public/). Networks keep one for as long as its address is the same: that changes with it. */
const pictured = (name: string) =>
  `/${name}.jpg?v=${createHash("sha1")
    .update(readFileSync(`public/${name}.jpg`))
    .digest("hex")
    .slice(0, 8)}`;
/** The name and address in game.json, put into the pages and the files below; and for each page that has a description, what search engines and shared links show. */
/** The modding guide, as HTML (scripts/modDocs.ts). */
const guide = () => markdown(read("plugins/README.md"));

/** What the home page has of its film and pictures. */
type Has = ReturnType<typeof marks>["has"];
const FILLED = {
  "manifest.webmanifest": "application/manifest+json",
  "robots.txt": "text/plain",
  "sitemap.xml": "application/xml",
  "llms.txt": "text/plain; charset=utf-8",
  "agents/SKILL.md": "text/markdown; charset=utf-8",
  "agents/MODDING.md": "text/markdown; charset=utf-8",
  _headers: "text/plain",
};
/** What the guide for agents says of home: where its air ends, a low orbit, the way there and back, and what Selene costs (sim/bodies.ts, transfer.ts). */
const homeFigures = () => {
  const air = TELLUS.atmosphere!.top;
  const low = lowHeight(TELLUS);
  const [half, level] = [steepTo(TELLUS), levelBy(TELLUS)];
  const km = (m: number) => Math.round(m / 1000);
  // Down from a low orbit to where a cubic meter of air weighs 20 g, m/s.
  const [far, near] = [
    TELLUS.radius + low,
    TELLUS.radius + thinTo(TELLUS, DIP_AIR),
  ];
  const dip = lowSpeed(TELLUS) * (1 - Math.sqrt((2 * near) / (far + near)));
  const selene = tripCost(TELLUS, SELENE);
  /** m/s as they are told, to the nearest `by`. */
  const told = (dv: number, by: number) =>
    (by * Math.round(dv / by)).toLocaleString("en");
  const lean = [75, 60, 45, 25, 10, 0].map((pitch) => {
    const h =
      pitch > 45
        ? (half * (90 - pitch)) / 45
        : half + ((level - half) * (45 - pitch)) / 45;
    return `${pitch} ${pitch ? "at" : "from"} ${km(h)} km`;
  });
  return {
    "%AIR%": String(km(air)),
    "%LOW%": String(km(low)),
    "%CUT%": String(low + 2_000),
    "%LEAN%": `pitch ${lean.join(", ")}`,
    "%FLAT%": String(km(flatAbove(TELLUS))),
    "%TOPOFF%": String(topOff(TELLUS)),
    "%TOORBIT%": told(toOrbit(TELLUS), 100),
    "%SELENE%": told(selene.leave, 10),
    "%ROUND%": told(selene.enter, 10),
    "%LAND%": told(landCost(SELENE) + toOrbit(SELENE), 10),
    "%DIP%": String(5 * Math.round(dip / 5)),
  };
};
const commit = () =>
  spawnSync("git", ["rev-parse", "--short=8", "HEAD"])
    .stdout?.toString()
    .trim() ?? "";
const gameName = () => {
  // What a mod sees (modding.html's reference, MODDING.md's, mod.d.ts) is made from the code each time it is served, and once for a build.
  let building = false;
  const figures = homeFigures();
  let once: ReturnType<typeof made> | undefined;
  const docs = () => (building ? (once ??= made()) : made());
  const fill = (s: string, home = marks()): string =>
    s
      // Without its head, which only a skill needs.
      .replace("%SKILL%", () =>
        read("public/agents/SKILL.md")
          .replace(/^---\n.*?\n---\n+/s, "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;"),
      )
      .replace(/%[A-Z]+%/g, (x) => (figures as Record<string, string>)[x] ?? x)
      .replaceAll("%SLUG%", game.name.toLowerCase().replace(/\W+/g, "-"))
      .replaceAll("%NAME%", game.name)
      .replaceAll("%HOST%", game.host)
      .replaceAll("%BUILD%", commit())
      .replaceAll("%TITLE%", `${game.title[0]}<span>${game.title[1]}</span>`)
      .replaceAll("%SANDBOX%", sandbox)
      .replaceAll("%ONLINE%", shared)
      .replaceAll("%STREAM%", game.stream ?? "")
      .replaceAll(
        "%STREAMHOST%",
        game.stream ? `https://${new URL(game.stream).host}` : "",
      )
      .replace("%ORDERS%", () =>
        JSON.stringify(JSON.parse(read("src/online/orders.json"))),
      )
      .replace("%CARRIED%", () =>
        JSON.stringify(JSON.parse(read("src/online/carried.json"))),
      )
      .replaceAll(
        "%OTHERS%",
        addresses([shared, game.host, ...(game.before ?? [])]),
      )
      .replace("%MODNAV%", () => contents(guide().parts).nav)
      .replace("%MODTOC%", () => contents(guide().parts).list)
      .replace("%MODGUIDE%", () => guide().html)
      .replace("%MODREF%", () =>
        reference({
          api: read("src/plugins/api.ts"),
          registry: read("src/plugins/registry.ts"),
          protocol: read("src/sim/protocol.ts"),
          schema: read("public/modding/plugin.schema.json"),
          panels: read("src/ui/modPanels.ts"),
        }),
      )
      .replaceAll("%LINKS%", links())
      // <!-- source -->said where game.json has one<!-- no source -->and where it is still to come<!-- /source -->
      // (trailer, gallery, screenshots and media, which is either of the first two, are the home page's: scripts/media.mjs)
      .replace(
        /<!-- (source|app|donate|discord|trial|stream|loop|trailer|gallery|screenshots|media) -->(.*?)(?:<!-- no \1 -->(.*?))?<!-- \/\1 -->/gs,
        (
          _,
          what:
            | "source"
            | "app"
            | "donate"
            | "discord"
            | "trial"
            | "stream"
            | keyof Has,
          is: string,
          soon = "",
        ) =>
          (
            what === "loop" ||
            what === "trailer" ||
            what === "gallery" ||
            what === "screenshots" ||
            what === "media"
              ? home.has[what]
              : what === "app"
                ? apps().length
                : game[what]
          )
            ? is
            : (soon as string),
      )
      .replace(/%([A-Z]+)%/g, (mark, name: string) => home.put[name] ?? mark)
      // (what the finder of missing mods knows: public/ksp/mods.json)
      .replace("%KNOWN%", () =>
        Object.keys(
          (JSON.parse(read("public/ksp/mods.json")) as { mods: object }).mods,
        ).length.toLocaleString("en"),
      )
      .replace("%APPS%", () => {
        const kinds = JSON.parse(
          read("src/online/home/platforms.json"),
        ) as Record<string, { name: string; icon: string }>;
        return apps()
          .map(
            ([kind, at]) =>
              `<a data-app="${kind}" href="${at}"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="${kinds[kind].icon}" /></svg>${kinds[kind].name}</a>`,
          )
          .join("\n");
      })
      .replaceAll("%DONATE%", game.donate ?? "")
      .replaceAll("%DISCORD%", game.discord ?? "")
      .replaceAll("%TRIAL%", game.trial ?? "")
      .replaceAll("%SOURCE%", game.source)
      // (where the open game's code will be, said before it is public)
      .replaceAll(
        "%REPO%",
        () => (JSON.parse(read("open/game.json")) as { source: string }).source,
      )
      .replace("%OPEN%", openSource)
      .replace("%LICENSES%", () => licenses())
      .replaceAll("%OWNER%", owner || "[who runs it]")
      .replaceAll("%CONTACT%", contact || "[address]")
      .replaceAll("%DATED%", dated || "[day]");
  // The online part has rules of its own for its pages, where it is there.
  const filled = async (f: string) => {
    const s = fill(
      read(`public/${f}`) +
        (f === "_headers" && existsSync("deploy/headers")
          ? read("deploy/headers")
          : ""),
    );
    if (f === "_headers")
      return s
        .replace("%WALLHASH%", await wallHash())
        .replace("%AHEADHASH%", scriptHash(AHEAD));
    return f === "agents/MODDING.md" ? put(s, (await docs()).md) : s;
  };
  /** The online part has a title screen of its own, where it is there. */
  const titled = (html: string) =>
    existsSync("src/online/title.html")
      ? html
          .replace(/<!-- title -->.*<!-- \/title -->/s, () =>
            read("src/online/title.html"),
          )
          // (before the game's other sheets, as it always was)
          .replace(
            '<link rel="stylesheet" href="/src/ui/sheets.css" />',
            '<link rel="stylesheet" href="/src/online/title.css" />\n    <link rel="stylesheet" href="/src/ui/sheets.css" />',
          )
      : html;
  const page = async (
    html: string,
    { path, originalUrl }: { path: string; originalUrl?: string },
  ) => {
    // A/B tests: the build keeps every version, for the worker to choose from. Here ?ab=headline.B shows one.
    if (path === "/home.html") {
      // (by its address: the open game has no such file, and this one has to load there too)
      const { module: ab } = await runnerImport<
        typeof import("./src/online/home/split")
      >("./src/online/home/split.ts");
      ab.check(html);
      if (!building)
        html = ab.show(
          html,
          ab.asked(new URL(originalUrl ?? "/", "http://localhost")) ?? {},
          false,
        );
    }
    const s = fill(
        path === "/modding.html"
          ? put(html, (await docs()).html)
          : path === "/index.html"
            ? titled(html)
            : html,
      ),
      title = /<title>\s*(.*?)\s*<\/title>/s.exec(s)?.[1],
      about = /<meta\s+name="description"\s+content="(.*?)"/s.exec(s)?.[1];
    if (!title || !about) return s;
    const film = path === "/trailer.html" ? marks().put : null;
    const at = (p: string) => `https://${game.host}${p}`;
    const url = at(path.replace(/(index|home)?\.html$/, "")),
      image = at(
        film?.POSTER ??
          pictured(
            path === "/screenshots.html" ? "share-screenshots" : "share",
          ),
      ),
      seen = film
        ? `A moment of the ${game.name} trailer`
        : path === "/screenshots.html"
          ? `Six pictures of ${game.name}: a ship over a coast, a city at night, a black hole, glowing flowers, a sunset on ice and three of the crew`
          : `One of the crew on a spacewalk in ${game.name}. Build a rocket. Learn to fly it. Bring friends.`;
    const tags = [
      `<link rel="canonical" href="${url}" />`,
      ...Object.entries({
        type: film ? "video.other" : "website",
        site_name: game.name,
        locale: "en_US",
        title,
        description: about,
        url,
        image,
        "image:type": "image/jpeg",
        "image:width": film?.FILMWIDTH ?? "1200",
        "image:height": film?.FILMHEIGHT ?? "630",
        "image:alt": seen,
        ...(film && {
          video: at(film.HD),
          "video:type": "video/mp4",
          "video:width": film.FILMWIDTH,
          "video:height": film.FILMHEIGHT,
        }),
      }).map(([k, v]) => `<meta property="og:${k}" content="${v}" />`),
      ...Object.entries({
        "twitter:card": "summary_large_image",
        "twitter:title": title,
        "twitter:description": about,
        "twitter:image": image,
        "twitter:image:alt": seen,
      }).map(([k, v]) => `<meta name="${k}" content="${v}" />`),
      // (what a page says itself stands)
      ...(s.includes('name="robots"')
        ? []
        : ['<meta name="robots" content="max-image-preview:large" />']),
      ...(s.includes('name="theme-color"')
        ? []
        : ['<meta name="theme-color" content="#04060c" />']),
      '<link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png" />',
      ...(s.includes('rel="apple-touch-icon"')
        ? []
        : ['<link rel="apple-touch-icon" href="/apple-touch-icon.png" />']),
    ];
    if (film)
      tags.push(
        `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "VideoObject", name: title, description: about, thumbnailUrl: image, uploadDate: film.DAY, duration: `PT${film.SECONDS}S`, contentUrl: at(film.HD) })}</script>`,
      );
    if (path === (existsSync("home.html") ? "/home.html" : "/index.html"))
      tags.push(
        // The name search engines show above the address, and what the game is.
        `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "WebSite", name: game.name, url })}</script>`,
        `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": ["VideoGame", "WebApplication"], name: game.name, description: about, url, image, genre: "Simulation", applicationCategory: "GameApplication", gamePlatform: "Web browser", operatingSystem: "Any", playMode: ["SinglePlayer", "MultiPlayer"], offers: game.online ? [{ "@type": "Offer", name: `${game.name} Online, a month`, price: "2.99", priceCurrency: "USD" }] : [] })}</script>`,
      );
    return s.replace("</head>", `  ${tags.join("\n  ")}\n</head>`);
  };
  let out = "";
  return {
    name: "game-name",
    configResolved(c: { build: { outDir: string }; command: string }) {
      out = c.build.outDir;
      building = c.command === "build";
    },
    transformIndexHtml: { order: "pre" as const, handler: page },
    configureServer(s: {
      middlewares: {
        use(
          path: string,
          fn: (
            req: { url?: string; headers: { accept?: string } },
            res: {
              setHeader(k: string, v: string): void;
              end(s: string): void;
            },
            next: (e?: unknown) => void,
          ) => void | Promise<void>,
        ): void;
      };
    }) {
      // The live site's rule for every page and file (the first in public/_headers), so that what it blocks is blocked here too.
      // Read again with each page: the wall's script, which it names by its hash, may have been edited.
      let rule: Promise<string> | undefined;
      s.middlewares.use("/", async (req, res, next) => {
        // (These have rules of their own: the wall's is in wallPage.)
        if (
          /^\/((wall|keep|move)(\.html)?(\?|$)|api\/|auth\/)/.test(
            req.url ?? "",
          )
        )
          return next();
        if (!rule || req.headers.accept?.includes("text/html"))
          rule = filled("_headers").then((h) => {
            const is = /Content-Security-Policy: (.*)/.exec(h)![1];
            // (what the live site adds to it)
            return process.env.ONLINE
              ? is.replace(
                  /(script-src|frame-src) 'self'/g,
                  "$& https://challenges.cloudflare.com",
                )
              : is;
          });
        try {
          res.setHeader("Content-Security-Policy", await rule);
          next();
        } catch (e) {
          rule = undefined;
          next(e);
        }
      });
      for (const [f, type] of Object.entries(FILLED))
        s.middlewares.use(`/${f}`, async (_, res) => {
          res.setHeader("content-type", type);
          res.end(await filled(f));
        });
      s.middlewares.use("/modding/mod.d.ts", async (_, res) => {
        res.setHeader("content-type", "text/plain; charset=utf-8");
        res.end((await docs()).types);
      });
    },
    async writeBundle() {
      for (const f of Object.keys(FILLED))
        writeFileSync(join(out, f), await filled(f));
      mkdirSync(join(out, "modding"), { recursive: true });
      writeFileSync(join(out, "modding/mod.d.ts"), (await docs()).types);
    },
  };
};

/**
 * The game itself is fetched while boot.ts is still reading what the browser keeps, and not only once that is done: main.ts, all it
 * imports from the start, and their styles. Fetched, not run, so the mods still come first.
 * A script at the top of the page asks for them, so that a page about to be sent on to the sandbox doesn't: they would be
 * downloaded twice. That is the online address opened with nothing to stay for (sentOn, src/online/sides.ts): no #, no invite
 * or school in the address, and the shared world not played in this tab. Where in doubt it fetches.
 */
const AHEAD = `(function (s) {
  var was;
  try {
    was = sessionStorage.getItem("spacerace.wasOnline");
  } catch (e) {}
  if (
    location.hostname === ${JSON.stringify(game.sandbox && (game.online || game.host))} &&
    !location.hash &&
    !/[?&](invite|school)\\b/.test(location.search) &&
    !was &&
    navigator.onLine &&
    !navigator.standalone
  )
    return;
  ["js", "css"].forEach(function (kind) {
    s.dataset[kind].split(" ").forEach(function (href) {
      if (!href) return;
      var l = document.createElement("link");
      l.rel = kind === "js" ? "modulepreload" : "preload";
      if (kind === "css") l.as = "style";
      l.crossOrigin = "";
      l.href = href;
      document.head.appendChild(l);
    });
  });
})(document.currentScript);`;
const mainAhead = () => ({
  name: "main-ahead",
  transformIndexHtml: {
    order: "post" as const,
    handler(html: string, { path, bundle }: IndexHtmlTransformContext) {
      if (path !== "/index.html" || !bundle) return;
      const js = new Set<string>(),
        css = new Set<string>();
      const add = (file: string) => {
        const c = bundle[file];
        if (c?.type !== "chunk" || js.has(file)) return;
        js.add(file);
        c.viteMetadata?.importedCss.forEach((f) => css.add(f));
        c.imports.forEach(add);
      };
      for (const c of Object.values(bundle))
        if (
          c.type === "chunk" &&
          c.facadeModuleId?.replaceAll("\\", "/").endsWith("/src/main.ts")
        )
          add(c.fileName);
      if (!js.size)
        console.warn("main.ts is not fetched ahead: it has no file of its own");
      // (What boot.ts needs itself is in the page already.)
      const news = (files: Set<string>) =>
        [...files]
          .map((f) => `/${f}`)
          .filter((f) => !html.includes(`"${f}"`))
          .join(" ");
      // (after the charset, which has to stay near the top, and before the sheets, which a script below them waits for)
      return html.replace(
        /<meta charset=[^>]*>/,
        (charset) =>
          `${charset}\n    <script data-js="${news(js)}" data-css="${news(css)}">${AHEAD}</script>`,
      );
    },
  },
});

/**
 * What the page runs before the game (boot.ts, and with it title/front.ts, the title) reaches none of the game by a chain of
 * imports: a build where it does stops here.
 */
const frontAlone = () => ({
  name: "front-alone",
  buildEnd(this: {
    getModuleIds(): Iterable<string>;
    getModuleInfo(id: string): { importedIds: readonly string[] } | null;
    error(say: string): never;
  }) {
    const GAME =
      /\/node_modules\/three\/|\/src\/(main\.ts|sim\/|render\/(?!vrLog\.|vrPrefs\.))/;
    const seen = new Set<string>();
    const walk = (id: string, by: string[]) => {
      if (seen.has(id)) return;
      seen.add(id);
      if (GAME.test(id.replaceAll("\\", "/")))
        this.error(`Loaded before the title: ${[...by, id].join(" > ")}`);
      for (const next of this.getModuleInfo(id)?.importedIds ?? [])
        walk(next, [...by, id]);
    };
    for (const id of this.getModuleIds())
      if (id.replaceAll("\\", "/").endsWith("/src/boot.ts")) walk(id, []);
  },
});

/** Of three.js's large files, only the methods ours stands in for or counts on. One that is gone or has another name stops it too. */
const methods = (file: (f: string) => string, of: Record<string, string>) =>
  Object.entries(of).flatMap(([f, names]) =>
    names
      .split("|")
      .map(
        (n) =>
          new RegExp(`^\\t(async )?${n}\\([\\s\\S]*?^\\t}`, "m").exec(
            file(f),
          )?.[0] ?? `no ${n}`,
      ),
  );
/** What of three.js ours stands in for, and what it was when ours was last held against it. */
const THREE_WAS = [
  {
    // direct() of its lighting, and the shapes of light it asks for.
    print: "8fc3769fbfc4",
    what: "how a lamp lights things (direct() in PhysicalLightingModel.js)",
    ours: "shareLighting in src/render/sharedLights.ts",
    of: (file: (f: string) => string) =>
      `${
        /^\tdirect\([\s\S]*?^\t}/m.exec(
          file("nodes/functions/PhysicalLightingModel"),
        )?.[0]
      }${file("nodes/functions/BSDF/BRDF_GGX")}${file("nodes/functions/BSDF/F_Schlick")}`,
  },
  {
    print: "28818dfc2df8",
    what: "what it does for an object before drawing it",
    ours: "src/render/refresh.ts",
    of: (file: (f: string) => string) =>
      [
        "common/UniformsGroup",
        "common/Bindings",
        "common/Geometries",
        "common/Attributes",
        "common/Buffer",
        "common/Uniform",
        "common/UniformBuffer",
        "common/Binding",
        "common/BindGroup",
        "common/ClippingContext",
        "common/Pipelines",
        "common/RenderObject",
        "common/RenderObjects",
        "common/Sampler",
        "common/SampledTexture",
        "common/Textures",
        "common/nodes/NodeBuilderState",
        "common/nodes/NodeManager",
        "common/nodes/NodeSampledTexture",
        "common/nodes/NodeSampler",
        "common/nodes/NodeUniform",
        "common/nodes/NodeUniformBuffer",
        "common/nodes/NodeUniformsGroup",
        "webgl-fallback/utils/WebGLVertexArrayUtils",
      ]
        .map((f) => file(`renderers/${f}`))
        .concat(
          file("nodes/core/NodeFrame"),
          file("nodes/core/UniformNode"),
          file("nodes/accessors/TextureNode"),
          methods(file, {
            "nodes/core/Node": "getUpdateType|updateReference|update",
            "renderers/webgl-fallback/WebGLBackend":
              "_bindUniforms|_setupBindings|createBindings|updateBindings|updateBinding|draw",
            "renderers/webgl-fallback/utils/WebGLState":
              "bindBufferBase|bindTexture|reset",
            "renderers/webgpu/utils/WebGPUBindingUtils": "updateBinding",
          }),
          file("renderers/common/Renderer").match(
            /.*(_currentSourceMaterial|this\.contextNode =).*/g,
          ) ?? [],
        )
        .join(""),
  },
  {
    print: "5e8725eceb50",
    what: "how it draws for a headset",
    ours: "src/render/multiview.ts, vrSharp.ts, vrWarp.ts, vrDepth.ts, vrBackend.ts and vrLayers.ts",
    of: (file: (f: string) => string) =>
      [
        "renderers/common/XRManager",
        "renderers/common/XRRenderTarget",
        "cameras/ArrayCamera",
        "cameras/Camera",
        "nodes/accessors/Camera",
        "nodes/core/ContextNode",
      ]
        .map(file)
        .concat(
          methods(file, {
            "renderers/common/Renderer":
              "_getFrameBufferTarget|_renderOutput|_renderOutputLayers|getOutputRenderTarget|_updateCamera|renderObject",
            "renderers/common/nodes/NodeManager":
              "_createNodeBuilder|getCacheKey|getOutputNode",
            "renderers/webgl-fallback/WebGLBackend":
              "init|setXRRenderTargetTextures|_setFramebuffer|_resolveRenderTarget|_useMultisampledExtension",
            "renderers/webgl-fallback/nodes/GLSLNodeBuilder": "enableMultiview",
            "renderers/webgl-fallback/utils/WebGLState": "setReversedDepth",
            "renderers/webgl-fallback/utils/WebGLTextureUtils":
              "setupRenderBufferStorage",
            "renderers/webgpu/WebGPUBackend": "setXRRenderTargetTextures",
          }),
        )
        .join(""),
  },
];
/** After an update of three.js that changed it: a dev server says so, and nothing is built until ours has been seen to. */
const threeAsItWas = () => ({
  name: "three-as-it-was",
  buildStart() {
    const file = (f: string) => read(`node_modules/three/src/${f}.js`);
    for (const { print, what, ours, of } of THREE_WAS) {
      const now = createHash("sha256")
        .update(of(file))
        .digest("hex")
        .slice(0, 12);
      if (now === print) continue;
      const news = `three.js has changed ${what}. Bring ${ours} in line with it, then set its print in THREE_WAS in vite.config.ts to "${now}".`;
      if (building) throw new Error(news);
      console.warn(news);
    }
  },
});

/** The service worker, with the files of this build (src/offline/sw.js). After gameName: the pages and the manifest are as they will be served. */
const offline = () => {
  let out = "";
  return {
    name: "offline",
    configResolved(c: { build: { outDir: string } }) {
      out = c.build.outDir;
    },
    writeBundle() {
      const hashed = (f: string) =>
        `/${f}?v=${createHash("sha1")
          .update(readFileSync(join(out, f)))
          .digest("hex")
          .slice(0, 10)}`;
      // (Not the home page's own, or a gift's: whoever plays has no use for their pictures. Nor three.js's copy of the texture
      // decoder: ours in /basis/ is the one asked for.)
      const built = readdirSync(join(out, "assets"))
          .filter((f) => !/^(home|holiday|gift|basis_transcoder)-/.test(f))
          .map((f) => `/assets/${f}`),
        served = Object.entries(assetHashes()).map(([f, h]) => `/${f}?v=${h}`);
      const sound = (u: string) => /^\/(sfx|voice)\/|\.mp3$/.test(u);
      // What runs the watch's voice: kept only for who turns it on, and what of it a new build keeps (src/offline/sw.js).
      const onDemand = (u: string) =>
        /^\/assets\/(watchVoiceWorker|espeakWorker|ort-)/.test(u);
      // What a game is played without: what makes mods of KSP's, and the mods' models that no part has, which only decorate.
      const parts = readdirSync("plugins", { withFileTypes: true })
        .map((d) => `plugins/${d.name}/parts`)
        .filter((d) => existsSync(d))
        .flatMap((d) => readdirSync(d).map((f) => read(`${d}/${f}`)))
        .join("\n");
      const rare = (u: string) => {
        const model = /^\/assets\/(.+)-[\w-]{8}\.glb$/.exec(u)?.[1];
        return model
          ? !parts.includes(`"${model}.glb"`)
          : /^\/assets\/(packWorker|webp_enc)|^\/basis\/basis_encoder/.test(u);
      };
      // What packs pictures, which a phone never does.
      const packs = (u: string) => u.startsWith("/basis/basis_encoder");
      const need = [
        ...built,
        ...served,
        ...[
          "manifest.webmanifest",
          "favicon-32.png",
          "icon-192.png",
          "icon-512.png",
        ].map(hashed),
      ];
      const pages = Object.fromEntries(
        [["/", "index"], ...PAGES.map((p) => [`/${p}`, p])].map(([at, f]) => [
          at,
          readFileSync(join(out, `${f}.html`), "utf8"),
        ]),
      );
      const lists: Record<string, unknown> = {
        __PAGES__: pages,
        __NEED__: need.filter((u) => !sound(u) && !rare(u) && !onDemand(u)),
        __MORE__: [...need.filter(sound), ...need.filter(rare)].filter(
          (u) => !onDemand(u) && !packs(u),
        ),
        __PACKS__: need.filter(packs),
        __SPEAKS__: need.filter(onDemand),
      };
      writeFileSync(
        join(out, "sw.js"),
        readFileSync(
          new URL("./src/offline/sw.js", import.meta.url),
          "utf8",
        ).replace(/__(PAGES|NEED|MORE|PACKS|SPEAKS)__/g, (k) =>
          JSON.stringify(lists[k]),
        ),
      );
    },
  };
};

/** This folder's worktree name, or none in the main folder. */
const worktree = /\/\.claude\/worktrees\/([^/]+)/.exec(
  fileURLToPath(new URL(".", import.meta.url)),
)?.[1];
/**
 * The dev server's port, so that every worktree has its own and none is written down: what the
 * app hands over (PORT, .claude/launch.json's autoPort), else 5173 in the main folder and in a
 * worktree a number worked out from its name (scripts elsewhere work out the same). --port still wins.
 */
const ownPort = () =>
  Number(process.env.PORT) ||
  (worktree
    ? 20000 +
      (parseInt(
        createHash("sha1").update(worktree).digest("hex").slice(0, 4),
        16,
      ) %
        9000)
    : 5173);

export default defineConfig(async ({ command }) => {
  building = command === "build";
  return {
    define: {
      // The mods' walled page, inside the game's own code: src/gate/walled.ts.
      __WALL__: JSON.stringify(
        command === "build"
          ? `<!doctype html><html><head></head><body><script>${await wallOnce()}</script></body></html>`
          : "",
      ),
      // Which commit this is, for the device report (src/app/deviceReport.ts) and the title.
      __BUILD__: JSON.stringify(commit()),
      __ASSET_HASHES__: JSON.stringify(
        command === "build" ? assetHashes() : {},
      ),
    },
    resolve: {
      // three.js addons (GLTFLoader, KTX2Loader) import 'three'; point that at the WebGPU
      // build so loaded models share classes with the renderer.
      alias: [
        {
          find: /^three$/,
          replacement: fileURLToPath(
            new URL(
              "./node_modules/three/build/three.webgpu.js",
              import.meta.url,
            ),
          ),
        },
      ],
    },
    // (the workers load the mods too, and take no plugins from below)
    worker: { format: "es", plugins: () => [bundleMod(), renamed()] },
    // A worktree's node_modules may be the main folder's, linked: its cache and Vite's lock stay its own.
    ...(worktree && { cacheDir: `node_modules/.vite-${worktree}` }),
    server: {
      port: ownPort(),
      // (building the app writes thousands of files there, and the game itself)
      watch: { ignored: ["**/app/src-tauri/**", "**/app/game/**"] },
      // With ONLINE set to a port, what is asked of the game's own address goes to a server there.
      ...(process.env.ONLINE && {
        proxy: Object.fromEntries(
          ["/api", "/auth"].map((p) => [
            p,
            {
              target: `http://localhost:${process.env.ONLINE}`,
              changeOrigin: true,
              ws: true,
              headers: { origin: `http://localhost:${process.env.ONLINE}` },
            },
          ]),
        ),
      }),
    },
    plugins: [
      isolated(),
      renamed(),
      bundleMod(),
      moddingSlash(),
      headsetSays(),
      gameName(),
      wallPage(),
      mainAhead(),
      frontAlone(),
      threeAsItWas(),
      offline(),
    ],
    build: {
      rolldownOptions: {
        // Flight school (src/school/) is in no file that everybody gets: it is asked for at an address of the online server's, which
        // gives it to members only. The deploy puts it there, and takes it out of what it serves itself.
        output: {
          chunkFileNames: (c: { moduleIds: string[] }) =>
            c.moduleIds.some((m) => m.includes("/src/school/"))
              ? "api/school/[name]-[hash].js"
              : "assets/[name]-[hash].js",
        },
        input: [
          "index.html",
          "wall.html",
          // The online part's, where it is there.
          ...["home.html", "gift.html", "move.html", "keep.html"].filter((f) =>
            existsSync(f),
          ),
          ...PAGES.map((p) => `${p}.html`),
          // The home page's, where there is one to show.
          ...(marks().has.trailer && existsSync("trailer.html")
            ? ["trailer.html"]
            : []),
          ...(marks().has.screenshots && existsSync("screenshots.html")
            ? ["screenshots.html"]
            : []),
        ],
      },
    },
  };
});
