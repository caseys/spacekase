import type { CrewMember } from "../crew/roster";
import { CALM, type Expression } from "./crewSkin";
import type { Mood } from "./crewModel";

/**
 * What a face does in its little moving picture (editor/thumbs.ts films it, ui/face.ts plays it): a few seconds that
 * end where they began. Everyone has a resting face of their own, by their role and a little by who they are.
 */
export const FILM = { frames: 54, rate: 12, size: 160, across: 8 };

const seed = (id: string) => {
  let h = 7;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
};
const REST: Record<CrewMember["role"], Partial<Expression>> = {
  pilot: { smile: 0.7, smirk: 0.5, squint: 0.3, brow: 0.1 },
  engineer: { smile: 0.4, smirk: -0.4, squint: 0.2, knit: 0.25 },
  scientist: { smile: 0.4, brow: 0.4, lids: 1.06 },
  commander: { smile: 0.2, lids: 0.9, squint: 0.2 },
  cadet: { smile: 0.8, open: 0.25, brow: 0.4, lids: 1.1, squint: 0.2 },
};
/** A mood: how the face is, what it breaks into for a moment, when (from, to, as shares of the film), and where it looks: [from, x, y]. */
interface Act {
  be: Partial<Expression>;
  then: Partial<Expression>;
  at: [number, number];
  look: [number, number, number][];
  nod: number;
  shake: number;
}
const ACTS: Record<Mood, (rest: Expression) => Act> = {
  calm: (r) => ({
    be: {},
    then: {
      smile: Math.min(1, r.smile + 0.4),
      brow: r.brow + 0.5,
      squint: r.squint + 0.25,
    },
    at: [0.7, 0.93],
    look: [
      [0, 0, 0],
      [0.16, -0.8, 0.1],
      [0.36, 0, 0],
      [0.5, 0.8, 0.35],
      [0.66, 0, 0],
    ],
    nod: 0,
    shake: 0,
  }),
  happy: () => ({
    be: { smile: 0.9, open: 0.4, squint: 0.5, brow: 0.4, knit: 0 },
    then: { smile: 1, open: 0.8, squint: 0.8, brow: 0.8 },
    at: [0.35, 0.72],
    look: [
      [0, 0, 0],
      [0.2, 0.6, 0.2],
      [0.4, 0, 0],
      [0.78, -0.6, 0.1],
      [0.92, 0, 0],
    ],
    nod: 0.05,
    shake: 0,
  }),
  focus: () => ({
    be: {
      smile: 0,
      open: 0,
      lids: 0.78,
      squint: 0.4,
      knit: 0.9,
      brow: -0.3,
      smirk: 0.2,
    },
    then: { smirk: -0.6, lids: 0.68, knit: 1 },
    at: [0.45, 0.75],
    look: [
      [0, 0, -0.2],
      [0.18, -0.7, -0.8],
      [0.4, 0.5, -0.8],
      [0.6, 0, 0.3],
      [0.85, 0, -0.2],
    ],
    nod: 0,
    shake: 0,
  }),
  panic: () => ({
    be: {
      smile: -0.5,
      open: 0.6,
      lids: 1.35,
      brow: 0.9,
      knit: -1,
      squint: 0,
      smirk: 0,
    },
    then: { smile: 0.1, open: 1, lids: 1.45, brow: 1 },
    at: [0.3, 0.7],
    look: [
      [0, 0, 0],
      [0.1, -0.9, 0],
      [0.22, 0.9, 0.2],
      [0.36, -0.5, 0.5],
      [0.5, 0.7, -0.3],
      [0.64, -0.9, 0],
      [0.8, 0.4, 0.3],
      [0.92, 0, 0],
    ],
    nod: 0.02,
    shake: 0.035,
  }),
  wow: () => ({
    be: {
      smile: 0.15,
      open: 0.35,
      lids: 1.3,
      brow: 0.9,
      knit: -0.2,
      squint: 0,
      smirk: 0,
    },
    then: { smile: 0.8, open: 0.5, squint: 0.3 },
    at: [0.55, 0.88],
    look: [
      [0, 0, 0.3],
      [0.15, -0.6, 0.8],
      [0.4, 0.6, 0.8],
      [0.7, 0, 0.2],
      [0.9, 0, 0.3],
    ],
    nod: 0,
    shake: 0,
  }),
};
const smooth = (t: number) => {
  const x = Math.min(1, Math.max(0, t));
  return x * x * (3 - 2 * x);
};

export const restingFace = (c: CrewMember): Expression => {
  const h = seed(c.id);
  const r: Expression = { ...CALM, ...REST[c.role] };
  r.smirk *= h % 2 ? 1 : -1;
  r.smile += ((h >> 3) % 5) * 0.05 - 0.1;
  r.brow += ((h >> 6) % 5) * 0.1 - 0.2;
  r.lids += ((h >> 9) % 5) * 0.025 - 0.05;
  return r;
};

/** The face at a moment of the film (u: 0..1), and how the head is turned (x, y, z). steps: from one shape of the skin to the other. smile: how far into its moment (Act.then) it is. */
export function filmed(
  c: CrewMember,
  mood: Mood,
  u: number,
  steps = 3,
): { face: Expression; head: [number, number, number]; smile: number } {
  const rest = restingFace(c);
  const act = ACTS[mood](rest);
  const h = seed(c.id);
  const be = { ...rest, ...act.be };
  const then = { ...be, ...act.then };
  const k = smooth((u - act.at[0]) / 0.07) * smooth((act.at[1] - u) / 0.07);
  const shape = Math.round(k * steps) / steps; // the skin takes few shapes: they are kept
  const face = { ...be }; // (the rest of the face moves freely)
  for (const key of Object.keys(be) as (keyof Expression)[]) {
    face[key] =
      be[key] +
      (then[key] - be[key]) * (key === "lids" || key === "squint" ? k : shape);
  }
  // Eyes jump to what they look at; the head comes after them.
  const look = (t: number, how: number) => {
    let x = 0;
    let y = 0;
    act.look.forEach(([from, X, Y], i) => {
      const p = smooth((t - from) / how);
      if (i) {
        x += (X - x) * p;
        y += (Y - y) * p;
      } else {
        x = X;
        y = Y;
      }
    });
    return [x, y];
  };
  const flip = h % 3 === 0 ? -1 : 1;
  const [gx, gy] = look(u, 0.025);
  const [tx, ty] = look(u - 0.02, 0.12);
  face.x = flip * (gx - tx * 0.35);
  face.y = gy - ty * 0.3;
  for (const at of [0.17, 0.49 + (h % 7) * 0.01, 0.95])
    face.lids *= 1 - Math.max(0, 1 - Math.abs(u - at) / 0.028); // blinks, as they look elsewhere
  const turn = u * Math.PI * 2;
  return {
    face,
    smile: k,
    head: [
      -ty * 0.16 + Math.sin(turn * 4) * act.nod + Math.sin(turn) * 0.015,
      flip * tx * 0.28 + Math.sin(turn * 11) * act.shake,
      flip * -tx * 0.05 + Math.sin(turn + 1) * 0.025,
    ],
  };
}
