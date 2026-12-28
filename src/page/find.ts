// The search in what an agent says. Pure, so it can be tested without a browser.
import type { Message } from "./said.ts";

/** One piece of a message. A piece with an `id` is a hit. */
export interface Piece {
  readonly text: string;
  readonly id?: string;
}
export interface Found {
  /** The hits in order, by their id. */
  readonly hits: readonly string[];
  /** The pieces of each message, by the message's key. */
  readonly pieces: ReadonlyMap<number, readonly Piece[]>;
}

export function findIn(messages: readonly Message[], query: string): Found {
  const words = query.trim();
  // Matched in the text itself: a lower-cased copy can have another length, so its positions don't fit.
  const pattern = words ? new RegExp(words.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"), "giu") : undefined;
  const hits: string[] = [];
  const pieces = new Map<number, readonly Piece[]>();
  for (const { key, text } of messages) {
    const parts: Piece[] = [];
    let end = 0;
    for (const match of pattern ? text.matchAll(pattern) : []) {
      if (match.index > end) parts.push({ text: text.slice(end, match.index) });
      const id = `${key}:${match.index}`;
      hits.push(id);
      parts.push({ text: match[0], id });
      end = match.index + match[0].length;
    }
    if (end < text.length || parts.length === 0) parts.push({ text: text.slice(end) });
    pieces.set(key, parts);
  }
  return { hits, pieces };
}

/** The hit to show now. */
export function hitAfter(before: Found | undefined, now: Found, current: string | undefined): string | undefined {
  const there = new Set(now.hits);
  if (current !== undefined) {
    if (there.has(current)) return current;
    const stood = before?.hits.indexOf(current) ?? -1;
    const next = stood < 0 ? undefined : before?.hits.slice(stood + 1).find((id) => there.has(id));
    if (next !== undefined) return next;
  }
  return now.hits.at(-1);
}

/** The next or previous hit. After the last one comes the first one, and the other way round. */
export function moveHit(found: Found, current: string | undefined, by: 1 | -1): string | undefined {
  const { hits } = found;
  const at = current === undefined ? -1 : hits.indexOf(current);
  if (at < 0) return hits.at(by === 1 ? 0 : -1);
  return hits.at((at + by) % hits.length);
}
