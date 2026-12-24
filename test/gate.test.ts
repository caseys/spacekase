import assert from "node:assert/strict";
import test from "node:test";
import { add } from "../src/gate/door";
import { mod } from "../src/gate/table";
import { handle, type Item } from "../src/gate/walled";

/**
 * Catches a permission check lost in a later change, which nothing on screen would show: a player's mod that
 * didn't ask for "fly" sends `stage` through its wall's batch, and the ship doesn't stage.
 */
test("a walled mod that didn't ask for fly can't stage", async () => {
  let staged = 0;
  add(
    { name: "stage", kind: "command", group: "fly", about: "Stage" },
    () => void staged++,
  );
  const answer = (can: Parameters<typeof mod>[1]) =>
    new Promise<Item>((done) =>
      handle(mod("shy", can), [{ kind: "ask", id: 1, command: "stage" }], done),
    );
  const refused = await answer([]);
  assert.equal(staged, 0);
  assert.equal(refused.kind === "answer" && refused.ok, false);
  const allowed = await answer(["fly"]); // (so the refusal above is the check, not a broken setup)
  assert.equal(staged, 1);
  assert.equal(allowed.kind === "answer" && allowed.ok, true);
});

/**
 * Catches a mod's bad push reaching the ship's forces: a NaN there turns the ship's place into NaN and the flight is lost,
 * where the player sees only that the ship is gone. The push is dropped and the mod named; a huge one is cut to the part's mass.
 */
test("a module's push that isn't a number is dropped, a huge one is cut", async () => {
  const { addModule, modulePushes } = await import("../src/modules");
  let force: [number, number, number] = [0, NaN, 0];
  addModule("shy", "shove", {
    settings: {},
    state: () => ({}),
    push: () => ({ force }),
  });
  const d = { mass: 10, modules: { "shy.shove": {} } } as any;
  const env = () => ({}) as any;
  const wrong: string[] = [];
  assert.deepEqual(
    modulePushes(d, { "shy.shove": {} }, env, (p) => wrong.push(p)),
    [],
  );
  assert.deepEqual(wrong, ["shy"]);
  force = [0, 1e12, 0];
  const [p] = modulePushes(d, { "shy.shove": {} }, env, (p) => wrong.push(p));
  assert.ok(p.force![1] > 0 && p.force![1] <= 1e4);
});
