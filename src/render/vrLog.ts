/**
 * What happens on the way into VR, step by step. A headset has no console to look at, and a page that dies there says
 * nothing. Each step is kept in this browser and shown at the foot of the page. It goes nowhere from here.
 */
const KEY = "spacerace.vrTry";
const FAILS = "spacerace.vrFails";
/** The latest steps, of this load and those before. */
const LOG = "spacerace.vrLog";
/** The steps of a WebGPU try under way, and those of the last one that failed: a page that dies can't say them itself. */
const TRAIL = "spacerace.vrGpuTrail";
const FAILED_TRAIL = "spacerace.vrGpuFail";
let trail: string[] | null = null;
const run = Math.random().toString(36).slice(2, 6);
/** A Quest's browser, or the page opened with ?vr. Here, where sound can ask too without bringing in the renderer. */
export const VR =
  navigator.userAgent.includes("OculusBrowser") ||
  new URLSearchParams(location.search).has("vr");
let line: HTMLElement | null = null;
let t0 = 0;
/** Told of each step, and after a try that failed of all that is kept. Nobody, unless a part of the game asks. */
export const listeners: ((lines: string[]) => void)[] = [];
const tell = (lines: string[]) => {
  for (const f of listeners) f(lines);
};
/** Start keeping the steps (null: the try went well, or is over). */
export function vrRecord(on: boolean) {
  trail = on ? [] : null;
  try {
    localStorage.removeItem(TRAIL);
  } catch {
    /* private mode */
  }
}
/** The try failed: keep its steps. why: for a page that died, and said nothing. */
export function vrFailed(why: string) {
  trail = null;
  try {
    const lines = JSON.parse(localStorage.getItem(TRAIL) ?? "[]") as string[];
    localStorage.setItem(
      FAILED_TRAIL,
      JSON.stringify({ lines: [...lines, why] }),
    );
    localStorage.removeItem(TRAIL);
  } catch {
    /* private mode */
  }
  tell(vrKept());
}
const read = <T>(key: string): T | null => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
};
/** What is kept: the last failed WebGPU try, and the latest steps. (Each load's name in front, to tell them apart.) */
export const vrKept = () => [
  ...(read<{ lines: string[] }>(FAILED_TRAIL)?.lines ?? []).map(
    (l) => `${run} failed WebGPU try, ${l}`,
  ),
  ...(read<string[]>(LOG) ?? []).map((l) => `${run} kept, ${l}`),
];
/** The last try's last step, if it never got as far as drawing: the page died, or was closed in despair. */
export const lastTry = (() => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
})();

/** Full tries that ended like that, ever: after two the safer way is kept to. */
export const failedTries = (() => {
  try {
    const n = +(localStorage.getItem(FAILS) ?? 0) + (lastTry ? 1 : 0);
    if (lastTry) {
      localStorage.setItem(FAILS, String(n));
      localStorage.removeItem(KEY);
    }
    return n;
  } catch {
    return 0;
  }
})();

export function vrSay(text: string) {
  line ??= document.body.appendChild(
    Object.assign(document.createElement("div"), { id: "vr-say" }),
  );
  line.textContent = text;
}
/** quiet: kept, not put on the page. */
export function vrStep(step: string, more = "", quiet = false) {
  t0 ||= performance.now();
  const text = `${step}${more ? `: ${more}` : ""}`;
  if (!quiet) vrSay(`VR ${text}`.slice(0, 220));
  const at = `+${((performance.now() - t0) / 1000).toFixed(1)}s ${text}`;
  if (trail) {
    trail.push(at.slice(0, 300));
    if (trail.length > 40) trail.splice(5, 1); // (how it began, and how it ended)
    try {
      localStorage.setItem(TRAIL, JSON.stringify(trail));
    } catch {
      /* private mode */
    }
  }
  try {
    const log = read<string[]>(LOG) ?? [];
    log.push(`${run} ${at}`.slice(0, 400));
    localStorage.setItem(LOG, JSON.stringify(log.slice(-80)));
  } catch {
    /* private mode, or full */
  }
  tell([`${run} ${at}`]);
}
/** The try has got this far (null: it draws, so it worked). */
export function vrAt(step: string | null) {
  try {
    if (step) localStorage.setItem(KEY, step);
    else localStorage.removeItem(KEY);
  } catch {
    /* private mode */
  }
}

/** A try has drawn for a while, in either way: what failed before it no longer counts. */
export function vrWorks() {
  vrAt(null);
  try {
    localStorage.removeItem(FAILS);
  } catch {
    /* private mode */
  }
}

/** What is in quotes is often a name the player typed: it stays here. */
const plain = (s: string) => s.replace(/"[^\n]*"|“[^\n]*”/g, '"…"');
const told = (x: unknown) =>
  x instanceof Error
    ? `${plain(x.message)} @ ${(x.stack ?? "")
        .split("\n")
        .filter((l) => !l.includes(x.message))
        .slice(0, 3)
        .map(plain)
        .join(" | ")}`
    : plain(String(x));

let left = 12;
let watching = false;
/** Errors too, the first few (again: the next few). */
export function watchVr() {
  left = 12;
  if (watching) return;
  watching = true;
  const met = (what: string, e: unknown) => {
    if (left-- > 0) vrStep(what, told(e));
  };
  const { error, warn } = console;
  const all = (a: unknown[]) => a.map(told).join(" ");
  console.error = (...a) => {
    error(...a);
    if (left > 0) {
      left--;
      vrStep("error", all(a));
    }
  };
  console.warn = (...a) => {
    warn(...a);
    if (left > 0) {
      left--;
      vrStep("warning", all(a), true); // (nothing the player can do)
    }
  };
  addEventListener("error", (e) => met("error", e.error ?? e.message));
  addEventListener("unhandledrejection", (e) => met("promise", e.reason));
  addEventListener("pagehide", () => vrStep("page goes"));
  document.addEventListener("visibilitychange", () =>
    vrStep("page is", document.visibilityState),
  );
}
