import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import { cachedSource } from "../src/page/cache.ts";
import { observeCommand } from "../src/page/next/ticket/output.ts";
import { scenarioSource } from "../src/page/scenario-source.ts";
import type { FactorySource, ReadQuery, ReadResult } from "../src/page/source.ts";
import { sampleActivity, sampleBoard, sampleQueue } from "./examples.ts";

const BOARD = { kind: "board" } as const;
const USAGE = { kind: "usage", itemId: "item-1" } as const;
const RESEARCH = { kind: "research", id: "item-1" } as const;
const RUN_HISTORY = { kind: "run-history", id: "item-1" } as const;
const NUMBERS = { kind: "numbers" } as const;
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
const at = (result: ReadResult<"usage" | "research" | "run-history" | "numbers">) =>
  result.ok ? result.at : result.problem;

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
  const before = source.read(RUN_HISTORY, never);
  await source.act({ commandId: "c", action: { kind: "cancel", itemId: "item-1", revision: "1" } }, never);
  answers[0]?.("before");
  await before;
  const after = source.read(RUN_HISTORY, never);
  answers[1]?.("after");
  assert.equal(at(await after), "after");
  const fresh = source.read(RUN_HISTORY, never);
  assert.equal(answers.length, 2);
  assert.equal(at(await fresh), "after");
});

// Why: research can carry a direction press, so returning must ask anew while memory shows the last brief.
test("research asks anew on each read while keeping the last answer in memory", async (t) => {
  const { answers, source } = asked(t);
  const first = source.read(RESEARCH, never);
  answers[0]?.("first");
  assert.equal(at(await first), "first");
  assert.equal(source.cached(RESEARCH)?.at, "first");
  const second = source.read(RESEARCH, never);
  assert.equal(answers.length, 2);
  answers[1]?.("second");
  assert.equal(at(await second), "second");
});

// Why: live output, the queue, analytics and settings share the project cache, while factory instructions are shared across projects.
test("live output, queue, numbers and settings stay under their project and factory instructions are shared", async (t) => {
  let commandLines = ["First line"];
  let ownRefused = false;
  let queueProject = "alpha";
  const reads: ReadQuery[] = [];
  const inner = scenarioSource({
    initial: { board: sampleBoard() },
    intercept: async (query) => {
      reads.push(query);
      const now = `at-${reads.length}`;
      switch (query.kind) {
        case "activity":
          return {
            ok: true,
            value: sampleActivity([["run", 1]], { runId: query.runId as ReturnType<typeof sampleActivity>["runId"] }),
            at: now,
          };
        case "run-command":
          return {
            ok: true,
            at: "2027-01-02T10:00:05.000Z",
            value: {
              turn: 1,
              snapshot: {
                startedAt: "2027-01-02T10:00:00.000Z",
                idleMs: 0,
                end: null,
                view: { variant: "visible", command: "pnpm test", lines: commandLines, cut: false, partial: false },
              },
            },
          };
        case "queue":
          return { ok: true, value: { ...sampleQueue(), projectId: query.projectId ?? queueProject }, at: now };
        case "numbers":
          return { ok: true, value: { asOf: now, attempts: [], older: false, spend: null }, at: now };
        case "environment":
          return { ok: true, value: { revision: "rev-1", environment: "null" }, at: now };
        case "own":
          return {
            ok: true,
            at: now,
            value: ownRefused ? { variant: "refused", reason: "No" } : { variant: "listed", entries: [] },
          };
      }
      return undefined;
    },
  });
  const source = cacheOf(t, inner, "alpha");
  await source.read({ kind: "activity", runId: "run-1" }, never);
  await source.read({ kind: "run-command", id: "run-1", observe: observeCommand }, never);
  commandLines = ["First line", "Second line"];
  await source.read({ kind: "run-command", id: "run-1", observe: observeCommand }, never);
  await source.read({ kind: "queue", askNow: false }, never);
  await source.read(NUMBERS, never);
  await source.read({ kind: "environment" }, never);
  await source.read({ kind: "own" }, never);

  assert.equal(source.cached({ kind: "activity", runId: "run-1" })?.value.runId, "run-1");
  assert.equal(source.kept?.({ kind: "activity", runId: "run-1" })?.value.runId, "run-1");
  assert.equal(source.cached({ kind: "run-command", id: "run-1" })?.seen?.watched, true);
  assert.equal(source.cached({ kind: "queue", askNow: false })?.value.projectId, "alpha");
  assert.equal(source.cached(NUMBERS)?.at, "at-5");
  assert.equal(at(await source.read(NUMBERS, never)), "at-5");
  assert.equal(reads.filter((q) => q.kind === "numbers").length, 1);
  assert.equal(source.cached({ kind: "environment" })?.value.revision, "rev-1");
  assert.equal(source.cached({ kind: "own" })?.value.variant, "listed");

  // Switching project hides project-scoped entries and keeps factory-wide instructions.
  source.open("beta");
  assert.equal(source.cached({ kind: "activity", runId: "run-1" }), undefined);
  assert.equal(source.cached({ kind: "run-command", id: "run-1" }), undefined);
  assert.equal(source.cached({ kind: "queue", askNow: false }), undefined);
  assert.equal(source.cached(NUMBERS), undefined);
  assert.equal(source.cached({ kind: "environment" }), undefined);
  assert.equal(source.cached({ kind: "own" })?.value.variant, "listed");

  // A queue answer naming another project is refused and not saved.
  queueProject = "alpha";
  assert.deepEqual(await source.read({ kind: "queue", askNow: false }, never), { ok: false, problem: "no_answer" });
  assert.equal(source.cached({ kind: "queue", askNow: false }), undefined);

  // Refused own answers are not stored over an empty cache.
  source.forget?.();
  ownRefused = true;
  await source.read({ kind: "own" }, never);
  assert.equal(source.cached({ kind: "own" }), undefined);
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
