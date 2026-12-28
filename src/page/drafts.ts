// Words that the owner has typed and the factory hasn't confirmed, each kept for exactly what they were typed for. They
// live only in memory, so a reload starts empty.

/** What the words are about, as it was shown when typing began. */
export type DraftTarget =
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
  get(target: DraftTarget): string | undefined;
  earlier(target: DraftTarget, eligible: (old: DraftTarget) => boolean): DraftTarget | undefined;
  /** Empty text discards the draft. */
  put(target: DraftTarget, text: string): void;
  /** Transfer only into an empty field. Keep the origin for a late receipt. */
  move(from: DraftTarget, to: DraftTarget): void;
  discard(target: DraftTarget): void;
  /** The factory has `sentText`. A draft that was edited since stays. */
  confirmed(target: DraftTarget, sentText: string): void;
  /** The factory refused `sentText`. Keeps it if no draft of the item holds it any more. */
  refused(target: DraftTarget, sentText: string): void;
  /** The refused texts of the target's item that only this store still has. */
  lost(target: Pick<DraftTarget, "projectId" | "itemId">): readonly string[];
  forget(target: Pick<DraftTarget, "projectId" | "itemId">, text: string): void;
  clear(): void;
}

/** Not `actionKey`: the answers to a request have their own words, and so has each state of a writer. */
export function draftKey(target: DraftTarget): string {
  const { kind, projectId } = target;
  return JSON.stringify(
    target.kind === "instruct"
      ? [kind, projectId, target.itemId, target.runId, target.revision]
      : [kind, projectId, target.approvalId, target.digest],
  );
}

export function createDrafts(): Drafts {
  const texts = new Map<string, { target: DraftTarget; text: string; origins?: Set<string> }>();
  const lost = new Map<string, string[]>();
  const about = ({ projectId, itemId }: Pick<DraftTarget, "projectId" | "itemId">) =>
    JSON.stringify([projectId, itemId]);
  return {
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
      if (text === "") texts.delete(draftKey(target));
      else texts.set(draftKey(target), { target: { ...target }, text });
    },
    move(from, to) {
      const key = draftKey(from);
      const draft = texts.get(key);
      if (!draft || texts.has(draftKey(to))) return;
      const origins = new Set(draft.origins);
      origins.add(key);
      texts.delete(key);
      texts.set(draftKey(to), { target: { ...to }, text: draft.text, origins });
    },
    discard(target) {
      texts.delete(draftKey(target));
    },
    confirmed(target, sentText) {
      const key = draftKey(target);
      for (const [at, draft] of texts) {
        if (draft.text === sentText && (at === key || draft.origins?.has(key))) texts.delete(at);
      }
    },
    refused(target, sentText) {
      const key = about(target);
      if (Array.from(texts.values()).some((draft) => draft.text === sentText && about(draft.target) === key)) return;
      lost.set(key, [...(lost.get(key) ?? []).filter((text) => text !== sentText), sentText]);
    },
    lost: (target) => lost.get(about(target)) ?? [],
    forget(target, text) {
      const key = about(target);
      lost.set(
        key,
        (lost.get(key) ?? []).filter((each) => each !== text),
      );
    },
    clear() {
      texts.clear();
      lost.clear();
    },
  };
}
