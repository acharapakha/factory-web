import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { test } from "node:test";
import type { Outcome } from "../src/actions.ts";
import { outcomeText } from "../src/page/action-words.ts";

// Exercise both sides of a client upgrade without depending on which version is installed.
const url = `data:text/javascript,${encodeURIComponent(`
  export class ApiError extends Error {}
  export const client = { listWork: async () => ({items: []}) };
  export const createClient = () => client;
`)}`;
const hook = registerHooks({
  resolve: (name, context, next) =>
    name === "@acharapakha/factory-client/sdk" ? { url, shortCircuit: true } : next(name, context),
});
const { client } = await import(url);
const { boardActions, pressIn } = await import("../src/actions.ts");
const { boardReads, ReadFailed } = await import("../src/reads.ts");
hook.deregister();

const login = { projectId: "proj-1", token: "synthetic", baseUrl: "http://127.0.0.1:1" };
const action = { kind: "open_folder", itemId: "item-1", runId: "first" } as const;
const commandId = randomUUID();

// Why: only the board's project and the run on the ticket may choose the folder.
test("an open press requires an item and run and cannot supply a project, path or editor", () => {
  const body = { commandId, ...action };
  assert.deepEqual(pressIn(body), { commandId, action });
  for (const extra of [
    { runId: undefined },
    { itemId: "" },
    { targetProjectId: "other" },
    { path: "." },
    { editor: "Code" },
  ])
    assert.equal(pressIn({ ...body, ...extra }), undefined);
});

// Why: these methods arrive together in the SDK without appearing in the engine's capability lists.
test("the released methods alone enable fresh reads and one direct answer per open", async () => {
  const press = { commandId, action };
  const details = {
    projectId: login.projectId,
    runId: action.runId,
    canOpen: true,
    attachCommand: "factory attach 'first'",
  };
  const read = () => boardReads(login, 0);
  assert.equal((await read().board()).runTools, undefined);
  client.getRunActions = async () => details;
  assert.equal((await read().board()).runTools, undefined);
  assert.deepEqual(await boardActions(login)(press), { state: "refused", code: "unsupported" });

  const opened = { editor: "Code", warning: "Keep the editor in restricted mode." };
  const inputs: unknown[] = [];
  client.openRunFolder = async (input: unknown) => {
    inputs.push(input);
    return { requestId: commandId, answer: { variant: "opened", runId: action.runId, ...opened } };
  };
  const reads = read();
  assert.equal((await reads.board()).runTools, true);
  assert.deepEqual(await reads.runActions("first"), { canOpen: true, attachCommand: details.attachCommand });
  for (const sign of ["\u200b", "\t"]) {
    details.attachCommand = `'/tools/my${sign}factory' attach 'first'`;
    assert.deepEqual(await reads.runActions("first"), { canOpen: true, attachHidden: true });
  }
  await assert.rejects(reads.runActions("second"), ReadFailed);
  details.projectId = "other";
  await assert.rejects(reads.runActions("first"), ReadFailed);

  const act = boardActions(login);
  assert.deepEqual(await act(press), { state: "done", opened });
  assert.deepEqual(inputs, [{ requestId: commandId, targetProjectId: "proj-1", itemId: "item-1", runId: "first" }]);
  const reason = "This run has already ended.";
  client.openRunFolder = async () => ({ requestId: commandId, answer: { variant: "refused", reason } });
  assert.deepEqual(await act(press), { state: "refused", code: "open_refused", reason });
});

// Why: only this answer says where the kept work is. A receipt read later doesn't.
test("a takeover names every kept folder and until when, or says that there is none", async () => {
  const until = "2030-01-08T10:00:00.000Z";
  const press = { commandId, action: { kind: "take_over", itemId: "item-1" } } as const;
  let folders = ["/work/one", "/work/two"];
  client.getProjectCapabilities = async () => ({ projectId: login.projectId, operations: ["TakeOverWork"] });
  client.takeOverWork = async (
    _id: string,
    _body: unknown,
    call: { onKeptFolder: (path: string, until: string) => void },
  ) => {
    for (const path of folders) call.onKeptFolder(path, until);
    return { operationName: "TakeOverWork", disposition: "applied", resultingRef: { kind: "item", id: "item-1" } };
  };
  const act = boardActions(login);
  const text = (outcome: Outcome) => outcomeText({ action: press.action, outcome, again: true }, 0);
  const kept = await act(press);
  assert.deepEqual(kept.state === "done" && kept.kept, { paths: folders, until });
  assert.equal(text(kept), "Taken over.");
  folders = [];
  assert.equal(
    text(await act(press)),
    "Taken over. No folder with kept work was named. To ask again, run take-over item-1 in the terminal.",
  );
});
