import { useReducer, useRef } from "react";
import type { BoardSnapshot } from "../../controller.ts";
import { type DraftTarget, draftKey } from "../../drafts.ts";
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
  function write(value: string) {
    if (editing) words.put(editing, value);
    changed();
  }
  function pending(prior: DraftTarget) {
    return Object.values(sent).some(
      ({ action, outcome }) =>
        "text" in action &&
        isOpen({ outcome }) &&
        action.text === words.get(prior) &&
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
      {[editing, old].some((draft) => draft && words.doubtful(draft)) && (
        <Notice>The factory may already have the text you stopped waiting for. Check before you send it again.</Notice>
      )}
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
  return { text, write, controls, field, previous };
}
