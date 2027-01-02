// CI runs these parts on separate machines. The changed check schedules the selected files together.
import { spawnSync } from "node:child_process";
import { globSync } from "node:fs";
import { join } from "node:path";

// Keep the installed board and its browser sessions together. Only this part needs the factory's API.
export const GROUPS: Readonly<Record<string, readonly string[]>> = {
  engine: ["server.engine.ts", "next-session.browser.ts"],
  tickets: ["next-ticket.browser.ts", "next-agents.browser.ts"],
  board: ["next-board.browser.ts", "next-settings.browser.ts"],
  keys: ["next-keys.browser.ts"],
  live: ["next-live.browser.ts", "next-run-tools.browser.ts", "next-takeover.browser.ts"],
  offline: ["next-offline.browser.ts", "next-update.browser.ts", "next-loading.browser.ts"],
};
export const PARTS = [...Object.keys(GROUPS), "rest"];

export function choice(part: string | undefined, all: string[]): readonly string[] {
  if (part === undefined) return all;
  if (!PARTS.includes(part)) throw new Error(`Unknown part ${part}. The parts are: ${PARTS.join(", ")}.`);
  const named = Object.values(GROUPS).flat();
  // Node passes over a file that isn't there.
  const missing = named.filter((file) => !all.includes(file));
  if (missing.length) throw new Error(`No such tests: ${missing.join(", ")}`);
  return GROUPS[part] ?? all.filter((file) => !named.includes(file));
}

const boardOnly =
  /^(?:[^/]+\.md|LICENSE|\.editorconfig|\.git(?:ignore|attributes)|biome\.json|assets\/.*|tests\/[^/]+\.test\.ts|tests\/built\.ts|scripts\/(?:git-hooks\.ts|public-text(?:\.test)?\.ts|(?:test_)?already.tested\.py)|\.github\/(?:CODEOWNERS|dependabot\.yml|workflows\/release\.yml))$/;

export function affected(paths: string[], all: string[]): string[] {
  const selected = new Set<string>();
  for (const path of paths) {
    if (boardOnly.test(path)) continue;
    const suite = /^tests\/([^/]+\.(?:browser|engine)\.ts)$/.exec(path)?.[1];
    if (suite) selected.add(suite);
    else if (/^(?:scripts\/build\.ts|tests\/(?:engine|start-board|commands-api)\.ts)$/.test(path))
      for (const file of GROUPS.engine ?? []) selected.add(file);
    else if (path === "tests/scenario-page.ts") {
      for (const file of all) if (!GROUPS.engine?.includes(file)) selected.add(file);
    } else if (path === "tests/browser.ts") {
      for (const file of all) if (file.endsWith(".browser.ts")) selected.add(file);
    } else {
      // The suites load the shared board application. Unknown inputs can also affect the whole build.
      return all;
    }
  }
  return all.filter((file) => selected.has(file));
}

function changed(root: string): string[] {
  const git = (...args: string[]) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    if (result.status !== 0)
      throw new Error("Could not read the changed files from Git; set BASE to an available comparison commit.");
    return result.stdout.trimEnd().split("\0").filter(Boolean);
  };
  const [base] = git("rev-parse", "--verify", "--end-of-options", `${process.env.BASE ?? "HEAD"}^{commit}`);
  if (!base) throw new Error("Could not resolve BASE to a Git commit.");
  return [
    ...git("diff", "--name-only", "--no-renames", "-z", base, "--"),
    ...git("ls-files", "-z", "--others", "--exclude-standard"),
  ];
}

if (import.meta.main) {
  try {
    const root = join(import.meta.dirname, "..");
    const folder = join(root, "tests");
    const files = globSync(["*.browser.ts", "*.engine.ts"], { cwd: folder });
    const part = process.argv[2];
    // Start the longer suites before the short ones so they don't leave an idle tail.
    const first = [
      "next-settings.browser.ts",
      "next-session.browser.ts",
      "next-live.browser.ts",
      "next-board.browser.ts",
      "next-ticket.browser.ts",
      "server.engine.ts",
      "next-update.browser.ts",
      "next-keys.browser.ts",
    ];
    const tests =
      part === "--changed"
        ? affected(changed(root), [
            ...first.filter((file) => files.includes(file)),
            ...files.filter((file) => !first.includes(file)),
          ])
        : choice(part, files);
    if (!tests.length && part === "--changed") console.log("No browser or engine suites affected.");
    else {
      if (!tests.length) throw new Error("No tests in this part.");
      console.log(`Browser and engine suites: ${tests.join(", ")}`);
      const { runBrowserTests } = await import("./browser-environment.ts");
      process.exitCode = await runBrowserTests(
        root,
        tests.map((file) => join(folder, file)),
        tests.some((file) => file.endsWith(".engine.ts") || GROUPS.engine?.includes(file)),
        part === "--changed",
      );
    }
  } catch (error) {
    console.error(`Browser checks could not run: ${error instanceof Error ? error.message : "unknown setup error"}`);
    process.exitCode = 1;
  }
}
