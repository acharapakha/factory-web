import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const PAGE = join(import.meta.dirname, "../src/page");

// Why: the server holds the factory's login. The page takes only types from it, so no code of the server gets there.
test("the page imports nothing of the server but types", () => {
  const outside = readdirSync(PAGE)
    .filter((name) => /\.tsx?$/.test(name))
    .flatMap((name) =>
      [...readFileSync(join(PAGE, name), "utf8").matchAll(/^(?:import|export) (?!type )[^;]*?"(\.\.\/[^"]+)"/gm)].map(
        ([, path]) => `${name}: ${path}`,
      ),
    );
  assert.deepEqual(outside, ["ThemeSwitch.tsx: ../../tokens.json"]);
});
