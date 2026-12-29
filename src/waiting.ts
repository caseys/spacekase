/**
 * waiting.ts: waiting for something without a clock that gives up in silence.
 * A clock can only say "it has hung"; whether it is slow is said by bytes that come, and whether the other side is gone by
 * whoever knows. Two ways, for the page, the sim's worker and the mod gate alike: it loads nothing of the game.
 *
 * - comes: a request that waits as long as bytes come.
 * - awake: a clock that does not count the time the page was held up (shaders, a busy computer, a hidden tab).
 * - stopped and came: for what is waited for with no clock of its own: the way out of it, and word that some has come.
 * - slow and cover: after SLOW of waiting the player is shown what is waited for, with a way on without it.
 */

/** ms between ticks of awake, and the most one tick counts. */
const TICK = 250;
/**
 * Calls late once ms have passed of time the page was awake: a page held still for 15 s has counted 250 ms of it, so
 * the answer that was waiting behind the hold-up is read first. again: start over (for progress, also once it has gone
 * off). off: never.
 */
export function awake(ms: number, late: () => void) {
  let left = ms;
  let last = 0;
  let tick: ReturnType<typeof setInterval> | undefined;
  const start = () => {
    clearInterval(tick);
    left = ms;
    last = performance.now();
    tick = setInterval(() => {
      const now = performance.now();
      left -= Math.min(now - last, TICK);
      last = now;
      if (left > 0) return;
      clearInterval(tick);
      tick = undefined;
      late();
    }, TICK);
  };
  start();
  return {
    again: start,
    off: () => {
      clearInterval(tick);
      tick = undefined;
    },
  };
}

/** ms (awake) in which nothing came, after which what is waited for has hung (shaders go by the same: render/ahead.ts). */
export const QUIET = 20_000;

/** Why comes gave up. Its message is for the log: the caller says it to the player in its own words. */
export class NotCome extends Error {
  constructor(
    /** never: no answer at all. cut: it stopped coming, at done of of (0: not said). refused: status. big: past most. stopped: by stop. */
    readonly kind: "never" | "cut" | "refused" | "big" | "stopped",
    readonly url: string,
    readonly done = 0,
    readonly of = 0,
    readonly status = 0,
  ) {
    super(
      `${url}: ${kind}${done || of ? ` at ${done} of ${of || "?"} bytes` : ""}${status ? ` (${status})` : ""}`,
    );
    this.name = "NotCome";
  }
}
interface Coming extends Omit<RequestInit, "signal"> {
  /** The caller's own way out. */
  stop?: AbortSignal;
  /** Bytes past which it is given up on: what the site says of its size isn't taken for it. */
  most?: number;
  /** Refused (not ok) still answers, for a caller that reads what the server said. */
  refusedToo?: boolean;
}

/**
 * A request that waits as long as bytes come: it gives up only after QUIET ms (awake) with none, and has no limit on the
 * whole. Throws NotCome.
 */
export async function comes(url: string, o: Coming = {}) {
  const { stop, most = Infinity, refusedToo, ...init } = o;
  const cut = new AbortController();
  let done = 0;
  let of = 0;
  let heard = false;
  const clock = awake(QUIET, () => cut.abort());
  const onStop = () => cut.abort();
  stop?.addEventListener("abort", onStop);
  if (stop?.aborted) cut.abort();
  const why = (e: unknown) =>
    stop?.aborted
      ? new NotCome("stopped", url, done, of)
      : e instanceof NotCome
        ? e
        : new NotCome(heard ? "cut" : "never", url, done, of);
  try {
    let r: Response;
    try {
      r = await fetch(url, { ...init, signal: cut.signal });
    } catch (e) {
      throw why(e);
    }
    heard = true;
    clock.again();
    came();
    of = Number(r.headers.get("content-length")) || 0;
    if (of > most) {
      void r.body?.cancel();
      throw new NotCome("big", url, 0, of);
    }
    const chunks: Uint8Array<ArrayBuffer>[] = [];
    if (r.body) {
      const reader = r.body.getReader();
      try {
        for (;;) {
          const x = await reader.read();
          if (x.done) break;
          chunks.push(x.value);
          done += x.value.length;
          clock.again();
          came();
          if (done > most) {
            void reader.cancel();
            throw new NotCome("big", url, done, of);
          }
        }
      } catch (e) {
        throw why(e);
      }
    }
    if (!r.ok && !refusedToo) throw new NotCome("refused", url, 0, 0, r.status);
    return {
      status: r.status,
      ok: r.ok,
      headers: r.headers,
      body: new Blob(chunks),
    };
  } finally {
    clock.off();
    stop?.removeEventListener("abort", onStop);
  }
}

const hearing = new Set<() => void>();
/** Some of what is waited for has come. */
export const came = () => hearing.forEach((f) => f());
/** f at each, till the returned way to stop is called. */
export function onCame(f: () => void) {
  hearing.add(f);
  return () => void hearing.delete(f);
}
/** Settles when stop says so: what a wait is raced against. */
export const stopped = (stop: AbortSignal) =>
  new Promise<void>((ok) => {
    if (stop.aborted) return ok();
    stop.addEventListener("abort", () => ok(), { once: true });
  });

/** ms (awake) of waiting before the player is shown what is waited for. A fast device sees nothing new. */
export const SLOW = 5000;
/** show once, if `till` is still unsettled after SLOW (awake). Returns the way to call it off. */
export function slow(till: Promise<unknown>, show: () => void) {
  const clock = awake(SLOW, show);
  const off = () => clock.off();
  void till.then(off, off);
  return off;
}
/** Something was gone on without, by the player's button or because it truly hung: said in the log, with how far it got. */
export const wentOn = (what: string, far = "") =>
  console.warn(`Went on without ${what}${far ? `: ${far}` : ""}`);

/**
 * The page over everything, before the game is there and while settings are taken up (#applying in index.html): a line,
 * a mark that moves while busy, and up to two buttons. public/applying.js puts it up from the first picture.
 */
export const cover = {
  show(on: boolean) {
    document.documentElement.classList.toggle("applying", on);
  },
  say(text: string, busy: boolean) {
    const root = document.getElementById("applying")!;
    root.querySelector("b")!.textContent = text;
    root.querySelector("small")?.remove();
    root.classList.toggle("busy", busy);
  },
  /** Lines under what it says, until it says something else. */
  list(lines: string[]) {
    const all = document.createElement("small");
    all.textContent = lines.join("\n");
    document.querySelector("#applying b")!.after(all);
  },
  /** Its buttons: the first is the main one. None: no buttons. */
  offer(ways: [label: string, act: () => void][]) {
    const buttons =
      document.querySelectorAll<HTMLButtonElement>("#applying button");
    buttons.forEach((b, i) => {
      const way = ways[i];
      b.hidden = !way;
      if (!way) return void (b.onclick = null);
      b.textContent = way[0];
      b.onclick = way[1];
    });
    if (ways.length) buttons[0]?.focus();
  },
};
