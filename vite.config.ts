import { build, defineConfig, runnerImport } from "vite";
import { fileURLToPath } from "node:url";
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
        out[relative(root, p)] = createHash("sha1")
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
  "default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; base-uri 'none'; frame-ancestors 'self'";

/** The wall page's script: src/wall/frame.ts bundled, as it goes between <script> and </script>. */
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
const wallHash = async () =>
  `'sha256-${createHash("sha256")
    .update(await wallScript())
    .digest("base64")}'`;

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

/** /modding/ is the same page as /modding, and so for /agents and /trailer, as it is on Cloudflare; and /gift/ with any code after it (deploy/worker.js). */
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
        ?.replace(/^\/(modding|agents|trailer)\/?(?=\?|$)/, "/$1.html")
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
  /** Where the desktop app is to be downloaded. */
  app?: string;
  /** Where money can be given for work on the open source game. */
  donate?: string;
  /** The invitation to the Discord server, to talk about the game. */
  discord?: string;
  /** Chrome's token for the WebMCP trial (plugins/agent). */
  trial?: string;
  // Only where there is an online world:
  sandbox?: string;
  online?: string;
  before?: string[];
  policies: { owner: string; contact: string; dated: string };
};
/** The privacy page and the terms are drafts until it is known who stands behind them. */
const { owner, contact, dated } = game.policies,
  agreed = !!(owner && contact && dated);
/** The pages beside the game, by their address. */
const shared = game.online || game.host;
/** Where worlds of one's own are, and so where those of other addresses go (move.html). */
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
    ["Basis Universal", "Unpacks textures", "basis"],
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
    if (!own)
      throw new Error(
        `${name} has no license file: say what it is in vite.config.ts`,
      );
    libraries.set(name, read(`${at}/${own}`));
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
const gameName = () => {
  // What a mod sees (modding.html's reference, MODDING.md's, mod.d.ts) is made from the code each time it is served, and once for a build.
  let building = false;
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
      .replaceAll("%SLUG%", game.name.toLowerCase().replace(/\W+/g, "-"))
      .replaceAll("%NAME%", game.name)
      .replaceAll("%HOST%", game.host)
      .replaceAll("%TITLE%", `${game.title[0]}<span>${game.title[1]}</span>`)
      .replaceAll("%SANDBOX%", sandbox)
      .replaceAll("%ONLINE%", shared)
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
      // (trailer, gallery and media, which is either, are the home page's: scripts/media.mjs)
      .replace(
        /<!-- (source|app|donate|discord|trial|loop|trailer|gallery|media) -->(.*?)(?:<!-- no \1 -->(.*?))?<!-- \/\1 -->/gs,
        (
          _,
          what: "source" | "app" | "donate" | "discord" | "trial" | keyof Has,
          is: string,
          soon = "",
        ) =>
          (
            what === "loop" ||
            what === "trailer" ||
            what === "gallery" ||
            what === "media"
              ? home.has[what]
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
      .replaceAll("%APP%", game.app ?? "")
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
    if (f === "_headers") return s.replace("%WALLHASH%", await wallHash());
    return f === "agents/MODDING.md" ? put(s, (await docs()).md) : s;
  };
  /** The online part has a title screen of its own, where it is there. */
  const titled = (html: string) =>
    existsSync("src/online/title.html")
      ? html
          .replace(/<!-- title -->.*<!-- \/title -->/s, () =>
            read("src/online/title.html"),
          )
          .replace(
            "</head>",
            '  <link rel="stylesheet" href="/src/online/title.css" />\n</head>',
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
      image = at(film?.POSTER ?? "/share.jpg");
    const tags = [
      `<link rel="canonical" href="${url}" />`,
      ...Object.entries({
        type: film ? "video.other" : "website",
        site_name: game.name,
        title,
        description: about,
        url,
        image,
        "image:width": film?.FILMWIDTH ?? "1200",
        "image:height": film?.FILMHEIGHT ?? "630",
        "image:alt": film
          ? `A moment of the ${game.name} trailer`
          : `A rocket in ${game.name}`,
        ...(film && {
          video: at(film.HD),
          "video:type": "video/mp4",
          "video:width": film.FILMWIDTH,
          "video:height": film.FILMHEIGHT,
        }),
      }).map(([k, v]) => `<meta property="og:${k}" content="${v}" />`),
      '<meta name="twitter:card" content="summary_large_image" />',
    ];
    if (film)
      tags.push(
        `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "VideoObject", name: title, description: about, thumbnailUrl: image, uploadDate: film.DAY, duration: `PT${film.SECONDS}S`, contentUrl: at(film.HD) })}</script>`,
      );
    if (path === (existsSync("home.html") ? "/home.html" : "/index.html"))
      tags.push(
        // The name search engines show above the address, and what the game is.
        `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "WebSite", name: game.name, url })}</script>`,
        `<script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": ["VideoGame", "WebApplication"], name: game.name, description: about, url, image, genre: "Simulation", applicationCategory: "GameApplication", gamePlatform: "Web browser", operatingSystem: "Any", playMode: ["SinglePlayer", "MultiPlayer"], offers: [{ "@type": "Offer", name: "On your own", price: "0", priceCurrency: "USD" }, ...(game.online ? [{ "@type": "Offer", name: "Online, a month", price: "2.99", priceCurrency: "USD" }] : [])] })}</script>`,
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
        // (These pages have rules of their own: the wall's is in wallPage. The online server answers for itself.)
        if (
          /^\/((wall|keep|move)(\.html)?(\?|$)|api\/|auth\/)/.test(
            req.url ?? "",
          )
        )
          return next();
        if (!rule || req.headers.accept?.includes("text/html"))
          rule = filled("_headers").then((h) => {
            const is = /Content-Security-Policy: (.*)/.exec(h)![1];
            // (as deploy/worker.js adds it: the question whether somebody is a person)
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
      // (Not the home page's own, or a gift's: whoever plays has no use for their pictures.)
      const built = readdirSync(join(out, "assets"))
          .filter((f) => !/^(home|holiday|gift)-/.test(f))
          .map((f) => `/assets/${f}`),
        served = Object.entries(assetHashes()).map(([f, h]) => `/${f}?v=${h}`);
      const sound = (u: string) => /^\/(sfx|voice)\/|\.mp3$/.test(u);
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
        __NEED__: need.filter((u) => !sound(u)),
        __MORE__: need.filter(sound),
      };
      writeFileSync(
        join(out, "sw.js"),
        readFileSync(
          new URL("./src/offline/sw.js", import.meta.url),
          "utf8",
        ).replace(/__(PAGES|NEED|MORE)__/g, (k) => JSON.stringify(lists[k])),
      );
    },
  };
};

export default defineConfig(({ command }) => ({
  define: {
    __ASSET_HASHES__: JSON.stringify(command === "build" ? assetHashes() : {}),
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
  worker: { format: "es" },
  server: {
    // (building the app writes thousands of files there, and the game itself)
    watch: { ignored: ["**/app/src-tauri/**", "**/app/game/**"] },
    // npm run online: the game together with the online server, on this computer.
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
  plugins: [moddingSlash(), gameName(), wallPage(), offline()],
  build: {
    rolldownOptions: {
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
      ],
    },
  },
}));
