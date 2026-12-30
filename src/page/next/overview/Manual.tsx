import { useState } from "react";
import type { TicketAction } from "../../../actions.ts";
import type { Board, Step } from "../../../reads.ts";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import { actionKey, busyFor, isOpen } from "../../presses.ts";
import { Dialog, Notice } from "../ui/controls.tsx";
import { useDetail } from "../ui/detail.ts";
import { Results } from "../ui/Results.tsx";
import { Skeleton } from "../ui/Skeleton.tsx";
import "./manual.css";

type Report = Extract<TicketAction, { kind: "report" }>;
type Props = { itemId?: string; controller: BoardController; state: BoardSnapshot; fresh: boolean; board: Board };
const over = "This step no longer waits for a report.";
const places = { host_terminal: "Host terminal", browser: "Browser", both: "Host terminal and browser" };

function Instructions({ text: i }: { text: NonNullable<Step["instructions"]> }) {
  return (
    <div className="steps stack">
      {i.preamble && <p>{i.preamble}</p>}
      <strong>{i.goal}</strong>
      <p>{i.whyHuman}</p>
      <p>{i.removal}</p>
      {i.missing.map((m) => (
        <p key={m.code + m.target}>
          {m.code.replaceAll("_", " ")} {m.target}
        </p>
      ))}
      <div className="surface pad stack">
        <strong>From the agent</strong>
        <bdi>“{i.agentReason}”</bdi>
        {i.agentNotes && <bdi>“{i.agentNotes}”</bdi>}
      </div>
      <strong>{places[i.environment.kind]}</strong>
      {i.environment.workingDirectory && <code>{i.environment.workingDirectory}</code>}
      <ol>
        {i.actions.map((a, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: ordered steps can repeat
          <li key={index}>
            {a.variant === "command" ? (
              <code>{a.text}</code>
            ) : (
              <>
                <code>{a.url}</code>
                <p>{a.what}</p>
              </>
            )}
          </li>
        ))}
      </ol>
      <strong>How to tell it worked</strong>
      {i.success.map((s) => (
        <p key={s}>{s}</p>
      ))}
      {i.failureModes.map((f) => (
        <div key={f.symptom}>
          <strong>{f.symptom}</strong>
          <p>{f.meaning}</p>
          <p>{f.next}</p>
        </div>
      ))}
      <p>{i.reportBack}</p>
    </div>
  );
}

function ReportButtons({ step, controller, state, fresh, itemId }: { step: Step } & Props) {
  const { stepId, revision } = step;
  const [answer, ask] = useState<Report["outcome"]>();
  const action: Report = { kind: "report", stepId, revision, outcome: answer ?? "unsure" };
  const about = itemId ?? `step ${stepId}`;
  const last = state.sent[actionKey(action)];
  if (
    last?.action.kind === "report" &&
    last.action.revision === revision &&
    last.outcome !== "sending" &&
    last.outcome.state === "done"
  )
    return null;
  const disabled = !fresh || busyFor(state.sent, about)(action);
  return (
    <>
      {last && isOpen(last) && last.about !== about && (
        <Notice>Your earlier report isn’t settled yet. {itemId ? "Inbox" : "Its ticket"} shows it.</Notice>
      )}
      <div className="row wrap">
        {(["done", "failed", "unsure"] as const).map((value) => (
          <button type="button" key={value} disabled={disabled} onClick={() => ask(value)}>
            {value.charAt(0).toUpperCase() + value.slice(1)}
          </button>
        ))}
      </div>
      {answer && (
        <Dialog title={`Report ${answer}?`} close={() => ask(undefined)}>
          <div className="stack">
            <strong>{step.instructions?.goal}</strong>
            <p>
              Step {stepId} · Revision {revision}
            </p>
            <p>This records your answer. The factory checks the result separately.</p>
            <div className="row">
              <button
                type="button"
                className="primary"
                disabled={disabled}
                onClick={() => {
                  controller.act(action, about);
                  ask(undefined);
                }}
              >
                Report {answer}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

function Details({ stepId, ...props }: Props & { stepId: string }) {
  const { board, controller, fresh } = props;
  const detail = useDetail(controller, "step", stepId, board.asOf);
  if (detail === undefined) return <Skeleton shape="panel" />;
  if (!detail || detail.stepId !== stepId)
    return <Notice>Instructions unavailable. Check this step in the terminal.</Notice>;
  if (detail.state !== "with_human") return <p>{over}</p>;
  if (!detail.instructions) return <Notice>Instructions unavailable. Check this step in the terminal.</Notice>;
  return (
    <>
      <p>
        Step {stepId} · Revision {detail.revision}
      </p>
      <Instructions text={detail.instructions} />
      {!fresh && <Notice>Out of date. Wait for a fresh board before answering.</Notice>}
      {board.operations?.includes("HumanReport") ? (
        <ReportButtons key={detail.revision} {...props} step={detail} fresh={fresh} />
      ) : (
        <Notice>Report this step in the terminal.</Notice>
      )}
    </>
  );
}

export default function Manual({
  selected,
  close,
  ...props
}: Props & { selected: string | undefined; close: () => void }) {
  const { state, board } = props;
  const waiting = (board.steps ?? board.partialSteps)?.some((s) => s.stepId === selected);
  const reports = Object.values(state.sent).filter((p) => p.action.kind === "report" && p.about.startsWith("step "));
  return (
    <>
      {reports.map(
        (p) =>
          p.about !== `step ${selected}` && (
            <div key={p.commandId}>
              <Results {...props} itemId={p.about} />
            </div>
          ),
      )}
      {selected && (
        <Dialog title="Manual step" close={close}>
          <div className="stack">
            <Results {...props} itemId={`step ${selected}`} />
            {waiting &&
            board.operations?.includes("ListHumanSteps") &&
            board.operations.includes("GetHumanStepDetails") ? (
              <Details key={selected} {...props} stepId={selected} />
            ) : board.steps && !waiting ? (
              <p>{over}</p>
            ) : (
              <Notice>This step can’t be confirmed here. Check or report it in the terminal.</Notice>
            )}
          </div>
        </Dialog>
      )}
    </>
  );
}

function Waiting({ itemId, ...props }: Props & { itemId: string }) {
  const [selected, inspect] = useState<string>();
  const detail = useDetail(props.controller, "manual", itemId, props.board.asOf);
  if (detail === undefined) return <Skeleton shape="panel" />;
  const steps = detail?.steps ?? detail?.partialSteps;
  if (detail?.steps && !detail.steps.length) return <p>No step waits for your report now.</p>;
  if (!steps?.length) return <Notice>No instructions confirmed here. Check manual steps in the terminal.</Notice>;
  return (
    <>
      {!detail?.steps && <Notice>More steps may be waiting. Check the terminal.</Notice>}
      {steps.map((step) => (
        <section className="surface pad stack" key={step.stepId}>
          <h2>Manual step · {step.goal}</h2>
          {steps.length === 1 || selected === step.stepId ? (
            <Details {...props} itemId={itemId} stepId={step.stepId} />
          ) : (
            <button type="button" onClick={() => inspect(step.stepId)}>
              Read instructions
            </button>
          )}
        </section>
      ))}
    </>
  );
}

export function TicketSteps(props: Props & { itemId: string }) {
  const { operations } = props.board;
  return operations?.includes("ListHumanSteps") && operations.includes("GetHumanStepDetails") ? (
    <Waiting {...props} />
  ) : (
    <Notice>Check and report manual steps in the terminal.</Notice>
  );
}
