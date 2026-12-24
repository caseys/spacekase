/** The most a ship may have, whether it is built here, read from a file or sent by another player. */
export const SHIP_LIMITS = {
  name: 40, // characters
  parts: 500,
  stands: 64, // kinds of modded part among them
  marks: 200, // parts said to be broken off, and to be open
  stretches: 24, // of its course
  ties: 8, // ships it is docked to
  berth: 500, // m it can be from the orbit it shares with them
};
