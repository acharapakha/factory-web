import assert from "node:assert/strict";
import { once } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { createServer as createHttpServer, request, type ServerResponse } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type TestContext, test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { usageLines } from "@acharapakha/factory-client/words";
import type { Action } from "../src/actions.ts";
import type { ProjectRow } from "../src/projects.ts";
import type { Board } from "../src/reads.ts";
import { DOCS, LOGIN, SHOP, setup } from "./engine.ts";

interface Reply {
  readonly status: number;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly body: string;
}
/** A request with exactly these headers, as any program can send one. */
function send(port: number, method: string, path: string, headers: Record<string, string>, body?: string) {
  const { promise, resolve, reject } = Promise.withResolvers<Reply>();
  const asked = request({ host: "127.0.0.1", port, method, path, headers }, async (response) => {
    const parts: Buffer[] = [];
    for await (const part of response) parts.push(part);
    resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(parts).toString() });
  });
  asked.on("error", reject);
  asked.end(body);
  return promise;
}

// Why: any site the owner visits, and any program on the machine, can send requests to this port. None may read the
// project, and no answer may give the factory's login away.
test("only the page itself, opened with a one-time code, gets the project's data", { timeout: 60_000 }, async (t) => {
  const board = await setup(t);
  const first = await board.start();
  const { port, address, folder, newCode, newCodeLater } = board;
  const own = { Host: `factory.localhost:${port}`, "Sec-Fetch-Site": "same-origin" };
  const login = { ...own, Origin: address, "Content-Type": "application/json" };
  const enter = (code: string, headers: Record<string, string> = login) =>
    send(port, "POST", "/login", headers, JSON.stringify({ code }));
  const read = (headers: Record<string, string>) => send(port, "GET", "/data/board", headers);

  assert.equal((await read(own)).status, 401);
  const code = newCode();
  assert.equal((await enter(code, { ...login, Origin: "http://factory.localhost:1" })).status, 403);
  assert.equal((await enter(code, { ...login, "Sec-Fetch-Site": "cross-site" })).status, 403);
  assert.equal((await enter(code, { ...login, "Content-Type": "text/plain" })).status, 403);
  assert.equal((await enter("AAAA-AAAA")).status, 403);
  const entered = await enter(code.toLowerCase());
  assert.equal(entered.status, 200);
  const { key } = JSON.parse(entered.body);
  const [set] = entered.headers["set-cookie"] ?? [];
  assert.match(set ?? "", /; HttpOnly; SameSite=Strict; /);
  const Cookie = set?.split(";")[0] ?? "";
  assert.equal((await enter(code)).status, 403, "a code works once");
  const signedIn = { ...own, Cookie, "X-Board-Key": key };

  const good = await read(signedIn);
  assert.equal(good.status, 200);
  assert.equal(JSON.parse(good.body).items.length, 25);
  const refused = [
    [421, await read({ ...signedIn, Host: `evil.example:${port}` })],
    [421, await read({ ...signedIn, Host: `127.0.0.1:${port}` })],
    [403, await read({ ...signedIn, "Sec-Fetch-Site": "same-site" })],
    [403, await read({ Host: own.Host, Cookie, "X-Board-Key": key })],
    [401, await read({ ...signedIn, Cookie: `${Cookie}x` })],
    // Another program on this machine that serves the same name gets the cookie, and only that.
    [401, await read({ ...own, Cookie })],
    [401, await read({ ...own, Cookie, "X-Board-Key": "x" })],
    [401, await send(port, "GET", "/data/approvals/appr-2", { ...own, Cookie })],
    [403, await send(port, "GET", "/data/approvals/appr-2", { ...signedIn, "Sec-Fetch-Site": "cross-site" })],
    [404, await send(port, "GET", "/data/approvals/..%2Fcapabilities", signedIn)],
    [401, await send(port, "GET", "/data/usage/item-1", { ...own, Cookie })],
    [403, await send(port, "GET", "/data/usage/item-1", { ...signedIn, "Sec-Fetch-Site": "cross-site" })],
    [404, await send(port, "GET", "/data/usage/..%2Fitem-1", signedIn)],
    [401, await send(port, "GET", "/data/activity/run-1", { ...own, Cookie })],
    [403, await send(port, "GET", "/data/activity/run-1", { ...signedIn, "Sec-Fetch-Site": "cross-site" })],
    [404, await send(port, "GET", "/data/activity/..%2Frun-1", signedIn)],
    [401, await send(port, "GET", "/data/reviews/item-1", { ...own, Cookie })],
    [401, await send(port, "GET", "/data/checkpoints/item-1", { ...own, Cookie })],
    [404, await send(port, "GET", "/data/checkpoints/..%2Fitem-1", signedIn)],
    [405, await send(port, "POST", "/data/board", { ...signedIn, ...login })],
    [404, await send(port, "GET", "/v1/projects/proj-1/work", signedIn)],
    [404, await send(port, "GET", "/../package.json", signedIn)],
  ] as const;
  for (const [status, reply] of refused) {
    assert.equal(reply.status, status);
    assert.ok(!reply.body.includes(JSON.parse(good.body).items[0].ticket.key));
  }
  const page = await send(port, "GET", "/", { Host: own.Host });
  for (const { body, headers } of [page, good, ...refused.map(([, reply]) => reply)])
    assert.ok(!JSON.stringify([body, headers]).includes(LOGIN));
  assert.match(
    String(page.headers["content-security-policy"]),
    /default-src 'none'; script-src 'self'; style-src 'self';/,
  );

  assert.equal(page.status, 200);
  assert.match(String(page.headers["content-security-policy"]), /; font-src 'self'$/);
  assert.match(page.body, /next-theme.js/);
  const icon = /<link rel="icon"[^>]*href="(\/[^"]+)"/.exec(page.body)?.[1];
  assert.ok(icon);
  const image = await send(port, "GET", icon, { Host: own.Host });
  assert.equal(image.status, 200);
  assert.equal(image.headers["content-type"], "image/svg+xml");
  assert.match(image.body, /<svg\b/);
  const project = await send(port, "GET", "/?project=one", { Host: own.Host });
  assert.equal(project.body, page.body);
  assert.equal(project.headers["content-security-policy"], page.headers["content-security-policy"]);
  for (const path of ["/index.html", "/next.html", "/theme.js", "/theme.css"])
    assert.equal((await send(port, "GET", path, { Host: own.Host })).status, 404);
  // A lazy file is just as public as the document.
  const root = join(import.meta.dirname, "../dist/page");
  for (const file of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!file.isFile() || file.name === "index.html") continue;
    const path = join(file.parentPath, file.name).slice(root.length);
    const asset = await send(port, "GET", path, { Host: own.Host });
    assert.equal(asset.status, 200, path);
    assert.ok(!asset.body.includes(LOGIN), path);
  }

  // Five wrong tries end a code, so nobody can guess one.
  const next = newCode();
  for (let tries = 0; tries < 5; tries += 1) assert.equal((await enter("AAAA-AAAA")).status, 403);
  assert.equal((await enter(next)).status, 403);

  // While one program changes the code, another waits. Else a sign-in could remove the code that was just made.
  const lock = new DatabaseSync(join(folder, "lock"));
  lock.exec("BEGIN EXCLUSIVE");
  let free = false;
  const made = newCodeLater().then(() => free);
  await setTimeout(1_000);
  free = true;
  lock.close();
  assert.equal(await made, true, "a code was made while another change was under way");

  // Neither the code nor the session can be read from the folder, and a restart signs nobody out.
  const stored = readdirSync(folder).map((name) => readFileSync(join(folder, name), "utf8"));
  assert.ok(!stored.join().includes(Cookie.split("=")[1] ?? ""));
  const closed = once(first, "close");
  first.kill("SIGTERM");
  assert.deepEqual(await closed, [0, null]);
  await board.start();
  assert.equal((await read(signedIn)).status, 200);

  // Sign-out revokes one pair on the server, even if the caller ignores the cookie deletion.
  const second = await enter(newCode());
  const other = {
    ...own,
    Cookie: second.headers["set-cookie"]?.[0]?.split(";")[0] ?? "",
    "X-Board-Key": JSON.parse(second.body).key,
  };
  const logout = (headers: Record<string, string> = {}) =>
    send(port, "POST", "/logout", { ...login, ...signedIn, ...headers }, "{}");
  assert.equal((await send(port, "GET", "/logout", { ...login, ...signedIn })).status, 405);
  assert.equal((await logout({ Origin: "http://factory.localhost:1" })).status, 403);
  assert.equal((await logout({ "Sec-Fetch-Site": "same-site" })).status, 403);
  assert.equal((await logout({ "Content-Type": "text/plain" })).status, 403);
  assert.equal((await logout({ "X-Board-Key": other["X-Board-Key"] })).status, 401);
  assert.equal((await read(signedIn)).status, 200);
  const left = await logout();
  assert.equal(left.status, 200);
  assert.match(String(left.headers["set-cookie"]), new RegExp(`^board-${port}=; .*Path=/; Max-Age=0$`));
  assert.equal((await read(signedIn)).status, 401);
  assert.equal((await read(other)).status, 200);
});

