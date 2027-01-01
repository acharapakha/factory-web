import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { affected, choice, PARTS } from "../scripts/browser-tests.ts";

// Why: docs and unit tests need no browser, and a suite-only edit must run the suite that changed.
test("changed files select the browser suites that use them", () => {
  const files = ["next-ticket.browser.ts", "next-session.browser.ts", "next-board.browser.ts", "server.engine.ts"];
  assert.deepEqual(affected(["README.md", "tests/actions.test.ts"], files), []);
  assert.deepEqual(affected(["tests/next-ticket.browser.ts"], files), ["next-ticket.browser.ts"]);
  assert.deepEqual(affected(["tests/deleted.browser.ts"], files), []);
  assert.deepEqual(affected(["tests/engine.ts"], files), ["next-session.browser.ts", "server.engine.ts"]);
  assert.deepEqual(affected(["tests/scenario-page.ts"], files), ["next-ticket.browser.ts", "next-board.browser.ts"]);
  assert.deepEqual(affected(["src/page/next/boot.js"], files), files);
});

// Why: a failed setup must say which suites never ran.
test("unstarted engine suites are named when the board has not been built", (t) => {
  const root = mkdtempSync(join(tmpdir(), "board-check-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const environment = new URL("../scripts/browser-environment.ts", import.meta.url).href;
  const script = join(root, "check.mjs");
  writeFileSync(
    script,
    `import { runBrowserTests } from ${JSON.stringify(environment)};
await runBrowserTests(${JSON.stringify(root)}, ["server.engine.ts", "next-session.browser.ts"], true);`,
  );
  const result = spawnSync(process.execPath, [script], { encoding: "utf8", timeout: 5000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Unfinished suite: server\.engine\.ts/);
  assert.match(result.stderr, /Unfinished suite: next-session\.browser\.ts/);
  assert.match(result.stderr, /pnpm run build/);
});

const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");

// Why: a file in no part would never run in CI. A new suite belongs in the last part automatically.
test("every browser and engine suite runs in exactly one part", () => {
  const all = globSync(["*.browser.ts", "*.engine.ts"], { cwd: import.meta.dirname });
  assert.ok(all.length);
  assert.deepEqual(choice(undefined, all), all);
  const added = "another.browser.ts";
  const files = [...all, added];
  const parts = PARTS.map((part) => choice(part, files));
  assert.deepEqual(parts.flat().toSorted(), files.toSorted());
  assert.ok(parts.at(-1)?.includes(added));
  assert.throws(() => choice("keys", added.split(",")), /No such tests/);
  for (const file of all)
    if (file.endsWith(".engine.ts") || read(`tests/${file}`).includes('from "./engine.ts"'))
      assert.ok(choice("engine", all).includes(file), file);
});

test("CI runs every part", () => {
  const parts = /^ {8}part: \[(.*)\]$/m.exec(read(".github/workflows/board.yml"))?.[1];
  assert.deepEqual(parts?.split(", "), PARTS);
});
