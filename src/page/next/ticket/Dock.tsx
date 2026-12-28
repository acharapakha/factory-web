import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TicketAction } from "../../../actions.ts";
import type { OpenApproval } from "../../../reads.ts";
import { againLabel, HEARD, outcomeText, RISK, TEXT_LIMIT } from "../../action-words.ts";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import { useInstruction } from "../../instruction.ts";
import { busyFor, isOpen, mayStop } from "../../presses.ts";
import type { Card } from "../../view.ts";
import { pageOf } from "../navigation.ts";
import { Dialog, Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";

export type Controls = { controller: BoardController; state: BoardSnapshot; fresh: boolean; itemId: string };
export function Results({
  controller,
  state: { sent, now },
  itemId,
  ticket,
  fresh,
}: Controls & {
  ticket?: {
    name: string | undefined;
    open: readonly OpenApproval[];
    shown: number;
    link: (request: number, file: "decide") => string;
  };
}) {
  function requestLink(action: TicketAction) {
    if (!ticket || !("approvalId" in action)) return null;
    const { open, shown, link } = ticket;
    const number = open.findIndex((a) => a.approvalId === action.approvalId && a.scopeDigest === action.digest) + 1;
    return number && number !== shown ? (
      <a className="button" href={link(number, "decide")}>
        Review request {number}
      </a>
    ) : null;
  }
  const own = Object.entries(sent).filter(([, p]) => p.about === itemId || p.about === ticket?.name);
  const ended = own.flatMap(([, p]) => (isOpen(p) ? [] : [p.commandId])).join(" ");
  useEffect(() => {
    if (ended) controller.outcomesShown(ended.split(" "));
  }, [controller, ended]);
  const result = useRef<HTMLDivElement>(null);
  const changes = own.map(([, p]) => p.commandId + (p.outcome === "sending" ? "sending" : p.outcome.state)).join();
  useLayoutEffect(() => {
    // The owner can press at the end of a long change. The answer has to come into sight.
    if (changes && !document.activeElement?.matches("textarea,input")) result.current?.focus();
  }, [changes]);
  return (
    <div ref={result} className="results stack" tabIndex={-1} role="status">
      {own.map(([key, p]) => (
        <div className="surface pad stack" key={key}>
          {p.outcome !== "sending" && p.outcome.state === "unknown" && (
            <strong className="orange">Outcome unknown</strong>
          )}
          <div>{outcomeText(p, now)}</div>
          <div className="row wrap">
            {typeof p.outcome === "object" && p.outcome.state === "done" && p.outcome.itemId && (
              <a className="button" href={pageOf({ name: p.outcome.itemId, tab: 0 })}>
                Open it
              </a>
            )}
            {p.outcome !== "sending" && p.outcome.state === "unknown" && requestLink(p.action)}
            {p.again && !("approvalId" in p.action) && (
              <button type="button" disabled={!fresh} onClick={() => controller.sendAgain(key)}>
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

export type RunAction = Extract<TicketAction, { kind: "resume" | "cancel" | "start" }>;

export function WorkDock(props: Controls & { card: Card }) {
  const {
    controller,
    state: { sent, told },
    fresh,
    itemId,
  } = props;
  const [asked, ask] = useState<RunAction>();
  const { text, write, action, another } = useInstruction(itemId, told, sent);
  const busy = busyFor(sent, itemId);
  return (
    <>
      {action && (
        <div className="stack composer">
          {another && <Notice>Another agent has taken over. Review your instruction before sending.</Notice>}
          <div className="row">
            <span className="grow row instruction">
              <textarea
                rows={1}
                className="grow"
                maxLength={TEXT_LIMIT}
                value={text}
                onChange={(e) => write(e.target.value)}
                placeholder="Instruction for the agent’s next turn…"
                aria-label="Instruction"
              />
              <span className="shortcut" aria-hidden="true">
                I
              </span>
            </span>
            <button
              type="button"
              disabled={!fresh || busy(action) || !text.trim()}
              onClick={(e) => {
                e.currentTarget.focus({ preventScroll: true });
                controller.act(action, itemId);
              }}
            >
              {another ? "Send to new agent" : "Send"} <Icon name="arrow" size={14} />
            </button>
          </div>
        </div>
      )}
      <RunButtons {...props} ask={ask} />
      {asked && <RunDialog {...props} asked={asked} current={props.card} close={() => ask(undefined)} />}
    </>
  );
}

export function RunButtons({
  ask,
  card,
  state: { sent },
  fresh,
  itemId,
  runId,
}: Controls & { card: Card; runId?: string | null | undefined; ask: (action: RunAction) => void }) {
  const { ticket, cancel, start, way } = card;
  // A ticket can offer to resume one specific run. Only that run's row gets its button.
  const resume = runId === undefined || !card.resume?.runId || card.resume.runId === runId ? card.resume : undefined;
  const busy = busyFor(sent, itemId);
  return (
    <>
      {(resume || start || cancel) && (
        <div className="row wrap">
          {resume && (
            <button type="button" className="primary" disabled={!fresh || busy(resume)} onClick={() => ask(resume)}>
              Resume
            </button>
          )}
          {start && (
            <button
              type="button"
              className="primary"
              disabled={!fresh || busyFor(sent, ticket)(start)}
              onClick={() => ask(start)}
            >
              Start again
            </button>
          )}
          {cancel && (
            <button type="button" className="red" disabled={!fresh || busy(cancel)} onClick={() => ask(cancel)}>
              Cancel run
            </button>
          )}
        </div>
      )}
      {way === "workflow_missing" && cancel && <p>{RISK}</p>}
    </>
  );
}

export function RunDialog({
  controller,
  state: { sent },
  fresh,
  card,
  current,
  asked,
  close,
}: Pick<Controls, "controller" | "state" | "fresh"> & {
  card: Card;
  current: Card | undefined;
  asked: RunAction;
  close: () => void;
}) {
  const { ticket, itemId } = card;
  const about = asked.kind === "start" ? ticket : itemId;
  const title = asked.kind === "cancel" ? "Cancel run" : asked.kind === "resume" ? "Resume" : "Start again";
  return (
    <Dialog title={`${title} · ${ticket}?`} close={close}>
      <div className="stack">
        {asked.kind === "cancel"
          ? "reason" in asked
            ? RISK
            : "This ends the attempt for good. Unmerged work won’t be used."
          : asked.kind === "start"
            ? "Start a new attempt on this ticket?"
            : card.next}
        {!fresh || JSON.stringify(current?.[asked.kind]) !== JSON.stringify(asked) ? (
          <Notice>Work changed or is out of date. Close and check the ticket.</Notice>
        ) : (
          <div className="row">
            <button
              type="button"
              disabled={busyFor(sent, about)(asked)}
              className={asked.kind === "cancel" ? "red" : "primary"}
              onClick={() => {
                controller.act(asked, about);
                close();
              }}
            >
              {title}
            </button>
          </div>
        )}
      </div>
    </Dialog>
  );
}

export function Remarks({ state: { told } }: Pick<Controls, "state">) {
  if (told.state === "unreadable") return <p>Instructions unavailable. The board will ask again.</p>;
  if (told.state !== "read" || !told.talk.remarks.length) return null;
  return (
    <section className="surface pad stack">
      <h2>Your instructions</h2>
      {told.talk.remarks.map((r) => (
        <div key={r.id}>
          <bdi>{r.text}</bdi>
          <p>{HEARD[r.state]}</p>
        </div>
      ))}
    </section>
  );
}
