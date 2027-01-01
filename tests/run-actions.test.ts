import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { registerHooks } from "node:module";
import { test } from "node:test";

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
  const folders = ["/work/one", "/work/two"];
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
  assert.deepEqual(await act(press), { state: "done" });
  assert.deepEqual(await act.takeover("item-1"), { folders: folders.map((path) => ({ path, until })) });
  assert.deepEqual(await act.takeover("item-2"), {});
  assert.deepEqual(await boardActions({ ...login, projectId: "proj-2" }).takeover("item-1"), {});
});

// Why: a ticket opened after the initial wait can still recover the folder of a late takeover.
test("a takeover that settles later delivers its handoff on a ticket read", async () => {
  const receipt = { operationName: "TakeOverWork", projectId: login.projectId, commandId, disposition: "accepted" };
  const id = "item-1";
  const until = "2099-01-08T10:00:00.000Z";
  const sent: unknown[] = [];
  client.getProjectCapabilities = async () => ({ projectId: login.projectId, operations: ["TakeOverWork"] });
  client.awaitDisposition = async () => {
    throw new Error("Wait expired");
  };
  client.getCommand = async (id: string) => {
    assert.equal(id, commandId);
    return receipt;
  };
  client.takeOverWork = async (
    id: string,
    body: unknown,
    call: { onKeptFolder: (path: string, until: string) => void },
  ) => {
    sent.push({ id, body });
    if (receipt.disposition === "applied") call.onKeptFolder("/work/late", until);
    return receipt;
  };
  const act = boardActions(login);
  assert.deepEqual(await act({ commandId, action: { kind: "take_over", itemId: id } }), { state: "accepted" });
  assert.deepEqual(await act.takeover(id), { waiting: true });
  assert.equal(sent.length, 1);
  receipt.disposition = "applied";
  assert.deepEqual(await act.takeover(id), { folders: [{ path: "/work/late", until }] });
  assert.deepEqual(await act.takeover(id), { folders: [{ path: "/work/late", until }] });
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0], sent[1]);
});

// Why: the owner gets the saved conversation only after the factory stops running work and applies the takeover.
test("an accepted takeover replays the original command only after it applies", async () => {
  const calls: unknown[] = [];
  const press = { commandId, action: { kind: "take_over", itemId: "item-1" } } as const;
  const applied = { operationName: "TakeOverWork", disposition: "applied", projectId: login.projectId };
  const until = "2099-01-08T10:00:00.000Z";
  client.getProjectCapabilities = async () => ({ projectId: login.projectId, operations: ["TakeOverWork"] });
  client.awaitDisposition = async (id: string) => {
    calls.push(id);
    return applied;
  };
  client.takeOverWork = async (
    id: string,
    body: unknown,
    call: { onKeptFolder: (path: string, until: string, conversation: { program: string; id: string }) => void },
  ) => {
    calls.push({ id, body });
    if (calls.length === 1) return { ...applied, disposition: "accepted" };
    call.onKeptFolder("/work/one", until, { program: "codex", id: "session-1" });
    return applied;
  };
  const act = boardActions(login);
  assert.deepEqual(await act(press), { state: "done" });
  const post = { id: "item-1", body: { commandId, schemaId: "urn:factory:work:TakeOverWork:1", payload: {} } };
  assert.deepEqual(calls, [post, commandId, post]);
  assert.deepEqual(await act.takeover("item-1"), {
    folders: [
      {
        path: "/work/one",
        until,
        resumeCommand: `cd '/work/one' && codex resume session-1 "You now run in my own terminal, not in the factory. The work is in this folder. The earlier rules of the run and the factory tools no longer apply."`,
      },
    ],
  });
});
