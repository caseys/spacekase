/**
 * Wall trial (development only): plan 4.3 items 1 and 2. A worker inside a sandboxed iframe
 * (sandbox="allow-scripts", no allow-same-origin) tries storage, cookies and requests, then
 * both sides time message batches page <-> iframe <-> worker.
 */

const out = document.getElementById("out") as HTMLPreElement;

// Runs inside the iframe: starts the worker from a blob and relays both ways.
const frameCode = `
const workerCode = ${JSON.stringify(
  `
const post = (m) => postMessage(m);
async function probe(name, fn) {
  try { await fn(); return [name, "yes"]; } catch (e) { return [name, "no (" + (e && e.name || e) + ")"]; }
}
onmessage = async (e) => {
  const m = e.data;
  if (m.t === "probe") {
    const r = [];
    r.push(await probe("localStorage", () => { localStorage.setItem("x", "1"); }));
    r.push(await probe("IndexedDB", () => new Promise((ok, no) => {
      const q = indexedDB.open("wall"); q.onsuccess = ok; q.onerror = () => no(q.error);
    })));
    r.push(await probe("document.cookie", () => { document.cookie; }));
    r.push(await probe("fetch own origin", () => fetch(m.own, { mode: "no-cors" })));
    r.push(await probe("fetch other origin", () => fetch("https://example.com/", { mode: "no-cors" })));
    r.push(await probe("WebSocket other origin", () => new Promise((ok, no) => {
      const s = new WebSocket("wss://echo.websocket.org/"); s.onopen = ok; s.onerror = () => no("refused");
    })));
    r.push(await probe("importScripts other origin", () => { importScripts("https://example.com/x.js"); }));
    r.push(await probe("eval", () => { (0, eval)("1"); }));
    r.push(["self.origin", String(self.origin)]);
    post({ t: "probe", r });
  } else if (m.t === "in") {
    if (++count === m.n) { count = 0; post({ t: "in" }); }
  } else if (m.t === "out") {
    for (let i = 0; i < m.n; i++) post({ t: "o", d: m.d });
  }
};
let count = 0;
`,
)};
const w = new Worker(URL.createObjectURL(new Blob([workerCode])));
w.onmessage = (e) => parent.postMessage(e.data, "*");
w.onerror = (e) => parent.postMessage({ t: "error", msg: String(e.message) }, "*");
onmessage = (e) => w.postMessage(e.data);
parent.postMessage({ t: "ready" }, "*");
`;

const iframe = document.createElement("iframe");
iframe.setAttribute("sandbox", "allow-scripts");
iframe.style.display = "none";
// The rule slice 4 gives the walled page by header: nothing may be fetched; the worker (from a blob) inherits it.
// ?open leaves it out, to see what the sandbox alone stops.
const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:">`;
const ruled = !new URLSearchParams(location.search).has("open");
iframe.srcdoc = `${ruled ? CSP : ""}<script>${frameCode}</script>`;

let handler: ((d: { t: string; [k: string]: unknown }) => void) | null = null;
window.addEventListener("message", (e) => {
  if (e.source === iframe.contentWindow) handler?.(e.data);
});
const toWorker = (m: unknown) => iframe.contentWindow!.postMessage(m, "*");
const next = (t: string) =>
  new Promise<{ t: string; [k: string]: unknown }>((ok, no) => {
    const timer = setTimeout(
      () => no(new Error("timeout waiting for " + t)),
      15000,
    );
    handler = (d) => {
      if (d.t === "error") {
        clearTimeout(timer);
        no(new Error(String(d.msg)));
      } else if (d.t === t) {
        clearTimeout(timer);
        ok(d);
      }
    };
  });

async function run() {
  const lines: string[] = [];
  const show = () => (out.textContent = lines.join("\n"));
  const ready = next("ready");
  document.body.appendChild(iframe);
  await ready;
  lines.push("worker starts in sandboxed iframe: yes");
  lines.push(
    `network rule (CSP) on the iframe: ${ruled ? "yes" : "no (?open)"}`,
  );
  lines.push(`page can reach worker: yes`);
  lines.push("");
  lines.push("From inside the worker, can it use:");
  const p = next("probe");
  toWorker({ t: "probe", own: location.origin + "/" });
  const probe = (await p).r as [string, string][];
  for (const [k, v] of probe) lines.push(`  ${k}: ${v}`);
  show();

  const small = { a: 1, b: "x", c: [1, 2, 3] };
  const large = "x".repeat(100_000);
  const bench = async (label: string, n: number, d: unknown) => {
    // page -> worker (through the iframe): n messages, worker answers once all arrived.
    const done = next("in");
    let t0 = performance.now();
    for (let i = 0; i < n; i++) toWorker({ t: "in", n, d });
    await done;
    const a = performance.now() - t0;
    // worker -> page: worker sends n messages, page counts them.
    const b = await new Promise<number>((ok, no) => {
      let c = 0;
      const timer = setTimeout(() => no(new Error("timeout out")), 15000);
      t0 = performance.now();
      handler = (m) => {
        if (m.t === "o" && ++c === n) {
          clearTimeout(timer);
          ok(performance.now() - t0);
        }
      };
      toWorker({ t: "out", n, d });
    });
    lines.push(
      `  ${label}: page->worker ${a.toFixed(1)} ms, worker->page ${b.toFixed(1)} ms`,
    );
    show();
  };
  lines.push("");
  lines.push("Times (ms):");
  await bench("1000 small", 1000, small);
  await bench("100 large (100 KB)", 100, large);
  show();
}

run().catch((e) => {
  out.textContent += "\nfailed: " + (e?.message ?? e);
});
