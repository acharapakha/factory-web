import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";

const PAGE = join(import.meta.dirname, "../src/page");

// Why: the server holds the factory's login. The page takes only types from it, so no code of the server gets there.
test("the page imports nothing of the server but types", () => {
  const outside = readdirSync(PAGE, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.[jt]sx?$/.test(name))
    .flatMap((name) =>
      [
        ...readFileSync(join(PAGE, name), "utf8").matchAll(/^(?:import|export) (?!type )[^;]*?"(\.\.\/[^"]+)"/gm),
      ].flatMap(([, path]) =>
        path && relative(PAGE, resolve(PAGE, dirname(name), path)).startsWith("..") ? [`${name}: ${path}`] : [],
      ),
    );
  assert.deepEqual(outside, ["ThemeSwitch.tsx: ../../tokens.json"]);
});
