// The buttons that change something in the factory, and what became of each press.
import { AlertDialog } from "@astryxdesign/core/AlertDialog";
import { Button } from "@astryxdesign/core/Button";
import { TextArea } from "@astryxdesign/core/TextArea";
import { createContext, type ReactNode, useContext, useId, useState } from "react";
import type { Action } from "../actions.ts";
import type { ApprovalDetail, OpenApproval, OpenQuestion } from "../reads.ts";
import { outcomeText } from "./action-words.ts";
import { actionKey, type BoardController, type Sent, type Told } from "./controller.ts";
import { itemLink, Warning } from "./parts.tsx";
import { type Card, clock } from "./view.ts";

interface Acts {
  readonly act: BoardController["act"];
  readonly sent: Readonly<Record<string, Sent>>;
}
const ActsContext = createContext<Acts>({ act: () => {}, sent: {} });
export const ActsProvider = ({ act, sent, children }: Acts & { readonly children: ReactNode }) => (
  <ActsContext value={{ act, sent }}>{children}</ActsContext>
);

interface OutcomesProps {
  readonly about: string;
  /** A request that still stands on the page has its own right below the buttons, where the owner looks. */
  readonly only?: OpenApproval;
  readonly except?: readonly OpenApproval[];
}
/** What became of the presses about one item or ticket. It stays when the thing it was about is gone. */
export function Outcomes({ about, only, except = [] }: OutcomesProps) {
  const { act, sent } = useContext(ActsContext);
  const own = Object.values(sent).filter(({ about: target, action }) => {
    const request = "approvalId" in action ? action.approvalId : undefined;
    if (only) return request === only.approvalId;
    return target === about && !except.some(({ approvalId }) => approvalId === request);
  });
  return (
    <div role="status" className="outcomes">
      {own.map(({ action, outcome }) => {
        const state = outcome === "sending" ? outcome : outcome.state;
        return (
          <div key={actionKey(action)} className="outcome" data-outcome={state}>
            <p>{outcomeText(action, outcome)}</p>
            {typeof outcome === "object" && outcome.state === "done" && outcome.itemId !== undefined && (
              <a href={itemLink(outcome.itemId)}>Open it</a>
            )}
            {state === "unknown" && <Button label="Send again" onClick={() => act(action, about)} />}
          </div>
        );
      })}
    </div>
  );
}

const useSending = (about: string) =>
  Object.values(useContext(ActsContext).sent).some((each) => each.about === about && each.outcome === "sending");

interface ActProps {
  readonly action: Action;
  /** The item, or the ticket when there is none yet. */
  readonly about: string;
  readonly label: string;
  readonly text?: string;
  readonly variant?: "primary" | "secondary" | "destructive";
  readonly isDisabled?: boolean;
}
/** One press is one command. While one about the same thing is on its way, no other can be sent. */
export function Act({ action, about, label, text, variant = "primary", isDisabled = false }: ActProps) {
  const { act } = useContext(ActsContext);
  const sending = useSending(about);
  return (
    <Button label={label} variant={variant} isDisabled={isDisabled || sending} onClick={() => act(action, about)}>
      {text ?? label}
    </Button>
  );
}

interface CancelProps {
  readonly action: Extract<Action, { readonly kind: "cancel" }>;
  readonly name: string;
  /** What the owner accepts by it, when it isn't an ordinary end. */
  readonly risk?: string | undefined;
}
/** Work that is ended can't be taken up again, so this asks once more. */
export function Cancel({ action, name, risk }: CancelProps) {
  const { act } = useContext(ActsContext);
  const sending = useSending(action.itemId);
  // What was asked about is what is sent, also when the page got a newer answer meanwhile.
  const [asked, setAsked] = useState<typeof action>();
  return (
    <>
      <Button label={`Cancel ${name}…`} variant="secondary" isDisabled={sending} onClick={() => setAsked(action)} />
      <AlertDialog
        isOpen={asked !== undefined}
        onOpenChange={() => setAsked(undefined)}
        title={`Cancel ${name}?`}
        description={
          risk ??
          "The work on this attempt ends for good, and what isn't merged is not used. You can start the ticket again."
        }
        cancelLabel="Keep it"
        actionLabel={`Cancel ${name}`}
        onAction={() => {
          if (asked) act(asked, asked.itemId);
          setAsked(undefined);
        }}
      />
    </>
  );
}

const RISK =
  "The factory can't find the workflow of this work, so it can't stop it. It may still run and publish changes. End it only if you accept that.";

/** What can be done about an item as its card shows it. */
export function CardActions({ card: { itemId, ticket, resume, cancel, start, way } }: { readonly card: Card }) {
  if (!resume && !cancel && !start) return null;
  return (
    <div className="acts">
      {resume && <Act action={resume} about={itemId} label={`Let ${ticket} go on`} text="Let it go on" />}
      {start && <Act action={start} about={ticket} label={`Start ${ticket} again`} text="Start again" />}
      {cancel && <Cancel action={cancel} name={ticket} risk={way === "workflow_missing" ? RISK : undefined} />}
    </div>
  );
}

