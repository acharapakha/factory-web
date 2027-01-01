import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { setImmediate as flush } from "node:timers/promises";
import { createBoardController, scenarioSource } from "../src/page/client.ts";
import { createDrafts, type Drafts, type DraftTarget } from "../src/page/drafts.ts";
import { followDrafts, words } from "../src/page/next/words.ts";
import { fakeClock, sampleBoard } from "./examples.ts";

const sendBack = {
  projectId: "project-1",
  kind: "send_back",
  approvalId: "approval-1",
  digest: "sha256:1",
} as const satisfies DraftTarget;
const reject = { ...sendBack, kind: "reject" } as const satisfies DraftTarget;
const instruct = {
  projectId: "project-1",
  kind: "instruct",
  itemId: "item-1",
  runId: "run-1",
  revision: "1",
} as const satisfies DraftTarget;
const ask = { projectId: "project-1", kind: "ask", itemId: "item-1" } as const;
const all: readonly DraftTarget[] = [sendBack, reject, instruct, ask];

async function withRefusedLogin(t: TestContext) {
  const board = { ...sampleBoard(), projectId: instruct.projectId };
  const source = scenarioSource({ initial: { board } });
  const controller = createBoardController(source, fakeClock());
  const page = new EventTarget();
  Object.defineProperty(globalThis, "window", { value: page, configurable: true });
  t.after(() => {
    controller.stop();
    page.dispatchEvent(new Event("pagehide"));
    Reflect.deleteProperty(globalThis, "window");
  });
  followDrafts(controller);
  controller.start();
  await flush();
  assert.equal(controller.getSnapshot().connection.state, "shown");

  words.put(instruct, "Run the checks");
  source.update({ board: { ok: false, problem: "login_refused" } });
  await flush();
  assert.deepEqual(controller.getSnapshot().connection, { state: "failed", problem: "login_refused" });
  return { board, controller, source };
}

test("a draft returns when the same project recovers from a refused login", async (t) => {
  const { board, controller, source } = await withRefusedLogin(t);
  source.update({ board });
  await flush();
  assert.deepEqual(controller.getSnapshot().connection, { state: "shown", board });
  assert.equal(words.get(instruct), "Run the checks");
});

// Why: another project's refusal reads the page's own board afresh. The owner's words must not go with the old one.
test("a draft stays while the board is read afresh after a refusal elsewhere", async (t) => {
  const { board, controller, source } = await withRefusedLogin(t);
  source.update({ board });
  await flush();
  controller.refused("no_project");
  assert.equal(controller.getSnapshot().connection.state, "loading");
  await flush();
  assert.equal(controller.getSnapshot().connection.state, "shown");
  assert.equal(words.get(instruct), "Run the checks");
});

test("signing out during a refused login clears the draft", async (t) => {
  const { controller } = await withRefusedLogin(t);
  assert.equal(await controller.signOut(), true);
  assert.equal(words.get(instruct), undefined);
});

test("opening another project after a refused login clears the draft", async (t) => {
  const { board, controller, source } = await withRefusedLogin(t);
  const other = { ...board, projectId: "project-2" };
  source.update({ board: other });
  await flush();
  assert.deepEqual(controller.getSnapshot().connection, { state: "shown", board: other });
  assert.equal(words.get(instruct), undefined);
});

const filled = () => {
  const drafts = createDrafts();
  for (const target of all) drafts.put(target, `words for ${target.kind}`);
  return drafts;
};

test("a draft comes back on reopening the same target, and each kind has its own", () => {
  const drafts = filled();
  for (const target of all) assert.equal(drafts.get({ ...target }), `words for ${target.kind}`);
});

// Why: words for an earlier change or writer must never stand in another one's form.
test("another change or writer inherits no words, and the first one keeps its own", () => {
  const drafts = filled();
  const others: readonly DraftTarget[] = [
    ...[sendBack, reject].flatMap((target) => [
      { ...target, projectId: "project-2" },
      { ...target, approvalId: "approval-2" },
      { ...target, digest: "sha256:2" },
    ]),
    { ...ask, projectId: "project-2" },
    { ...ask, itemId: "item-2" },
    { ...instruct, projectId: "project-2" },
    { ...instruct, itemId: "item-2" },
    { ...instruct, runId: "run-2" },
    { ...instruct, revision: "2" },
  ];
  for (const other of others) assert.equal(drafts.get(other), undefined, JSON.stringify(other));
  for (const target of all) assert.equal(drafts.get(target), `words for ${target.kind}`);
});

test("parts of a target that hold separators don't run into each other", () => {
  const drafts = createDrafts();
  drafts.put({ ...instruct, itemId: 'a b","c', runId: "d" }, "one");
  assert.equal(drafts.get({ ...instruct, itemId: "a", runId: 'b","c d' }), undefined);
  assert.equal(drafts.get({ ...instruct, itemId: "a b", runId: "c d" }), undefined);
});

