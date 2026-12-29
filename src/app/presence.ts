/**
 * presence.ts: where the player is, in one answer.
 *
 * Each state is registered by the piece that has it, from the function that starts that piece: how to tell that it is
 * on, how to leave it, and which others can't go on beside it. Nothing of theirs is kept here, and nothing calls a
 * state's leave() from here yet.
 *
 * Who uses it: screens.ts asks where() for the address.
 */

/**
 * Every state. More than one can be on at once (a map is over a flight): where() takes the first here, so what covers
 * the rest comes first. The builder and what is over it come before the flight's, which can linger behind it.
 */
const STATES = [
  "title",
  "infra", // the launch site, from the builder
  "sites", // the map, choosing the place of a new launch site
  "map", // looked at from the builder
  "flightMap",
  "ships", // choosing one to launch or open
  "builder",
  "tunnel", // beaming in or out
  "shot", // a money shot, or a scene of the game's own
  "scene", // somebody going in or out
  "vrMap", // the headset's map room
  "outside", // spacewalk or on foot
  "afloat", // out of the seat, inside
  "cockpit",
  "riding", // in another player's ship
  "pad", // flight from outside, of a ship that hasn't left
  "flight", // flight from outside
] as const;
export type State = (typeof STATES)[number];

interface Presence {
  name: State;
  is(): boolean;
  /** Its own way out. None: only the player, or what it is waiting for, ends it. */
  leave?(): void;
  /** The states that are left when this one begins. */
  not?: readonly State[];
}

const pieces = new Map<State, Presence>();

/** Again under the same name: the later one counts. */
export function register(p: Presence) {
  pieces.set(p.name, p);
}

/** The state on top; undefined: nothing has started yet. */
export function where(): State | undefined {
  return STATES.find((s) => pieces.get(s)?.is());
}
