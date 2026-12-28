import { useReducer, useRef } from "react";
import type { BoardSnapshot } from "../../controller.ts";
import type { DraftTarget } from "../../drafts.ts";
import { Notice } from "../ui/controls.tsx";
import { words } from "../words.ts";

export function useDraft({ connection }: BoardSnapshot, target: DraftTarget | undefined) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [, changed] = useReducer((n) => n + 1, 0);
  const text = (target && words.get(target)) || "";
  function write(value: string) {
    if (target) words.put(target, value);
    changed();
  }
  const old =
    !text &&
    target &&
    words.earlier(
      target,
      (prior) =>
        prior.kind === "instruct" ||
        (connection.state === "shown" &&
          connection.board.allApprovals &&
          !!connection.board.approvals &&
          !connection.board.approvals.some((a) => a.approvalId === prior.approvalId && a.scopeDigest === prior.digest)),
    );
  const controls = text ? (
    <div className="row small">
      Draft kept until reload
      <button
        className="plain"
        type="button"
        onClick={() => {
          write("");
          field.current?.focus();
        }}
      >
        Discard draft
      </button>
    </div>
  ) : (
    old && (
      <Notice>
        {old.kind === "instruct" ? "The writer or conversation changed." : "The request changed."}
        <button
          type="button"
          onClick={() => {
            const previous = words.get(old);
            if (previous) {
              words.discard(old);
              write(previous);
              field.current?.focus();
            }
          }}
        >
          Use earlier draft
        </button>
        <button
          className="plain"
          type="button"
          onClick={() => {
            words.discard(old);
            changed();
            field.current?.focus();
          }}
        >
          Discard draft
        </button>
      </Notice>
    )
  );
  return { text, write, controls, field };
}
