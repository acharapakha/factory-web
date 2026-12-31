// What the factory says of a newer version of itself. The factory decides and keeps the choice, so this only passes it on.
import type { createClient } from "@acharapakha/factory-client/sdk";

type Answer = Awaited<ReturnType<ReturnType<typeof createClient>["getNewVersion"]>>;
export type Version = Pick<Answer, "state" | "running" | "available" | "changes" | "waitingFor" | "sentence"> & {
  /** Whether this login may choose. */
  readonly mayChoose: boolean;
};

const TEXT_LIMIT = 1_000;
const cut = (text: string) => {
  const signs = [...text];
  return signs.length > TEXT_LIMIT ? `${signs.slice(0, TEXT_LIMIT).join("")}…` : text;
};

export const versionIn = (
  { state, running, available, changes, waitingFor, sentence }: Answer,
  mayChoose: boolean,
): Version => ({
  state,
  running,
  ...(available !== undefined && { available }),
  ...(changes && { changes: changes.map(cut) }),
  waitingFor: waitingFor.map(({ projectId, itemId, ticket }) => ({ projectId, itemId, ticket })),
  sentence: cut(sentence),
  mayChoose,
});
