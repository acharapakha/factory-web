import assert from "node:assert/strict";
import { test } from "node:test";
import capabilities from "@acharapakha/factory-client/examples/projects/ProjectCapabilities/available.json" with {
  type: "json",
};
import work from "@acharapakha/factory-client/examples/work/WorkList/two-items.json" with { type: "json" };
import { boardActions, pressIn } from "../src/actions.ts";
import { outcomeText } from "../src/page/action-words.ts";
import { actionKey, answered, begun, boardRead, busyFor, mayStop, shown, startsToRead } from "../src/page/presses.ts";
import { boardReads } from "../src/reads.ts";
import { commandsApi } from "./commands-api.ts";
import { BASE_NOW, itemRow, sampleBoard } from "./examples.ts";

const login = { projectId: "proj-1", token: "synthetic" };
const stop = { kind: "stop", itemId: "item-1", runId: "run-1" } as const;
const operations = ["StopWork"];

// Why: the server must reject a wider target.
test("a stop names a single run and nothing else", () => {
  assert.ok(pressIn({ commandId: "id", ...stop }));
  for (const a of [
    { ...stop, runId: undefined },
    { ...stop, revision: "2" },
  ])
    assert.equal(pressIn({ commandId: "id", ...a }), undefined);
});

// Why: a stale page must not be able to send a command the project no longer advertises.
test("a stop goes out only where the project offers it, for the run that was shown", async (t) => {
  const api = await commandsApi(t);
  const act = boardActions({ ...login, baseUrl: api.url });
  api.control.operations = [];
  assert.deepEqual(await act({ commandId: "none", action: stop }), { state: "refused", code: "unsupported" });
  assert.equal(api.calls.length, 0);
  api.control.operations = operations;
  assert.deepEqual(await act({ commandId: "stop", action: stop }), { state: "done" });
  const sent = api.calls.at(-1);
  assert.deepEqual(
    [sent?.path, sent?.body.commandId, sent?.body.payload],
    ["/v1/projects/proj-1/work/item-1/commands/stop", "stop", { runId: "run-1" }],
  );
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

// Why: a run must not be stopped twice for one lost answer, and another run stays independent.
test("a stop belongs to its run and is not sent blindly again", () => {
  assert.notEqual(actionKey(stop), actionKey({ ...stop, runId: "other" }));
  const lost = answered(begun({}, { commandId: "id", action: stop }, "item"), "id", { state: "unknown" }, BASE_NOW);
  assert.equal(shown(lost, { board: sampleBoard() }, BASE_NOW, () => undefined)[actionKey(stop)]?.again, false);
});

// Why: accepting a command doesn't prove a stopped agent.
test("a stop stays pending until the factory confirms it", () => {
  for (const outcome of ["sending", { state: "accepted" }] as const)
    assert.match(outcomeText({ action: stop, outcome, again: false }, 0), /Stopping/);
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
