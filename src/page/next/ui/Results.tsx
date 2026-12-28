import { useEffect, useLayoutEffect, useRef } from "react";
import { againLabel, outcomeText } from "../../action-words.ts";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import { isOpen, mayStop } from "../../presses.ts";
import { pageOf } from "../navigation.ts";

export function Results({
  controller,
  state: { sent, now },
  itemId,
  onBoard,
  ticket,
  fresh,
  allowStart,
}: {
  controller: BoardController;
  state: BoardSnapshot;
  fresh: boolean;
  allowStart?: (ticket: string) => boolean;
  itemId?: string;
  ticket?: string | undefined;
  onBoard?: boolean;
}) {
  const own = Object.entries(sent).filter(([, p]) =>
    onBoard ? p.action.kind === "start" : p.about === itemId || p.about === ticket,
  );
  const ended = own.flatMap(([, p]) => (isOpen(p) ? [] : [p.commandId])).join(" ");
  useEffect(() => {
    if (!onBoard && ended) controller.outcomesShown(ended.split(" "));
  }, [onBoard, controller, ended]);
  const result = useRef<HTMLDivElement>(null);
  const changes = own.map(([, p]) => p.commandId + (p.outcome === "sending" ? "sending" : p.outcome.state)).join();
  useLayoutEffect(() => {
    if (
      changes &&
      !(onBoard && document.querySelector("dialog[open]")) &&
      !document.activeElement?.matches("textarea,input,select")
    )
      result.current?.focus();
  }, [changes, onBoard]);
  return (
    <div ref={result} className="results stack" tabIndex={-1} role="status">
      {own.map(([key, p]) => (
        <div className="surface pad stack" key={key}>
          {onBoard && <strong>{p.about}</strong>}
          {p.outcome !== "sending" && p.outcome.state === "unknown" && (
            <strong className="orange">Outcome unknown</strong>
          )}
          <div>{outcomeText(p, now)}</div>
          <div className="row wrap">
            {typeof p.outcome === "object" &&
              p.outcome.state === "done" &&
              p.outcome.itemId &&
              p.outcome.itemId !== itemId && (
                <a className="button" href={pageOf({ name: p.outcome.itemId, tab: 0 })}>
                  {onBoard ? "Open attempt" : "Open it"}
                </a>
              )}
            {p.again && !("approvalId" in p.action) && (
              <button
                type="button"
                disabled={!fresh || (p.action.kind === "start" && allowStart && !allowStart(p.action.ticket))}
                onClick={() => controller.sendAgain(key)}
              >
                {againLabel(p.action)}
              </button>
            )}
            {mayStop(p, now) && (
              <button type="button" onClick={() => controller.stopWaiting(key)}>
                Stop waiting for it
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
