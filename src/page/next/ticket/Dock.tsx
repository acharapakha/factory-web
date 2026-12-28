import { useState } from "react";
import type { TicketAction } from "../../../actions.ts";
import { HEARD, RISK, TEXT_LIMIT } from "../../action-words.ts";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import { useInstruction } from "../../instruction.ts";
import { busyFor } from "../../presses.ts";
import type { Card } from "../../view.ts";
import { Dialog, Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";

export type Controls = { controller: BoardController; state: BoardSnapshot; fresh: boolean; itemId: string };
export function WorkDock({
  controller,
  card,
  state: { sent, told },
  fresh,
  itemId,
  allowStart,
}: Controls & { card: Card; allowStart: boolean }) {
  const { ticket, cancel, resume, way } = card;
  const start = allowStart ? card.start : undefined;
  const { text, write, action, another } = useInstruction(itemId, told, sent);
  const [asked, ask] = useState<TicketAction>();
  const busy = busyFor(sent, itemId);
  const current = asked?.kind === "cancel" ? cancel : asked?.kind === "resume" ? resume : start;
  const about = asked?.kind === "start" ? ticket : itemId;
  const title = asked?.kind === "cancel" ? "Cancel run" : asked?.kind === "resume" ? "Resume" : "Start again";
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
      {asked && (
        <Dialog title={`${title} · ${ticket}?`} close={() => ask(undefined)}>
          <div className="stack">
            {asked.kind === "cancel"
              ? "reason" in asked
                ? RISK
                : "This ends the attempt for good. Unmerged work won’t be used."
              : asked.kind === "start"
                ? "Start a new attempt on this ticket?"
                : card.next}
            {!fresh || JSON.stringify(current) !== JSON.stringify(asked) ? (
              <Notice>Work changed or is out of date. Close and check the ticket.</Notice>
            ) : (
              <div className="row">
                <button
                  type="button"
                  disabled={busyFor(sent, about)(asked)}
                  className={asked.kind === "cancel" ? "red" : "primary"}
                  onClick={() => {
                    controller.act(asked, about);
                    ask(undefined);
                  }}
                >
                  {title}
                </button>
              </div>
            )}
          </div>
        </Dialog>
      )}
      {way === "workflow_missing" && cancel && <p>{RISK}</p>}
    </>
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
