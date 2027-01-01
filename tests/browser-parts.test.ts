import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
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
