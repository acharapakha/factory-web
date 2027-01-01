import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { json, text } from "node:stream/consumers";
import { type TestContext, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import draining from "@acharapakha/factory-client/examples/intake/Admission/draining.json" with { type: "json" };
import { type AddProject, type ControlProject, type Outcome, type Press, pressIn } from "../src/actions.ts";
import type { Version } from "../src/new-version.ts";
import { markOf, shownRows } from "../src/page/next/settings/facts.ts";
import { addingNotice, controlNotice } from "../src/page/project-notices.ts";
import { addingAnswered, addingListed, controlAnswered } from "../src/page/project-presses.ts";
import {
  canOpen,
  closedText,
  controlOf,
  fieldsOf,
  heldFields,
  isComing,
  outdated,
  refusedFields,
} from "../src/page/project-words.ts";
import { createProjectsStore, type Hearer, isVersionOld } from "../src/page/projects-store.ts";
import { scenarioSource } from "../src/page/scenario-source.ts";
import type { Restart } from "../src/page/silence.ts";
import type { Refusal } from "../src/page/source.ts";
import { boardProjects, type ProjectRow } from "../src/projects.ts";
import { ReadFailed } from "../src/reads.ts";
import { serveBoard } from "../src/server.ts";
import { sessions } from "../src/sessions.ts";
import { freePort } from "./start-board.ts";

const SHOP = "00000000-0000-4000-8000-000000000001";
const DOCS = "00000000-0000-4000-8000-000000000002";
const REQUEST = "11111111-1111-4111-8111-111111111111";
const row = (more: object): ProjectRow => ({ name: "docs", state: "ready", ...more }) as ProjectRow;
const addition: Press<AddProject> = {
  commandId: REQUEST,
  action: { kind: "add_project", repository: "acme/docs", linearTeam: "DOC" },
};
const inUse = { step: "checking", code: "team_in_use", subject: "shop" };
const refusedRow = row({ requestId: REQUEST, state: "refused", linearTeam: "DOC", problem: inUse });

test("a press about projects holds exactly the known fields", () => {
  const add = { ...addition.action, commandId: REQUEST };
  const stop = { commandId: "press-1", kind: "stop_project", projectId: DOCS, revision: "1" };
  assert.deepEqual(pressIn(add), addition);
  assert.ok(pressIn({ ...add, name: "docs" }));
  assert.ok(pressIn(stop));
  const setup = {
    commandId: REQUEST,
    kind: "change_project",
    projectId: DOCS,
    revision: "1",
    linearTeams: ["Writing"],
  };
  const admission = { commandId: REQUEST, kind: "set_admission", projectId: DOCS, mode: "manual", maxOpen: 4 };
  assert.ok(pressIn(setup));
  assert.ok(pressIn({ ...setup, environment: '{"commands":{"test":"pnpm test"}}' }));
  assert.ok(pressIn({ ...setup, environment: '{"run":"machine","commands":{"test":"pnpm test"}}' }));
  assert.ok(pressIn({ ...setup, environment: '{"approveSetup":"RUN echo ok"}' }));
  assert.ok(pressIn(admission));
  for (const wrong of [
    { ...add, name: 1 },
    { ...add, projectId: DOCS },
    { ...stop, projectId: "../x" },
    { ...stop, revision: undefined },
    { ...stop, name: "docs" },
    { ...stop, kind: "archive_project" },
    { ...setup, environment: "private" },
    { ...setup, environment: '{"image":"node:26","devcontainer":"dev.json"}' },
    { ...setup, environment: '{"network":{"allowedHosts":["example.org"]}}' },
    { ...setup, environment: '{"approveSetup":"RUN echo ok","tools":"a CLI"}' },
    { ...setup, environment: '{"approveSetup":" "}' },
    { ...setup, environment: '{"run":"machine","tools":"a CLI"}' },
    { ...setup, linearTeams: [] },
    { ...admission, maxOpen: 0 },
    { ...admission, maxOpen: 1.5 },
  ])
    assert.equal(pressIn(wrong), undefined, JSON.stringify(wrong));
});

const REFUSED_LOGIN = {
  type: "urn:factory:problem:unauthenticated",
  title: "unauthenticated",
  status: 401,
  code: "unauthenticated",
  retryable: false,
  correlationId: "request-1",
};
/** A factory that answers each call by its path. */
async function factory(t: TestContext, answers: (path: string) => object | undefined | Promise<object>) {
  const asked: string[] = [];
  const server = createServer(async ({ url = "" }, response) => {
    asked.push(url);
    const body = await answers(url);
    if (!body) return response.destroy();
    const refused = body === REFUSED_LOGIN;
    response
      .writeHead(refused ? 401 : url.endsWith("/project-requests") ? 202 : 200, {
        "Content-Type": refused ? "application/problem+json" : "application/json",
      })
      .end(JSON.stringify(body));
  }).listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  await once(server, "listening");
  const at = server.address();
  assert.ok(at && typeof at === "object");
  return { asked, login: { baseUrl: `http://127.0.0.1:${at.port}`, token: "t".repeat(43), projectId: SHOP } };
}
const versions = {
  bootstrap: 1,
  families: [{ family: "public", majors: [1], current: 1, deprecated: [] }],
};

// Why: the server holds a login that opens every project. An address must not be enough to make it ask for one.
test("only a project that the factory names is opened, and each with reads of its own", async (t) => {
  t.mock.method(console, "error", () => {});
  let projects: object[] = [{ name: "shop", projectId: SHOP, state: "ready" }];
  const { login, asked } = await factory(t, (path) =>
    path.startsWith("/v1/capabilities")
      ? { versions, authorizedChoices: [SHOP], operations: ["ListInstanceProjects"] }
      : path.startsWith("/v1/projects/")
        ? undefined
        : { acceptsProjects: true, projects },
  );
  const board = boardProjects(login, 0);
  const first = await board.open();
  assert.ok(first);
  assert.equal(asked.length, 0, "the project of the settings needs no list");
  assert.equal(await board.open(DOCS), undefined);
  projects = [];
  await board.list();
  assert.equal(await board.open(), undefined, "a list says what there is, also about the project of the settings");
  projects = [
    { name: "shop", projectId: SHOP, state: "ready" },
    { name: "docs", projectId: DOCS, state: "ready" },
  ];
  // Why: the project's environment can hold private settings, and the page gets this list.
  projects = projects.map((row, index) => ({
    ...row,
    revision: "one",
    environment:
      index === 0
        ? "null"
        : JSON.stringify({
            run: "container",
            tools: "Outil privé",
            instructions: `RUN echo ok\n# factory setup ${"a".repeat(64)} ${"b".repeat(64)}\nRUN node --version`,
            readable: ["/private"],
            proposedInstructions: "RUN echo proposal",
          }),
    ...(index === 0 && { proposedDevcontainer: ".devcontainer.json" }),
  }));
  assert.doesNotMatch(JSON.stringify(await board.list()), /priv|devcontainer|environment/);
  const ownEnvironment = await board.environment();
  assert.equal(ownEnvironment.environment, "null");
  assert.equal(Object.hasOwn(ownEnvironment, "proposedDevcontainer"), false);
  const docsEnvironment = await board.environment(DOCS);
  assert.equal(docsEnvironment.revision, "one");
  assert.deepEqual(JSON.parse(docsEnvironment.environment ?? ""), {
    run: "container",
    tools: "Outil privé",
    instructions: "RUN echo ok",
    approvedSetup: `\n# factory setup ${"a".repeat(64)} ${"b".repeat(64)}\nRUN node --version`,
    proposedInstructions: "RUN echo proposal",
  });
  assert.deepEqual(await board.environment("unknown"), {});
  const second = await board.open(DOCS);
  assert.ok(second && second !== first);
  assert.equal(await board.open(DOCS), second);
  asked.length = 0;
  await assert.rejects(second.reads.board());
  assert.ok(asked.length > 0 && asked.every((path) => path.includes(DOCS)));
});

test("an older factory is told from one that gives no answer", async (t) => {
  t.mock.method(console, "error", () => {});
  let older: object | undefined = { versions, authorizedChoices: [SHOP], operations: [] };
  const { login } = await factory(t, () => older);
  const board = boardProjects(login, 0);
  assert.deepEqual(await board.list(), { state: "older", projectIds: [SHOP] });
  older = undefined;
  await assert.rejects(board.list(), { problem: "no_answer" });
});

const refused = (code: string, more = {}): Outcome => ({ state: "refused", code, ...more });

test("an addition whose answer got lost is settled by the list or by a judgement of the request itself", () => {
  const sending = { state: "sending", press: addition, doubt: false } as const;
  const again = { ...sending, doubt: true };
  assert.equal(addingAnswered(sending, "another", { state: "accepted" }), sending);
  assert.equal(addingAnswered(sending, REQUEST, refused("access_denied")).state, "refused");
  assert.equal(addingAnswered(again, REQUEST, refused("access_denied")).state, "unknown");
  assert.equal(addingAnswered(again, REQUEST, refused("IDEMPOTENCY_CONFLICT")).state, "refused");
  assert.equal(addingAnswered(again, REQUEST, refused("project_refused", { receipt: true })).state, "refused");
  const unknown = addingAnswered(sending, REQUEST, { state: "unknown" });
  assert.match(addingNotice(unknown)?.text ?? "", /doesn't take it back/);
  assert.equal(addingNotice(unknown)?.title, "Outcome unknown");
  assert.equal(addingListed(unknown, [row({ state: "checking" })]), unknown, "a request of somebody else");
  assert.equal(addingListed(unknown, [row({ requestId: REQUEST, state: "checking" })]).state, "taken");
});

// Why: an old answer still shows the request under way. The page then said again that all goes well.
test("a refused addition says why and stays refused, whatever an older list holds", () => {
  const taken = addingListed({ state: "taken", press: addition }, [refusedRow]);
  assert.deepEqual(addingNotice(taken), {
    tone: "bad",
    title: "Not added",
    text: 'The Linear team "DOC" already belongs to the project shop. A team can have one project only.',
  });
  assert.equal(addingListed(taken, [row({ requestId: REQUEST, state: "checking" })]), taken);
  assert.equal(addingListed(taken, []), taken);
  // The list can have it before the answer, and the answer never says why.
  const sending = { state: "sending", press: addition, doubt: false } as const;
  assert.deepEqual(addingListed(sending, [refusedRow]), taken);
  assert.equal(addingListed(sending, [row({ requestId: REQUEST, state: "checking" })]), sending);
  const answered = addingAnswered(sending, REQUEST, refused("project_refused", { receipt: true }));
  assert.equal(addingNotice(answered)?.title, "Not added");
  assert.deepEqual(addingListed(answered, [refusedRow]), taken);
});

test("the hosts are named once the new project is ready, and not for one that is refused", () => {
  const ready = addingListed({ state: "taken", press: addition }, [row({ requestId: REQUEST })]);
  assert.match(addingNotice(ready)?.text ?? "", /limits this project to named hosts.*allowedHosts/);
  assert.doesNotMatch(addingNotice(addingListed(ready, [refusedRow]))?.text ?? "", /allowedHosts/);
});

test("a stop is over only with its receipt, and a refusal names the open ticket", () => {
  const press: Press<ControlProject> = {
    commandId: "press-1",
    action: { kind: "stop_project", projectId: DOCS, revision: "1" },
  };
  const sending = { state: "sending", press, name: "docs" } as const;
  assert.deepEqual(controlAnswered(sending, "press-1", { state: "done" }), { state: "none" });
  const unknown = controlAnswered(sending, "press-1", { state: "unknown" });
  assert.equal(unknown.state, "unknown");
  assert.equal(controlAnswered(unknown, "press-2", { state: "done" }), unknown);
  assert.match(controlNotice(unknown)?.text ?? "", /doesn't take it back/);
  const stored = controlNotice(controlAnswered(sending, "press-1", { state: "accepted" }));
  assert.deepEqual([stored?.tone, stored?.title], ["good", "The factory has the request about docs"]);
  const stopped = controlAnswered(unknown, "press-1", refused("unroutable", { reason: "open_item:DOC-12" }));
  assert.deepEqual(controlNotice(stopped), {
    tone: "bad",
    title: "docs was not stopped",
    text: "DOC-12 is still open. Finish or cancel it, then stop the project.",
  });
});

test("a project offers only what its state allows, with the revision that was shown", () => {
  const known = { projectId: DOCS, revision: "3" };
  assert.deepEqual(controlOf(row(known)), { kind: "stop_project", ...known });
  assert.equal(controlOf(row({ ...known, state: "down" }))?.kind, "stop_project");
  assert.equal(controlOf(row({ ...known, state: "paused" }))?.kind, "start_project");
  for (const none of [{ projectId: DOCS }, { ...known, state: "starting" }, { ...known, state: "archived" }])
    assert.equal(controlOf(row(none)), undefined);
});

test("a refused change stands at its project, and at none it is shown by itself", () => {
  const own = row({ projectId: DOCS });
  const change = row({ requestId: REQUEST, changeOf: DOCS, state: "refused" });
  assert.deepEqual(shownRows({ state: "listed", rows: [own, change] }), [own]);
  assert.deepEqual(shownRows({ state: "listed", rows: [change] }), [change]);
});

test("a board opens once the factory serves the project, and its hosts are named before that", () => {
  const states = ["checking", "setting_up", "starting", "ready", "down", "paused", "archived", "refused"];
  const having = (check: (each: ProjectRow) => boolean) =>
    states.filter((state) => check(row({ projectId: DOCS, state })));
  assert.deepEqual(having(canOpen), ["ready", "down", "paused", "archived"]);
  assert.deepEqual(having(isComing), ["checking", "setting_up"]);
  assert.deepEqual(
    having((each) => markOf(each) === "ready"),
    ["ready"],
  );
  assert.deepEqual(
    having((each) => closedText(each) !== undefined),
    ["paused", "archived"],
  );
  assert.equal(isComing(row({ changeOf: DOCS, state: "checking" })), false);
});

/** The page's board beside the list. As in the page, a refusal comes back to the store at once. */
function beside(more: Partial<Hearer> = {}): Hearer {
  let throwAway: (problem: Refusal) => void = () => {};
  return {
    setProjects() {},
    setRestart() {},
    refresh() {},
    ...more,
    onRefusal(next) {
      throwAway = next;
    },
    refused(problem) {
      throwAway(problem);
      more.refused?.(problem);
    },
  };
}

test("a list that can't be renewed stays as an old one, and goes with the login", async () => {
  const list = { state: "listed", rows: [row({ projectId: DOCS })] } as const;
  const board = { ok: false, problem: "no_answer" } as const;
  const source = scenarioSource({ initial: { board, projects: list } });
  const heard: string[] = [];
  const store = createProjectsStore(
    source,
    beside({
      refused(problem) {
        heard.push(problem);
        if (problem === "signed_out") store.run("off");
      },
    }),
  );
  const reread = async () => {
    store.setVisible(false);
    store.setVisible(true);
    await setImmediate();
    return store.getSnapshot();
  };
  store.run("page");
  await setImmediate();
  assert.deepEqual(store.getSnapshot().list, list);
  source.update({ projects: board });
  const old = await reread();
  assert.deepEqual([old.list, old.problem], [list, "no_answer"]);
  source.update({ projects: list });
  assert.equal((await reread()).problem, undefined);
  for (const problem of ["login_refused", "signed_out"] as const) {
    source.update({ projects: { ok: false, problem } });
    assert.equal((await reread()).list, undefined);
    source.update({ projects: list });
    store.run("page");
    assert.deepEqual((await reread()).list, list);
  }
  assert.deepEqual(heard, ["login_refused", "signed_out"]);
  store.run("off");
  assert.equal(store.getSnapshot().list, undefined);
});

// Why: a name that the factory told can stand in any list and in the result of a request, also before a project is there.
test("a missing project takes every list away, but not the owner's own request for a project", async (t) => {
  const source = scenarioSource({
    initial: { board: { ok: false, problem: "no_answer" }, projects: { state: "listed", rows: [] } },
    act: async () => ({ state: "unknown" }),
  });
  const board = beside();
  const store = createProjectsStore(source, board);
  t.after(() => store.run("off"));
  const listed = async (...rows: ProjectRow[]) => {
    source.update({ projects: { state: "listed", rows } });
    void store.retry();
    await setImmediate();
  };
  store.run("page");
  await setImmediate();
  store.add(addition.action);
  await setImmediate();
  board.refused("no_project");
  assert.equal(store.getSnapshot().list, undefined);
  assert.equal(store.getSnapshot().adding.state, "unknown");
  const requestId = (store.getSnapshot().adding as { press: Press }).press.commandId;
  const forgets = () => {
    board.refused("no_project");
    assert.match(JSON.stringify(store.getSnapshot().adding), /taken/);
    assert.doesNotMatch(JSON.stringify(store.getSnapshot()), /told/);
  };
  await listed(row({ requestId, name: "told", state: "setting_up" }));
  assert.match(JSON.stringify(store.getSnapshot().adding), /taken.*told/);
  forgets();
  await listed(row({ requestId, projectId: DOCS, name: "told" }));
  assert.match(JSON.stringify(store.getSnapshot().adding), /taken.*told/);
  forgets();
  // A list without any project takes the name of the added one away, too.
  const other = row({ requestId: "another", name: "other", state: "setting_up" });
  for (const projects of [
    { state: "listed", rows: [] },
    { state: "listed", rows: [other] },
    { state: "not_for_login" },
  ] as const) {
    await listed(row({ requestId, projectId: DOCS, name: "told" }));
    assert.match(JSON.stringify(store.getSnapshot().adding), /taken.*told/);
    source.update({ projects });
    void store.retry();
    await setImmediate();
    assert.match(JSON.stringify(store.getSnapshot().adding), /taken/);
    assert.doesNotMatch(JSON.stringify(store.getSnapshot()), /told/, JSON.stringify(projects));
  }
  // The request itself can be all that the list has. What it says of that stays.
  await listed(row({ requestId, name: "told", state: "setting_up" }));
  assert.match(JSON.stringify(store.getSnapshot().adding), /taken.*told/);
});

const listing = (rows: readonly object[]) => ({
  acceptsProjects: true,
  projects: rows,
});
const named = (name: string, projectId: string) => ({ name, projectId, state: "ready", revision: "1" });

test("a late list cannot undo the projects named after an addition", async (t) => {
  const started = Promise.withResolvers<void>();
  const old = Promise.withResolvers<object>();
  let first = true;
  const { login } = await factory(t, (path) => {
    if (path.startsWith("/v1/capabilities"))
      return { versions, authorizedChoices: [SHOP], operations: ["ListInstanceProjects"] };
    if (path.endsWith("/project-requests"))
      return { requestId: REQUEST, name: "docs", state: "checking", since: new Date().toISOString() };
    if (first) {
      first = false;
      started.resolve();
      return old.promise;
    }
    return listing([named("docs", DOCS)]);
  });
  const board = boardProjects(login, 60_000);
  const pending = board.list();
  await started.promise;
  assert.deepEqual(await board.act(addition), { state: "accepted" });
  await board.list();
  old.resolve(listing([named("shop", SHOP)]));
  await pending;
  assert.ok(await board.open(DOCS));
  assert.equal(await board.open(SHOP), undefined);
});

// Why: the client throws before it sends such a request. That looked like an answer that got lost, and locked the form.
test("a request that the client would never send is refused with its fields, and one that got lost is not", async (t) => {
  t.mock.method(console, "error", () => {});
  const { login, asked } = await factory(t, () => undefined);
  const { act } = boardProjects(login, 0);
  const add = (more: object) => act({ commandId: REQUEST, action: { ...addition.action, ...more } });
  const wrong = (...fields: string[]) => ({ state: "refused", code: "invalid_request", fields });
  for (const repository of [
    "-acme/docs",
    "acme--2/docs",
    "acme/..",
    "acme/docs.git.git",
    "docs",
    `acme/${"x".repeat(101)}`,
  ])
    assert.deepEqual(await add({ repository }), wrong("repository"), repository);
  assert.deepEqual(await add({ linearTeam: "x".repeat(101), name: "Docs" }), wrong("linearTeam", "name"));
  assert.deepEqual(asked, []);
  assert.deepEqual(await add({ repository: "https://github.com/acme/docs/", name: "docs-2" }), { state: "unknown" });
  assert.equal(asked.length, 1);
});

test("an addition that the factory has refused already is not said to be taken", async (t) => {
  let state = "refused";
  const since = "2026-12-28T00:00:00.000Z";
  const { login } = await factory(t, () => ({ requestId: REQUEST, name: "docs", state, since }));
  const { act } = boardProjects(login, 0);
  assert.deepEqual(await act(addition), { state: "refused", code: "project_refused", receipt: true });
  state = "checking";
  assert.deepEqual(await act(addition), { state: "accepted" });
});

test("only a project that the factory lists is stopped, and as itself", async (t) => {
  t.mock.method(console, "error", () => {});
  let projects = [named("shop", SHOP)];
  const { login, asked } = await factory(t, (path) =>
    path.startsWith("/v1/capabilities")
      ? { versions, authorizedChoices: [SHOP], operations: ["ListInstanceProjects"] }
      : path.startsWith("/v1/projects/")
        ? undefined
        : listing(projects),
  );
  const { act } = boardProjects(login, 0);
  const stop = { commandId: "press-1", action: { kind: "stop_project", projectId: DOCS, revision: "1" } } as const;
  assert.equal(await act(stop, SHOP), undefined);
  assert.ok(!asked.some((path) => path.startsWith("/v1/projects/")));
  projects = [...projects, named("docs", DOCS)];
  assert.deepEqual(await act(stop, SHOP), { state: "unknown" });
  const sent = asked.filter((path) => path.startsWith("/v1/projects/"));
  assert.ok(sent.length > 0 && sent.every((path) => path.includes(DOCS)));
});

// Why: the page throws everything away only if it hears of the refusal as one.
for (const refusing of ["/v1/capabilities", "/v1/instance/new-version"])
  test(`a login refused at ${refusing} is told as one, to a read of the list and to a press`, async (t) => {
    t.mock.method(console, "error", () => {});
    const { login } = await factory(t, (path) => {
      if (path.startsWith(refusing)) return REFUSED_LOGIN;
      return path.startsWith("/v1/capabilities")
        ? { versions, authorizedChoices: [SHOP], operations: ["ListInstanceProjects", "GetNewVersion"] }
        : listing([]);
    });
    const { act, list } = boardProjects(login, 0);
    const stop = { commandId: "press-1", action: { kind: "stop_project", projectId: DOCS, revision: "1" } } as const;
    assert.deepEqual(await act(stop, SHOP), { state: "refused", code: "unauthenticated" });
    await assert.rejects(list(), { problem: "login_refused" });
  });

test("a press whose project can't be looked up was never sent", async (t) => {
  t.mock.method(console, "error", () => {});
  const { login, asked } = await factory(t, () => undefined);
  const { act } = boardProjects(login, 0);
  const stop = { commandId: "press-1", action: { kind: "stop_project", projectId: DOCS, revision: "1" } } as const;
  const outcome = await act(stop, SHOP);
  assert.deepEqual(outcome, { state: "refused", code: "not_sent" });
  assert.deepEqual(
    asked.filter((path) => path.startsWith("/v1/projects/")),
    [],
  );
  const sending = { state: "sending", press: stop, name: "docs" } as const;
  assert.match(
    controlNotice(controlAnswered(sending, "press-1", outcome ?? { state: "done" }))?.text ?? "",
    /sent nothing/,
  );
});

// Why: a name that the factory took from a mistyped repository would name the right one.
test("a refused request comes back into the form as it was asked for", () => {
  const request = row({ requestId: REQUEST, repository: "acme/Docs.Site", linearTeam: "DOC", name: "docs-site" });
  const own = { state: "taken", press: addition } as const;
  assert.deepEqual(fieldsOf(request, { state: "none" }), { repository: "acme/Docs.Site", linearTeam: "DOC", name: "" });
  assert.equal(fieldsOf(row({ ...request, name: "site" }), { state: "none" }).name, "site");
  assert.equal(fieldsOf(row({ ...request, name: "site" }), own).name, "");
  const fields = { repository: " acme/docs", linearTeam: "DOC", name: "" };
  const wrong = addingAnswered(
    { ...own, state: "sending", doubt: false },
    REQUEST,
    refused("invalid_request", { fields: ["repository"] }),
  );
  assert.deepEqual(refusedFields(wrong, fields), ["repository"]);
  assert.deepEqual(refusedFields(wrong, { ...fields, repository: "acme/docs2" }), []);
});

const stopOf = (projectId: string, revision = "1") => ({ kind: "stop_project", projectId, revision }) as const;
/** A store whose factory lists `shop` and `docs`, and the presses that it sent. */
async function managed(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: Date.parse("2026-12-28T10:00:00Z") });
  const rows = [named("shop", SHOP), named("docs", DOCS)] as unknown as ProjectRow[];
  const list = { state: "listed", rows } as const;
  const sent: Press[] = [];
  const heard: string[] = [];
  const asked: string[] = [];
  const held: { receipts: boolean; list?: Promise<undefined> } = { receipts: false };
  const next: { answer: Promise<Outcome> } = { answer: Promise.resolve({ state: "done" }) };
  const source = scenarioSource({
    initial: { board: { ok: false, problem: "no_answer" }, projects: list },
    now: Date.now(),
    act: (press) => {
      sent.push(press);
      return next.answer;
    },
    intercept: async (query) => {
      if (query.kind === "projects") return held.list;
      if (query.kind !== "receipt") return undefined;
      asked.push(query.commandId);
      return held.receipts ? new Promise<never>(() => {}) : undefined;
    },
  });
  const store = createProjectsStore(
    source,
    beside({ refresh: () => heard.push("refresh"), refused: (problem) => heard.push(problem) }),
  );
  t.after(() => store.run("off"));
  const later = async (ms: number) => {
    source.advance(ms);
    t.mock.timers.tick(ms);
    await setImmediate();
    await setImmediate();
  };
  /** The clock goes on before anything that waits for it. */
  const jump = (ms: number) => {
    source.advance(ms);
    t.mock.timers.setTime(Date.now() + ms);
  };
  store.run("page");
  await later(0);
  return {
    source,
    store,
    list,
    rows,
    sent,
    heard,
    held,
    asked,
    next,
    later,
    jump,
    control: () => store.getSnapshot().control,
  };
}

test("a question ends once and one press goes out for it, and what comes back after a sign-out is for nobody", async (t) => {
  const { store, sent, heard, next, later, control } = await managed(t);
  store.ask(stopOf(DOCS), "docs");
  // The owner leaves the page and comes back: the old question must not come up again.
  store.answer(false);
  assert.equal(control().state, "none");
  store.answer(true);
  assert.equal(sent.length, 0);
  await later(0);
  store.ask(stopOf(DOCS), "docs");
  store.answer(true);
  store.answer(true);
  await later(0);
  assert.deepEqual(
    sent.map(({ action }) => action),
    [stopOf(DOCS)],
  );
  assert.deepEqual([control().state, heard], ["none", ["refresh"]]);
  const held = Promise.withResolvers<Outcome>();
  next.answer = held.promise;
  store.ask(stopOf(DOCS), "docs");
  store.answer(true);
  store.run("off");
  // Somebody has signed in again before the old answer says that the old session is over.
  store.run("page");
  held.resolve(refused("signed_out"));
  await later(0);
  assert.deepEqual([control().state, heard.at(-1)], ["none", "refresh"]);
  store.run("off");

  // A lost addition goes out again as the same one.
  next.answer = Promise.resolve({ state: "unknown" });
  store.run("page");
  await later(0);
  store.add(addition.action);
  await later(0);
  store.addAgain();
  const [first, second] = sent.slice(-2);
  assert.match(first?.commandId ?? "", /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(second, first);
});

test("a completed control waits for a list asked for after its answer", async (t) => {
  const { store, held, later, sent, control } = await managed(t);
  const old = Promise.withResolvers<undefined>();
  held.list = old.promise;
  await later(5_000);
  const next = Promise.withResolvers<undefined>();
  held.list = next.promise;
  store.ask(stopOf(DOCS), "docs");
  store.answer(true);
  await later(0);
  old.resolve(undefined);
  await later(0);
  store.ask(stopOf(DOCS), "docs");
  store.answer(true);
  assert.equal(sent.length, 1);
  store.ask(stopOf(SHOP), "shop");
  assert.equal(control().state, "asking");
  store.answer(false);
  next.resolve(undefined);
  await later(0);
  store.ask(stopOf(DOCS), "docs");
  assert.equal(control().state, "asking");
});

// Why: dismissing an unknown outcome must not make the pre-press revision usable again.
test("a lost stop waits for a new project list even after its notice is dismissed", async (t) => {
  const { source, store, list, rows, sent, held, next, later, control } = await managed(t);
  const refresh = Promise.withResolvers<undefined>();
  held.list = refresh.promise;
  next.answer = Promise.resolve({ state: "unknown" });
  store.ask(stopOf(DOCS), "docs");
  store.answer(true);
  await later(0);
  assert.match(controlNotice(control())?.text ?? "", /Nobody knows yet whether it was done/);
  store.leaveControl();

  store.ask(stopOf(DOCS), "docs");
  store.answer(true);
  assert.equal(sent.length, 1, "the previous revision cannot be pressed while the list is on its way");

  source.update({
    projects: {
      ...list,
      rows: rows.map((row) => (row.projectId === DOCS ? { ...row, state: "paused", revision: "2" } : row)),
    },
  });
  refresh.resolve(undefined);
  await later(0);
  const start = { kind: "start_project", projectId: DOCS, revision: "2" } as const;
  store.ask(start, "docs");
  store.answer(true);
  assert.deepEqual(sent[1]?.action, start);
});

test("a question expires while the next list is still on its way", async (t) => {
  const { store, held, later, jump, control, sent } = await managed(t);
  jump(59_000);
  store.ask(stopOf(DOCS), "docs");
  await later(0);
  // The new list gives the question another minute.
  const next = Promise.withResolvers<undefined>();
  held.list = next.promise;
  jump(59_000);
  await later(0);
  assert.equal(control().state, "asking");
  await later(1_001);
  assert.deepEqual(control(), { state: "outdated", name: "docs", why: "old" });
  next.resolve(undefined);
  await later(0);
  store.answer(true);
  assert.equal(sent.length, 0);
});

// Why: the dialog stood over a list that had changed below it, and its button still sent the press.
test("a question closes and says why once the list is old, closed or different", async (t) => {
  const { source, store, list, rows, sent, later, jump, control } = await managed(t);
  const changes = [
    [{ ok: false, problem: "no_answer" }, "old"],
    [{ ...list, closedBecause: "maintenance" }, "closed"],
    [{ ...list, rows: rows.map((each) => ({ ...each, revision: "2" })) }, "changed"],
    [{ ...list, rows: rows.map((each) => ({ ...each, state: "paused" })) }, "changed"],
    [{ ...list, rows: rows.slice(0, 1) }, "changed"],
  ] as const;
  for (const [projects, why] of changes) {
    source.update({ projects: list });
    await later(5_000);
    store.ask(stopOf(DOCS), "docs");
    source.update({ projects } as Parameters<typeof source.update>[0]);
    await later(5_000);
    assert.deepEqual(control(), { state: "outdated", name: "docs", why });
    assert.match(controlNotice(control())?.text ?? "", /Nothing was sent/);
    store.answer(true);
  }
  // Whoever comes back to a page that slept has an old list, before a new one is there.
  source.update({ projects: list });
  await later(5_000);
  store.ask(stopOf(DOCS), "docs");
  store.setVisible(false);
  await later(61_000);
  store.setVisible(true);
  assert.equal(control().state, "outdated");
  await later(0);
  // The clock can pass the limit without any answer.
  store.ask(stopOf(DOCS), "docs");
  assert.equal(outdated(stopOf(DOCS), store.getSnapshot(), Date.now()), undefined);
  jump(61_000);
  store.answer(true);
  assert.equal(control().state, "outdated");
  assert.equal(sent.length, 0);
});

test("a refusal about one project holds up no other, and is gone after the owner went to look", async (t) => {
  const { store, next, later, control } = await managed(t);
  next.answer = Promise.resolve(refused("unroutable", { reason: "open_item:EX-2" }));
  const refuse = async () => {
    store.ask(stopOf(SHOP), "shop");
    store.answer(true);
    await later(0);
    assert.equal(control().state, "refused");
  };
  await refuse();
  store.ask(stopOf(DOCS), "docs");
  assert.equal(control().state, "asking");
  store.answer(false);
  await refuse();
  store.leaveControl();
  assert.equal(control().state, "none");
});

// Why: the receipt was read only after a good list, so a list that failed kept a press open that was long over.
test("a lost press is settled by its receipt while no list arrives, with one question at a time", async (t) => {
  const { source, store, heard, asked, next, later, control } = await managed(t);
  next.answer = Promise.resolve({ state: "unknown" });
  store.ask(stopOf(DOCS), "docs");
  store.answer(true);
  await later(0);
  const { press } = control() as Extract<ReturnType<typeof control>, { state: "unknown" }>;
  source.update({ projects: { ok: false, problem: "no_answer" } });
  await later(5_000);
  assert.deepEqual([control().state, asked.length], ["unknown", 2]);
  source.update({ receipts: { [press.commandId]: { state: "done" } } });
  await later(5_000);
  assert.deepEqual([control().state, heard], ["none", ["refresh"]]);

  source.update({ projects: { state: "listed", rows: [named("docs", DOCS)] as unknown as ProjectRow[] } });
  await later(5_000);
  store.ask(stopOf(DOCS), "docs");
  store.answer(true);
  await later(0);
  const again = control();
  assert.ok(again.state === "unknown");
  source.update({ receipts: { [again.press.commandId]: { ok: false, problem: "login_refused" } } });
  await later(5_000);
  assert.deepEqual([control().state, heard], ["none", ["refresh", "login_refused"]]);
});

test("whoever stops waiting for one receipt doesn't wait for it with the next press", async (t) => {
  const { store, asked, held, next, later } = await managed(t);
  next.answer = Promise.resolve({ state: "unknown" });
  held.receipts = true;
  for (const [projectId, name] of [
    [SHOP, "shop"],
    [DOCS, "docs"],
  ] as const) {
    store.ask(stopOf(projectId), name);
    store.answer(true);
    await later(0);
    store.leaveControl();
  }
  assert.equal(new Set(asked).size, 2);
});

// Why: the page draws the age of the list every few seconds, so its button can still stand there.
test("no addition goes out on an old or closed list, and a lost one stays lost", async (t) => {
  const { source, store, list, sent, next, later, jump } = await managed(t);
  const adding = () => store.getSnapshot().adding;
  jump(61_000);
  store.add(addition.action);
  assert.equal(adding().state, "refused");
  assert.match(addingNotice(adding())?.text ?? "", /The list is old, so the board sent nothing/);
  await later(5_000);
  source.update({ projects: { ...list, closedBecause: "maintenance" } });
  await later(5_000);
  store.add(addition.action);
  assert.match(addingNotice(adding())?.text ?? "", /takes no requests now, so the board sent nothing/);
  assert.equal(sent.length, 0);

  source.update({ projects: list });
  await later(5_000);
  next.answer = Promise.resolve({ state: "unknown" });
  store.add(addition.action);
  await later(0);
  assert.equal(sent.length, 1);
  jump(61_000);
  store.addAgain();
  assert.equal(sent.length, 1);
  assert.equal(adding().state, "unknown");
  assert.match(addingNotice(adding())?.text ?? "", /The list is old, so the board sent nothing.*answer was lost/);
  // Whoever comes back to the page sees what would go out again.
  assert.deepEqual(heldFields(adding()), { repository: "acme/docs", linearTeam: "DOC", name: "" });
  await later(5_000);
  store.addAgain();
  assert.deepEqual(sent[1], sent[0]);
});

test("a list that came before the lost answer settles an addition", async (t) => {
  const { source, store, list, rows, sent, next, later } = await managed(t);
  const held = Promise.withResolvers<Outcome>();
  next.answer = held.promise;
  store.add(addition.action);
  const mine = row({ requestId: sent[0]?.commandId, projectId: REQUEST });
  source.update({ projects: { ...list, rows: [...rows, mine] } });
  await later(5_000);
  assert.equal(store.getSnapshot().adding.state, "sending");
  source.update({ projects: { ok: false, problem: "no_answer" } });
  held.resolve({ state: "unknown" });
  await later(0);
  assert.equal(store.getSnapshot().adding.state, "taken");
});

// Why: the factory also found an account, which must stay on the server.
test("only the four initial agent settings leave the server", async (t) => {
  const setup = { model: "example", effort: "high", workType: "code", baseBranch: "main" };
  const found = {
    ...setup,
    repository: "acme/docs",
    account: "example",
    team: { key: "A", name: "Team" },
    profile: "profile",
    allowedHosts: [],
    skippedPaths: [],
  };
  const project = {
    ...named("docs", DOCS),
    repository: "acme/docs",
    linearTeam: "A",
    requestId: REQUEST,
    since: "2026-12-28T00:00:00.000Z",
  };
  const { login } = await factory(t, (path) =>
    path.startsWith("/v1/capabilities")
      ? { versions, authorizedChoices: [DOCS], operations: ["ListInstanceProjects"] }
      : { acceptsProjects: true, projects: [{ ...project, found }] },
  );
  assert.deepEqual(await boardProjects(login, 0).list(), {
    state: "listed",
    defaultProjectId: login.projectId,
    rows: [{ ...project, setup }],
  });
});

// Why: a page retry must reach the engine before the four-second cache expires.
test("Retry through the server skips a failed board and then a missing policy", async (t) => {
  t.mock.method(console, "error", () => {});
  let reads = 0;
  const { login } = await factory(t, (path) => {
    if (path.endsWith("/work") && ++reads > 1) return { projectId: SHOP, items: [] };
    if (path.endsWith("/admission") && reads > 2) return { ...draining.value, projectId: SHOP };
  });
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "board-retry-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const known = sessions(folder);
  const entry = known.enter(known.newCode());
  assert.ok(entry.ok);
  const port = Number(await freePort());
  t.after(await serveBoard({ port, files: new Map(), sessions: known, projects: boardProjects(login, 4000) }));
  const headers = {
    Host: `factory.localhost:${port}`,
    "Sec-Fetch-Site": "same-origin",
    Cookie: `board-${port}=${entry.session}`,
    "X-Board-Key": entry.key,
  };
  const read = (path: string) =>
    new Promise<unknown>((resolve, reject) => {
      request({ host: "127.0.0.1", port, path, headers }, (response) => resolve(json(response)))
        .on("error", reject)
        .end();
    });
  assert.deepEqual(await read("/data/board"), { problem: "no_answer" });
  assert.partialDeepStrictEqual(await read("/data/board?retry=1"), { items: [] });
  assert.partialDeepStrictEqual(await read("/data/board?retry=1"), { admission: { draining: true } });
  assert.equal(reads, 3);
});

// Why: the page clears itself after a refusal. An answer the server kept from before would bring the old names back.
test("nothing that was read before a refusal is given out after it", async (t) => {
  t.mock.method(console, "error", () => {});
  let name = "secret";
  const { login, asked } = await factory(t, (path) =>
    path.startsWith("/v1/capabilities")
      ? { versions, authorizedChoices: [SHOP], operations: ["ListInstanceProjects"] }
      : path.startsWith("/v1/projects/")
        ? undefined
        : listing([named(name, SHOP)]),
  );
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "board-refusal-")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const known = sessions(folder);
  const entry = known.enter(known.newCode());
  assert.ok(entry.ok);
  const port = Number(await freePort());
  const projects = boardProjects(login, 60_000);
  const open: typeof projects.open = async (id) => {
    const project = await projects.open(id);
    const usage = () => Promise.reject(new ReadFailed("login_refused"));
    return project && { ...project, reads: { ...project.reads, usage } };
  };
  t.after(await serveBoard({ port, files: new Map(), sessions: known, projects: { ...projects, open } }));
  const ask = (path: string, projectId = SHOP, body?: object) =>
    new Promise<string>((resolve, reject) => {
      const headers = {
        Host: `factory.localhost:${port}`,
        Origin: `http://factory.localhost:${port}`,
        "Sec-Fetch-Site": "same-origin",
        "Content-Type": "application/json",
        Cookie: `board-${port}=${entry.session}`,
        "X-Board-Key": entry.key,
        "X-Board-Project": projectId,
      };
      request({ host: "127.0.0.1", port, path, headers, method: body ? "POST" : "GET" }, (response) =>
        resolve(text(response)),
      )
        .on("error", reject)
        .end(body && JSON.stringify(body));
    });
  const boards = async () => {
    await ask("/data/board");
    return asked.filter((path) => path.startsWith(`/v1/projects/${SHOP}`)).length;
  };
  const stop = { commandId: "press-1", kind: "stop_project", projectId: DOCS, revision: "1" };
  for (const refusal of [
    () => ask("/data/usage/item-1"),
    () => ask("/data/board", DOCS),
    () => ask("/data/actions", SHOP, stop),
  ]) {
    name = "secret";
    assert.match(await refusal(), /login_refused|no_project/);
    assert.match(await ask("/data/projects"), /secret/);
    const before = await boards();
    assert.equal(await boards(), before, "an answer is shared for a while");
    name = "shop";
    assert.match(await ask("/data/projects"), /secret/);
    assert.match(await refusal(), /login_refused|no_project/);
    assert.match(await ask("/data/projects"), /"shop"/);
    assert.ok((await boards()) > before);
  }
});

// Why: a refusal elsewhere drops the list that is on its way. Whoever waits for it still gets its answer.
test("a project is opened by the list that was asked for it, also if a refusal came meanwhile", async (t) => {
  const started = Promise.withResolvers<void>();
  const list = Promise.withResolvers<object>();
  const { login } = await factory(t, (path) => {
    if (path.startsWith("/v1/capabilities"))
      return { versions, authorizedChoices: [SHOP], operations: ["ListInstanceProjects"] };
    started.resolve();
    return list.promise;
  });
  const board = boardProjects(login, 60_000);
  const opening = board.open(DOCS);
  await started.promise;
  board.refused();
  list.resolve(listing([named("docs", DOCS)]));
  assert.ok(await opening);
});

const newer = {
  state: "available",
  running: "a".repeat(40),
  available: "b".repeat(40),
  changes: ["Starts are faster"],
  waitingFor: [],
  staysOpen: [],
  sentence: "A newer version is available.",
};

// Why: who may not choose still has to see the state, and an update that can't be read must not take the projects away.
test("the list says what the factory tells of its update, and who may choose", async (t) => {
  let operations = ["ListInstanceProjects", "GetNewVersion", "ChooseNewVersion"];
  let version: object | undefined = newer;
  const { login, asked } = await factory(t, (path) =>
    path.startsWith("/v1/capabilities")
      ? { versions, authorizedChoices: [SHOP], operations }
      : path === "/v1/instance/new-version"
        ? version
        : { acceptsProjects: true, projects: [] },
  );
  const board = boardProjects(login, 0);
  const { staysOpen: _, ...told } = newer;
  assert.deepEqual((await board.list()).version, { ...told, mayChoose: true });
  operations = ["GetNewVersion"];
  assert.deepEqual((await board.list()).version, { ...told, mayChoose: false });
  version = undefined;
  operations = ["ListInstanceProjects", "GetNewVersion"];
  assert.deepEqual(await board.list(), { state: "listed", defaultProjectId: login.projectId, rows: [], version: null });
  asked.length = 0;
  operations = ["ListInstanceProjects"];
  assert.deepEqual(await board.list(), { state: "listed", defaultProjectId: login.projectId, rows: [] });
  assert.ok(!asked.includes("/v1/instance/new-version"));
});

test("a choice about the update holds one known word", () => {
  const press = { commandId: REQUEST, kind: "choose_version", choice: "once-idle" };
  assert.deepEqual(pressIn(press), { commandId: REQUEST, action: { kind: "choose_version", choice: "once-idle" } });
  assert.equal(pressIn({ ...press, choice: "later" }), undefined);
  assert.equal(pressIn({ ...press, version: newer.available }), undefined);
});

/** A page whose factory tells `version`, and what it does with a choice. */
function updates(act: (press: Press) => Promise<Outcome>) {
  const told = { ...newer, mayChoose: true } as unknown as Version;
  const listing = (version: Version | null) => ({ state: "listed", rows: [], version }) as const;
  const source = scenarioSource({
    initial: { board: { ok: false, problem: "no_answer" }, projects: listing(told) },
    now: Date.now(),
    act,
  });
  const restart: { now?: Restart | undefined } = {};
  const store = createProjectsStore(
    source,
    beside({
      setRestart(now) {
        restart.now = now;
      },
    }),
  );
  const read = async (
    projects?:
      | Version
      | null
      | { ok: false; problem: "no_answer" | "login_refused" }
      | { state: "unread"; version: Version },
  ) => {
    if (projects !== undefined)
      source.update(
        { projects: projects && ("ok" in projects || "version" in projects) ? projects : listing(projects) },
        false,
      );
    void store.retry();
    await setImmediate();
    return store.getSnapshot();
  };
  store.run("page");
  return { store, read, told, restart };
}
const silent = { ok: false, problem: "no_answer" } as const;

// Why: a press without an answer must never look like an update that has begun, and pressed again it must count once.
test("a lost choice leaves the update as the factory last told it, until the factory says something else", async (t) => {
  const presses: Press[] = [];
  const { store, read, told } = updates(async (press) => {
    presses.push(press);
    return { state: "unknown" };
  });
  t.after(() => store.run("off"));
  await read();
  await store.choose("now");
  let now = await read();
  assert.deepEqual([now.choosing.state, now.version?.state, now.updating], ["unknown", "available", undefined]);
  await store.choose("now");
  await store.choose("once-idle");
  const [first, second, other] = presses.map(({ commandId }) => commandId);
  assert.equal(second, first);
  assert.notEqual(other, first);
  now = await read({ ...told, state: "waiting" });
  assert.deepEqual([now.choosing.state, now.version?.state], ["none", "waiting"]);
  // Nothing can be chosen from an answer that isn't renewed, and not by somebody who may not.
  await read(silent);
  await store.choose("cancel");
  await read({ ...told, mayChoose: false });
  await store.choose("now");
  assert.equal(presses.length, 3);
});

// Why: the restart follows the answer at once, so nothing else may tell the page that the silence is planned.
test("only the factory's own word makes a silence a planned update, and what runs afterwards is named", async (t) => {
  const { store, read, told, restart } = updates(async () => ({
    state: "done",
    version: { ...told, state: "updating" },
  }));
  t.after(() => store.run("off"));
  await read();
  assert.equal((await read(silent)).updating, undefined);
  assert.equal(restart.now, undefined);
  await read(told);
  await store.choose("now");
  assert.ok(store.getSnapshot().updating);
  assert.ok((await read(silent)).updating);
  // The new factory can refuse the old login for a moment. The projects go, and its word about the update stays.
  const refused = await read({ ok: false, problem: "login_refused" });
  assert.deepEqual([refused.list, refused.version?.state], [undefined, "updating"]);
  assert.deepEqual(restart.now, { toldAt: refused.updating, begun: true });
  store.run("page");
  const after = { ...told, state: "current", running: newer.available } as const;
  for (let i = 0; i < 2; i++) {
    const back = await read(after);
    assert.deepEqual(
      [back.version?.state, back.version?.running, back.updating],
      ["updated", newer.available, undefined],
    );
  }
});

// Why: the last agent can finish between two reads, so the factory is gone before it says that the update is due.
test("a scheduled update is a planned one as soon as the factory is silent", async (t) => {
  const { store, read, told, restart } = updates(async () => ({ state: "unknown" }));
  t.after(() => store.run("off"));
  const after = { ...told, state: "current", running: newer.available } as const;
  // The first thing the page hears of the restart can also be a refused login.
  for (const first of [silent, { ok: false, problem: "login_refused" } as const]) {
    await read({ ...told, state: "waiting" });
    assert.equal(restart.now?.begun, false, "it still answers");
    const gone = await read(first);
    assert.deepEqual([gone.version?.state, restart.now?.begun], ["waiting", true]);
    store.run("page");
    const back = await read(after);
    assert.deepEqual(
      [back.version?.state, back.version?.running, restart.now],
      ["updated", newer.available, undefined],
    );
  }
  // The page's own board can be refused first. Whether that is the restart only the next answer about the update tells.
  for (const [answer, begun] of [
    [{ ...told, state: "waiting" }, false],
    [silent, true],
  ] as const) {
    await read({ ...told, state: "waiting" });
    store.run("refused");
    assert.deepEqual([store.getSnapshot().list, store.getSnapshot().versionUnread], [undefined, true]);
    await read(answer);
    assert.equal(restart.now?.begun, begun);
    store.run("page");
    await read(after);
  }
  // Given up, the same version goes on, and nothing was updated.
  await read({ ...told, state: "waiting" });
  assert.equal((await read({ ...told, state: "current" })).version?.state, "current");
});

// Why: a page that comes back into sight must not offer a choice about a version that is no longer the newest.
test("nothing is chosen from a version that was read before the page was out of sight or a minute ago", async (t) => {
  const presses: Press[] = [];
  const { store, read, told } = updates(async (press) => {
    presses.push(press);
    return { state: "unknown" };
  });
  t.after(() => store.run("off"));
  const now = await read(told);
  assert.equal(isVersionOld(now, Date.now()), false);
  assert.equal(isVersionOld(now, Date.now() + 61_000), true);
  store.setVisible(false);
  store.setVisible(true);
  assert.equal(isVersionOld(store.getSnapshot(), Date.now()), true);
  await store.choose("now");
  assert.equal(presses.length, 0);
  await setImmediate();
  assert.equal(isVersionOld(store.getSnapshot(), Date.now()), false);
});

// Why: the factory can tell of its update while its list of projects fails. The owner still has to see and choose it.
test("an update is told and can be chosen while the list of projects can't be read", async (t) => {
  t.mock.method(console, "error", () => {});
  let told: object | undefined = newer;
  const { login } = await factory(t, (path) =>
    path.startsWith("/v1/capabilities")
      ? {
          versions,
          authorizedChoices: [SHOP],
          operations: ["ListInstanceProjects", "GetNewVersion", "ChooseNewVersion"],
        }
      : path === "/v1/instance/new-version"
        ? told
        : undefined,
  );
  const board = boardProjects(login, 60_000);
  const { staysOpen: _, ...version } = newer;
  assert.deepEqual(await board.list(), { state: "unread", version: { ...version, mayChoose: true } });
  await assert.rejects(board.open(DOCS), { problem: "no_answer" });
  told = undefined;
  await assert.rejects(board.list(), { problem: "no_answer" });

  const presses: Press[] = [];
  const page = updates(async (press) => {
    presses.push(press);
    return { state: "unknown" };
  });
  t.after(() => page.store.run("off"));
  const now = await page.read({ state: "unread", version: page.told });
  assert.deepEqual([now.version?.state, now.list, now.problem], ["available", undefined, "no_answer"]);
  await page.store.choose("now");
  assert.equal(presses.length, 1);
});
