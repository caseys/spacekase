/** Does a world of your own stand still while the game isn't on screen (another tab, a locked phone)? Shared worlds never do. */
const KEY = "spacerace.pauseHidden.v1";
let on = (() => {
  try {
    return localStorage.getItem(KEY) !== "0";
  } catch {
    return true;
  }
})();
export const pausesHidden = () => on;
export function setPausesHidden(v: boolean) {
  on = v;
  try {
    localStorage.setItem(KEY, v ? "1" : "0");
  } catch {
    /* private mode */
  }
}
