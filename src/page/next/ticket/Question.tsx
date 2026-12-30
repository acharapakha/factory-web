import { commandLine } from "@acharapakha/factory-client/words";
import type { Board, OpenQuestion } from "../../../reads.ts";
import { actionKey, busyFor } from "../../presses.ts";
import { clock } from "../../view.ts";
import type { Controls } from "./Dock.tsx";
import { CopyCommand } from "./RunTools.tsx";

/** An agent's open question, with a button for each answer or, where the board can't send it, the command. */
export function Question({
  board,
  controller,
  state: { sent },
  fresh,
  itemId,
  question: { id: questionId, pipelineId, revision, text, options, waitUntil },
}: Controls & { board: Board; question: OpenQuestion }) {
  const canSend = board.operations?.includes("AnswerAsk");
  return (
    <section className="surface pad stack">
      <strong>Agent question</strong>
      <bdi>“{text}”</bdi>
      <p>Waits until {clock(waitUntil)}</p>
      {!canSend && <p>To answer, run one of these commands in the terminal, in the factory’s folder.</p>}
      {options.map((label, index) => {
        const option = index + 1;
        if (!canSend) {
          const command = commandLine(board.projectId, "answer", itemId, questionId, String(option));
          return (
            <div className="stack" key={option}>
              <bdi>“{label}”</bdi>
              <div className="row wrap">
                <code>{command}</code>
                <CopyCommand command={command} name={`command ${option}`} />
              </div>
            </div>
          );
        }
        const action = { kind: "answer", itemId, pipelineId, questionId, revision, option } as const;
        const last = sent[actionKey(action)]?.outcome;
        // The question stays on the board until the next read.
        const answered = typeof last === "object" && last.state === "done";
        return (
          <button
            type="button"
            className="direction"
            key={option}
            disabled={!fresh || answered || busyFor(sent, itemId)(action)}
            onClick={() => controller.act(action, itemId)}
          >
            <bdi>“{label}”</bdi>
          </button>
        );
      })}
    </section>
  );
}
