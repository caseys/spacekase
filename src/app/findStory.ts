import { setStory, type Story } from "./story";

// As findOnline.ts does it: only main.ts imports this, and after the rest of the game.
const [found] = Object.values(
  import.meta.glob<{ story: Story }>("../story/index.ts", { eager: true }),
);
setStory(found?.story);
