import type { CrewMember } from "../crew/roster";
import type { Expression } from "./crewSkin";
import { restingFace } from "./crewFilm";

/** How the mouth is, from quiet to loud: few, as each shape of the skin is worked out once and kept (crewFace.ts). */
const MOUTHS: ((smile: number) => Partial<Expression>)[] = [
  () => ({}),
  (s) => ({ open: 0.22, smile: s * 0.8 }),
  (s) => ({ open: 0.42, smile: Math.min(1, s + 0.35) }), // wide, as in "ee"
  () => ({ open: 0.5, smile: -0.15 }), // round, as in "oh"
  (s) => ({ open: 0.85, smile: s * 0.7 }),
];
/** From which level up the mouth is a little, half and wide open. */
const STEPS = [0.12, 0.4, 0.8];
/** s the face stays with whoever they talk to, after the last sound. */
const LINGER = 1.2;

/** A voice's level made into a face that says it. */
export class Speech {
  private level = 0;
  private quiet = Infinity;
  private mouth = 0;
  private round = false;
  /** 0..1: how much they are talking to somebody, and not only making a sound. */
  talking = 0;

  /** loud: how loud the voice is now (root mean square, 0..1). */
  hear(dt: number, loud: number) {
    const now = Math.min(1, Math.max(0, (Math.sqrt(loud) - 0.08) / 0.3));
    // Open at once, shut a little later.
    this.level +=
      (now - this.level) * (1 - Math.exp(-dt * (now > this.level ? 40 : 16)));
    this.quiet = this.level > STEPS[0] ? 0 : this.quiet + dt;
    const to = this.quiet < LINGER ? 1 : 0;
    this.talking += (to - this.talking) * (1 - Math.exp(-dt * 5));
    const step = STEPS.filter((s) => this.level > s).length;
    if (step < 2) {
      if (this.mouth > 1) this.round = Math.random() < 0.5; // for the next sound
      this.mouth = step;
    } else this.mouth = step === 3 ? 4 : this.round ? 3 : 2;
  }
  /** What it does to their face; null: nothing, they are silent. */
  of(who: CrewMember): Partial<Expression> | null {
    if (this.talking < 0.05) return null;
    const rest = restingFace(who);
    return {
      smile: rest.smile,
      open: 0,
      smirk: 0,
      knit: rest.knit,
      brow: rest.brow + (this.mouth === 4 ? 0.45 : 0.1),
      ...MOUTHS[this.mouth](rest.smile),
    };
  }
}

/** Who can be heard: how loud the voice of one of the crew is now (undefined: not one of theirs to say). */
type Ear = (id: string) => number | undefined;
const ears: Ear[] = [];
export const listenWith = (e: Ear) => void ears.push(e);
const speeches = new Map<string, Speech>();
/** Each frame somebody is seen: what their voice does to their face. */
export function speechOf(id: string, dt: number): Speech | undefined {
  for (const ear of ears) {
    const loud = ear(id);
    if (loud === undefined) continue;
    let s = speeches.get(id);
    if (!s) speeches.set(id, (s = new Speech()));
    s.hear(dt, loud);
    return s;
  }
  speeches.delete(id);
}