test("the target that was present when typing began stays, also when its object changes", () => {
  const drafts = createDrafts();
  const target = { ...instruct, revision: "1" as string };
  drafts.put(target, "words");
  target.revision = "2";
  assert.equal(drafts.get(target), undefined);
  assert.equal(drafts.get(instruct), "words");
});

test("spaces and line ends survive", () => {
  const drafts = createDrafts();
  for (const text of ["  two\r\nlines \n\n", " ", "\n"]) {
    drafts.put(instruct, text);
    assert.equal(drafts.get(instruct), text);
  }
});

test("empty text and discarding remove just their own draft", () => {
  const drafts = filled();
  drafts.put(sendBack, "");
  assert.equal(drafts.get(sendBack), undefined);
  assert.equal(drafts.get(reject), "words for reject");
  drafts.discard(reject);
  assert.equal(drafts.get(reject), undefined);
  assert.equal(drafts.get(instruct), "words for instruct");
});

test("confirmation clears only the draft that its press sent", () => {
  const drafts = filled();
  drafts.sent("press-1", instruct);
  drafts.confirmed("press-2");
  assert.equal(drafts.get(instruct), "words for instruct");
  drafts.confirmed("press-1");
  assert.equal(drafts.get(instruct), undefined);
  assert.equal(drafts.get(sendBack), "words for send_back");
});

// Why: equal words don't make a later draft the one that was sent.
test("a late confirmation keeps a draft that was written again", () => {
  const remove: readonly ((drafts: Drafts) => void)[] = [
    (drafts) => drafts.discard(instruct),
    (drafts) => drafts.put(instruct, ""),
    (drafts) => drafts.clear(),
  ];
  for (const gone of remove) {
    const drafts = createDrafts();
    drafts.put(instruct, "Run the checks");
    drafts.sent("press-1", instruct);
    gone(drafts);
    drafts.put(instruct, "Run the checks");
    // The same press sent once more still stands for the first draft.
    drafts.sent("press-1", instruct);
    drafts.confirmed("press-1");
    assert.equal(drafts.get(instruct), "Run the checks", String(gone));
  }
});

test("an edit made while waiting survives a late confirmation", () => {
  const drafts = createDrafts();
  drafts.put(sendBack, "sent");
  drafts.sent("press-1", sendBack);
  drafts.put(sendBack, "sent, and more");
  drafts.confirmed("press-1");
  assert.equal(drafts.get(sendBack), "sent, and more");
});

test("clearing forgets every draft", () => {
  const drafts = filled();
  drafts.clear();
  for (const target of all) assert.equal(drafts.get(target), undefined);
});

test("two stores share no text", () => {
  const first = filled();
  const second = createDrafts();
  for (const target of all) assert.equal(second.get(target), undefined);
  second.put(sendBack, "other words");
  second.clear();
  assert.equal(first.get(sendBack), "words for send_back");
});

// Why: a replacement can have a new ID, while another request still waits on the same item.
test("only retired drafts of this item and kind can be offered for transfer", () => {
  const drafts = createDrafts();
  const old = { ...sendBack, itemId: "one" };
  const next = { ...old, approvalId: "another" };
  drafts.put(old, "reason");
  drafts.put({ ...old, approvalId: "pending" }, "still open");
  drafts.put({ ...old, itemId: "two", approvalId: "elsewhere" }, "unrelated");
  const retired = (t: DraftTarget) => "approvalId" in t && t.approvalId !== "pending";
  assert.deepEqual(drafts.earlier(next, retired), old);
  for (const target of [old, { ...next, projectId: "other" }, { ...next, kind: "reject" }] as const)
    assert.equal(drafts.earlier(target, retired), undefined);
});

// Why: the receipt names the original writer, even after more than one explicit transfer.
test("delivery follows moved words without clearing edits or independent copies", () => {
  const drafts = createDrafts();
  const next = { ...instruct, revision: "2" };
  const last = { ...next, runId: "another" };
  const other = { ...instruct, itemId: "other" };
  drafts.put(other, "once");
  drafts.put(instruct, "once");
  drafts.sent("press-1", instruct);
  drafts.move(instruct, next);
  drafts.move(next, last);
  assert.equal(drafts.get(last), "once");
  assert.equal(drafts.get(next), undefined);
  drafts.put(instruct, "second");
  drafts.confirmed("press-1");
  assert.equal(drafts.get(last), undefined);
  assert.equal(drafts.get(other), "once");
  assert.equal(drafts.get(instruct), "second");
  drafts.move(instruct, other);
  assert.equal(drafts.get(instruct), "second");
  drafts.sent("press-2", instruct);
  drafts.move(instruct, next);
  drafts.put(next, "edited");
  drafts.confirmed("press-2");
  assert.equal(drafts.get(next), "edited");
});
