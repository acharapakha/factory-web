import assert from "node:assert/strict";
import { test } from "node:test";
import details from "@acharapakha/factory-client/examples/human-desk/HumanStepDetails/basic.json" with { type: "json" };
import list from "@acharapakha/factory-client/examples/human-desk/HumanStepList/basic.json" with { type: "json" };
import instructions from "@acharapakha/factory-client/examples/human-desk/Instructions/basic.json" with {
  type: "json",
};
import capabilities from "@acharapakha/factory-client/examples/projects/ProjectCapabilities/available.json" with {
  type: "json",
};
import brief from "@acharapakha/factory-client/examples/work/ResearchBrief/brief.json" with { type: "json" };
import work from "@acharapakha/factory-client/examples/work/WorkList/two-items.json" with { type: "json" };
import { createClient } from "@acharapakha/factory-client/sdk";
import { boardActions, pressIn } from "../src/actions.ts";
import { outcomeText } from "../src/page/action-words.ts";
import { liveSource } from "../src/page/live-source.ts";
import { summary } from "../src/page/next/overview/summary.ts";
import { actionKey, answered, begun, boardRead, busyFor, mayStop, shown, startsToRead } from "../src/page/presses.ts";
import { boardProjects } from "../src/projects.ts";
import { boardReads } from "../src/reads.ts";
import { commandsApi } from "./commands-api.ts";
import { BASE_NOW, DIGEST_A, itemRow, sampleBoard } from "./examples.ts";

const login = { projectId: "proj-1", token: "synthetic" };
const stop = { kind: "stop", itemId: "item-1", runId: "run-1" } as const;
const report = { kind: "report", stepId: "hs-1", revision: "2", outcome: "unsure" } as const;
const direction = {
  kind: "direction",
  itemId: "item-1",
  revision: "7",
  traversalId: "visit",
  digest: DIGEST_A,
  choice: "2",
} as const;
const operations = [
  "SetAdmission",
  "DrainAdmission",
  "StopWork",
  "ListHumanSteps",
  "GetHumanStepDetails",
  "HumanReport",
  "GetResearchResult",
  "SubmitDirection",
];

// Why: the server must reject a wider target, extra report text and decisions without their exact version.
test("only a single run, a closed outcome and a sealed choice are presses", () => {
  for (const a of [stop, report, direction]) assert.ok(pressIn({ commandId: "id", ...a }));
  for (const a of [
    { ...stop, runId: undefined },
    { ...stop, revision: "2" },
    { ...report, outcome: "yes" },
    { ...report, text: "hello" },
    { ...report, revision: undefined },
    { ...direction, choice: "7" },
    { ...direction, choice: 1 },
    { ...direction, digest: "bad" },
    { ...direction, traversalId: "" },
    { ...direction, revision: undefined },
  ])
    assert.equal(pressIn({ commandId: "id", ...a }), undefined);
});

// Why: a stale page must not be able to send a command the project no longer advertises.
test("project capabilities guard the commands even on a direct post", async (t) => {
  const api = await commandsApi(t);
  const act = boardActions({ ...login, baseUrl: api.url });
  for (const [action, missing] of [
    [stop, "StopWork"],
    [report, "HumanReport"],
    [report, "GetHumanStepDetails"],
    [report, "ListHumanSteps"],
    [direction, "GetResearchResult"],
    [direction, "SubmitDirection"],
  ] as const) {
    api.control.operations = operations.filter((op) => op !== missing);
    assert.deepEqual(await act({ commandId: action.kind, action }), { state: "refused", code: "unsupported" });
  }
  assert.equal(api.calls.length, 0);
});

