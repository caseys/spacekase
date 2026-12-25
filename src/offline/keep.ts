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
    if (!saving) active?.postMessage("more");
  } catch (e) {
    console.warn("The game can't be kept for playing offline", e);
  }
}
