import { readdirSync, readFileSync } from "node:fs";
import { extname, join, relative, sep } from "node:path";
import type { PageFile } from "./server.ts";

const TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".md": "text/plain; charset=utf-8",
};

/** The name in the browser and the content of one file of the page. */
export function pageFile(name: string, bytes: Uint8Array): readonly [string, PageFile] {
  const type = TYPES[extname(name)];
  if (!type) throw new Error(`The page has a file of an unknown kind: ${name}`);
  return [name === "index.html" ? "/" : `/${name}`, { type, bytes }];
}

/** Reads the built page once, at the start: no path of a request ever reaches the disk. */
export function builtPage(folder: string): Map<string, PageFile> {
  const files = new Map(
    readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => pageFile(relative(folder, path).replaceAll(sep, "/"), readFileSync(path))),
  );
  if (!files.has("/")) throw new Error(`There is no built page in ${folder}`);
  return files;
}
