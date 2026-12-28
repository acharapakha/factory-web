import { useEffect, useLayoutEffect, useReducer, useState } from "react";
import type { TicketAction } from "../../../actions.ts";
import { HEARD, RISK, TEXT_LIMIT } from "../../action-words.ts";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import type { DraftTarget } from "../../drafts.ts";
import { actionKey, busyFor } from "../../presses.ts";
import type { Card } from "../../view.ts";
import { Dialog, Notice } from "../ui/controls.tsx";
import { Icon } from "../ui/Icon.tsx";
import { words } from "../words.ts";
import { useDraft } from "./Draft.tsx";
import { TicketStops } from "./Stop.tsx";

export type Controls = { controller: BoardController; state: BoardSnapshot; fresh: boolean; itemId: string };
export type RunAction = Extract<TicketAction, { kind: "resume" | "cancel" | "start" }>;

export function WorkDock({ card: found, allowStart, ...props }: Controls & { card: Card; allowStart: boolean }) {
  const {
    controller,
    state: { sent, told },
    fresh,
    itemId,
  } = props;
  const { start, ...rest } = found;
  const card = allowStart ? found : rest;
  const [asked, ask] = useState<RunAction>();
  const writer = told.state === "read" && told.talk.writer;
  const connection = props.state.connection;
  const instruction = writer && ({ kind: "instruct", itemId, ...writer } as const);
  const target =
    instruction && connection.state === "shown" ? { ...instruction, projectId: connection.board.projectId } : undefined;
  // Keep the conversation that owned the field when the owner began typing.
  const [editing, edit] = useState<DraftTarget>();
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const { text, write, controls, field, previous } = useDraft(props.state, target, editing, () => edit(target));
  const action = instruction && { ...instruction, text };
  const busy = busyFor(sent, itemId);
  // An empty field holds no words of the earlier conversation.
  if (editing && previous && !text) edit(target);
  // A reopened draft is already on screen before the field takes focus.
  if (!editing && target && text && action && !busy(action)) edit(target);
  // The field stays under the owner's hands when the conversation goes. It leaves once it is empty and left.
  useEffect(() => {
    if (editing && !target && !text && !field.current?.matches(":focus")) edit(undefined);
  });
  const item = connection.state === "shown" ? { projectId: connection.board.projectId, itemId } : undefined;
  const outcome = sent[actionKey({ kind: "instruct", itemId, runId: "", revision: "", text: "" })]?.outcome;
  const refused = typeof outcome === "object" && outcome.state === "refused";
  // A sent text is selected so that the next words replace it. A refused one is the owner's again.
  useLayoutEffect(() => {
    const node = field.current;
    if (refused && node?.matches(":focus") && node.selectionStart === 0 && node.selectionEnd === node.value.length)
      node.setSelectionRange(node.value.length, node.value.length);
  }, [refused, field]);
  return (
    <>
      {item &&
        words.lost(item).map((lost) => (
          <Notice key={lost}>
            Not sent, because the factory refused it: <bdi>“{lost}”</bdi>
            <button
              type="button"
              disabled={!target || previous || !!text}
              onClick={() => {
                words.forget(item, lost);
                edit(target);
                write(lost);
                field.current?.focus();
              }}
            >
              Edit it again
            </button>
            <button
              className="plain"
              type="button"
              onClick={() => {
                words.forget(item, lost);
                redraw();
                document.querySelector<HTMLElement>(".ticket h1")?.focus({ preventScroll: true });
              }}
            >
              Discard it
            </button>
          </Notice>
        ))}
      {(action || editing) && (
        <div className="stack composer">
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
                // Sent by key: the owner may type on. The next words replace the sent ones.
                if (field.current?.matches(":focus")) field.current.select();
                else {
                  edit(undefined);
                  e.currentTarget.focus({ preventScroll: true });
                }
                controller.act(action, itemId);
              }}
            >
              Send <Icon name="arrow" size={14} />
            </button>
          </div>
        </div>
      )}
      <div className="row wrap runControls">
        <TicketStops {...props} />
        <RunButtons {...props} card={card} ask={ask} />
      </div>
      {asked && <RunDialog {...props} card={card} asked={asked} current={card} close={() => ask(undefined)} />}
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
            <button
              type="button"
              className="primary"
              disabled={!fresh || busy(resume)}
              data-action={JSON.stringify(resume)}
              data-palette={`Resume · ${ticket}`}
              onClick={() => ask(resume)}
            >
              Resume
            </button>
          )}
          {start && (
            <button
              type="button"
              className="primary"
              disabled={!fresh || busyFor(sent, ticket)(start)}
              data-palette={`Start again · ${ticket}`}
              onClick={() => ask(start)}
            >
              Start again
            </button>
          )}
          {cancel && (
            <button
              type="button"
              className="red"
              disabled={!fresh || busy(cancel)}
              data-action={JSON.stringify(cancel)}
              data-palette={`Cancel run · ${ticket}`}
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
