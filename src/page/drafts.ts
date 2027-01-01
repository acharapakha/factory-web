// Words that the owner has typed and the factory hasn't confirmed, each kept for exactly what they were typed for. They
// live only in memory, so a reload starts empty.

/** What the words are about, as it was shown when typing began. */
export type DraftTarget =
  | { readonly projectId: string; readonly kind: "ask"; readonly itemId: string }
  | {
      readonly projectId: string;
      readonly kind: "send_back" | "reject";
      readonly itemId?: string;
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
  hasText(): boolean;
  get(target: DraftTarget): string | undefined;
  earlier(target: DraftTarget, eligible: (old: DraftTarget) => boolean): DraftTarget | undefined;
  /** Empty text discards the draft. */
  put(target: DraftTarget, text: string): void;
  /** Transfer only into an empty field. It stays the same draft. */
  move(from: DraftTarget, to: DraftTarget): void;
  discard(target: DraftTarget): void;
  /** A press begins with the draft at `target`. Sending the same press again changes nothing. */
  sent(commandId: string, target: DraftTarget): void;
  /** The factory has what this press sent. A draft that was edited or written anew since stays. */
  confirmed(commandId: string): void;
  /** Forgets the words, not which press sent what, so a press sent again can't claim a newer draft. */
  clear(): void;
}

/** Not `actionKey`: the answers to a request have their own words, and so has each state of a writer. */
export function draftKey(target: DraftTarget): string {
  const { kind, projectId } = target;
  if (target.kind === "ask") return JSON.stringify([kind, projectId, target.itemId]);
  return JSON.stringify(
    target.kind === "instruct"
      ? [kind, projectId, target.itemId, target.runId, target.revision]
      : [kind, projectId, target.approvalId, target.digest],
  );
}

export function createDrafts(): Drafts {
  // A version names one draft as it stands. Every change of its words gives a new one, and none comes back.
  const texts = new Map<string, { target: DraftTarget; text: string; version: number }>();
  const presses = new Map<string, number | undefined>();
  let versions = 0;
  return {
    hasText: () => texts.size > 0,
    get: (target) => texts.get(draftKey(target))?.text,
    earlier(target, eligible) {
      const current = draftKey(target);
      for (const [key, { target: old }] of Array.from(texts).reverse()) {
        if (
          key !== current &&
          target.itemId &&
          old.itemId === target.itemId &&
          old.projectId === target.projectId &&
          old.kind === target.kind &&
          eligible(old)
        )
          return old;
      }
    },
    put(target, text) {
      const key = draftKey(target);
      if (text === "") texts.delete(key);
      else if (texts.get(key)?.text !== text) texts.set(key, { target: { ...target }, text, version: ++versions });
    },
    move(from, to) {
      const key = draftKey(from);
      const draft = texts.get(key);
      if (!draft || texts.has(draftKey(to))) return;
      texts.delete(key);
      texts.set(draftKey(to), { ...draft, target: { ...to } });
    },
    discard(target) {
      texts.delete(draftKey(target));
    },
    sent(commandId, target) {
      if (!presses.has(commandId)) presses.set(commandId, texts.get(draftKey(target))?.version);
    },
    confirmed(commandId) {
      const version = presses.get(commandId);
      for (const [key, draft] of texts) if (draft.version === version) texts.delete(key);
    },
    clear() {
      texts.clear();
    },
  };
}
