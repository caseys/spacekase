/** What a world says of a sea or air that does harm. Alone, so that bodies.ts and the reader of world files can both have it. */
export type HazardKind = "corrosive" | "toxic" | "hot";
export const HAZARD_KINDS: readonly HazardKind[] = [
  "corrosive",
  "toxic",
  "hot",
];
export interface Hazard {
  kind: HazardKind;
  /** How bad, 0.05 to 5: 1 takes a suit about as long as the seconds in hazard.ts. */
  harm: number;
}
export const MOST_HARM = 5;
