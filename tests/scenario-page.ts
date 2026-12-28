import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { pageFiles } from "../src/page-files.ts";
import { pageHeaders, pagePath } from "../src/server.ts";

const LIVE = join(import.meta.dirname, "../src/page/live-source.ts");

/** Serves the page with `code` in the place of its source, and nothing else. It gives the page's address. */
export async function scenarioPage(t: TestContext, code: string): Promise<string> {
  const files = await pageFiles([
    { name: "scenario-source", enforce: "pre", load: (id) => (id === LIVE ? code : undefined) },
  ]);
  const server = createServer((request, response) => {
    const page = pagePath(request.url ?? "");
    const file = files.get(page);
    if (file) response.writeHead(200, pageHeaders(page, file.type)).end(file.bytes);
    else response.writeHead(404).end();
  }).listen(0, "127.0.0.1");
  t.after(() => new Promise<void>((done) => server.close(() => done())));
  await once(server, "listening");
  const at = server.address();
  assert.ok(at && typeof at === "object");
  return `http://127.0.0.1:${at.port}`;
}
