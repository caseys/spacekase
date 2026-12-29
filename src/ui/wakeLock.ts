/**
 * Keep the screen on while someone is playing (phones dim and lock fast, which also suspends the
 * game). Held from the first input and re-taken when the page comes back; let go after 10 minutes
 * without any input, so a forgotten tab can still sleep.
 */
const IDLE_MS = 10 * 60_000;
interface Sentinel {
  release(): Promise<void>;
  addEventListener(t: "release", f: () => void): void;
}
export function keepAwake() {
  const wl = (
    navigator as { wakeLock?: { request(t: "screen"): Promise<Sentinel> } }
  ).wakeLock;
  if (!wl) return;
  let lock: Sentinel | null = null;
  let pending = false;
  let lastInput = performance.now();
  const take = () => {
    if (lock || pending || document.visibilityState !== "visible") return;
    pending = true;
    wl.request("screen")
      .then((s) => {
        lock = s;
        s.addEventListener("release", () => {
          lock = null;
        });
      })
      .catch(() => {
        /* refused (no gesture yet, low power): try again on the next input */
      })
      .finally(() => {
        pending = false;
      });
  };
  const input = () => {
    lastInput = performance.now();
    take();
  };
  for (const ev of ["pointerdown", "keydown", "touchstart"] as const) {
    addEventListener(ev, input, { passive: true, capture: true });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") input();
  });
  setInterval(() => {
    if (lock && performance.now() - lastInput > IDLE_MS) {
      lock.release().catch(() => {});
      lock = null;
    }
  }, 30_000);
}
