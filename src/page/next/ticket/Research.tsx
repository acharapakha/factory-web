import { useState } from "react";
import type { TicketAction } from "../../../actions.ts";
import type { Board, Lines, Research as Result } from "../../../reads.ts";
import { actionKey, busyFor } from "../../presses.ts";
import { OVER } from "../../view.ts";
import { Dialog, Notice } from "../ui/controls.tsx";
import { useDetail } from "../ui/detail.ts";
import { Skeleton } from "../ui/Skeleton.tsx";
import type { Controls } from "./Dock.tsx";

type Direction = Extract<TicketAction, { kind: "direction" }>;
type Props = Controls & { board: Board; status: Board["items"][number]["status"] };
type Brief = Extract<Result, { variant: "brief" }>;
const Words = ({ lines }: { lines: Lines }) => <bdi className="words">“{lines.join("\n")}”</bdi>;
const terminal = "Choose a direction in the terminal.";

function Choose({ brief, revision, controller, itemId, fresh, state }: Controls & { brief: Brief; revision: string }) {
  const [selected, select] = useState<number>();
  const [asked, ask] = useState<Direction["choice"]>();
  const action: Direction = {
    kind: "direction",
    itemId,
    revision,
    digest: brief.resultDigest,
    traversalId: brief.traversalId,
    choice: asked ?? "decline",
  };
  const last = state.sent[actionKey(action)];
  const disabled = !fresh || busyFor(state.sent, itemId)(action);
  const recorded =
    last?.action.kind === "direction" &&
    last.action.digest === brief.resultDigest &&
    last.action.revision === revision &&
    last.outcome !== "sending" &&
    last.outcome.state === "done";
  const decline = asked === "decline";
  const title = decline ? "Decline research" : "Start report";
  return (
    <>
      {brief.directions.map((text, index) => (
        <button
          className="direction"
          type="button"
          // biome-ignore lint/suspicious/noArrayIndexKey: numbered as supplied
          key={index}
          aria-pressed={selected === index}
          disabled={disabled || recorded}
          onClick={() => select(index)}
        >
          <strong>{index + 1}</strong>
          <Words lines={text} />
        </button>
      ))}
      {!recorded && (
        <div className="row wrap">
          <button
            className="primary"
            type="button"
            disabled={disabled || selected === undefined}
            onClick={() => {
              if (selected !== undefined) ask(String(selected + 1) as Direction["choice"]);
            }}
          >
            Start report
          </button>
          <button type="button" disabled={disabled} onClick={() => ask("decline")}>
            Decline research
          </button>
        </div>
      )}
      {asked && (
        <Dialog title={`${title}?`} close={() => ask(undefined)}>
          <div className="stack">
            {decline ? (
              <p>This ends the research without a report.</p>
            ) : (
              <>
                <strong>Direction {asked}</strong>
                <Words lines={brief.directions[Number(asked) - 1] ?? []} />
                <p>The agent will research this option.</p>
              </>
            )}
            <div className="row">
              <button
                type="button"
                className={decline ? "red" : "primary"}
                disabled={disabled}
                onClick={() => {
                  controller.act(action, itemId);
                  ask(undefined);
                }}
              >
                {title}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

function ResultPanel(props: Props) {
  const { board, controller, itemId, status, state } = props;
  const sensitive = board.items.some((row) => row.status.itemId === itemId && row.ticket.labels?.sensitive);
  const [saved] = useState(
    () => (sensitive ? controller.cached : controller.kept)?.({ kind: "research", id: itemId })?.value,
  );
  const live = useDetail(controller, "research", itemId, board.asOf, saved !== undefined);
  const detail = live === undefined ? saved : live;
  if (detail === undefined) return <Skeleton shape="panel" />;
  if (!detail || detail.variant === "unavailable")
    return <Notice>Research unavailable. Check the result in the terminal.</Notice>;
  if (detail.variant === "none")
    return status.status === "taken_over" ? null : (
      <p>No research result yet. Check the terminal if a direction is due.</p>
    );
  if (detail.variant === "report") {
    const { findings, recommendations, unverified, followUps, references } = detail;
    return (
      <section className="stack surface pad">
        <h2>Research report · From the agent</h2>
        <Words lines={findings} />
        <strong>Recommendations</strong>
        <Words lines={recommendations} />
        <strong>Unverified</strong>
        <Words lines={unverified} />
        <strong>Follow-ups</strong>
        <Words lines={followUps} />
        <strong>References</strong>
        {references.map((r) => (
          <bdi key={r.path + r.line}>
            “{r.path} · line {r.line}”
          </bdi>
        ))}
      </section>
    );
  }
  const { expectedRevision: revision, resultDigest, traversalId } = detail;
  const last = state.sent[`direction ${itemId}`];
  const ready =
    revision !== undefined &&
    revision === status.revision &&
    status.status === "running" &&
    status.stage?.stageId === "brief";
  // The brief stays the last result until the report is there, and the last stage that of an item which ended.
  const over =
    OVER.includes(status.status) ||
    (status.stage !== undefined && status.stage.stageId !== "brief") ||
    (last?.action.kind === "direction" &&
      last.action.digest === resultDigest &&
      last.outcome !== "sending" &&
      last.outcome.state === "done");
  return (
    <section className="surface pad stack">
      <h2>Research brief · From the agent</h2>
      <Words lines={detail.summary} />
      <strong>Questions</strong>
      {detail.questions.map((q) => (
        <Words key={q.join()} lines={q} />
      ))}
      <strong>Directions</strong>
      {ready && board.operations?.includes("SubmitDirection") ? (
        <Choose
          {...props}
          fresh={props.fresh && live === detail}
          key={JSON.stringify([revision, resultDigest, traversalId])}
          {...{ brief: detail, revision }}
        />
      ) : (
        <>
          <ol className="directions">
            {detail.directions.map((text, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: numbered as supplied
              <li key={i}>
                <Words lines={text} />
              </li>
            ))}
          </ol>
          <p>
            {over
              ? "No direction is due now."
              : !board.operations?.includes("SubmitDirection")
                ? terminal
                : "No matching request for a direction. Check the ticket in the terminal."}
          </p>
        </>
      )}
    </section>
  );
}

export default function Research(props: Props) {
  if (!props.board.operations?.includes("GetResearchResult"))
    return props.status.status === "taken_over" ? null : (
      <Notice>Read the research and choose a direction in the terminal.</Notice>
    );
  return <ResultPanel {...props} />;
}
