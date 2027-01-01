import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { type TicketAction as Action, boardActions, type Press, pressIn } from "../src/actions.ts";
import { outcomeText } from "../src/page/action-words.ts";
import type { Sent } from "../src/page/presses.ts";
import { serveBoard } from "../src/server.ts";
import { sessions } from "../src/sessions.ts";
import { commandsApi } from "./commands-api.ts";
import { freePort } from "./start-board.ts";

const DIGEST = `sha256:${"a".repeat(64)}`;
/** What the page showed: the agent that writes, and the state of the conversation. */
const HEARD = { runId: "run-1", revision: "talk-0" };
const textOf = (action: Action, outcome: Sent["outcome"]) => outcomeText({ action, outcome, again: true }, 0);

async function setup(t: TestContext) {
  const api = await commandsApi(t);
  return { ...api, act: boardActions({ baseUrl: api.url, token: "synthetic", projectId: "proj-1" }) };
}

// Why: each button has to ask for exactly what the page showed, or the factory can't refuse what has changed since.
test("each press becomes the one command that it means, with what the page showed", async (t) => {
  const { act, calls } = await setup(t);
  const cases: readonly (readonly [Action, string, string | undefined, object])[] = [
    [
      { kind: "reject", approvalId: "appr-2", digest: DIGEST, text: "Wrong table" },
      "approvals/appr-2/responses",
      undefined,
      { expectedDigest: DIGEST, decision: "deny", note: "Wrong table" },
    ],
    [
      { kind: "send_back", approvalId: "appr-2", digest: DIGEST, text: "Keep the index" },
      "approvals/appr-2/send-back",
      undefined,
      { expectedDigest: DIGEST, note: "Keep the index" },
    ],
    [{ kind: "start", ticket: "EX-31" }, "intakes", undefined, { ticketRef: "EX-31" }],
    [
      { kind: "resume", itemId: "item-2", revision: "7", runId: "run-2" },
      "work/item-2/commands/resume",
      "7",
      { target: { variant: "run", runId: "run-2" } },
    ],
    [
      { kind: "resume", itemId: "item-2", revision: "7" },
      "work/item-2/commands/resume",
      "7",
      { target: { variant: "item" } },
    ],
    [
      { kind: "cancel", itemId: "item-2", revision: "7" },
      "work/item-2/commands/cancel",
      "7",
      { target: { variant: "item" } },
    ],
    [
      { kind: "instruct", itemId: "item-1", ...HEARD, text: "Use the new table" },
      "work/item-1/commands/steer",
      "talk-0",
      {
        variant: "direct",
        text: "Use the new table",
        target: { variant: "run", runId: "run-1" },
        reviewedThrough: 0,
      },
    ],
  ];
  for (const [index, [action, path, revision, payload]] of cases.entries()) {
    const outcome = await act({ commandId: `press-${index}`, action });
    assert.equal(outcome.state, "done", JSON.stringify([action, outcome]));
    const call = calls.at(-1);
    assert.deepEqual(
      [call?.path, call?.body.commandId, call?.body.expectedRevision, call?.body.payload],
      [`/v1/projects/proj-1/${path}`, `press-${index}`, revision, payload],
    );
  }
});

// Why: a second click or a lost answer must not start, reject or say something twice.
test("a double click and a repeat after a lost answer count once", async (t) => {
  const { act, calls, control, stored } = await setup(t);
  const start = { commandId: "press-1", action: { kind: "start", ticket: "EX-31" } } as const;
  const [one, two] = await Promise.all([act(start), act(start)]);
  assert.deepEqual([one, two], [{ state: "done", itemId: "item-30" }, one]);
  assert.equal(calls.length, 1);

  const text = { kind: "instruct", itemId: "item-1", ...HEARD, text: "Use the new table" } as const;
  control.lose = "SubmitSteer";
  assert.deepEqual(await act({ commandId: "press-2", action: text }), { state: "unknown" });
  assert.equal((await act({ commandId: "press-2", action: text })).state, "done");
  assert.deepEqual(calls[2]?.body, calls[1]?.body, "the very same command, so the factory gives its first receipt");
  assert.deepEqual(await act({ commandId: "press-2", action: { ...text, text: "Something else" } }), {
    state: "refused",
    code: "IDEMPOTENCY_CONFLICT",
  });

  control.lose = "CancelWork";
  const cancel = { commandId: "press-3", action: { kind: "cancel", itemId: "item-2", revision: "7" } } as const;
  assert.deepEqual(await act(cancel), { state: "unknown" });
  assert.equal((await act(cancel)).state, "done");
  assert.equal(stored(), 3);
});