// Why: the SDK checks the envelope, and a report needs the same ID inside and outside it.
test("the released client sends exactly the displayed targets and the original command ID", async (t) => {
  const api = await commandsApi(t);
  api.control.operations = operations;
  const act = boardActions({ ...login, baseUrl: api.url });
  for (const [action, path, revision, payload] of [
    [stop, "work/item-1/commands/stop", undefined, { runId: "run-1" }],
    [report, "human-steps/hs-1/reports", "2", { commandId: "report", outcome: "unsure" }],
    [direction, "items/item-1/direction", "7", { traversalId: "visit", resultDigest: DIGEST_A, choice: "2" }],
  ] as const) {
    const press = { commandId: action.kind, action };
    assert.deepEqual(await act(press), { state: "done" });
    const sent = api.calls.at(-1);
    assert.deepEqual(
      [sent?.path, sent?.body.commandId, sent?.body.expectedRevision, sent?.body.payload],
      [`/v1/projects/proj-1/${path}`, action.kind, revision, payload],
    );
  }
});

// Why: a second option must not compete with an unanswered press. Other steps and runs stay independent.
test("one open answer per decision and no blind retry on a different board", () => {
  assert.notEqual(actionKey(stop), actionKey({ ...stop, runId: "other" }));
  assert.notEqual(actionKey(report), actionKey({ ...report, stepId: "other" }));
  assert.equal(actionKey(report), actionKey({ ...report, outcome: "done" }));
  assert.equal(actionKey(direction), actionKey({ ...direction, choice: "decline" }));
  for (const action of [stop, report, direction]) {
    const sent = begun({}, { commandId: "id", action }, "item");
    const lost = answered(sent, "id", { state: "unknown" }, BASE_NOW);
    assert.equal(shown(lost, { board: sampleBoard() }, BASE_NOW, () => undefined)[actionKey(action)]?.again, false);
  }
});

// Why: accepting a command proves neither a stopped agent nor a successful manual check.
test("a stop stays pending and a recorded report names only the owner's answer", () => {
  for (const outcome of ["sending", { state: "accepted" }] as const)
    assert.match(outcomeText({ action: stop, outcome, again: false }, 0), /Stopping/);
  for (const outcome of ["unsure", "done", "failed"] as const)
    assert.match(
      outcomeText({ action: { ...report, outcome }, outcome: { state: "done" }, again: false }, 0),
      new RegExp(`Reported.*${outcome}`, "i"),
    );
});

// Why: full instructions and untrusted research belong only to their project and to the opened record.
test("detail reads preserve all instructions and brief fields and refuse mismatched identities", async (t) => {
  t.mock.method(console, "error", () => {});
  const view = { ...details.value.view, state: "with_human", instructions: instructions.value };
  const result = {
    variant: "brief",
    brief: brief.value,
    resultDigest: DIGEST_A,
    expectedRevision: "7",
    labels: { untrusted: true, sensitive: false, uSources: ["run-1"], sSources: [] },
  };
  const answers: Record<string, object> = {
    work: { ...work.value, items: [] },
    capabilities: { ...capabilities.value, operations },
    details: { view, revision: "2" },
    research: { projectId: "proj-1", itemId: "item-1", result },
  };
  t.mock.method(globalThis, "fetch", async (input: Request | string | URL) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const value = answers[url.pathname.split("/").at(-1) ?? ""];
    return value
      ? Response.json(value, { headers: { "Cache-Control": "no-store" } })
      : new Response("", { status: 500 });
  });
  const reads = boardReads({ ...login, baseUrl: "http://127.0.0.1:1" }, 0);
  assert.deepEqual((await reads.board()).operations, operations);
  assert.deepEqual(await reads.step("hs-1"), {
    stepId: "hs-1",
    state: "with_human",
    revision: "2",
    instructions: instructions.value,
  });
  const { summary: text, questions, directions } = brief.value.body;
  assert.deepEqual(await reads.research("item-1"), {
    variant: "brief",
    resultDigest: DIGEST_A,
    traversalId: brief.value.traversalId,
    expectedRevision: "7",
    summary: [text],
    questions: questions.map((each) => [each]),
    directions: directions.map((each) => [each]),
  });
  result.brief = { ...brief.value, body: { ...brief.value.body, summary: "First\n\n- one\r\n- two" } };
  const read = await reads.research("item-1");
  assert.deepEqual(read.variant === "brief" && read.summary, ["First", "", "- one", "- two"]);
  await assert.rejects(reads.step("another"));
  await assert.rejects(reads.research("another"));
  answers.details = { view: { ...view, projectId: "other" }, revision: "2" };
  await assert.rejects(reads.step("hs-1"));
  result.brief = { ...brief.value, itemId: "other" };
  await assert.rejects(reads.research("item-1"));
});

