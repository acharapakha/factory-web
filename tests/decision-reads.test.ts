import assert from "node:assert/strict";
import { type TestContext, test } from "node:test";
import approvalReturns from "@acharapakha/factory-client/examples/human-desk/ApprovalReturns/basic.json" with {
  type: "json",
};
import approvalView from "@acharapakha/factory-client/examples/human-desk/ApprovalView/replacement.json" with {
  type: "json",
};
import stepList from "@acharapakha/factory-client/examples/human-desk/HumanStepList/basic.json" with { type: "json" };
import capabilities from "@acharapakha/factory-client/examples/projects/ProjectCapabilities/available.json" with {
  type: "json",
};
import runCommand from "@acharapakha/factory-client/examples/session/RunCommand/live.json" with { type: "json" };
import workList from "@acharapakha/factory-client/examples/work/WorkList/two-items.json" with { type: "json" };
import { boardReads } from "../src/reads.ts";

// Why: the engine's compatibility limit can be much larger than the count the board displays.
test("approval details keep the engine's return count and eligibility", async (t) => {
  const view = approvalView.value;
  const { approvalId, scopeDigest } = view.scope;
  let returns = { ...approvalReturns.value, scopeDigest, used: 3, limit: Number.MAX_SAFE_INTEGER };
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (pathname.endsWith(`/approvals/${approvalId}`)) return Response.json(view);
    if (pathname.endsWith(`/approvals/${approvalId}/returns`)) return Response.json(returns);
    return new Response("", { status: 404 });
  });
  const reads = boardReads({ baseUrl: "http://127.0.0.1:1", token: "t".repeat(43), projectId: "proj-1" }, -1);
  assert.deepEqual((await reads.approval(approvalId)).returns, { state: "possible", used: 3 });
  returns = { ...returns, state: "used_up", used: 2, limit: 2 };
  assert.deepEqual((await reads.approval(approvalId)).returns, { state: "used_up", used: 2 });
});

// Why: only a factory that offers command reads can supply a snapshot, and it must belong to the requested run.
test("command snapshots use the released project and run contract", async (t) => {
  const { projectId, runId, turn, snapshot } = runCommand.value;
  let operations = capabilities.value.operations;
  let requested = 0;
  let reply = runCommand.value;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    if (pathname === `/v1/projects/${projectId}/capabilities`)
      return Response.json({ ...capabilities.value, operations });
    if (pathname === `/v1/projects/${projectId}/runs/${runId}/command`) {
      requested++;
      return Response.json(reply, { headers: { "Cache-Control": "no-store" } });
    }
    return new Response("", { status: 404 });
  });
  const reader = () => boardReads({ baseUrl: "http://127.0.0.1:1", token: "t".repeat(43), projectId }, -1);
  assert.deepEqual(await reader().runCommand(runId), { unsupported: true });
  assert.equal(requested, 0);
  operations = [...operations, "GetRunCommand"];
  const reads = reader();
  assert.deepEqual(await reads.runCommand(runId), { turn, snapshot });
  for (const mismatch of [{ projectId: "proj-2" }, { runId: "run-2" }]) {
    reply = { ...reply, ...mismatch };
    await assert.rejects(reads.runCommand(runId), { problem: "no_answer" });
    reply = { ...reply, projectId, runId };
  }
});

const [exampleStep] = stepList.value.items;
assert.ok(exampleStep);

// The example has one item at work and one that failed. Here the agents of both are at work.
const items = workList.value.items.map((row) => ({ ...row, status: { ...row.status, status: "running" } }));
const question = (id: string, sequence: number, extra: object = {}) => ({
  variant: "question",
  id,
  runId: "run-1",
  sequence,
  text: "Which table?",
  options: ["The old one", "The new one"],
  revision: `rev-${id}`,
  openedAt: `2026-01-02T03:0${sequence}:00.000Z`,
  waitUntil: "2099-01-01T10:00:00.000Z",
  state: "open",
  ...extra,
});
const thread = (itemId: string, entries: readonly object[]) => ({
  itemId,
  pipelineId: `pipeline-${itemId}`,
  runId: "run-1",
  revision: "steering-9",
  reviewedThrough: 0,
  entries,
});
const step = (stepId: string, extra: object = {}) => ({ ...exampleStep, stepId, ...extra });
const steps = (items: readonly object[], nextCursor?: string) => ({
  projectId: "proj-1",
  items,
  ...(nextCursor !== undefined && { nextCursor }),
});

