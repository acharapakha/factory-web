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
      license: { fileName: "licenses.md" },
      assetsDir: "next",
    },
  });
  for (const part of Array.isArray(built) ? built : "output" in built ? [built] : [])
    for (const file of part.output) add(file.fileName, Buffer.from(file.type === "chunk" ? file.code : file.source));
  const folder = join(import.meta.dirname, "page/next");
  add("next-theme.js", readFileSync(join(folder, "boot.js")));
  add("inter-license.md", readFileSync(join(folder, "ui/Inter-LICENSE.txt")));
  if (!files.has("/")) throw new Error("The build gave no page");
  return files;
}
