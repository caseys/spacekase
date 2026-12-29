import assert from "node:assert/strict";
import test from "node:test";
import { Frames } from "../src/app/frames";
import {
  NEEDED,
  SETTLED,
  Steady,
  judge,
  type Stretch,
} from "../src/app/graphicsFit";

/**
 * The verdict on made-up play in a headset at 72. This alone catches a verdict that goes by the average or by the first
 * minutes, that counts loading or a headset laid aside as slow play, or that calls a device smooth because it is slow
 * evenly: the settings say so in plain words, and play lowers the sharpness by it, and nothing else would look wrong.
 */
test("the verdict goes by the worst steady minute, and by steady play alone", () => {
  const play = () => {
    const steady = new Steady();
    const frames = new Frames();
    const spans: Stretch[] = [];
    let at = 0;
    let shaders = 1;
    /** One more picture, so many ms after the last. */
    const next = (ms: number, not: string | null = null) => {
      at += ms;
      frames.frame(at, not, 72, shaders);
      const span = steady.frame(frames, null, "headset", false);
      if (span) spans.push(span);
    };
    const me = {
      spans,
      /** s of pictures so many ms apart; every so manieth takes twice that. */
      run(s: number, ms: number, late = 0, not: string | null = null) {
        for (let i = 1, end = at + s * 1000; at < end; i++)
          next(late && i % late === 0 ? 2 * ms : ms, not);
        return me;
      },
      /** One long wait; built: a shader was, in it. */
      gap(s: number, built = false) {
        if (built) shaders++;
        next(s * 1000);
        return me;
      },
      /** Laid aside, and the page is told so. */
      off(s: number) {
        frames.cut();
        at += s * 1000;
        return me;
      },
    };
    // (at rest long enough for play to count: each gap, load and laying aside starts that over)
    return me.run(SETTLED + 1, 1000 / 72);
  };
  const T = 1000 / 72;
  const is = (p: ReturnType<typeof play>) => judge(p.spans)?.is;

  assert.equal(is(play().run(125, T)), "smooth");
  assert.equal(is(play().run(100, T)), undefined, "too little play");
  assert.ok(judge(play().run(125, T).spans)!.room);

  const quiet = play()
    .run(62, T)
    .run(62, 3 * T);
  assert.equal(is(quiet), "slow", "a quiet first minute, then a bad one");
  assert.equal(
    is(
      play()
        .run(90, T)
        .run(62, 2 * T)
        .run(90, T),
    ),
    "playable",
  );

  const loads = play()
    .run(62, T)
    .run(40, 20 * T, 0, "loading")
    .run(96, T);
  assert.equal(is(loads), "smooth", "loading in the middle");
  assert.equal(is(play().run(62, T).gap(4, true).run(96, T)), "smooth");

  const laid = play().run(62, T).off(3).run(63, T).gap(600).run(63, T);
  assert.equal(is(laid), "smooth", "the headset taken off");
  const away = play().run(62, T).off(300).run(50, T);
  assert.equal(is(away), undefined, "time away is no play");

  const slow = play().run(125, 10 * T);
  assert.equal(is(slow), "slow", "a device ten times slower");
  assert.equal(slow.spans.length, NEEDED);

  const some = judge(play().run(125, T, 20).spans)!;
  assert.deepEqual(
    [some.is, some.room],
    ["smooth", false],
    "few late: no room",
  );
});
