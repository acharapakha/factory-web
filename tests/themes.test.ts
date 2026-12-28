import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

// Why: before React loads, only the saved appearance or the system can choose the first paint.
test("first paint uses the saved appearance or follows the system", () => {
  const script = readFileSync(new URL("../src/page/next/boot.js", import.meta.url), "utf8");
  for (const choice of [null, "light", "dark", "system", "unknown"]) {
    const dataset: Record<string, string> = {};
    const scheme = { content: "" };
    const document = {
      documentElement: { dataset },
      querySelector: (selector: string) => (selector.includes("color-scheme") ? scheme : {}),
      addEventListener() {},
    };
    let repaint = () => {};
    const system = {
      matches: true,
      addEventListener(_name: string, paint: () => void) {
        repaint = paint;
      },
    };
    const keys: string[] = [];
    runInNewContext(script, {
      document,
      matchMedia: () => system,
      localStorage: {
        getItem(key: string) {
          keys.push(key);
          return choice;
        },
      },
    });
    assert.deepEqual(keys, ["next-theme"]);
    assert.equal(dataset.choice, choice === "light" || choice === "dark" ? choice : "system");
    assert.equal(dataset.theme, choice === "light" ? "light" : "dark");
    assert.equal(scheme.content, dataset.theme);
    system.matches = false;
    repaint();
    assert.equal(dataset.theme, choice === "dark" ? "dark" : "light");
    assert.equal(scheme.content, dataset.theme);
  }
});