// Why: the factory asks before each approval. A repeat must find the first decision and not ask for another one, and a
// factory that wants a code must not be answered with a plain yes.
test("an approval answers the factory's question once, and not where a code is asked for", async (t) => {
  const { act, calls, control } = await setup(t);
  const approve = { kind: "approve", approvalId: "appr-2", digest: DIGEST } as const;
  control.lose = "SubmitApprovalDecision";
  assert.deepEqual(await act({ commandId: "press-1", action: approve }), { state: "unknown" });
  assert.equal((await act({ commandId: "press-1", action: approve })).state, "done");
  assert.equal(control.asked, 1);
  assert.deepEqual(calls.at(-1)?.body.payload, { expectedDigest: DIGEST, decision: "approve" });
  const sent = calls.length;
  control.method = "totp";
  const code = await act({ commandId: "press-2", action: approve });
  assert.match(textOf(approve, code), /^Refused.*one-time code/);
  assert.equal(calls.length, sent);
});

test("a question names only its item and text and needs a client with chat", async (t) => {
  const { act, calls, control } = await setup(t);
  control.operations = ["StopWork"];
  const input = { commandId: "press-1", kind: "ask", itemId: "item-1", text: "x".repeat(4096) };
  const press = pressIn(input);
  assert.ok(press);
  for (const extra of [{ text: " " }, { text: "x".repeat(4097) }, { revision: "1" }, { runId: "run" }])
    assert.equal(pressIn({ ...input, ...extra }), undefined);
  assert.deepEqual(await act(press), { state: "refused", code: "unsupported" });
  assert.equal(calls.length, 0);
});

// Why: words for one agent must not reach the one that took over while the owner wrote, or a conversation that went on.
test("an instruction reaches the agent and the conversation that the page showed, or nobody", async (t) => {
  const { act, calls, control } = await setup(t);
  const tell = { kind: "instruct", itemId: "item-1", ...HEARD, text: "Use the new table" } as const;
  control.writer = "run-2";
  const superseded = await act({ commandId: "press-1", action: tell });
  assert.deepEqual(superseded, {
    state: "refused",
    code: "attempt_superseded",
    reason: "writer_finished",
    receipt: true,
  });
  assert.deepEqual(calls[0]?.body.payload.target, { variant: "run", runId: "run-1" });
  control.writer = "run-1";
  assert.equal((await act({ commandId: "press-2", action: tell })).state, "done");
  const later = await act({ commandId: "press-3", action: { ...tell, text: "And keep the index" } });
  assert.deepEqual(later, { state: "refused", code: "stale_revision", receipt: true });
});

test("a refusal says that nothing was done, and why, in plain words", async (t) => {
  const { act, control } = await setup(t);
  const start = { kind: "start", ticket: "EX-31" } as const;
  control.decline = { code: "invalid_request", reason: "open_item" };
  const refused = await act({ commandId: "press-1", action: start });
  assert.match(
    textOf(start, refused),
    /^Refused, so nothing was done\. Another ticket of this project is still (at work|open)/,
  );
  const cancel = { kind: "cancel", itemId: "item-2", revision: "7" } as const;
  control.decline = { code: "stale_revision" };
  const stale = await act({ commandId: "press-2", action: cancel });
  assert.match(textOf(cancel, stale), /^Refused.* It has changed since this page showed it\./);
  // A reason that nobody gave words to doesn't stand on the page alone.
  control.decline = { code: "stale_revision", reason: "recovery-1" };
  assert.equal(textOf(cancel, await act({ commandId: "press-4", action: cancel })), textOf(cancel, stale));
  control.writer = undefined;
  const tell = { kind: "instruct", itemId: "item-1", ...HEARD, text: "Stop" } as const;
  assert.match(textOf(tell, await act({ commandId: "press-3", action: tell })), /No agent is writing/);
  // Nothing but a confirmed command is told as done.
  for (const state of ["sending", { state: "unknown" }, { state: "accepted" }] as const)
    assert.doesNotMatch(textOf(cancel, state), /Cancelled/);
});

