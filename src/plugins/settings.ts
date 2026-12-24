/** settings.ts: what each mod keeps for itself in the player's browser, whatever world is played (ctx.settings). */
const LS = "spacerace.mods.settings.v1";
let all: Record<string, Record<string, any>> | null = null;
function read() {
  try {
    const x: unknown = JSON.parse(localStorage.getItem(LS) ?? "{}");
    if (x && typeof x === "object") return x as typeof all & object;
  } catch {
    /* private mode, or not JSON */
  }
  return {};
}
export function settingsOf(mod: string): Record<string, any> {
  all ??= read();
  const mine = all[mod];
  return mine && typeof mine === "object" ? mine : (all[mod] = {});
}
export function keepSettings() {
  try {
    localStorage.setItem(LS, JSON.stringify(all ?? {}));
  } catch {
    /* private mode, or full */
  }
}
