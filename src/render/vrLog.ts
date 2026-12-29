/**
 * What happens on the way into VR, step by step. A headset has no console to look at, and a page that dies there says
 * nothing. Each step is kept in this browser and shown at the foot of the page. It goes nowhere from here.
 */
const KEY = "spacerace.vrTry";
const FAILS = "spacerace.vrFails";
/** Set for one load: what went wrong, and how far down the next one starts. */
const DOWN_NEXT = "spacerace.vrSafeNext";
/** In front of the step of a try, by what it was made with; none: both eyes at once. */
const BY = {
  gpu: "WebGPU, ",
  warp: "Space Warp, ",
  multi: "Multipass, ",
  safe: "Safe, ",
  single: "",
};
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
/** What it was built from then: not what sends it now. */
const old = (l: string) => l.replace("s build: ", "s build of that load: ");
/** What is kept: the last failed WebGPU try, and the latest steps. (Each load's name in front, to tell them apart.) */
export const vrKept = () => [
  ...(read<{ lines: string[] }>(FAILED_TRAIL)?.lines ?? []).map(
    (l) => `${run} failed WebGPU try, ${old(l)}`,
  ),
  ...(read<string[]>(LOG) ?? []).map((l) => `${run} kept, ${old(l)}`),
];
/** The last try's last step, if it never got as far as drawing: the page died, or was closed in despair. */
export const lastTry = (() => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
})();

/** The error each step of the ladder last failed with, until a try draws: shown once there is no step left. */
const FAULTS = "spacerace.vrFaults";
type Rung =
  | "WebGPU"
  | "Space Warp"
  | "WebGL single pass"
  | "WebGL multipass"
  | "Safe mode";
const faults = () => {
  try {
    return JSON.parse(localStorage.getItem(FAULTS) ?? "{}") as Partial<
      Record<Rung, string>
    >;
  } catch {
    return {};
  }
};
/** keep: only where nothing better is known of that step. */
export function vrFault(rung: Rung, error: string, keep = false) {
  const all = faults();
  if (keep && all[rung]) return;
  all[rung] = error;
  try {
    localStorage.setItem(FAULTS, JSON.stringify(all));
  } catch {
    /* private mode */
  }
}
/** A short line for each. */
export const vrFaults = () =>
  Object.entries(faults()).map(([rung, error]) => {
    const line = `${rung}: ${error.replace(/\s+/g, " ")}`;
    return line.length > 100 ? `${line.slice(0, 99)}…` : line;
  });

/** That try was WebGPU's: it says nothing about the usual way of drawing. */
export const gpuTry = !!lastTry?.startsWith(BY.gpu);
/** It was with Space Warp: without it is next. */
export const warpTry = !!lastTry?.startsWith(BY.warp);

/** The last try had all left out already, and never drew: there is no step left. */
export const diedSafe = !!lastTry?.startsWith(BY.safe);
if (lastTry && !gpuTry) {
  const [rung, by]: [Rung, string] = diedSafe
    ? ["Safe mode", BY.safe]
    : warpTry
      ? ["Space Warp", BY.warp]
      : lastTry.startsWith(BY.multi)
        ? ["WebGL multipass", BY.multi]
        : ["WebGL single pass", BY.single];
  vrFault(rung, `never drew, last step "${lastTry.slice(by.length)}"`, true);
}

/** "multi": each eye by itself. "safe": and all else left out that may be too much for the headset. */
type Down = "multi" | "safe";
export function vrDownNext(to: Down) {
  try {
    localStorage.setItem(DOWN_NEXT, to);
    return true;
  } catch {
    return false; // (private mode)
  }
}
/** How far down this load starts, once: as the load before asked, or as its last try never drew. "": as chosen. */
export const down = ((): Down | "" => {
  const died =
    !lastTry || gpuTry || warpTry
      ? ""
      : diedSafe || lastTry.startsWith(BY.multi)
        ? "safe"
        : "multi";
  try {
    const told = localStorage.getItem(DOWN_NEXT);
    localStorage.removeItem(DOWN_NEXT);
    if (told === "safe" || died === "safe") return "safe";
    return told ? "multi" : died;
  } catch {
    return died;
  }
})();

/** Full tries that ended like that, since one last drew: for the log. */
export const failedTries = (() => {
  try {
    const n =
      +(localStorage.getItem(FAILS) ?? 0) + (lastTry && !gpuTry ? 1 : 0);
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
/** The commit it was built from (vite.config.ts): the first line of each load, so that a report says which version it was. */
declare const __BUILD__: string;
/** quiet: kept, not put on the page. */
export function vrStep(step: string, more = "", quiet = false) {
  if (!t0) {
    t0 = performance.now();
    vrStep("build", typeof __BUILD__ === "string" ? __BUILD__ : "?", true);
  }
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
/** All that is kept, told again: a step by itself is not passed on once a page has told many (online/headset.ts), and why a start failed must be. */
export const vrTellKept = () => tell(vrKept());
/** The try has got this far (null: it draws, so it worked). */
export function vrAt(step: string | null, by: keyof typeof BY = "single") {
  try {
    if (step) localStorage.setItem(KEY, BY[by] + step);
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
    localStorage.removeItem(FAULTS);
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
