/**
 * The service worker: the game without a connection. vite.config.ts fills in the lists and writes it to /sw.js, so
 * every build has its own. Nothing of the online world goes through here (/api, /auth), nor does the hand-over page (/move).
 *
 * A page comes from the network when there is one, so a deploy is seen at once, else from this file. Other files have a
 * hash in their address and never change: from the cache if they are there. A new worker waits until every tab of the old
 * one is closed, and only then throws away what its own build doesn't use, so a game being played keeps its files.
 */
const PAGES = __PAGES__; // path → html
const NEED = __NEED__; // what the game can't start or draw without: all of it, or this worker isn't installed
const MORE = __MORE__; // sound and voices, then decorations and what makes mods of KSP's: when the game has loaded, as far as it gets
const PACKS = __PACKS__; // what packs pictures: a phone never does
const CACHE = "spacerace-files",
  PATIENCE = 5000;
// The watch's voice and what runs it (audio/watchVoice.ts): fetched only by who turns it on, and kept as it comes, in a
// cache of its own. A new build keeps it but for what an earlier build ran it with, a new voice but for the one before, and
// it all goes when it is turned off.
const VOICE = "spacerace-tts",
  SPOKEN =
    /^\/(tts\/(?!voice\.json)|assets\/(watchVoiceWorker|espeakWorker|ort-)[^/]*$)/;
const SPEAKS = new Set(__SPEAKS__); // what of this build runs it
/** What of it is on its way from the network: stopped when it is turned off. */
const coming = new Set();
const all = new Set([...NEED, ...MORE, ...PACKS]);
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
      if (await caches.has(VOICE)) {
        const v = await caches.open(VOICE);
        for (const r of await v.keys()) {
          const at = pathOf(r.url);
          if (at.startsWith("/assets/") && !SPEAKS.has(at)) await v.delete(r);
        }
      }
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener("message", (e) => {
  if (e.data === "more" || e.data === "light")
    e.waitUntil(
      (filling ??= fill(e.data === "more" ? [...MORE, ...PACKS] : MORE)
        .catch(() => {
          /* the rest on another visit */
        })
        .finally(() => {
          filling = null;
        })),
    );
  else if (e.data === "voice off")
    e.waitUntil(
      (async () => {
        for (const stop of coming) stop.abort();
        coming.clear();
        await caches.delete(VOICE);
      })(),
    );
});

/** A new voice: what voice.json named before goes. */
async function newVoice(c, named) {
  const keep = new Set(Object.values(named));
  for (const r of await c.keys()) {
    const at = pathOf(r.url);
    if (at.startsWith("/tts/") && at !== "/tts/voice.json" && !keep.has(at))
      await c.delete(r);
  }
}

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
  // What is out now (src/app/updating.ts): only ever from the network.
  if (url.pathname === "/build.txt" || url.pathname === "/wire.txt") return;
  if (req.mode === "navigate") {
    const html = PAGES[url.pathname.replace(/(.)\/$/, "$1")];
    if (html) e.respondWith(page(req, html));
    return;
  }
  if (url.pathname === "/tts/voice.json") {
    // What the voice is now: the network's if there is one, else what was last said.
    e.respondWith(
      caches.open(VOICE).then(async (c) => {
        try {
          const r = await fetch(req);
          if (r.ok) {
            const named = r.clone().json();
            await c.put(req, r.clone());
            e.waitUntil(named.then((n) => newVoice(c, n)).catch(() => {}));
          }
          return r;
        } catch (err) {
          const kept = await c.match(req);
          if (kept) return kept;
          throw err;
        }
      }),
    );
    return;
  }
  if (SPOKEN.test(url.pathname)) {
    e.respondWith(
      caches.open(VOICE).then(async (c) => {
        const kept = await c.match(req, { ignoreVary: true });
        if (kept) return kept;
        const stop = new AbortController();
        coming.add(stop);
        const done = () => coming.delete(stop);
        try {
          const r = await fetch(req, { signal: stop.signal });
          if (
            r.status === 200 &&
            !r.headers.get("content-type")?.includes("text/html")
          )
            e.waitUntil(
              c
                .put(req, r.clone())
                .catch(() => {})
                .finally(done),
            );
          else done();
          return r;
        } catch (err) {
          done();
          throw err;
        }
      }),
    );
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
