import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { build } from "vite";
import manifest from "../package.json" with { type: "json" };
import { pageFile } from "./built-page.ts";
import type { PageFile } from "./server.ts";

/** Builds the page in memory. */
export async function pageFiles(plugins: Plugin[] = []): Promise<Map<string, PageFile>> {
  const files = new Map<string, PageFile>();
  const add = (name: string, bytes: Uint8Array) => files.set(...pageFile(name, bytes));
  const built = await build({
    root: join(import.meta.dirname, ".."),
    plugins,
    configFile: false,
    logLevel: "error",
    define: { "import.meta.env.BOARD_VERSION": JSON.stringify(manifest.version) },
    // Nothing in the page may be a data address of its own, which the page's policy would refuse.
    build: {
      write: false,
      assetsInlineLimit: 0,
      // Browsers without native module preload still load the modules through their imports.
      modulePreload: { polyfill: false },
      license: { fileName: "licenses.md" },
      assetsDir: "next",
    },
  });
  for (const part of Array.isArray(built) ? built : "output" in built ? [built] : [])
    for (const file of part.output) add(file.fileName, Buffer.from(file.type === "chunk" ? file.code : file.source));
  const folder = join(import.meta.dirname, "page/next");
  add("next-theme.js", readFileSync(join(folder, "boot.js")));
  add("inter-license.md", readFileSync(join(folder, "ui/Inter-LICENSE.txt")));
  const entry = files.get("/");
  if (!entry) throw new Error("The build gave no page");
  const worker = readFileSync(join(folder, "offline-worker.js"), "utf8");
  const program = [...files.keys()].filter((path) => !path.endsWith(".md")).sort();
  const hash = createHash("sha256").update(worker);
  for (const [path, file] of files) if (program.includes(path)) hash.update(path).update(file.bytes);
  const buildId = hash.digest("base64url").slice(0, 22);
  add(
    "index.html",
    Buffer.from(Buffer.from(entry.bytes).toString().replace("<html ", `<html data-build="${buildId}" `)),
  );
  add(
    "board-worker.js",
    Buffer.from(`const BUILD = ${JSON.stringify(buildId)};\nconst PROGRAM = ${JSON.stringify(program)};\n${worker}`),
  );
  return files;
}
