import { useEffect, useState } from "react";
import type { Board } from "../../../reads.ts";
import { useFollow } from "../../follow.ts";
import { actionKey, busyFor } from "../../presses.ts";
import { Notice } from "../ui/controls.tsx";
import { useDetail } from "../ui/detail.ts";
import { Skeleton } from "../ui/Skeleton.tsx";
import type { Controls } from "./Dock.tsx";
import { useDraft } from "./Draft.tsx";

export default function Chat({ controller, board, state, itemId, fresh }: Controls & { board: Board }) {
  const target = { kind: "ask", itemId } as const;
  const { field, text, write, controls } = useDraft(state, { ...target, projectId: board.projectId });
  const action = { ...target, text };
  const outcome = state.sent[actionKey(action)]?.outcome;
  const turn = outcome !== "sending" && outcome?.state === "done" ? outcome.turnId : undefined;
  const [poll, renew] = useState(0);
  const chat = useDetail(controller, "chat", itemId, `${board.asOf} ${turn} ${poll}`);
  const follow = useFollow(itemId, chat);
  // A receipt confirms the question. The last read can still predate that turn.
  const waiting = chat?.state === "answering";
  const pending = waiting || (!!turn && !!chat && !chat.turns.some((t) => t.id === turn));
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => {
      if (!document.hidden) renew((n) => n + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [pending]);

  if (chat === undefined) return <Skeleton shape="rows" />;
  if (!chat) return <Notice>The conversation couldn’t be read.</Notice>;
  const disabled = !fresh || pending || busyFor(state.sent, itemId)(action) || !text.trim();
  function ask() {
    if (disabled) return;
    field.current?.focus();
    controller.act(action, itemId);
  }
  return (
    <>
      <p className="muted small">Ask about this ticket across all attempts. The chat agent can’t change the work.</p>
      <section {...follow} role="log" aria-label="Conversation" className="stack chat">
        {chat.turns.length === 0 && !pending && <p>No messages yet.</p>}
        {chat.turns.map(({ id, question, answer, failure, sources }) => (
          <div className="stack surface pad" key={id} data-line={id}>
            <p>
              <strong>You</strong> <bdi className="words">{question.join("\n")}</bdi>
            </p>
            {answer && (
              <p>
                <strong>Agent</strong> <bdi className="words">“{answer.join("\n")}”</bdi>
              </p>
            )}
            {sources.length > 0 && <p className="small muted">Based on {sources.join(", ")}</p>}
            {failure && <p className="red">{failure}</p>}
          </div>
        ))}
        {pending && <p role="status">{waiting ? "The agent is answering…" : "Reading your question…"}</p>}
      </section>
      <label>
        Question
        <textarea
          ref={field}
          rows={2}
          maxLength={4096}
          value={text}
          onChange={(e) => write(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.repeat) return;
            if (e.key === "Escape") {
              e.preventDefault();
              document.getElementById("tab4")?.focus();
            } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              ask();
            }
          }}
        />
      </label>
      <div className="row wrap">
        <button type="button" className="primary" disabled={disabled} onClick={ask}>
          Ask
        </button>
        <span className="small muted">Ctrl / ⌘ Enter to ask</span>
      </div>
      {controls}
    </>
  );
}