// Why: one manual step can block several tickets. Only the factory knows which ones.
test("a ticket asks for its own open steps and keeps incomplete coverage", async (t) => {
  const calls: URL[] = [];
  t.mock.method(globalThis, "fetch", async (input: Request | string | URL) => {
    calls.push(new URL(input instanceof Request ? input.url : input));
    return Response.json(list.value, { headers: { "Cache-Control": "no-store" } });
  });
  const reads = boardReads({ ...login, baseUrl: "http://127.0.0.1:1" }, 0);
  const answer = await reads.manual("item-1");
  assert.equal(calls[0]?.searchParams.get("itemId"), "item-1");
  assert.equal(calls[0]?.searchParams.get("state"), "open");
  assert.equal(answer.partialSteps?.[0]?.stepId, "hs-1");
  assert.equal(answer.steps, undefined);
});

// Why: the Inbox should name the decision and send the owner to the terminal when any required operation is missing.
test("Inbox distinguishes reading a brief or step from answering it", () => {
  const study = itemRow("study", "TICKET-12", "Compare readers", "running", { stageId: "brief", phase: "completed" });
  const board = {
    ...sampleBoard({ approvals: [] }),
    items: [study],
    steps: [{ stepId: "step", goal: "Connect account", createdAt: new Date(BASE_NOW).toISOString(), waitingCount: 1 }],
  };
  const needs = (omit?: string) =>
    summary({ ...board, operations: operations.filter((op) => op !== omit) }, BASE_NOW, true).needs;
  const ready = needs();
  assert.ok(ready.some((n) => n.kind === "Direction"));
  assert.ok(ready.some((n) => n.step === "step"));
  for (const need of ready) assert.doesNotMatch(need.reason, /terminal/);
  for (const omit of ["ListHumanSteps", "GetHumanStepDetails", "HumanReport", "GetResearchResult", "SubmitDirection"]) {
    const kind = omit.includes("Human") ? "Manual step" : "Direction";
    assert.match(needs(omit).find((n) => n.kind === kind)?.reason ?? "", /terminal/);
  }
});

// Why: the page may offer a press only from what this very project said.
test("the board carries the operations of its own project alone", async (t) => {
  t.mock.method(console, "error", () => {});
  let from = "proj-1";
  t.mock.method(globalThis, "fetch", async (input: Request | string | URL) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    const value = pathname.endsWith("/work")
      ? { ...work.value, items: [] }
      : pathname.endsWith("/capabilities") && { ...capabilities.value, projectId: from, operations };
    return value
      ? Response.json(value, { headers: { "Cache-Control": "no-store" } })
      : new Response("", { status: 500 });
  });
  const read = () => boardReads({ ...login, baseUrl: "http://127.0.0.1:1" }, 0).board();
  assert.deepEqual((await read()).operations, operations);
  from = "other";
  assert.equal((await read()).operations, undefined);
});

