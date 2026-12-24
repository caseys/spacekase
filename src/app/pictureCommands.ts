/**
 * pictureCommands.ts: a picture of what the player sees, for mods and AI agents: the scene alone, without the
 * panels over it.
 */
import type { Command } from "../plugins/api";

const WAIT = 3000; // ms for a frame to be drawn: the map and a paused game draw few

/**
 * The scene as it is drawn next. What WebGPU drew can be read only until the browser shows it: so just after the
 * game's own frame, which asked for this one before we did. A frame it left out is empty.
 */
async function drawn(
  from: HTMLCanvasElement,
  width: number,
): Promise<HTMLCanvasElement> {
  const to = document.createElement("canvas");
  to.width = Math.min(width, from.width);
  to.height = Math.round((to.width * from.height) / from.width);
  const c = to.getContext("2d", { willReadFrequently: true })!;
  const until = performance.now() + WAIT;
  while (performance.now() < until) {
    await new Promise(requestAnimationFrame);
    c.drawImage(from, 0, 0, to.width, to.height);
    if (
      c
        .getImageData(0, 0, to.width, to.height)
        .data.some((x, i) => i % 4 < 3 && x > 0)
    )
      return to;
  }
  throw new Error("Nothing is being drawn: is the game paused?");
}

export const pictureCommands = (canvas: HTMLCanvasElement): Command[] => [
  {
    name: "screenshot",
    rate: { perMinute: 20 },
    description:
      "A picture of what the player sees, without the panels: the ship, the builder, or the map if it is open. For showing, not for flying: the flight state says more. It is an MCP image; if your tools turn that into text, it is a very long one: take the picture with your browser instead.",
    readOnly: true,
    anywhere: true,
    input: {
      width: {
        type: "number",
        optional: true,
        min: 160,
        max: 1920,
        description: "Pixels; 800 if left out",
      },
    },
    run: async ({ width }) => {
      if (document.hidden)
        throw new Error("The game's tab is hidden, so nothing is drawn");
      const c = await drawn(canvas, (width as number) ?? 800);
      return { image: c.toDataURL("image/jpeg", 0.8) };
    },
  },
];
