import { useEffect, useId, useLayoutEffect, useReducer, useState } from "react";
import { HEARD, RISK, TEXT_LIMIT } from "../../action-words.ts";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import type { DraftTarget } from "../../drafts.ts";
import { busyFor } from "../../presses.ts";
import { askedOn, type Card } from "../../view.ts";
import { type Pending, type RunAction, runDisabled, takeoverButton, writerFor } from "../shell/ticket-commands.ts";
import { Dialog, Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { stopped } from "../words.ts";
import { useDraft } from "./Draft.tsx";
import { TicketStops } from "./Stop.tsx";

export type { RunAction };

export type Controls = {
  controller: BoardController;
  state: BoardSnapshot;
  fresh: boolean;
  itemId: string;
  pending?: Pending | undefined;
};

export function TakeOver({ ticket, status, ...props }: Controls & { ticket: string; status: string }) {
  const { controller, state, fresh, itemId } = props;
  const [asked, ask] = useState(false);
  const reasonId = useId();
  const { pending } = props;
  useLayoutEffect(() => {
    if (pending?.action.kind === "take_over" && pending.action.itemId === itemId) {
      pending.take();
      ask(true);
    }
  }, [pending, itemId]);
  const button = takeoverButton(state, fresh, itemId, status);
  if (!button) return null;
  const { action, reason } = button;
  const disabled = !!reason;
  return (
    <>
      <div className="row wrap">
        <button
          type="button"
          disabled={disabled}
          aria-describedby={reason ? reasonId : undefined}
          onClick={() => ask(true)}
        >
          Take over
        </button>
        {reason && (
          <span className="small" id={reasonId}>
            {reason}
          </span>
        )}
      </div>
      {asked && (
        <Dialog title={`Take over · ${ticket}?`} close={() => ask(false)}>
          <div className="stack">
            <p>
              The factory stops the agent if it is running, hands the work over to you, and frees the slot. The factory
              won’t continue this ticket on its own.
            </p>
            {reason && <Notice>{reason}</Notice>}
            <div className="row">
              <button
                type="button"
                className="primary"
                disabled={disabled}
                onClick={() => {
                  controller.act(action, itemId);
                  ask(false);
                }}
              >
                Take over
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function WorkDock({
  card: found,
  allowStart,
  chat,
  ...props
}: Controls & { card: Card; allowStart: boolean; chat: boolean }) {
  const {
    controller,
    state: { sent, told },
    fresh,
    itemId,
  } = props;
  const { start, ...rest } = found;
  const card = allowStart ? found : rest;
  const writer = writerFor(props.state, card);
  const connection = props.state.connection;
  const instruction = writer && ({ kind: "instruct", itemId, ...writer } as const);
  const target =
    instruction && connection.state === "shown" ? { ...instruction, projectId: connection.board.projectId } : undefined;
  // Keep the conversation that owned the field when the owner began typing.
  const [editing, edit] = useState<DraftTarget>();
  const { text, write, controls, field, previous } = useDraft(props.state, target, editing, () => edit(target));
  const { pending } = props;
  useLayoutEffect(() => {
    if (pending?.action.kind === "instruct") {
      pending.take();
      field.current?.focus();
    }
  }, [pending, field]);
  const action = instruction && { ...instruction, text };
  const busy = busyFor(sent, itemId);
  // Beside an open question the field looks like the place for the answer. A draft stays until the question is over.
  const asked = connection.state === "shown" && askedOn(connection.board, itemId);
  const [, dismissed] = useReducer((n) => n + 1, 0);
  const unsure = connection.state === "shown" ? stopped.of(connection.board.projectId, itemId) : [];
  // An empty field holds no words of the earlier conversation.
  if (editing && previous && !text) edit(target);
  // A reopened draft is already on screen before the field takes focus.
  if (!editing && target && text && action && !busy(action)) edit(target);
  // The field stays under the owner's hands when the conversation goes. It leaves once it is empty and left.
  useEffect(() => {
    if (editing && !target && !text && !field.current?.matches(":focus")) edit(undefined);
  });
  return (
    <>
      {!chat && ((!asked && (action || editing)) || unsure.length > 0) && (
        <div className="stack composer">
          {unsure.map(({ id, text }) => (
            <Notice key={id}>
              <span className="stoppedInstruction">
                The factory may already have this instruction: <bdi>{text}</bdi>
              </span>
              <button
                type="button"
                onClick={() => {
                  stopped.dismiss(id);
                  dismissed();
                  // The button goes with its notice. The keys of the ticket go on working from its title.
                  document.querySelector<HTMLElement>(".ticket h1")?.focus({ preventScroll: true });
                }}
              >
                Dismiss
              </button>
            </Notice>
          ))}
          {!asked && (action || editing) && (
            <>
              {!action && (
                <Notice>
                  {told.state === "unreadable"
                    ? "The conversation can’t be read right now. The board will ask again. "
                    : "No agent takes instructions here now. "}
                  Your words stay here.
                </Notice>
              )}
              {controls}
              <div className="row">
                <span className="grow row instruction">
                  <textarea
                    ref={field}
                    onFocus={() => edit((current) => current ?? target)}
                    onBlur={() => {
                      if (!text) edit(undefined);
                    }}
                    rows={1}
                    className="grow"
                    maxLength={TEXT_LIMIT}
                    value={text}
                    onChange={(e) => {
                      edit((current) => current ?? target);
                      write(e.target.value);
                    }}
                    placeholder="Instruction for the agent’s next turn…"
                    aria-label="Instruction"
                  />
                  <span className="shortcut" aria-hidden="true">
                    I
                  </span>
                </span>
                <button
                  type="button"
                  data-send=""
                  disabled={!action || previous || !fresh || busy(action) || !text.trim()}
                  onClick={(e) => {
                    if (!action || previous) return;
                    edit(undefined);
                    e.currentTarget.focus({ preventScroll: true });
                    controller.act(action, itemId);
                  }}
                >
                  Send <Icon name="arrow" size={14} />
                </button>
              </div>
            </>
          )}
        </div>
      )}
      <div className="row wrap runControls">
        <TicketStops {...props} />
        <RunControls {...props} card={card} />
      </div>
    </>
  );
}

export function RunControls({ card, ...props }: Controls & { card: Card }) {
  const [asked, ask] = useState<RunAction>();
  const { pending } = props;
  useLayoutEffect(() => {
    const action = pending?.action;
    if (action?.kind === "resume" || action?.kind === "start" || action?.kind === "cancel") {
      pending?.take();
      ask(action);
    }
  }, [pending]);
  return (
    <>
      <RunButtons {...props} card={card} ask={ask} />
      {asked && <RunDialog {...props} card={card} asked={asked} current={card} close={() => ask(undefined)} />}
    </>
  );
}

export function RunButtons({
  ask,
  card,
  state,
  fresh,
  runId,
}: Controls & { card: Card; runId?: string | null | undefined; ask: (action: RunAction) => void }) {
  const { cancel, start, way } = card;
  // A ticket can offer to resume one specific run. Only that run's row gets its button.
  const resume = runId === undefined || !card.resume?.runId || card.resume.runId === runId ? card.resume : undefined;
  return (
    <>
      {(resume || start || cancel) && (
        <div className="row wrap">
          {resume && (
            <button
              type="button"
              className="primary"
              disabled={runDisabled(state, fresh, resume)}
              onClick={() => ask(resume)}
            >
              Resume
            </button>
          )}
          {start && (
            <button
              type="button"
              className="primary"
              disabled={runDisabled(state, fresh, start)}
              onClick={() => ask(start)}
            >
              Start again
            </button>
          )}
          {cancel && (
            <button
              type="button"
              className="red"
              disabled={runDisabled(state, fresh, cancel)}
              onClick={() => ask(cancel)}
            >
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
