import game from "../../game.json";
import { game as theGame } from "../title/front";
import { ask } from "./worlds";

/** Hands a link to the browser's own sharing where there is one, and otherwise copies it, and says so. True: it was copied. said: it is only copied, and this is said then. */
export async function shareLink(
  url: string,
  again = true,
  said = "",
): Promise<boolean> {
  if (navigator.share && !said) {
    try {
      await navigator.share({ title: game.name, url });
      return false;
    } catch (e) {
      if ((e as Error).name === "AbortError") return false; // they changed their mind
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    // (Before the game is there, on its title, nobody hears it: the title says so itself.)
    theGame?.say(
      said || "The link is copied: paste it where you write to them",
    );
    return true;
  } catch {
    // A browser only allows either right after a press, and the link may have taken a while.
    if (!again) window.prompt("Copy this link", url);
    else if (
      (await ask(
        "The link is ready",
        url,
        [said ? "Copy" : "Share", "Cancel"],
        { player: true },
      )) === 0
    )
      return shareLink(url, false, said);
    return false;
  }
}
