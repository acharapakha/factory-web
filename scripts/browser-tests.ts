// Runs the browser tests: all of them, or one part. CI runs the parts side by side, each on a machine of its own.
import { spawnSync } from "node:child_process";
import { join } from "node:path";

/**
 * The longest tests, put together so that each part takes about as long as the others. The last part takes every test
 * that isn't named here, so a new or renamed one always runs, and once. Move one up when the last part gets longer.
 */
export const LONG: Readonly<Record<string, readonly string[]>> = {
  change: [
    "an item shows the exact change its approval is about, and no button once that is not sure",
    "the board recovers from a refused login even when the item's usage stays unavailable",
  ],
  commands: [
    "a ticket can be started only while the page knows how it is now",
    "the page shows what waits for the owner, and says so when it no longer knows",
    "the theme switch changes between Solarized dark and Paper, survives a reload without flashing, and keeps 4.5:1 contrast",
  ],
  projects: [
    "a project is added, corrected, stopped and started on a phone",
    "a project is added, corrected, stopped and started by keyboard",
    "the board shows one project with its name, and another one only as a page of its own",
    "the list of projects fits a phone and says when it is old",
  ],
  agent: [
    "the agent's words are plain text that waits for its reader",
    "the breakdown of a card opens by mouse, keyboard and finger",
    "an item says what it used, once per step, and a failed read changes nothing else",
    "all tabs share one question for as long as the factory takes",
    "a ticket shows the steps its agent told, and its card the present one",
    "the queue shows what is ready, and what every other ticket waits for",
  ],
};
export const PARTS: readonly string[] = [...Object.keys(LONG), "rest"];

/** What tells Node to run the tests of this part alone. Both options take the whole name. */
export function choice(part: string | undefined): string[] {
  if (part === undefined) return [];
  if (!PARTS.includes(part)) throw new Error(`Unknown part ${part}. The parts are: ${PARTS.join(", ")}.`);
  const [option, names] = part === "rest" ? ["skip", Object.values(LONG).flat()] : ["name", LONG[part] ?? []];
  return names.map((name) => `--test-${option}-pattern=^${name.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}$`);
}

if (import.meta.main) {
  const tests = join(import.meta.dirname, "../tests/*.browser.ts");
  const args = ["--test", "--test-concurrency=1", ...choice(process.argv[2]), tests];
  process.exitCode = spawnSync(process.execPath, args, { stdio: "inherit" }).status ?? 1;
}