test("a request with an unknown field, another form or no command ID is no press", () => {
  const good = { commandId: "press-1", kind: "reject", approvalId: "appr-2", digest: DIGEST, text: "No" };
  assert.ok(pressIn(good));
  for (const wrong of [
    { commandId: undefined },
    { kind: "constructor" },
    { kind: "stop_everything" },
    { approvalId: "../x" },
    { digest: "sha256:1" },
    { text: "  " },
    { text: "x".repeat(16_385) },
    { decision: "approve" },
  ])
    assert.equal(pressIn({ ...good, ...wrong }), undefined, JSON.stringify(wrong).slice(0, 60));
  assert.equal(pressIn(undefined), undefined);
});

// Why: any site the owner visits and any program on the machine can send a request to this port. Only the signed-in page
// itself may change something.
test("only the board's own signed-in page can send a press", async (t) => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "board-actions-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const known = sessions(folder);
  const entry = known.enter(known.newCode());
  assert.ok(entry.ok);
  const presses: (readonly [string | undefined, Press])[] = [];
  const nothing = async () => ({});
  const reads = {
    board: nothing,
    approval: nothing,
    whole: nothing,
    usage: nothing,
    manual: nothing,
    step: nothing,
    research: nothing,
    chat: nothing,
    talk: nothing,
    receipt: nothing,
    numbers: nothing,
    review: nothing,
    runHistory: nothing,
    checkpoints: nothing,
    activity: nothing,
    runActions: nothing,
    runCommand: nothing,
    takeover: nothing,
    queue: nothing,
    forget: () => {},
  };
  const port = await freePort();
  const stop = await serveBoard({
    port: Number(port),
    files: new Map(),
    sessions: known,
    projects: {
      list: nothing,
      environment: nothing,
      own: nothing,
      refused: () => {},
      act: async (press, projectId) => {
        if (projectId === "gone") return undefined;
        presses.push([projectId, press]);
        return { state: "done" };
      },
      open: async (projectId) => (projectId === "gone" ? undefined : { reads }),
    },
  });
  t.after(stop);
  const own = {
    Host: `factory.localhost:${port}`,
    Origin: `http://factory.localhost:${port}`,
    "Sec-Fetch-Site": "same-origin",
    "Content-Type": "application/json",
    Cookie: `board-${port}=${entry.session}`,
    "X-Board-Key": entry.key,
  };
  const start = { commandId: "press-1", kind: "start", ticket: "EX-31" };
  const send = (more: Record<string, string>, body: object = start, method = "POST") => {
    const { promise, resolve, reject } = Promise.withResolvers<number | undefined>();
    const headers = { ...own, ...more };
    request({ host: "127.0.0.1", port, method, path: "/data/actions", headers }, (response) => {
      response.resume();
      resolve(response.statusCode);
    })
      .on("error", reject)
      .end(JSON.stringify(body));
    return promise;
  };
  for (const [status, more, body, method] of [
    [421, { Host: `other.localhost:${port}` }],
    [403, { Origin: "http://factory.localhost:1" }],
    [403, { "Sec-Fetch-Site": "same-site" }],
    [403, { "Sec-Fetch-Site": "cross-site" }],
    [403, { "Content-Type": "text/plain" }],
    [401, { Cookie: "" }],
    [401, { "X-Board-Key": "another" }],
    [400, {}, { ...start, projectId: "proj-2" }],
    [400, {}, { ...start, text: "x".repeat(200_000) }],
    [405, {}, start, "PUT"],
  ] as const)
    assert.equal(await send(more, body, method), status, JSON.stringify([more, method]));
  // A page without a session is turned away before it has sent the rest.
  const unfinished = request({
    host: "127.0.0.1",
    port,
    method: "POST",
    path: "/data/actions",
    headers: { ...own, Cookie: "", "Content-Length": "100" },
  });
  unfinished.on("error", () => {});
  unfinished.write("{");
  const [turnedAway] = await once(unfinished, "response", { signal: AbortSignal.timeout(5_000) });
  assert.equal(turnedAway.statusCode, 401);
  unfinished.destroy();
  assert.deepEqual(presses, []);
  assert.equal(await send({}), 200);
  // The press goes to the project that the page names, and to no other when that one is gone.
  assert.equal(await send({ "X-Board-Project": "proj-2" }), 200);
  assert.equal(await send({ "X-Board-Project": "gone" }), 404);
  const press = { commandId: "press-1", action: { kind: "start", ticket: "EX-31" } };
  assert.deepEqual(presses, [
    [undefined, press],
    ["proj-2", press],
  ]);
});
