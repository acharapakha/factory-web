// Where each file of a change begins, and which of its lines are added or removed code.

export interface DiffLine {
  readonly text: string;
  readonly sign?: string;
  /** The number of the file that begins here, from 1. */
  readonly file?: number;
}
export interface Diff {
  readonly rows: readonly DiffLine[];
  /** The names of the files, in the order of their numbers. */
  readonly files: readonly string[];
  /** Those of them whose content is not in the change. */
  readonly binary: readonly string[];
  /** How many lines of code each file adds and removes, in the order of `files`. */
  readonly counts: readonly Readonly<Counts>[];
}
interface Counts {
  added: number;
  removed: number;
}

const BEGINS = /^!?diff --git (.*)$/;
/** Git names a file twice. Where both are the same, once is enough. */
function nameOf(both: string): string {
  const half = (both.length - 1) / 2;
  const [before, after] = [both.slice(0, half), both.slice(half + 1)];
  return before.startsWith("a/") && after === `b/${before.slice(2)}` ? before.slice(2) : both;
}

/** No content of a file can start like a line of Git. A `---` or `+++` before the first `@@` is a name and no code. */
export function readDiff(lines: readonly string[]): Diff {
  const files: string[] = [];
  const binary = new Set<string>();
  let file = "";
  const counts: Counts[] = [];
  const begun = new Map<string, Counts>();
  let count: Counts | undefined;
  let code = false;
  const rows = lines.map((text): DiffLine => {
    const both = BEGINS.exec(text)?.[1];
    if (both !== undefined) {
      code = false;
      file = nameOf(both);
      // Git writes a file that changes its kind in two parts with the same first line. The server counts it once, too.
      count = begun.get(text);
      if (count) return { text };
      count = { added: 0, removed: 0 };
      begun.set(text, count);
      counts.push(count);
      return { text, file: files.push(file) };
    }
    if (/^!?@@/.test(text)) code = true;
    const hidden = text.startsWith("BINARY FILE: ");
    if (hidden) binary.add(file);
    const sign = hidden ? "!" : (code ? /^[-+!@]/ : /^[!@]/).exec(text)?.[0];
    if (code && count) {
      if (/^!?\+/.test(text)) count.added++;
      else if (/^!?-/.test(text)) count.removed++;
    }
    return { text, ...(sign !== undefined && { sign }) };
  });
  return { rows, files, binary: [...binary], counts };
}
