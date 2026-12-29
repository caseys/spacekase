import type { FromFrame, ToFrame } from "./wire";
import { surface } from "../gate/surface";
import { wallParts } from "./ctx";
import { layer, strip } from "./worker";

/**
 * The walled page (wall.html), opened by the game in `<iframe sandbox="allow-scripts">` and sent with a rule by header
 * that lets it fetch nothing (plan 4.1). It starts the mod's worker from a text (the thin layer, then the mod's code) and
 * carries messages between the game page and the worker, both ways. It keeps nothing of its own.
 */
/** An address that starts a worker with this text. Safari starts none from a blob in here, as the game's page is cross-origin isolated; Chrome none from an address of more than 2 MB. */
const inBlob = (text: string) => URL.createObjectURL(new Blob([text]));
const inAddress = (text: string) =>
  `data:text/javascript;charset=utf-8,${encodeURIComponent(text)}`;
let addressOf = inBlob;
let worker: Worker | undefined;

/** Bytes in one message, of words and structure, and of buffers and pictures: past these it isn't a mistake. (The host refuses far less, and says so to the mod.) */
const MOST_PLAIN = 10e6;
const MOST_BINARY = 300e6;
/** And in a second, for three in a row. */
const PLAIN_SECOND = 20e6;
const BINARY_SECOND = 600e6;
/** Messages in one second that nobody sends who goes through the layer. */
const MOST_MESSAGES = 5000;
/** What a message weighs: [words and structure, buffers and pictures]. It stops past the limits, so that weighing can't be made slow. */
function weigh(message: unknown): [number, number] {
  let plain = 0;
  let binary = 0;
  const todo = [message];
  while (todo.length && plain <= MOST_PLAIN && binary <= MOST_BINARY) {
    const v = todo.pop();
    plain += 8;
    if (typeof v === "string") plain += v.length;
    if (typeof v !== "object" || v === null) continue;
    if (ArrayBuffer.isView(v) || v instanceof ArrayBuffer)
      binary += v.byteLength;
    else if (v instanceof ImageBitmap) binary += 4 * v.width * v.height;
    else if (v instanceof Blob) binary += v.size;
    else {
      const keys = v instanceof Map || v instanceof Set ? [] : Object.keys(v);
      const size = v instanceof Map || v instanceof Set ? v.size : keys.length;
      plain += 8 * size;
      if (plain > MOST_PLAIN) break;
      if (v instanceof Map) for (const [k, x] of v) todo.push(k, x);
      else if (v instanceof Set) todo.push(...v);
      else
        for (const k of keys) {
          plain += k.length;
          todo.push((v as Record<string, unknown>)[k]);
        }
    }
  }
  return [plain, binary];
}
let second = 0;
let sum = [0, 0, 0];
let over = 0;
/** Why the mod is to be stopped for what it sends, or null. */
function flood(message: unknown): string | null {
  const [plain, binary] = weigh(message);
  if (plain > MOST_PLAIN || binary > MOST_BINARY)
    return "It sent a message far too big to take";
  const heavy = () => sum[1] > PLAIN_SECOND || sum[2] > BINARY_SECOND;
  const now = Math.floor(performance.now() / 1000);
  if (now !== second) {
    over = heavy() && now === second + 1 ? over + 1 : 0;
    second = now;
    sum = [0, 0, 0];
  }
  sum = [sum[0] + 1, sum[1] + plain, sum[2] + binary];
  // (one or two such seconds may be what waited while the page was held up)
  return sum[0] > MOST_MESSAGES || (over >= 2 && heavy())
    ? "It sent far more than the game can take"
    : null;
}
/** Ended for what it sent: nothing starts here again. */
let ended = false;
const up = (m: FromFrame) => parent.postMessage(m, "*");

window.addEventListener("message", (e) => {
  if (e.source !== parent) return;
  const m = e.data as ToFrame;
  if (m.type === "load") {
    if (worker || ended) return;
    const head = `(${layer.toString()})(${JSON.stringify({ id: m.id, can: m.can })});\n${wallParts(surface)}(${strip.toString()})(self);\n`;
    // The mod's code comes after the head, so its lines are counted from there; the last line says it ran to its end.
    const before = head.split("\n").length - 1;
    const lineOf = (stack?: string) => {
      for (const [, n] of (stack ?? "").matchAll(/:(\d+):\d+/g))
        if (Number(n) > before) return Number(n) - before;
      return undefined;
    };
    let ran = false;
    worker = new Worker(
      addressOf(
        `${head}${m.code}\n;self.postMessage({ type: "ran" });\n//# sourceURL=mod.js`,
      ),
    );
    worker.onmessage = (w) => {
      const x = w.data;
      if (!worker) return;
      // Weighed here, where it can hold up only this page: the game's never gets it.
      const why = flood(x);
      if (why) {
        worker.terminate();
        worker = undefined;
        ended = true;
        return up({ type: "flood", why });
      }
      if (x?.type === "ran") ran = true;
      else if (x?.type === "fail")
        up({
          type: "fail",
          why: String(x.why),
          doing: x.doing,
          line: lineOf(x.stack),
        });
      else if (x?.type === "batch" || x?.type === "pong") up(x as FromFrame);
    };
    worker.onerror = (w) => {
      w.preventDefault();
      up({
        type: "fail",
        why: w.message || "The mod's code failed to start",
        line: w.lineno > before ? w.lineno - before : undefined,
        doing: ran ? "a timer" : "starting",
        never: !ran,
      });
    };
  } else worker?.postMessage(m);
});
// Does a blob do? Asked with one that only says so.
const probe = new Worker(inBlob("postMessage(0)"));
const ready = () => {
  probe.terminate();
  up({ type: "ready" });
};
probe.onmessage = ready;
probe.onerror = (e) => {
  e.preventDefault();
  addressOf = inAddress;
  ready();
};
