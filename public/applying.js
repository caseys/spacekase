/* global document */
// The page is loaded again to take up settings (src/app/applying.ts): it says so from its first picture, with no title before it.
try {
  if (sessionStorage.getItem("spacerace.applying"))
    document.documentElement.classList.add("applying");
} catch {
  // private mode
}
