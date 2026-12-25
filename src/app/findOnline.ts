import { setShared } from "../gate/before";
import { setOnline, type Online } from "./online";

// Only main.ts imports this, and last: the online part is built on the rest of the game, which has to be there first.
// A pattern that finds nothing is no error: that is how the folder can be missing.
const [found] = Object.values(
  import.meta.glob<{ online: Online }>("../online/index.ts", { eager: true }),
);
setOnline(found?.online);
// In the shared world no mod is asked whether something may be done (gate/before.ts).
setShared(() => !!found?.online.playing());
