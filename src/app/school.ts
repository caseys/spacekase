/**
 * Where flight school plugs in: lessons flown in a small world of their own that isn't kept. The game is whole without it:
 * src/school/ may be missing, and then `school` is undefined. As with app/story.ts, always ask `school?.`, inside functions.
 */

import type { Gap } from "../editor/gap";

/** What it needs of main.ts. */
export interface SchoolHost {
  /** Out of the flight, to the builder. */
  toBuilder(): Promise<void>;
  /** The builder asks for one part, and nothing else can be done in it (null: it is whole again). */
  gap(g: Gap | null): void;
}
export interface School {
  /** The game is up: into the room where lessons begin. */
  open(h: SchoolHost): void;
  /** A few times a second. */
  look(): void;
  /** A lesson is being flown, or has just ended: what comes next is the school's to ask. */
  flying(): boolean;
  /** Recover was asked for. True: the school has seen to it. */
  recovers(): boolean;
}

/** Its files, which are fetched only where they are wanted (app/findSchool.ts). Missing where the game hasn't got it. */
let files: (() => Promise<{ school: School }>) | undefined;
export const setSchool = (v: typeof files) => (files = v);
/** This page is the school's (?school in its address). */
export const atSchool = () =>
  !!files && new URLSearchParams(location.search).has("school");
/** On the school's page, once they are here. */
export let school: School | undefined;
/** Throws where they can't be had: online the server gives them to members only (server/index.ts). */
export async function fetchSchool() {
  school = (await files?.())?.school;
}
