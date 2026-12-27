import { join } from "node:path";
import type { Plugin } from "vite";
import { build } from "vite";
import { pageFile } from "./built-page.ts";
import type { PageFile } from "./server.ts";
import { buildTokensCss, themeBootScript } from "./themes.ts";

/** Builds the page in memory. */
export async function pageFiles(plugins: Plugin[] = []): Promise<Map<string, PageFile>> {
  const built = await build({
    root: join(import.meta.dirname, ".."),
    plugins,
    configFile: false,
    logLevel: "error",
    // Nothing in the page may be a data address of its own, which the page's policy would refuse.
    build: { write: false, assetsInlineLimit: 0, license: { fileName: "licenses.md" } },
  });
  const files = new Map<string, PageFile>();
  const add = (name: string, bytes: Uint8Array) => files.set(...pageFile(name, bytes));
  for (const part of Array.isArray(built) ? built : "output" in built ? [built] : [])
    for (const file of part.output) add(file.fileName, Buffer.from(file.type === "chunk" ? file.code : file.source));
  if (!files.has("/")) throw new Error("The build gave no page");
  add("theme.css", Buffer.from(buildTokensCss()));
  add("theme.js", Buffer.from(themeBootScript()));
  return files;
}