interface DecisionProps {
  readonly detail: ApprovalDetail;
  readonly itemId: string;
}
/** The three answers to a request. Each names the digest of exactly what stands above it. */
export function Decision({ detail, itemId }: DecisionProps) {
  const { approvalId, scopeDigest: digest, critical, returns } = detail;
  const { act } = useContext(ActsContext);
  const sending = useSending(itemId);
  const [text, setText] = useState("");
  const [missing, setMissing] = useState(false);
  const why = (kind: "reject" | "send_back") => () => {
    if (text.trim() === "") return setMissing(true);
    act({ kind, approvalId, digest, text }, itemId);
  };
  const back = returns?.state === "possible";
  const approve =
    critical.state === "critical"
      ? "Approve this critical change"
      : critical.state === "unknown"
        ? "Approve, though it may be critical"
        : "Approve";
  return (
    <>
      <div className="acts">
        <Act action={{ kind: "approve", approvalId, digest }} about={itemId} label={approve} />
      </div>
      <h3>Or say what is wrong</h3>
      <TextArea
        label="Your reason"
        description={
          back
            ? "Needed to send the change back or to reject it. The agent reads it word for word when you send it back."
            : "Needed to reject the change."
        }
        value={text}
        htmlMaxLength={TEXT_LIMIT}
        rows={4}
        onChange={(value) => {
          setText(value);
          setMissing(false);
        }}
        {...(missing && { status: { type: "error" as const, message: "Write a reason first." } })}
      />
      <div className="acts">
        {back && (
          <Button label="Send back to the agent" variant="secondary" isDisabled={sending} onClick={why("send_back")} />
        )}
        <Button label="Reject and end the work" variant="destructive" isDisabled={sending} onClick={why("reject")} />
      </div>
      {back && (
        <p className="quiet">
          {returns.left === 0
            ? "It can go back only this once."
            : `After this it can go back ${returns.left === 1 ? "once" : `${returns.left} times`} more.`}
        </p>
      )}
      {returns?.state === "used_up" && (
        <p className="quiet">This ticket's change went back as often as it can. Approve it, or reject it.</p>
      )}
    </>
  );
}

const TEXT_LIMIT = 16_000;
const HEARD = { pending: "Not read yet", received: "The agent has read it", cancelled: "The agent never read it" };

interface InstructProps {
  readonly itemId: string;
  readonly told: Told;
  readonly question: OpenQuestion | undefined;
  readonly fresh: boolean;
}
/** Words for the agent that works on the item, and whether it has read the earlier ones. */
export function Instruct({ itemId, told, question, fresh }: InstructProps) {
  const { act, sent } = useContext(ActsContext);
  const [text, setText] = useState("");
  const [missing, setMissing] = useState(false);
  const [cleared, setCleared] = useState<string>();
  const heading = useId();
  const last = sent[actionKey({ kind: "instruct", itemId, text })];
  const done = last && last.outcome !== "sending" && last.outcome.state === "done" ? last.commandId : undefined;
  // Only what the factory has confirmed leaves the field.
  if (done !== undefined && done !== cleared) {
    setCleared(done);
    if (last?.action.kind === "instruct" && last.action.text === text) setText("");
  }
  const sending = useSending(itemId);
  if (told.state === "loading") return null;
  const talk = told.state === "read" ? told.talk : undefined;
  if (talk && !talk.listening && talk.remarks.length === 0 && !question) return null;
  return (
    <section aria-labelledby={heading}>
      <h2 id={heading}>Tell the agent something</h2>
      {question && (
        <div className="warn">
          <strong>The agent asks:</strong>
          <p>{question.text}</p>
          <ul className="points">
            {question.options.map((option) => (
              <li key={option}>{option}</li>
            ))}
          </ul>
          <p>
            It waits until {clock(question.waitUntil)}. The factory can't take an answer from the board yet, only an
            instruction.
          </p>
        </div>
      )}
      {!talk && <p className="problem">The conversation with the agent can't be read at the moment.</p>}
      {talk && talk.remarks.length > 0 && (
        <ul className="remarks" aria-label="What you told it">
          {talk.remarks.map(({ id, text: said, state }) => (
            <li key={id}>
              <p>{said}</p>
              <p className="since">{HEARD[state]}</p>
            </li>
          ))}
        </ul>
      )}
      {talk && !talk.listening && <p className="quiet">No agent is writing at the moment, so none can be told.</p>}
      {talk?.listening && !fresh && (
        <Warning>Whether the agent still works is unknown at the moment, so nothing can be sent.</Warning>
      )}
      {talk?.listening && fresh && (
        <>
          <TextArea
            label="Instruction"
            description="The agent reads it word for word at its next turn. It doesn't interrupt the present one."
            value={text}
            htmlMaxLength={TEXT_LIMIT}
            rows={3}
            onChange={(value) => {
              setText(value);
              setMissing(false);
            }}
            {...(missing && { status: { type: "error" as const, message: "Write an instruction first." } })}
          />
          <div className="acts">
            <Button
              label="Send the instruction"
              variant="primary"
              isDisabled={sending}
              onClick={() => (text.trim() === "" ? setMissing(true) : act({ kind: "instruct", itemId, text }, itemId))}
            />
          </div>
        </>
      )}
    </section>
  );
}
