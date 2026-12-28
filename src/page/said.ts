// What an agent says while it works, in its own words. Pure, so it can be tested without a browser.
import type { Activity } from "../reads.ts";
import { lasted } from "./live.ts";

export interface Message {
  readonly key: number;
  /** Since the turn began. */
  readonly at?: string;
  readonly text: string;
  /** Its end is missing. */
  readonly cut: boolean;
}
export interface SaidView {
  /** Why there is no text, or not all of it. */
  readonly note?: string;
  readonly messages: readonly Message[];
}

const STOPPED: Readonly<Record<string, string>> = {
  withheld: "What the agent says in this turn is withheld, because it may contain a secret.",
  unavailable: "What the agent says in this turn isn't shown, because it couldn't be checked for secrets.",
};

/** Nothing outside a turn, or when the factory doesn't pass on such text. */
export function saidOf({ said, startedAt, freshness }: Activity): SaidView | undefined {
  if (said === undefined) return undefined;
  if (said === null) return { note: "What the agent says can't be read at the moment.", messages: [] };
  const stopped = STOPPED[said.state];
  if (stopped) return { note: stopped, messages: [] };
  const messages = said.messages.map(({ sequence, at, lines, cut }): Message => {
    const since = startedAt === null ? undefined : lasted(Date.parse(at) - Date.parse(startedAt));
    return { key: sequence, text: lines.join("\n"), cut, ...(since !== undefined && { at: since }) };
  });
  // A restart of the factory loses the text, so having none doesn't prove that the agent said nothing.
  const note = said.omitted
    ? "Some of what the agent said in this turn is missing here."
    : messages.length > 0
      ? undefined
      : freshness === "finished"
        ? "This turn is over, and what the agent said is no longer here."
        : "Nothing that the agent said in this turn is here yet.";
  return { messages, ...(note && { note }) };
}