// Why: the factory confirms a stop when it has told the run, which can take minutes to end while it prepares. And Resume
// can put the same run back to work, so an ended stop must not hold its button for ever.
test("a confirmed stop holds its button until its run has stopped or was resumed", () => {
  const working = {
    ...sampleBoard(),
    items: [itemRow("item-1", "TICKET-12", "Export", "running", { stageId: "implement", phase: "in_turn" })],
  };
  const action = { ...stop, runId: "run-item-1" };
  const busy = (presses: Parameters<typeof shown>[0]) =>
    busyFor(
      shown(presses, { board: working }, BASE_NOW, () => undefined),
      "item-1",
    )(action);
  const done = answered(begun({}, { commandId: "id", action }, "item-1"), "id", { state: "done" }, BASE_NOW);
  const read = (board: typeof working) => boardRead(done, startsToRead(done), board);
  assert.equal(busy(done), true);
  assert.equal(busy(read(working)), true, "it is still at work");
  assert.equal(busy(read({ ...working, items: [] })), false);
  const resume = { kind: "resume", itemId: "item-1", revision: "1", runId: action.runId } as const;
  const resumed = (itemId: string) =>
    answered(
      begun(done, { commandId: "go", action: { ...resume, itemId } }, itemId),
      "go",
      { state: "done" },
      BASE_NOW,
    );
  assert.equal(busy(resumed("item-1")), false);
  assert.equal(busy(resumed("other")), true, "another ticket's");

  // Why: stopped and resumed elsewhere, between two boards of this page, it is at work in both.
  const at = (revision: string) => ({
    ...working,
    items: working.items.map((row) => ({ ...row, status: { ...row.status, revision } })),
  });
  const again = (presses: typeof done, revision: string) => boardRead(presses, startsToRead(presses), at(revision));
  const first = again(done, "5");
  assert.equal(busy(first), true);
  assert.equal(busy(again(first, "5")), true);
  assert.equal(busy(again(first, "7")), false);

  // Why: if nothing ever tells that it ended, the owner still needs a way on.
  const held = Object.values(shown(first, { board: at("5") }, BASE_NOW, () => undefined))[0];
  assert.ok(held);
  assert.equal(mayStop(held, BASE_NOW + 4 * 60_000), false);
  assert.equal(mayStop(held, BASE_NOW + 6 * 60_000), true);
});

// Why: the scenarios replace the browser's own transport, so only this sees an address that belongs to another read.
test("the page reads each detail at its own address", async (t) => {
  const asked: string[] = [];
  const globals = { location: { search: "?project=proj-1" }, localStorage: { getItem: () => "key" } };
  for (const [name, value] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() =>
      before ? Object.defineProperty(globalThis, name, before) : Reflect.deleteProperty(globalThis, name),
    );
  }
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    asked.push(`${path} ${new Headers(init.headers).get("X-Board-Project")}`);
    return Response.json({});
  });
  const source = liveSource();
  for (const kind of ["manual", "step", "research"] as const)
    await source.read({ kind, id: "one" }, new AbortController().signal);
  assert.deepEqual(asked, ["/data/manual/one proj-1", "/data/steps/one proj-1", "/data/research/one proj-1"]);
});

// Why: the body chooses the project and the two operations change independent parts of its policy.
test("only offered start changes reach their project, without a revision", async (t) => {
  const api = await commandsApi(t);
  const projectId = "proj-2";
  const config = { ...login, projectId, baseUrl: api.url };
  const projects = boardProjects(config, 0);
  const read = () => createClient(config).getAdmission();
  const set = { kind: "set_starts", projectId, mode: "auto", maxOpen: 7 } as const;
  for (const wrong of [
    { mode: "automatic" },
    { revision: "1" },
    ...[0, 1.5, 2147483648, "2"].map((maxOpen) => ({ maxOpen })),
  ])
    assert.equal(pressIn({ ...set, ...wrong, commandId: "wrong" }), undefined);
  for (const [action, operation, payload] of [
    [set, "SetAdmission", { mode: "auto", maxOpen: 7 }],
    [{ projectId, kind: "close_starts" }, "DrainAdmission", { draining: true }],
    [{ projectId, kind: "open_starts" }, "DrainAdmission", { draining: false }],
  ] as const) {
    const commandId = action.kind;
    const press = pressIn({ commandId, ...action });
    assert.ok(press);
    api.control.operations = operations.filter((op) => op !== operation);
    assert.deepEqual(await projects.act(press, login.projectId), { state: "refused", code: "unsupported" });
    api.control.operations = operations;
    assert.deepEqual(await projects.act(press, login.projectId), { state: "done" });
    assert.deepEqual(api.calls.at(-1)?.body, { commandId, schemaId: `urn:factory:intake:${operation}:1`, payload });
    assert.partialDeepStrictEqual(await read(), { mode: "auto", maxOpen: 7, draining: action.kind === "close_starts" });
  }
  assert.equal(api.calls.length, 3);
  assert.equal((await createClient({ ...config, ...login }).getAdmission()).maxOpen, 1);
});
