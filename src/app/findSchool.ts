import { setSchool, type School } from "./school";

// As findOnline.ts does it: only main.ts imports this, and after the rest of the game. But nothing of it is fetched yet.
const [found] = Object.values(
  import.meta.glob<{ school: School }>("../school/index.ts"),
);
setSchool(found);
