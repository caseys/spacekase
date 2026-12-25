/**
 * The service worker: the game without a connection. vite.config.ts fills in the three lists and writes it to /sw.js, so
 * every build has its own. Nothing of the online world goes through here (/api, /auth), nor does the hand-over page (/move).
 *
 * A page comes from the network when there is one, so a deploy is seen at once, else from this file. Other files have a
 * hash in their address and never change: from the cache if they are there. A new worker waits until every tab of the old
 * one is closed, and only then throws away what its own build doesn't use, so a game being played keeps its files.
 */
const PAGES = __PAGES__; // path → html
const NEED = __NEED__; // what the game can't start or draw without: all of it, or this worker isn't installed
const MORE = __MORE__; // sound and voices, then decorations and what makes mods of KSP's: when the game has loaded, as far as it gets
const CACHE = "spacerace-files",
  PATIENCE = 5000;
const all = new Set([...NEED, ...MORE]);
/** Asked for without its hash, as the icons and the texture decoder are. */
const plain = new Map(
  [...all].filter((u) => u.includes("?v=")).map((u) => [u.split("?")[0], u]),
);
const pathOf = (url) => {
  const u = new URL(url);
  return u.pathname + u.search;
};

/** Get the ones that aren't kept yet, a few at a time. Throws at the first that can't be had. */
async function fill(urls) {
  const c = await caches.open(CACHE),
    have = new Set((await c.keys()).map((r) => pathOf(r.url))),
    todo = urls.filter((u) => !have.has(u));
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let u; (u = todo.shift());) {
        const r = await fetch(u);
        // For a file it doesn't have, the server may answer with the game's page.
        if (
          r.status !== 200 ||
          r.headers.get("content-type")?.includes("text/html")
        ) {
          todo.length = 0;
          throw new Error(`${u}: ${r.status}`);
        }
        await c.put(u, r);
      }
    }),
  );
}
let filling = null;

self.addEventListener("install", (e) => e.waitUntil(fill(NEED)));
self.addEventListener("activate", (e) =>
  e.waitUntil(
    (async () => {
      const c = await caches.open(CACHE);
      for (const r of await c.keys())
        if (!all.has(pathOf(r.url))) await c.delete(r);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("message", (e) => {
  if (e.data === "more")
    e.waitUntil(
      (filling ??= fill(MORE)
        .catch(() => {
          /* the rest on another visit */
        })
        .finally(() => {
          filling = null;
        })),
    );
});

async function page(req, html) {
  const kept = () =>
    new Response(html, {
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  const slow = new Promise((ok) => setTimeout(ok, PATIENCE));
  try {
    const r = await Promise.race([fetch(req), slow]);
    return r && r.status < 500 ? r : kept();
  } catch {
    return kept();
  }
}
self.addEventListener("fetch", (e) => {
  const { request: req } = e,
    url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;
  if (req.mode === "navigate") {
    const html = PAGES[url.pathname.replace(/(.)\/$/, "$1")];
    if (html) e.respondWith(page(req, html));
    return;
  }
  const at = url.pathname + url.search,
    key = all.has(at) ? at : plain.get(at);
  if (key)
    e.respondWith(
      caches
        .open(CACHE)
        .then((c) => c.match(key, { ignoreVary: true }))
        .catch(() => null)
        .then((r) => r ?? fetch(req)),
    );
});
