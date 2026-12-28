import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { type TestContext, test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { canOpen, closedText, isComing, markOf, shownRows } from "../src/page/project-words.ts";
import { createProjectsStore } from "../src/page/projects-store.ts";
import { scenarioSource } from "../src/page/scenario-source.ts";
import { boardProjects, type ProjectRow } from "../src/projects.ts";

const SHOP = "00000000-0000-4000-8000-000000000001";
const DOCS = "00000000-0000-4000-8000-000000000002";
const REQUEST = "11111111-1111-4111-8111-111111111111";
const row = (more: object): ProjectRow => ({ name: "docs", state: "ready", ...more }) as ProjectRow;
/** A factory that answers each call by its path. */
async function factory(t: TestContext, answers: (path: string) => object | undefined) {
  const asked: string[] = [];
  const server = createServer(({ url = "" }, response) => {
    asked.push(url);
    const body = answers(url);
    if (!body) return response.destroy();
    response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(body));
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

test("a list that can't be renewed stays as an old one, and goes with the login", async () => {
  const list = { state: "listed", rows: [row({ projectId: DOCS })] } as const;
  const board = { ok: false, problem: "no_answer" } as const;
  const source = scenarioSource({ initial: { board, projects: list } });
  const refusals: string[] = [];
  const store = createProjectsStore(source, (problem) => {
    refusals.push(problem);
    store.run("off");
  });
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
  // The board has the same login, so it has to hear of it.
  for (const problem of ["login_refused", "signed_out"] as const) {
    source.update({ projects: { ok: false, problem } });
    assert.deepEqual(await reread(), {});
    source.update({ projects: list });
    store.run("page");
    await setImmediate();
    assert.deepEqual(store.getSnapshot().list, list);
  }
  assert.deepEqual(refusals, ["login_refused", "signed_out"]);
  store.run("off");
  assert.deepEqual(store.getSnapshot(), {});
});
