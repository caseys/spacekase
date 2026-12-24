/**
 * types.ts: the two lists of types that every file of entries adds to, so that a new entry needs no line anywhere else.
 *
 * What it is for: `Values` (what a mod sets, by name) and `News` (what a mod is told, by name) are made from the entries'
 * own shapes (src/gate/shape.ts). Each file that holds entries adds its own in the file itself, by declaration merging:
 *   declare module "./types" { interface Values extends ValuesOf<typeof mine> {} }
 * A file of values or news starts that way, and nothing else is written. Both stay empty here.
 */
/**
 * Values for `p.set`, by name: what each takes. Made from the shapes of the entries that check them (src/gate, every file
 * that adds one), so a value is written once. null takes one back. Lists of rows, lines, tabs, pages and actions are added to
 * the game's own, every mod's together; the rest is the newest mod's.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface Values {}
/** The info of each news, by gate name. */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface News {}
