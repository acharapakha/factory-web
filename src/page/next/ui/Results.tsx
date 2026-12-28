import { useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import type { TicketAction } from "../../../actions.ts";
import type { OpenApproval } from "../../../reads.ts";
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
  requests,
}: {
  controller: BoardController;
  state: BoardSnapshot;
  fresh: boolean;
  allowStart?: (ticket: string) => boolean;
  itemId?: string;
  ticket?: string | undefined;
  onBoard?: boolean;
  requests?: {
    open: readonly OpenApproval[];
    shown: number;
    link: (request: number, file: "decide") => string;
  };
}) {
  function requestLink(action: TicketAction) {
    if (!requests || !("approvalId" in action)) return null;
    const { open, shown, link } = requests;
    const number = open.findIndex((a) => a.approvalId === action.approvalId && a.scopeDigest === action.digest) + 1;
    return number && number !== shown ? (
      <a className="button" href={link(number, "decide")}>
        Review request {number}
      </a>
    ) : null;
  }
  const own = Object.entries(sent).filter(([, p]) =>
    onBoard ? p.action.kind === "start" && !p.read : p.about === itemId || p.about === ticket,
  );
  const ended = own.flatMap(([, p]) => (isOpen(p) ? [] : [p.commandId])).join(" ");
  useEffect(() => {
    if (!onBoard && ended) controller.outcomesShown(ended.split(" "));
  }, [onBoard, controller, ended]);
  const result = useRef<HTMLDivElement>(null);
  // A full ticket hides the board but keeps it. What ended behind it hasn't been seen.
  const seen = useRef("");
  useEffect(() => {
    if (result.current?.offsetWidth) seen.current = ended;
  });
  // A peek changes the selected item while the board stays mounted.
  const leaveBoard = useEffectEvent(() => {
    if (onBoard && seen.current) controller.outcomesShown(seen.current.split(" "));
  });
  useEffect(() => () => leaveBoard(), []);
  const changes = own.map(([, p]) => p.commandId + (p.outcome === "sending" ? "sending" : p.outcome.state)).join();
  useLayoutEffect(() => {
    // The owner can press at the end of a long change. The answer has to come into sight.
    if (
      changes &&
      !(onBoard && document.querySelector("dialog[open]")) &&
      !document.activeElement?.matches("textarea,input,select")
    )
      result.current?.focus({ preventScroll: !!onBoard });
  }, [changes, onBoard]);
  // The place on the board shows about one answer. The one that is new or changed has to be in it.
  const told = useRef<readonly string[]>([]);
  useLayoutEffect(() => {
    const now = changes.split(",");
    const at = now.findLastIndex((change) => !told.current.includes(change));
    told.current = now;
    const answer = result.current?.children[at];
    const box = result.current?.parentElement;
    if (onBoard && box && answer) box.scrollTop += answer.getBoundingClientRect().top - box.getBoundingClientRect().top;
  }, [changes, onBoard]);
  return (
    <div ref={result} className="results stack" tabIndex={-1} role="status">
      {own.map(([key, p]) => (
        <div className="surface pad stack" key={key}>
          {onBoard && <strong>{p.about}</strong>}
          {p.action.kind === "stop" && <strong>Run {p.action.runId}</strong>}
          {p.action.kind === "report" && (
            <strong>
              Step {p.action.stepId} · Revision {p.action.revision}
            </strong>
          )}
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
            {p.outcome !== "sending" && p.outcome.state === "unknown" && requestLink(p.action)}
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
