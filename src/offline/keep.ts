/**
 * Once the game has loaded, what it needs to run without a connection is kept in the browser (sw.js). Only in builds:
 * a dev server's files change all the time.
 */
export async function keepOffline() {
  if (!import.meta.env.PROD) return;
  // The worlds are in the browser's storage, which it may clear when room is short unless it is asked not to. Firefox would ask the player.
  if (!navigator.userAgent.includes("Firefox")) {
    void navigator.storage?.persist?.().catch(() => {
      /* as it was */
    });
  }
  // (Inside the app the files are there anyway.)
  if (!("serviceWorker" in navigator) || !location.protocol.startsWith("http"))
    return;
  try {
    await navigator.serviceWorker.register("/sw.js");
    const { active } = await navigator.serviceWorker.ready;
    const saving = (navigator as { connection?: { saveData?: boolean } })
      .connection?.saveData;
    // (A phone never packs pictures, so it needn't keep what does.)
    if (!saving)
      active?.postMessage(
        matchMedia("(pointer: coarse)").matches ? "light" : "more",
      );
  } catch (e) {
    console.warn("The game can't be kept for playing offline", e);
  }
}
/** This page again, as it is on the server now: what was kept of this build goes first (sw.js). Only when the player asks for it. The worlds stay. */
export async function newestBuild(): Promise<never> {
  await dropKept();
  location.reload();
  return new Promise(() => {});
}
/** What was kept of this build for playing offline, so that the next load is the newest (app/updating.ts too). */
export async function dropKept() {
  try {
    if ("serviceWorker" in navigator)
      for (const r of await navigator.serviceWorker.getRegistrations())
        await r.unregister();
    await caches.delete("spacerace-files");
  } catch (e) {
    console.warn("What was kept for playing offline stays", e);
  }
}
