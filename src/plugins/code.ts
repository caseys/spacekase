/**
 * The code of a mod the player added: one script, ui.js, in plain JavaScript (there is no sim.js or parts.js any more:
 * physics is values and a module's work is asked of the same script). It is kept with the mod's JSON files, as text.
 *
 * It never runs on the page: each such mod has a wall of its own (src/gate/walled.ts), a worker inside a sandboxed
 * iframe, and reaches the game only through the gate, within what its plugin.json says it may ("can").
 * It is only ever handed over where no player can be logged in (kept.ts, takesCode).
 */
export const CODE = /^ui\.js$/;

/** Has this mod code, whether it says so or not? */
export const hasCode = (m: { files: string[]; data: object }) =>
  [...m.files, ...Object.keys(m.data)].some((f) => CODE.test(f));
