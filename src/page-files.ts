import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";
import { build } from "vite";
import { pageFile } from "./built-page.ts";
import type { PageFile } from "./server.ts";
import { buildTokensCss, themeBootScript } from "./themes.ts";

/** Builds the page in memory. */
export async function pageFiles(plugins: Plugin[] = []): Promise<Map<string, PageFile>> {
  const files = new Map<string, PageFile>();
  const add = (name: string, bytes: Uint8Array) => files.set(...pageFile(name, bytes));
  // Separate builds keep the original assets intact and prevent shared style chunks.
  for (const next of [false, true]) {
    const built = await build({
      root: join(import.meta.dirname, ".."),
      plugins,
      configFile: false,
      logLevel: "error",
      // Nothing in the page may be a data address of its own, which the page's policy would refuse.
      build: {
        write: false,
        assetsInlineLimit: 0,
        license: { fileName: next ? "next-licenses.md" : "licenses.md" },
        ...(next && { assetsDir: "next", rolldownOptions: { input: join(import.meta.dirname, "../next.html") } }),
      },
    });
    for (const part of Array.isArray(built) ? built : "output" in built ? [built] : [])
      for (const file of part.output) add(file.fileName, Buffer.from(file.type === "chunk" ? file.code : file.source));
  }
  const folder = join(import.meta.dirname, "page/next");
  add("next-theme.js", readFileSync(join(folder, "boot.js")));
  add("inter-license.md", readFileSync(join(folder, "ui/Inter-LICENSE.txt")));
  if (!files.has("/") || !files.has("/next.html")) throw new Error("The build gave no page");
  add("theme.css", Buffer.from(buildTokensCss()));
  add("theme.js", Buffer.from(themeBootScript()));
  return files;
}