// The login can expire between reading the items and reading the inbox, a mark or the change.
test("only a login or project refusal invalidates the shared board, even on an item read", {
  timeout: 60_000,
}, async (t) => {
  const board = await setup(t);
  const { apiUrl, newCode } = board;
  let deny = /\/inbox$/;
  let missing: RegExp | undefined;
  let unavailable = false;
  const held = Promise.withResolvers<ServerResponse>();
  let holdBoard = false;
  const proxy = createHttpServer(({ url, headers }, response) => {
    const path = new URL(url ?? "/", apiUrl);
    if (holdBoard && path.pathname.endsWith("/work")) return held.resolve(response);
    if (unavailable && (deny.test(path.pathname) || path.pathname.endsWith("/work")))
      return response.writeHead(500).end();
    if (missing?.test(path.pathname)) path.pathname = path.pathname.replace("/proj-1/", "/missing/");
    else if (deny.test(path.pathname)) delete headers.authorization;
    request(path, { headers: { ...headers, host: path.host } }, (reply) => {
      response.writeHead(reply.statusCode ?? 500, reply.headers);
      reply.pipe(response);
    }).end();
  }).listen(0, "127.0.0.1");
  t.after(() => proxy.close());
  await once(proxy, "listening");
  const at = proxy.address();
  assert.ok(at && typeof at === "object");
  await board.start({ FACTORY_API_URL: `http://127.0.0.1:${at.port}` });
  const { port, address } = board;
  const own = { Host: `factory.localhost:${port}`, "Sec-Fetch-Site": "same-origin" };
  const login = { ...own, Origin: address, "Content-Type": "application/json" };
  const entered = await send(port, "POST", "/login", login, JSON.stringify({ code: newCode() }));
  const Cookie = entered.headers["set-cookie"]?.[0]?.split(";")[0] ?? "";
  const read = (path: string) =>
    send(port, "GET", `/data/${path}`, { ...own, Cookie, "X-Board-Key": JSON.parse(entered.body).key });
  for (const [part, path] of [
    [/\/work$/, "board"],
    [/\/inbox$/, "board"],
    [/\/mark$/, "board"],
    [/\/approvals\/appr-2$/, "approvals/appr-2"],
    [/\/evidence\//, "approvals/appr-2"],
    [/\/spend$/, "usage/item-2"],
    [/\/spend$/, "numbers"],
    [/\/review$/, "reviews/item-2"],
    [/\/path$/, "checkpoints/item-2"],
    [/\/activity$/, "activity/run-2"],
    [/\/tickets$/, "queue"],
  ] as const) {
    deny = part;
    if (path !== "board") assert.equal((await read("board")).status, 200);
    const { status, body } = await read(path);
    assert.deepEqual([status, JSON.parse(body)], [502, { problem: "login_refused" }], part.source);
    // A reload starts with the board. It must wait until project access is confirmed.
    unavailable = true;
    const reload = await read("board");
    assert.equal(reload.status, 502, part.source);
    assert.deepEqual(JSON.parse(reload.body), { problem: "login_refused" });
    unavailable = false;
  }
  // A concurrent board read is shared with other tabs. Cancel it at the factory, too.
  deny = /\/spend$/;
  holdBoard = true;
  const reading = read("board");
  const pending = await held.promise;
  const closed = once(pending, "close");
  assert.equal((await read("usage/item-2")).status, 502);
  assert.deepEqual(JSON.parse((await reading).body), { problem: "login_refused" });
  await closed;

  // The login works again, but the original item and some approval details are still out of reach.
  holdBoard = false;
  missing = /\/spend$|\/mark$|\/evidence\//;
  const restored = await read("board");
  assert.equal(restored.status, 200);
  assert.equal(JSON.parse(restored.body).approvals[0].critical.state, "unknown");
  assert.equal(JSON.parse((await read("approvals/appr-2")).body).change.state, "unreadable");
  for (const path of ["usage/item-2", "approvals/missing"]) {
    assert.deepEqual(JSON.parse((await read(path)).body), { problem: "no_answer" });
    assert.equal((await read("board")).status, 200);
  }

  // The same missing item must uncover lost project access even with a cached board.
  missing = /\/spend$|\/work$/;
  assert.deepEqual(JSON.parse((await read("usage/item-2")).body), { problem: "login_refused" });
  assert.deepEqual(JSON.parse((await read("board")).body), { problem: "login_refused" });
  missing = /\/spend$/;
  assert.equal((await read("board")).status, 200);
});

// Why: a slow factory would get slower with every open tab, if each of them started a question of its own.
test("all tabs share one question for as long as the factory takes", { timeout: 60_000 }, async (t) => {
  const board = await setup(t);
  const { newCode } = board;
  const asked: { readonly url: string | undefined; readonly response: ServerResponse }[] = [];
  const slow = createHttpServer(({ url }, response) => {
    asked.push({ url, response });
    slow.emit("asked");
  }).listen(0, "127.0.0.1");
  t.after(() => {
    slow.closeAllConnections();
    slow.close();
  });
  await once(slow, "listening");
  const at = slow.address();
  assert.ok(at && typeof at === "object");
  await board.start({ FACTORY_API_URL: `http://127.0.0.1:${at.port}` });
  const { port, address } = board;
  const own = { Host: `factory.localhost:${port}`, "Sec-Fetch-Site": "same-origin" };
  const login = { ...own, Origin: address, "Content-Type": "application/json" };
  const entered = await send(port, "POST", "/login", login, JSON.stringify({ code: newCode() }));
  const Cookie = entered.headers["set-cookie"]?.[0]?.split(";")[0] ?? "";
  const read = (path: string) =>
    send(port, "GET", path, { ...own, Cookie, "X-Board-Key": JSON.parse(entered.body).key });
  for (const path of ["/data/board", "/data/activity/run-1"]) {
    asked.length = 0;
    const first = read(path);
    await once(slow, "asked");
    // Longer than a finished answer is kept.
    await setTimeout(4_500);
    const second = read(path);
    await setTimeout(500);
    // One page can need several answers of the factory, but asks for each once.
    assert.equal(new Set(asked.map(({ url }) => url)).size, asked.length, path);
    for (const { response } of asked) response.writeHead(500).end();
    for (const { status, body } of await Promise.all([first, second]))
      assert.deepEqual([status, JSON.parse(body)], [502, { problem: "no_answer" }]);
  }
  // With no reply at all the board must give up on the factory and release both readers.
  asked.length = 0;
  const waiting = [read("/data/board"), read("/data/board")];
  await once(slow, "asked");
  for (const { status, body } of await Promise.all(waiting))
    assert.deepEqual([status, JSON.parse(body)], [502, { problem: "no_answer" }]);
  assert.equal(new Set(asked.map(({ url }) => url)).size, asked.length);
});

async function signedIn(t: TestContext, mode?: Parameters<typeof setup>[1]) {
  const board = await setup(t, mode);
  await board.start();
  const { port, address } = board;
  const headers = {
    Host: new URL(address).host,
    "Sec-Fetch-Site": "same-origin",
    Origin: address,
    "Content-Type": "application/json",
  };
  const entry = await send(port, "POST", "/login", headers, JSON.stringify({ code: board.newCode() }));
  assert.equal(entry.status, 200);
  const session = {
    ...headers,
    Cookie: entry.headers["set-cookie"]?.[0]?.split(";")[0] ?? "",
    "X-Board-Key": JSON.parse(entry.body).key,
  };
  const read = async (path: string, status = 200, project?: string) => {
    const reply = await send(
      port,
      "GET",
      `/data/${path}`,
      project ? { ...session, "X-Board-Project": project } : session,
    );
    assert.equal(reply.status, status, path);
    assert.ok(!reply.body.includes(LOGIN));
    return JSON.parse(reply.body);
  };
  const act = async (commandId: string, action: Action) => {
    const reply = await send(port, "POST", "/data/actions", session, JSON.stringify({ commandId, ...action }));
    assert.equal(reply.status, 200, action.kind);
    return JSON.parse(reply.body);
  };
  return { read, act, answers: board.answers, calls: board.calls, control: board.control };
}

// Why: an incomplete inbox, a missing list and an empty factory must give different answers.
test("board reads distinguish incomplete, empty, unavailable and revoked answers", async (t) => {
  const { read, answers } = await signedIn(t);
  assert.equal((await read("projects")).state, "older");
  await answers("no-inbox");
  const incomplete = await read("board");
  assert.equal(incomplete.approvals, null);
  assert.equal(incomplete.allApprovals, false);
  assert.ok(incomplete.items.length);
  await answers("empty");
  assert.deepEqual(await read("board"), incomplete, "tabs share a finished answer");
  const afterExpiry = async (scenario: string, status = 200) => {
    await answers(scenario);
    await setTimeout(4100);
    return read("board", status);
  };
  assert.partialDeepStrictEqual(await afterExpiry("empty"), { items: [], approvals: [], allApprovals: true });
  const partial: Board = await afterExpiry("decided-unread");
  assert.equal(partial.allApprovals, false);
  const decided: Board = await afterExpiry("decided");
  assert.equal(decided.allApprovals, true);
  for (const board of [partial, decided]) {
    assert.ok(board.approvals);
    assert.ok(board.approvals.every((a) => a.approvalId !== "appr-2"));
  }
  for (const [scenario, status] of [
    ["stopping", "stopping"],
    ["stopped", "running"],
  ] as const) {
    const board: Board = await afterExpiry(scenario);
    assert.equal(board.items.find((row) => row.status.itemId === "item-2")?.status.status, status);
  }
  assert.deepEqual(await afterExpiry("no-work-list", 502), { problem: "no_answer" });
  assert.deepEqual(await afterExpiry("revoked", 502), { problem: "login_refused" });
});

// Why: even a complete HTTP reply may hold unsafe text, a different change or only the start of one.
test("approval evidence is verified, escaped and available in full on demand", async (t) => {
  const { read, answers } = await signedIn(t);
  const board = await read("board");
  assert.deepEqual(
    board.approvals.map((a: { critical: { state: string } }) => a.critical.state),
    ["critical", "not_critical"],
  );
  const detail = await read("approvals/appr-2");
  assert.equal(detail.scopeDigest, board.approvals[0].scopeDigest);
  assert.match(detail.scopeDigest, /^sha256:[0-9a-f]{64}$/);
  assert.equal(detail.change.binaryFiles, 1);
  assert.match(detail.change.commit, /^[0-9a-f]{40}$/);
  const { lines } = detail.change;
  assert.ok(lines.includes("!+drop table audit_old; -- \\u{202e}elbat a ton\\u{200b}"));
  assert.ok(lines.includes("!+\\x{ff}"));
  assert.ok(lines.includes(" <script>alert(1)</script>"));
  assert.doesNotMatch(JSON.stringify(detail), /[\p{Cc}\p{Cf}]/u);
  assert.ok(
    detail.critical.hits.some((hit: { subjects: string[] }) =>
      hit.subjects.includes("db/\\u{fe0f}2.sql\\u{a}\\u{9}\\u{202e}"),
    ),
  );
  const first = (await read("approvals/appr-3")).change;
  const whole = (await read("whole/appr-3")).change;
  assert.deepEqual([first.lines.length, first.leftOut, whole.lines.length, whole.leftOut], [5000, 1002, 6002, 0]);
  assert.equal(first.digest, whole.digest);
  assert.deepEqual(whole.lines.slice(0, 5000), first.lines);
  for (const [scenario, state] of [
    ["no-change", "unreadable"],
    ["other-change", "differs"],
  ] as const) {
    await answers(scenario);
    assert.deepEqual((await read("approvals/appr-2")).change, { state });
  }
  await answers("undecidable");
  assert.equal((await read("approvals/appr-2")).decidable, false);
  await answers("other-rules");
  const rules = await read("approvals/appr-2");
  assert.notEqual(rules.scopeDigest, detail.scopeDigest);
  assert.equal(rules.change.digest, detail.change.digest);
  await answers("changed");
  const changed = await read("approvals/appr-2");
  assert.notEqual(changed.change.digest, detail.change.digest);
  assert.deepEqual(changed.change.lines.slice(-2), ["-select 1;", "+drop table invoices;"]);
});

// Why: the same decision can arrive twice, or reach a request replaced since the last read.
test("decisions keep the digest and a lost answer has one receipt", async (t) => {
  const { read, act, answers, calls, control } = await signedIn(t);
  await answers("changed");
  const { scopeDigest: digest, approvalId } = await read("approvals/appr-2");
  const approval = { kind: "approve", approvalId, digest } as const;
  const rejection = { ...approval, kind: "reject", text: "Keep the index." } as const;
  assert.equal((await act("back", { ...rejection, kind: "send_back" })).state, "done");
  assert.deepEqual(calls.at(-1)?.body.payload, { expectedDigest: digest, note: rejection.text });
  control.lose = "SubmitApprovalDecision";
  assert.equal((await act("reject", rejection)).state, "unknown");
  assert.deepEqual(calls.at(-1)?.body.payload, { expectedDigest: digest, decision: "deny", note: rejection.text });
  assert.equal((await act("reject", rejection)).state, "done");
  assert.equal((await read("receipts/reject")).state, "done");
  await answers("usual");
  assert.equal((await act("stale", approval)).state, "refused");
  await answers("changed");
  assert.equal((await act("current", approval)).state, "done");
  assert.equal(calls.at(-1)?.body.payload.expectedDigest, digest);
});

// Why: the item revision and the conversation revision are independent, even when one answer is lost.
test("an instruction and a cancellation use the revisions read by this session", async (t) => {
  const { read, act, calls, control } = await signedIn(t);
  control.question = true;
  const board: Board = await read("board");
  const itemId = board.questions?.[0]?.itemId;
  assert.ok(itemId);
  const item = board.items.find(({ status }) => status.itemId === itemId);
  assert.ok(item?.status.revision);
  const { writer } = await read(`talk/${itemId}`);
  const say = { kind: "instruct", itemId, ...writer, text: "Use the new table." };
  assert.equal((await act("say", say)).state, "done");
  assert.deepEqual(calls.at(-1)?.body.payload, {
    variant: "direct",
    text: say.text,
    target: { variant: "run", runId: writer.runId },
    reviewedThrough: 0,
  });
  const next = await read(`talk/${itemId}`);
  assert.partialDeepStrictEqual(next.remarks[0], { text: say.text, state: "pending" });
  control.lose = "SubmitSteer";
  assert.equal((await act("more", { ...say, ...next.writer, text: "And keep the index." })).state, "unknown");
  assert.equal((await read("receipts/more")).state, "done");
  assert.equal((await act("stop", { kind: "cancel", itemId, revision: item.status.revision })).state, "done");
  assert.equal(calls.at(-1)?.operation, "CancelWork");
  assert.equal(calls.at(-1)?.body.expectedRevision, item.status.revision);
  assert.deepEqual(calls.at(-1)?.body.payload, { target: { variant: "item" } });
});

// Why: the presence of a cost, a missing turn and an unreadable sum are different facts.
test("usage preserves gaps and its failure leaves the approval readable", async (t) => {
  const { read, answers } = await signedIn(t);
  const lines = async (id: string) => usageLines(await read(`usage/${id}`)).join(" ");
  assert.match(await lines("item-1"), /2 h 5 min.*None counted yet.*Without 1 of 1/);
  const tokens = "14 min Tokens: 12,300 new input, 812,000 cached input, 5,400 output";
  assert.ok((await lines("item-2")).includes(`${tokens}. Without 1 of 3`));
  assert.equal(await lines("item-3"), `Agent time: ${tokens}`);
  assert.equal(await lines("item-8"), "");
  await answers("next-step");
  assert.deepEqual(await read("usage/item-2", 502), { problem: "no_answer" });
  assert.equal((await read("approvals/appr-2")).change.state, "shown");
  const board: Board = await read("board");
  assert.equal(board.items.find((row) => row.status.itemId === "item-2")?.status.revision, "2");
});

// Why: only a manual refresh should ask the tracker early. A failed read is never an empty queue.
test("the tracker distinguishes a refresh, a partial list and a missing answer", async (t) => {
  const { read, answers, act, control, calls } = await signedIn(t, "queue");
  const queue = await read("queue");
  const fresh = await read("queue/now");
  assert.ok(fresh.answer.at > queue.answer.at);
  assert.equal(Date.parse((await read("queue/now")).refreshFrom), Date.parse(fresh.answer.at) + 60000);
  await answers("old");
  assert.ok(Date.parse(fresh.answer.at) - Date.parse((await read("queue")).answer.at) > 60 * 60000);
  await answers("just-failed");
  const recent = await read("queue");
  assert.equal(recent.failure.reason, "timeout");
  assert.equal(recent.answer.at, fresh.answer.at);
  await answers("all-read");
  const ready = (await read("queue")).answer.list.tickets[0];
  assert.equal(ready.ready, true);
  await answers("one-waits");
  assert.partialDeepStrictEqual((await read("queue")).answer.list.tickets[0], { key: ready.key, ready: false });
  await answers("sixty");
  const { list } = (await read("queue")).answer;
  assert.deepEqual([list.complete, list.tickets.length], [false, 60]);
  await answers("tracker-failed");
  const failed = await read("queue");
  assert.equal(failed.failure.reason, "timeout");
  assert.ok(failed.answer.at < failed.failure.at);
  await answers("queue-away");
  assert.deepEqual(await read("queue", 502), { problem: "no_answer" });
  await answers("first-question");
  assert.equal((await read("queue")).asking, true);
  await answers("no-tickets");
  assert.deepEqual((await read("queue")).answer.list.tickets, []);
  await answers("no-tracker");
  assert.equal((await read("queue")).source, undefined);
  await answers("all-ended");
  const ticket = (await read("queue")).answer.list.tickets[0].key;
  const start = { kind: "start", ticket } as const;
  control.decline = { code: "invalid_request", reason: "open_item" };
  assert.partialDeepStrictEqual(await act("busy", start), { state: "refused", reason: "open_item" });
  assert.deepEqual(await act("free", start), { state: "done", itemId: "item-30" });
  assert.deepEqual(
    calls.map((c) => [c.operation, c.body.payload]),
    [1, 2].map(() => ["SubmitIntake", { ticketRef: ticket }]),
  );
});

// Why: two projects have the same item ID. A session must open both without mixing answers or commands.
test("a session keeps projects separate through addition, refusal, stop and start", async (t) => {
  const { read, act, answers } = await signedIn(t, "projects");
  const shop: Board = await read("board");
  const docs = await read("board", 200, DOCS);
  assert.deepEqual([shop.projectId, docs.projectId], [SHOP, DOCS]);
  const same = shop.items.find((row) => row.status.itemId === docs.items[0].status.itemId);
  assert.ok(same);
  assert.notEqual(same.ticket.title, docs.items[0].ticket.title);
  assert.deepEqual(await read("board", 404, "another"), { problem: "no_project" });
  const add = { kind: "add_project", repository: "acme/notes", linearTeam: "SHO" } as const;
  assert.partialDeepStrictEqual(await act(crypto.randomUUID(), { ...add, repository: "acme/notes.git.git" }), {
    state: "refused",
    fields: ["repository"],
  });
  const requestId = crypto.randomUUID();
  await answers({ dropReplyFor: requestId });
  assert.equal((await act(requestId, add)).state, "unknown");
  assert.equal((await act(requestId, add)).state, "accepted");
  const list = async (): Promise<ProjectRow[]> => (await read("projects")).rows;
  const rows = await list();
  const notes = rows.filter((row) => row.name === "notes");
  assert.equal(notes.length, 1);
  assert.partialDeepStrictEqual(notes[0], { state: "checking", requestId });
  const problem = { step: "checking", code: "team_in_use", subject: "shop" };
  await answers({ project: { name: "notes", state: "refused", problem } });
  const stop = { kind: "stop_project", projectId: DOCS, revision: "1" } as const;
  assert.equal((await act("stop", stop)).state, "done");
  const stopped = await list();
  assert.partialDeepStrictEqual(
    stopped.find((row) => row.name === "notes"),
    { state: "refused", problem },
  );
  const paused = stopped.find((row) => row.projectId === DOCS);
  assert.ok(paused?.revision);
  assert.equal(paused.state, "paused");
  assert.equal(
    (await act("resume", { kind: "start_project", projectId: DOCS, revision: paused.revision })).state,
    "done",
  );
  assert.equal((await list()).find((row) => row.projectId === DOCS)?.state, "starting");
  const busy = await act("busy", { ...stop, projectId: SHOP });
  assert.equal(busy.state, "refused");
  assert.match(busy.reason, /^open_item:/);
  await answers({ additions: "maintenance" });
  await setTimeout(4100);
  assert.equal((await read("projects")).closedBecause, "maintenance");
});
