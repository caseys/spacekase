/**
 * pictureCommands.ts: what mods and AI agents can do with the view: a picture of what the player sees (the scene
 * alone, without the panels over it), and a shot of the ship from outside (shots/moments.ts shows it).
 */
import type { Command } from "../plugins/api";
import type { Vec3 } from "../sim/vec";
import { setPictured } from "../ui/column";
import { shots } from "./ctx";
import type { AskedShot } from "./shots/moments";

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

/** 1 to 8 of them. */
function list(v: unknown, name: string, what: string): unknown[] {
  const all = v as unknown[];
  if (all.length < 1 || all.length > 8)
    throw new Error(`"${name}" takes 1 to 8 ${what}`);
  return all;
}
const points = (v: unknown, name: string) =>
  list(v, name, "points").map((p) => {
    if (!Array.isArray(p) || p.length !== 3 || !p.every(Number.isFinite))
      throw new Error(`Each point of "${name}" is [ahead, up, side], in m`);
    if (Math.hypot(...(p as Vec3)) > 2000)
      throw new Error(`"${name}" has a point over 2000 m from the ship`);
    return p as Vec3;
  });
const lenses = (v: unknown) =>
  list(v, "fov", "numbers").map((n) => {
    if ((n as number) < 5 || (n as number) > 100)
      throw new Error(`"fov" must be from 5 to 100 degrees`);
    return n as number;
  });

const POINTS = { type: "array", items: { type: "number" } } as const;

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
      setPictured(true); // (centered, as with the column closed)
      try {
        const c = await drawn(canvas, (width as number) ?? 800);
        return { image: c.toDataURL("image/jpeg", 0.8) };
      } finally {
        setPictured(false);
      }
    },
  },
  {
    name: "shot",
    group: "show",
    rate: { perMinute: 6 },
    description:
      "A short cinematic shot: the player sees their ship from outside, with a camera you place, and then their own view again. It is shown at once or not at all: refused, with the reason, if the player turned money shots off or is busy (hands on the controls, a burn near, landing on engines, flying a plane, driving, a menu up), or within 20 seconds of the last one. Fast time warp drops for it and comes back. Points are [ahead, up, side] in meters from the ship's middle (side: positive is right), at most 2000 m away; the camera stays above the ground. Example: eye [[-20, 6, 12], [30, 4, 12]] flies past the ship.",
    input: {
      name: {
        type: "string",
        description: "What the shot is called, up to 40 characters",
      },
      seconds: {
        type: "number",
        min: 1,
        max: 10,
        description: "How long it holds",
      },
      eye: {
        type: "array",
        items: POINTS,
        description:
          "Where the camera is: 1 to 8 points [ahead, up, side], passed smoothly, evenly spaced over the time. One point: it stays still",
      },
      look: {
        type: "array",
        items: POINTS,
        optional: true,
        description: "What it looks at, points as eye; the ship if left out",
      },
      fov: {
        type: "array",
        items: { type: "number" },
        optional: true,
        description:
          "Field of view: 1 to 8 numbers, 5 to 100 degrees, evenly spaced over the time; the usual one if left out",
      },
      from: {
        type: "string",
        optional: true,
        enum: ["path", "ship"],
        description:
          "Which way the axes lie. path (if left out): ahead is the way the ship travels, level, and up is away from the planet. ship: ahead is its nose and up its top, turning with it",
      },
    },
    run: ({ name, seconds, eye, look, fov, from }, who) => {
      const title = name as string;
      if (!title || title.length > 40)
        throw new Error(`"name" takes 1 to 40 characters`);
      const why = shots.ask(
        {
          name: title,
          seconds: seconds as number,
          from: (from as AskedShot["from"]) ?? "path",
          eye: points(eye, "eye"),
          ...(look !== undefined && { look: points(look, "look") }),
          ...(fov !== undefined && { fov: lenses(fov) }),
        },
        who?.id ?? "",
      );
      if (why) throw new Error(why);
      return `Showing "${title}"`;
    },
  },
];
