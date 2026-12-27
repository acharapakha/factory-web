import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { SLIDE_RULES_ID, slideRulesCss } from "../node_modules/@astryxdesign/core/dist/Layer/layerSlideRules.js";
import { pageFiles } from "../src/page-files.ts";
import tokens from "../tokens.json" with { type: "json" };

test("the page build takes its first paint, card colors and dimensions from the current tokens", async () => {
  const original = structuredClone(tokens);
  try {
    tokens.defaultTheme = "paper";
    tokens.themes.paper.colors.status.running.text = "#123456";
    tokens.typography.sizePx.body = 18;
    tokens.spacingPx.card = 21;
    tokens.sizePx.focusWidth = 4;
    const files = await pageFiles();
    const html = files.get("/")?.bytes.toString() ?? "";
    // Astryx would otherwise try to install an inline style when a button mounts.
    const sheet = html.match(/<link[^>]*rel="stylesheet"[^>]*href="\/theme\.css"[^>]*>/)?.[0];
    assert.ok(sheet?.includes(`id="${SLIDE_RULES_ID}"`));
    const css = files.get("/theme.css")?.bytes.toString() ?? "";
    assert.ok(css.includes(slideRulesCss()));
    assert.match(css, /--state-working-word: #123456;/);
    assert.match(css, /--body-size: 112\.5%;/);
    assert.match(css, /--spacing-card: 21px;/);
    assert.match(css, /--focus-outline-width: 4px;/);
    const dataset: Record<string, string> = {};
    const document = { documentElement: { dataset }, querySelector: () => null };
    runInNewContext(files.get("/theme.js")?.bytes.toString() ?? "", { document });
    assert.equal(dataset.astryxTheme, "paper");
  } finally {
    Object.assign(tokens, original);
  }
});
