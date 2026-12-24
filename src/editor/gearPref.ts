const KEY = "spacecase.hideGear";
/** The builder's own choice, kept: show the launch tower and clamps round the ship, or only the ship. */
export const gear = {
  get shown() {
    return localStorage.getItem(KEY) !== "1";
  },
  toggle() {
    localStorage.setItem(KEY, gear.shown ? "1" : "0");
  },
};
