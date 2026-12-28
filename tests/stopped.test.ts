import assert from "node:assert/strict";
import { test } from "node:test";
import type { Outcome, TicketAction } from "../src/actions.ts";
import { createStopped } from "../src/page/next/stopped.ts";
import type { Sent } from "../src/page/presses.ts";

const instruct = (itemId: string, text: string): TicketAction => ({
  kind: "instruct",
  itemId,
  runId: "run-1",
  revision: "1",
  text,
});
const press = (commandId: string, action: TicketAction, outcome: Sent["outcome"] = { state: "unknown" }): Sent => ({
  about: "itemId" in action ? action.itemId : "",
  action,
  commandId,
  outcome,
  doubt: false,
  again: false,
});
const sent = (...presses: Sent[]) => Object.fromEntries(presses.map((each) => [each.commandId, each]));
const texts = (stopped: ReturnType<typeof createStopped>, projectId = "project-1", itemId = "item-1") =>
  stopped.of(projectId, itemId).map(({ text }) => text);

const open: readonly Sent["outcome"][] = ["sending", { state: "accepted" }, { state: "unknown" }];
const ended: readonly Outcome[] = [{ state: "done" }, { state: "refused", code: "stale", receipt: true }];

test("an open instruction that is gone from the presses is listed for its item", () => {
  for (const outcome of open) {
    const stopped = createStopped();
    const before = sent(press("one", instruct("item-1", "Do it once"), outcome));
    stopped.follow("project-1", before, before);
    assert.deepEqual(texts(stopped), [], "still there");
    stopped.follow("project-1", before, {});
    assert.deepEqual(texts(stopped), ["Do it once"], JSON.stringify(outcome));
  }
});

test("an instruction that ended isn't listed, and neither is another kind of press", () => {
  const stopped = createStopped();
  for (const outcome of ended)
    stopped.follow("project-1", sent(press("one", instruct("item-1", "Done with"), outcome)), {});
  stopped.follow("project-1", sent(press("two", { kind: "cancel", itemId: "item-1", revision: "1" })), {});
  assert.deepEqual(texts(stopped), []);
});

test("two stopped instructions are both listed, also with the same words, for their item and project alone", () => {
  const stopped = createStopped();
  const first = press("one", instruct("item-1", "Do it once"));
  const second = press("two", instruct("item-1", "Do it once"));
  stopped.follow("project-1", sent(first), {});
  stopped.follow("project-1", sent(second), {});
  assert.deepEqual(texts(stopped), ["Do it once", "Do it once"]);
  assert.deepEqual(texts(stopped, "project-1", "item-2"), []);
  assert.deepEqual(texts(stopped, "project-2", "item-1"), []);
});

test("dismiss removes one, and clear removes all", () => {
  const stopped = createStopped();
  stopped.follow("project-1", sent(press("one", instruct("item-1", "First"))), {});
  stopped.follow("project-1", sent(press("two", instruct("item-1", "Second"))), {});
  stopped.follow("project-1", sent(press("three", instruct("item-2", "Third"))), {});
  stopped.dismiss("one");
  assert.deepEqual(texts(stopped), ["Second"]);
  assert.deepEqual(texts(stopped, "project-1", "item-2"), ["Third"]);
  stopped.clear();
  assert.deepEqual(texts(stopped), []);
  assert.deepEqual(texts(stopped, "project-1", "item-2"), []);
});
