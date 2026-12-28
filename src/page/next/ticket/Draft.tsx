import { useLayoutEffect, useReducer, useRef } from "react";
import { TEXT_LIMIT } from "../../action-words.ts";
import type { BoardSnapshot } from "../../controller.ts";
import { type DraftTarget, draftKey, unsentPart } from "../../drafts.ts";
import { isOpen } from "../../presses.ts";
import { Notice } from "../ui/controls.tsx";
import { words } from "../words.ts";

export function useDraft(
  { connection, sent }: BoardSnapshot,
  target: DraftTarget | undefined,
  editing = target,
  release?: () => void,
) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [, changed] = useReducer((n) => n + 1, 0);
  const text = (editing && words.get(editing)) || "";
  const previous = editing && target && draftKey(editing) !== draftKey(target);
  // Counted from the end, because a delivered text goes from the start of the field.
  const caret = useRef([0, 0]);
  function keepCaret({ value, selectionStart, selectionEnd }: HTMLTextAreaElement) {
    caret.current = [value.length - selectionStart, value.length - selectionEnd];
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: every new text needs its caret
  useLayoutEffect(() => {
    const node = field.current;
    if (!node?.matches(":focus")) return;
    const [start = 0, end = 0] = caret.current.map((left) => Math.max(0, node.value.length - left));
    if (node.selectionStart !== start || node.selectionEnd !== end) node.setSelectionRange(start, end);
  }, [text]);
  function write(value: string) {
    if (editing) words.put(editing, value);
    changed();
  }
  function pending(prior: DraftTarget) {
    return Object.values(sent).some(
      ({ action, outcome }) =>
        "text" in action &&
        isOpen({ outcome }) &&
        unsentPart(words.get(prior) ?? "", action.text) !== undefined &&
        draftKey({ ...action, projectId: prior.projectId }) === draftKey(prior),
    );
  }
  const old = previous
    ? editing
    : target &&
      words.earlier(
        target,
        (prior) =>
          !pending(prior) &&
          (prior.kind === "instruct" ||
            (connection.state === "shown" &&
              connection.board.allApprovals &&
              !!connection.board.approvals &&
              !connection.board.approvals.some(
                (a) => a.approvalId === prior.approvalId && a.scopeDigest === prior.digest,
              ))),
      );
  function resume() {
    field.current?.focus();
    release?.();
    changed();
    // Without a conversation, the emptied field goes.
    if (!target) document.querySelector<HTMLElement>(".ticket h1")?.focus({ preventScroll: true });
  }
  const controls = (
    <>
      {text && !previous && (
        <div className="row small">
          Draft kept until reload
          <button
            className="plain"
            type="button"
            onClick={() => {
              write("");
              resume();
            }}
          >
            Discard draft
          </button>
        </div>
      )}
      {target && old && (
        <Notice>
          {old.kind === "instruct" ? "The writer or conversation changed." : "The request changed."}
          {pending(old)
            ? "Waiting for delivery."
            : words.get(old) && (
                <>
                  {words.get(target) && "Discard the current draft first to reuse the earlier one."}
                  <button
                    type="button"
                    disabled={!!words.get(target)}
                    onClick={() => {
                      words.move(old, target);
                      resume();
                    }}
                  >
                    Use earlier draft
                  </button>
                </>
              )}
          {previous && (
            <button type="button" onClick={resume}>
              Edit current draft
            </button>
          )}
          {words.get(old) && (
            <button
              className="plain"
              type="button"
              onClick={() => {
                words.discard(old);
                resume();
              }}
            >
              Discard earlier draft
            </button>
          )}
        </Notice>
      )}
    </>
  );
  /** The sent text stays until the factory has it. The owner types on in the next line. */
  function nextLine() {
    if (text.length >= TEXT_LIMIT) return;
    caret.current = [0, 0];
    write(`${text}\n`);
  }
  return { text, write, controls, field, previous, keepCaret, nextLine };
}
