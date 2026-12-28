// Words that the owner has typed and the factory hasn't confirmed, each kept for exactly what they were typed for. They
// live only in memory, so a reload starts empty.

/** What the words are about, as it was shown when typing began. */
export type DraftTarget =
  | {
      readonly projectId: string;
      readonly kind: "send_back" | "reject";
      readonly approvalId: string;
      readonly digest: string;
    }
  | {
      readonly projectId: string;
      readonly kind: "instruct";
      readonly itemId: string;
      readonly runId: string;
      /** Of the writer's conversation, not of the item. */
      readonly revision: string;
    };

export interface Drafts {
  get(target: DraftTarget): string | undefined;
  /** Empty text discards the draft. */
  put(target: DraftTarget, text: string): void;
  discard(target: DraftTarget): void;
  /** The factory has `sentText`. A draft that was edited since stays. */
  confirmed(target: DraftTarget, sentText: string): void;
  clear(): void;
}

/** Not `actionKey`: the answers to a request have their own words, and so has each state of a writer. */
function draftKey(target: DraftTarget): string {
  const { kind, projectId } = target;
  return JSON.stringify(
    target.kind === "instruct"
      ? [kind, projectId, target.itemId, target.runId, target.revision]
      : [kind, projectId, target.approvalId, target.digest],
  );
}

export function createDrafts(): Drafts {
  const texts = new Map<string, string>();
  return {
    get: (target) => texts.get(draftKey(target)),
    put(target, text) {
      if (text === "") texts.delete(draftKey(target));
      else texts.set(draftKey(target), text);
    },
    discard(target) {
      texts.delete(draftKey(target));
    },
    confirmed(target, sentText) {
      const key = draftKey(target);
      if (texts.get(key) === sentText) texts.delete(key);
    },
    clear() {
      texts.clear();
    },
  };
}
