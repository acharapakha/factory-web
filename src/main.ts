import { join } from "node:path";
import { builtPage } from "./built-page.ts";
import { boardReads } from "./reads.ts";
import { addressOf, serveBoard } from "./server.ts";
import { sessions } from "./sessions.ts";

/** A little less than the page's own pause, so that each of its questions gets a new answer. */
const KEEP_MS = 4_000;

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Set ${name}`);
  return value;
}

const usage = `Usage: node main.js        serves the board
       node main.js code   prints a new one-time code to sign in`;

async function main([command, ...rest]: string[]): Promise<void> {
  if (command === "--help") return console.log(usage);
  if (rest.length > 0 || (command !== undefined && command !== "code")) throw new Error(usage);
  const port = Number(setting("FACTORY_BOARD_PORT"));
  const known = sessions(setting("FACTORY_BOARD_ROOT"));
  if (command === "code") {
    console.log(`Open ${addressOf(port)} and enter this code: ${known.newCode()}`);
    return console.log("It works once and for five minutes.");
  }
  const login = {
    baseUrl: setting("FACTORY_API_URL"),
    token: setting("FACTORY_TOKEN"),
    projectId: setting("FACTORY_PROJECT"),
  };
  const reads = boardReads(login, KEEP_MS);
  // The build puts the page beside this program.
  const files = builtPage(join(import.meta.dirname, "page"));
  const stop = await serveBoard({ port, files, sessions: known, reads });
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void stop());
  console.log(`Board ready: ${addressOf(port)}`);
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
