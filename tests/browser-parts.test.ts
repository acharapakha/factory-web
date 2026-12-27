import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { choice, LONG, PARTS } from "../scripts/browser-tests.ts";

const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8");

/** The names of all browser tests. A name that isn't written out as one text could not be given to a part. */
function names(): string[] {
  const files = globSync("*.browser.ts", { cwd: import.meta.dirname });
  assert.ok(files.length > 0);
  return files.flatMap((file) => {
    const code = read(`tests/${file}`);
    const found = [...code.matchAll(/^test\(\s*("(?:[^"\\]|\\.)*")/gm)].map(([, name]) =>
      String(JSON.parse(name ?? "")),
    );
    assert.equal(found.length, code.match(/(?<![.\w])(?:test|it|describe|suite)(?:\.\w+)?\(/g)?.length, file);
    return found;
  });
}

// Why: a test in no part would never run in CI, and nobody would notice. So Node itself chooses here, from tests with
// the same names that do nothing.
test("every browser test runs in exactly one part", (t) => {
  const all = names();
  assert.equal(new Set(all).size, all.length, "two browser tests have the same name");
  const folder = mkdtempSync(join(tmpdir(), "browser-parts-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, "names.test.mjs");
  const added = "a new test that no part names";
  writeFileSync(
    file,
    `import { test } from "node:test";\nfor (const name of ${JSON.stringify([...all, added])}) test(name, () => console.log("ran " + name));\n`,
  );
  const { NODE_TEST_CONTEXT: _, ...env } = process.env;
  const ran = PARTS.map((part) => {
    const { stdout } = spawnSync(process.execPath, [...choice(part), file], { encoding: "utf8", env });
    return [...stdout.matchAll(/^ran (.*)$/gm)].map(([, name]) => name);
  });
  assert.deepEqual(ran.flat().toSorted(), [...all, added].toSorted());
  assert.ok(ran.at(-1)?.includes(added));
  // A name that no longer exists leaves its part shorter than it was meant to be.
  assert.deepEqual(
    Object.values(LONG)
      .flat()
      .filter((name) => !all.includes(name)),
    [],
  );
});

test("CI runs every part", () => {
  const parts = /^ {8}part: \[(.*)\]$/m.exec(read(".github/workflows/board.yml"))?.[1];
  assert.deepEqual(parts?.split(", "), PARTS);
});
