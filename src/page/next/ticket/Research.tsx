import { useState } from "react";
import type { TicketAction } from "../../../actions.ts";
import type { Board, Research as Result } from "../../../reads.ts";
import { actionKey, busyFor } from "../../presses.ts";
import { Dialog, Notice } from "../ui/controls.tsx";
import { useDetail } from "../ui/detail.ts";
import type { Controls } from "./Dock.tsx";

type Direction = Extract<TicketAction, { kind: "direction" }>;
type Props = Controls & { board: Board; status: Board["items"][number]["status"] };
type Brief = Extract<Result, { variant: "brief" }>;
const terminal = "Choose a direction in the terminal.";

function Choose({
  brief,
  resultDigest,
  revision,
  controller,
  itemId,
  fresh,
  state,
}: Controls & Pick<Brief, "brief" | "resultDigest"> & { revision: string }) {
  const [selected, select] = useState<number>();
  const [asked, ask] = useState<Direction["choice"]>();
  const action: Direction = {
    kind: "direction",
    itemId,
    revision,
    digest: resultDigest,
    traversalId: brief.traversalId,
    choice: asked ?? "decline",
  };
  const last = state.sent[actionKey(action)];
  const disabled = !fresh || busyFor(state.sent, itemId)(action);
  const recorded =
    last?.action.kind === "direction" &&
    last.action.digest === resultDigest &&
    last.action.revision === revision &&
    last.outcome !== "sending" &&
    last.outcome.state === "done";
  const decline = asked === "decline";
  const title = decline ? "Decline research" : "Start report";
  return (
    <>
      {brief.body.directions.map((text, index) => (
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
          <bdi>“{text}”</bdi>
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
                <bdi>“{brief.body.directions[Number(asked) - 1]}”</bdi>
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
  const { board, controller, itemId, status, fresh } = props;
  const { detail, current } = useDetail(controller, "research", itemId, board.asOf);
  if (detail === undefined) return <p role="status">Reading research…</p>;
  if (!detail || detail.variant === "unavailable")
    return <Notice>Research unavailable. Check the result in the terminal.</Notice>;
  if (detail.variant === "none") return <p>No research result yet. Check the terminal if a direction is due.</p>;
  if (detail.variant === "report") {
    const { findings, recommendations, unverified, followUps, references } = detail.report.body;
    return (
      <section className="stack surface pad">
        <h2>Research report · From the agent</h2>
        <bdi>“{findings}”</bdi>
        <strong>Recommendations</strong>
        <bdi>“{recommendations}”</bdi>
        <strong>Unverified</strong>
        <bdi>“{unverified}”</bdi>
        <strong>Follow-ups</strong>
        <bdi>“{followUps}”</bdi>
        <strong>References</strong>
        {references.map((r) => (
          <bdi key={r.path + r.line}>
            “{r.path} · line {r.line}”
          </bdi>
        ))}
      </section>
    );
  }
  const { brief, expectedRevision: revision, resultDigest } = detail;
  const ready =
    revision !== undefined &&
    revision === status.revision &&
    status.status === "running" &&
    status.stage?.stageId === "brief";
  return (
    <section className="surface pad stack">
      <h2>Research brief · From the agent</h2>
      <bdi>“{brief.body.summary}”</bdi>
      {brief.body.questions.map((q) => (
        <bdi key={q}>“{q}”</bdi>
      ))}
      <strong>Directions</strong>
      {ready && board.operations?.includes("SubmitDirection") ? (
        <Choose
          {...props}
          key={JSON.stringify([revision, resultDigest, brief.traversalId])}
          fresh={fresh && current}
          {...{ brief, revision, resultDigest }}
        />
      ) : (
        <>
          <ol>
            {brief.body.directions.map((text, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: numbered as supplied
              <li key={i}>
                <bdi>“{text}”</bdi>
              </li>
            ))}
          </ol>
          <p>
            {!board.operations?.includes("SubmitDirection")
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
    return <Notice>Read the research and choose a direction in the terminal.</Notice>;
  return <ResultPanel {...props} />;
}
