import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  isMainThread,
  parentPort,
  Worker,
  workerData,
} from "node:worker_threads";
import {
  Giver,
  sharedMemory,
  Taker,
  type State,
  type Whole,
} from "../src/sim/handoff";
import type { Snapshot } from "../src/sim/protocol";

/** Every so many steps a word changes too, so that the whole goes as a message, while the page is reading. */
const WORD = 500;
const wordOf = (k: number) => `w${Math.floor(k / WORD)}`;
/** A state in which every number, and the word, is the step's own. */
const step = (k: number) =>
  ({
    t: k,
    message: wordOf(k),
    r: [k, k, k],
    v: [k, k, k],
    q: [k, k, k, k],
    tank: Array<number>(300).fill(k),
    ...{ events: [], others: [], bumps: [], harms: [], clashes: [] },
    crew: { aboard: [], out: [{ id: "a", r: [k, k, k] }] },
  }) as unknown as Snapshot;
const numbers = (x: unknown): number[] =>
  typeof x === "number"
    ? [x]
    : x && typeof x === "object"
      ? Object.values(x).flatMap(numbers)
      : [];

if (!isMainThread) {
  // The sim's side: steps as fast as they can be written.
  const giver = new Giver(workerData as SharedArrayBuffer, (m) =>
    parentPort!.postMessage(m),
  );
  for (let k = 1; ; k++) giver.give(step(k), true);
} else {
  /**
   * The bug this alone catches: a torn read. The page draws half of one step and half of the next (the ship where it is now,
   * turned as it was), or the numbers of one whole state in the words of another, for one frame, at random, and nothing says so.
   * It fails when Taker takes its copy without looking at the count again, and when it doesn't look which whole one that belongs in.
   */
  test("a state read while the sim writes is always of one step", async () => {
    const memory = sharedMemory();
    const taker = new Taker(memory);
    const worker = new Worker(fileURLToPath(import.meta.url), {
      workerData: memory,
    });
    let had = 0;
    let last = 0;
    let wholes = 0;
    const check = (is: State | null) => {
      if (!is) return;
      const [first, ...rest] = numbers(is.s);
      const other = rest.find((x) => x !== first);
      assert.equal(other, undefined, `half of step ${first}, half of ${other}`);
      assert.equal(is.s.message, wordOf(first), `the words of another step`);
      assert.ok(first >= last, "an older step after a newer one");
      last = first;
      had++;
    };
    try {
      let wrong: unknown;
      worker.on("message", (m: Whole) => {
        try {
          check(taker.heard(m));
          wholes++;
        } catch (e) {
          wrong ??= e;
        }
      });
      for (const end = Date.now() + 2000; Date.now() < end;) {
        for (let i = 0; i < 50; i++) check(taker.look());
        await new Promise((ok) => setImmediate(ok));
        assert.ifError(wrong);
      }
      assert.ok(
        had > 1000 && wholes > 20,
        `only ${had} were had, ${wholes} as wholes`,
      );
    } finally {
      await worker.terminate();
    }
  });
}
