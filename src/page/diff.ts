// Where each file of a change begins, which of its lines are added or removed code, and the numbers of its code.

export interface DiffLine {
  readonly text: string;
  readonly sign?: string;
  /** The number of the file that begins here, from 1. */
  readonly file?: number;
  /** The number of a line of code in the file before the change. */
  readonly old?: number;
  /** Its number in the file after the change. */
  readonly new?: number;
  /** The line holds nothing but the name of the file, which the header above it shows just as well. */
  readonly repeated?: true;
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
const HUNK = /^!?@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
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
  // A header doesn't show where such a name begins or ends. Only the line of Git tells it from the name without.
  let spaced = false;
  const counts: Counts[] = [];
  const begun = new Map<string, Counts>();
  let count: Counts | undefined;
  let code = false;
  // Whether the part directly above, if there is one, is of the same file, so that its header names this part too.
  let named = true;
  // The numbers of the next line of code, before and after the change.
  let before = 0;
  let after = 0;
  const rows = lines.map((text): DiffLine => {
    const both = BEGINS.exec(text)?.[1];
    if (both !== undefined) {
      code = false;
      file = nameOf(both);
      spaced = file.trim() !== file;
      // A marked line says more than the name, and so does one with two names.
      const onlyName = !text.startsWith("!") && file !== both && !spaced;
      // Git writes a file that changes its kind in two parts with the same first line. The server counts it once, too.
      const above = count;
      count = begun.get(text);
      named = !count || count === above;
      // Without the line, a second part that doesn't follow its first would seem to belong to the file above.
      if (count) return { text, ...(onlyName && named && { repeated: true }) };
      count = { added: 0, removed: 0 };
      begun.set(text, count);
      counts.push(count);
      return { text, file: files.push(file), ...(onlyName && { repeated: true }) };
    }
    const hunk = HUNK.exec(text);
    if (hunk) [before, after] = [Number(hunk[1]), Number(hunk[2])];
    if (/^!?@@/.test(text)) code = true;
    const hidden = text.startsWith("BINARY FILE: ");
    if (hidden) binary.add(file);
    const sign = hidden ? "!" : (code ? /^[-+!@]/ : /^[!@]/).exec(text)?.[0];
    if (code && count) {
      if (/^!?\+/.test(text)) count.added++;
      else if (/^!?-/.test(text)) count.removed++;
    }
    // The first sign of a line of code says what it is, behind the mark of a written-out one.
    const kind = code ? text[text.startsWith("!") ? 1 : 0] : undefined;
    return {
      text,
      ...(sign !== undefined && { sign }),
      ...((kind === " " || kind === "-") && { old: before++ }),
      ...((kind === " " || kind === "+") && { new: after++ }),
      ...(!code && named && !spaced && (text === `--- a/${file}` || text === `+++ b/${file}`) && { repeated: true }),
    };
  });
  return { rows, files, binary: [...binary], counts };
}