/** A factory with two items at work. What is undefined here it doesn't answer. */
function factory(t: TestContext) {
  const answers: {
    threads: Record<string, object | undefined>;
    steps: object | undefined;
    stepsOf: Record<string, object | undefined>;
    items: readonly object[];
  } = { threads: {}, steps: undefined, stepsOf: {}, items };
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    const { pathname, searchParams } = new URL(input instanceof Request ? input.url : input);
    const blocked = searchParams.get("itemId");
    const itemId = /\/([^/]+)\/talk\/thread$/.exec(pathname)?.[1];
    const answer = pathname.endsWith("/work")
      ? { projectId: "proj-1", items: answers.items }
      : pathname.endsWith("/human-steps")
        ? blocked
          ? answers.stepsOf[blocked]
          : answers.steps
        : answers.threads[itemId ?? ""];
    if (!answer) return new Response("", { status: 500 });
    return Response.json(answer, { headers: { "Cache-Control": "no-store" } });
  });
  const reads = boardReads({ baseUrl: "http://127.0.0.1:1", token: "t".repeat(43), projectId: "proj-1" }, -1);
  return { answers, board: () => reads.board() };
}

const kept = (itemId: string, id: string, sequence: number) => ({
  itemId,
  id,
  pipelineId: `pipeline-${itemId}`,
  runId: "run-1",
  revision: `rev-${id}`,
  sequence,
  openedAt: `2026-01-02T03:0${sequence}:00.000Z`,
  text: "Which table?",
  options: ["The old one", "The new one"],
  waitUntil: "2099-01-01T10:00:00.000Z",
});

// Why: two questions with the same words are two questions, and an answer belongs to one of them.
test("each open question of the present writer keeps what tells it apart", async (t) => {
  const { answers, board } = factory(t);
  answers.threads["item-1"] = thread("item-1", [
    { variant: "remark", id: "remark-1", runId: "run-1", sequence: 1, text: "Hurry.", state: "received" },
    question("question-1", 2),
    question("question-2", 3, { state: "answered" }),
    question("question-3", 4, { runId: "run-0" }),
    question("question-4", 5),
  ]);
  answers.threads["item-2"] = thread("item-2", []);
  const seen = await board();
  assert.deepEqual(seen.questions, [kept("item-1", "question-1", 2), kept("item-1", "question-4", 5)]);
  assert.equal("partialQuestions" in seen, false);
});

// Why: how long a step has waited and how much waits for it decide which one comes first.
test("a step that waits for a person keeps when it was asked for and how much waits", async (t) => {
  const { answers, board } = factory(t);
  answers.steps = steps([
    step("hs-1", { waitingCount: 3 }),
    step("hs-2", { waitingCount: 0, createdAt: "2026-12-23T10:00:00.000Z" }),
    step("hs-3", { state: "reported" }),
    step("hs-4", { state: "verifying" }),
  ]);
  const { goal, createdAt } = exampleStep;
  const seen = await board();
  assert.deepEqual(seen.steps, [
    { stepId: "hs-1", goal, createdAt, waitingCount: 3 },
    { stepId: "hs-2", goal, createdAt: "2026-12-23T10:00:00.000Z", waitingCount: 0 },
  ]);
  assert.equal("partialSteps" in seen, false);
});

// Why: the project's list doesn't say which tickets a step blocks, and one step can block several.
test("a step names the tickets at work that wait for it", async (t) => {
  const { answers, board } = factory(t);
  const tasks = {
    variant: "known",
    items: [{ assignmentId: "task", state: "waiting_human_step" }],
    omitted: 0,
  };
  answers.items = items.map((row) => ({ ...row, status: { ...row.status, tasks } }));
  answers.steps = steps([step("hs-1"), step("hs-2")]);
  answers.stepsOf = {
    "item-1": steps([step("hs-1")]),
    "item-2": steps([step("hs-1"), step("hs-3", { state: "verifying" })]),
  };
  const named = async () => (await board()).steps?.map(({ stepId, itemIds }) => [stepId, itemIds]);
  assert.deepEqual(await named(), [
    ["hs-1", ["item-2", "item-1"]],
    ["hs-2", undefined],
  ]);
  answers.stepsOf = {};
  assert.deepEqual(await named(), [
    ["hs-1", undefined],
    ["hs-2", undefined],
  ]);
});

// Why: a list with a gap must neither be lost nor pass for all there is.
test("what was read is kept without a claim that it is all", async (t) => {
  const { answers, board } = factory(t);
  answers.threads["item-1"] = thread("item-1", [question("question-1", 1)]);
  answers.steps = stepList.value;
  const { stepId, goal, createdAt, waitingCount } = exampleStep;

  const some = await board();
  assert.deepEqual(some.partialQuestions, [kept("item-1", "question-1", 1)]);
  assert.deepEqual(some.partialSteps, [{ stepId, goal, createdAt, waitingCount }]);
  assert.deepEqual(["questions" in some, "steps" in some], [false, false]);

  answers.threads = { "item-1": thread("item-1", []), "item-2": thread("item-2", []) };
  answers.steps = steps([]);
  const empty = await board();
  assert.deepEqual([empty.questions, empty.steps], [[], []]);
  assert.deepEqual(["partialQuestions" in empty, "partialSteps" in empty], [false, false]);

  answers.threads = {};
  answers.steps = undefined;
  const none = await board();
  assert.deepEqual(
    ["questions", "partialQuestions", "steps", "partialSteps"].filter((field) => field in none),
    [],
  );
});
