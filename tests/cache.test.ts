import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { cachedSource } from "../src/page/cache.ts";
import { scenarioSource } from "../src/page/scenario-source.ts";
import type { FactorySource, ReadResult } from "../src/page/source.ts";
import { sampleBoard } from "./examples.ts";

const BOARD = { kind: "board" } as const;
const USAGE = { kind: "usage", itemId: "item-1" } as const;
const RESEARCH = { kind: "research", id: "item-1" } as const;
const never = new AbortController().signal;

/** Emptied at the end, because what it keeps would hold the process for as long as it is kept. */
function cacheOf(t: TestContext, ...given: Parameters<typeof cachedSource>) {
  const source = cachedSource(...given);
  t.after(() => source.forget?.());
  return source;
}

/** Each question waits for its own answer. */
function asked(t: TestContext) {
  const answers: ((name: string) => void)[] = [];
  const inner = scenarioSource({
    initial: { board: sampleBoard() },
    intercept: () =>
      new Promise((done) => {
        answers.push((name) => done({ ok: true, value: { name }, at: name } as unknown as ReadResult<"usage">));
      }),
  });
  return { answers, source: cacheOf(t, inner, "alpha") };
}
const at = (result: ReadResult<"usage" | "research">) => (result.ok ? result.at : result.problem);

// Why: the page gives up on a question when something has changed, and its old answer would then stay on the page.
test("a reader that gave up and asks again gets a new answer", async (t) => {
  const { answers, source } = asked(t);
  const first = new AbortController();
  const given = source.read(USAGE, first.signal).catch(() => "left");
  first.abort();
  const again = source.read(USAGE, never);
  assert.equal(answers.length, 2);
  answers[1]?.("new");
  assert.equal(at(await again), "new");
  answers[0]?.("old");
  assert.equal(await given, "left");
  assert.equal(source.cached(USAGE)?.at, "new");
});

// Why: a fresh answer is given without asking, but not once a press may have changed what it says.
test("an answer that was asked for before a press ended isn't fresh after it", async (t) => {
  const { answers, source } = asked(t);
  const before = source.read(RESEARCH, never);
  await source.act({ commandId: "c", action: { kind: "cancel", itemId: "item-1", revision: "1" } }, never);
  answers[0]?.("before");
  await before;
  const after = source.read(RESEARCH, never);
  answers[1]?.("after");
  assert.equal(at(await after), "after");
  assert.equal(at(await source.read(RESEARCH, never)), "after");
  assert.equal(answers.length, 2);
});

// Why: the settings can name another first project while the page is open. What is shown, asked and pressed at the same
// address must stay one project.
test("an address without a name stays with the project it first showed", async (t) => {
  let projectId = "alpha";
  const opened: unknown[] = [];
  const inner: FactorySource = {
    ...scenarioSource({
      initial: { board: sampleBoard() },
      intercept: async () => ({ ok: true, value: { ...sampleBoard(), projectId }, at: projectId }),
    }),
    open: (...given) => opened.push(given),
  };
  const source = cacheOf(t, inner, null);
  await source.read(BOARD, never);
  assert.equal(source.cached(BOARD)?.value.projectId, "alpha");
  source.open("beta");
  projectId = "beta";
  await source.read(BOARD, never);
  source.open(null);
  assert.deepEqual(opened, [
    ["beta", "beta"],
    [null, "alpha"],
  ]);
  assert.deepEqual(await source.read(BOARD, never), { ok: false, problem: "no_answer" });
  assert.equal(source.cached(BOARD)?.value.projectId, "alpha");
});

// Why: a factory that stops gives a board without its approvals. Coming back must not show that one as the last.
test("a board that lost a part doesn't take the place of the last whole one", async (t) => {
  let approvals = sampleBoard().approvals;
  const source = cacheOf(
    t,
    scenarioSource({
      initial: { board: sampleBoard() },
      intercept: async () => ({ ok: true, value: { ...sampleBoard(), projectId: "alpha", approvals }, at: "now" }),
    }),
    "alpha",
  );
  await source.read(BOARD, never);
  assert.equal(source.cached(BOARD)?.failed, false);
  approvals = null;
  await source.read(BOARD, never);
  const last = source.cached(BOARD);
  assert.ok(last?.failed && last.value.approvals);
});
