import { type CSSProperties, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ApprovalDetail, OpenApproval } from "../../../reads.ts";
import { againLabel, TEXT_LIMIT } from "../../action-words.ts";
import { approvalKey } from "../../controller.ts";
import { type Diff, type DiffLine, readDiff } from "../../diff.ts";
import { CriticalWord } from "../../parts.tsx";
import { actionKey, busyFor } from "../../presses.ts";
import { NO_CHANGE, OpenPoints, Request } from "../../Request.tsx";
import { obstacle } from "../../view.ts";
import { Dialog, Notice } from "../ui/controls.tsx";
import type { Controls } from "./Dock.tsx";
import { useDraft } from "./Draft.tsx";

type File = number | "decide";
interface Props extends Controls {
  open: readonly OpenApproval[];
  request: number;
  file: File | undefined;
  link: (request: number, file: File) => string;
  dock: HTMLElement | null;
  /** Says that a reason is being written, so its question must stay on the page. */
  hold: (writing: boolean) => void;
}

type Answer = "approve" | "reject" | "send_back";
type Question = { answer: Answer; approvalId: string; digest: string };

function Decision({
  detail,
  state,
  controller,
  itemId,
  fresh,
  hold,
}: { detail: ApprovalDetail | undefined } & Controls & Pick<Props, "hold">) {
  const [question, ask] = useState<Question>();
  const answer = question?.answer;
  const target = question ?? (detail && { approvalId: detail.approvalId, digest: detail.scopeDigest });
  const current = detail && target?.approvalId === detail.approvalId && target.digest === detail.scopeDigest;
  const returns = current ? detail.returns : undefined;
  const writing = !!answer && answer !== "approve";
  const possible = current && (answer !== "send_back" || returns?.state === "possible");
  function set(answer?: Answer) {
    ask(answer && target ? { ...target, answer } : undefined);
  }
  const { text, write, controls, field } = useDraft(
    state,
    question && question.answer !== "approve" && state.connection.state === "shown"
      ? {
          kind: question.answer,
          approvalId: question.approvalId,
          digest: question.digest,
          itemId,
          projectId: state.connection.board.projectId,
        }
      : undefined,
  );
  useLayoutEffect(() => {
    if (answer) field.current?.focus({ preventScroll: true });
  }, [answer, field]);
  useLayoutEffect(() => {
    if (!current && answer === "approve") ask(undefined);
  }, [answer, current]);
  // A field with words is never taken from under the owner. Only its button goes.
  useLayoutEffect(() => {
    hold(writing);
    return () => hold(false);
  }, [hold, writing]);
  if (!target || (!current && !writing)) return null;
  const { approvalId, digest } = target;
  const approve = { kind: "approve", approvalId, digest } as const;
  const key = actionKey(approve);
  const press = state.sent[key];
  const busy = busyFor(state.sent, itemId)(approve);
  if (current && press?.again)
    return (
      <button type="button" onClick={() => controller.sendAgain(key)}>
        {againLabel(press.action)}
      </button>
    );
  const title =
    answer === "approve"
      ? "Approve & push"
      : answer === "reject"
        ? "Reject and end the work"
        : "Send back to the agent";
  return (
    <>
      {current && (
        <div key={key} className="row wrap">
          <button type="button" data-key="a" className="primary" disabled={busy} onClick={() => set("approve")}>
            Approve &amp; push{" "}
            <span className="shortcut" aria-hidden="true">
              A
            </span>
          </button>
          {returns?.state === "possible" && (
            <button type="button" data-key="s" disabled={busy} onClick={() => set("send_back")}>
              Send back{" "}
              <span className="shortcut" aria-hidden="true">
                S
              </span>
            </button>
          )}
          <button
            type="button"
            className="red"
            disabled={busy}
            data-palette="Reject change"
            onClick={() => set("reject")}
          >
            Reject
          </button>
        </div>
      )}
      {returns?.state === "used_up" && <p>No returns left.</p>}
      {answer && (
        <Dialog title={`${title}?`} close={() => set(undefined)}>
          <div className="stack">
            {current ? (
              <>
                <strong>{detail.title}</strong>
                {detail.change.state === "shown" && <code>{detail.change.commit}</code>}
                <CriticalWord critical={detail.critical} />
                <OpenPoints detail={detail} />
              </>
            ) : (
              <Notice>
                {fresh
                  ? "The request changed or can’t be checked right now. Your reason stays with it. Close and review the present request, if there is one, before reusing it."
                  : "The board is out of date. Your reason stays here. You can answer when the board is up to date again."}
              </Notice>
            )}
            {current && !possible && <Notice>This request can’t be sent back now. Your reason stays here.</Notice>}
            {answer === "approve" ? (
              <p>The factory checks this request again before shipping. Approval can take effect immediately.</p>
            ) : (
              <>
                <label>
                  Your reason
                  <textarea
                    ref={field}
                    rows={4}
                    maxLength={TEXT_LIMIT}
                    value={text}
                    onChange={(e) => write(e.target.value)}
                  />
                </label>
                {current && controls}
                {answer === "send_back" && returns && (
                  <p>
                    The agent reads this word for word.
                    {returns.used > 0 && ` Sent back so far: ${returns.used} ${returns.used === 1 ? "time" : "times"}`}
                  </p>
                )}
              </>
            )}
            <div className="row wrap">
              {possible && (
                <button
                  className={answer === "reject" ? "red" : "primary"}
                  type="button"
                  disabled={busy || (answer !== "approve" && !text.trim())}
                  onClick={() => {
                    controller.act(answer === "approve" ? approve : { kind: answer, approvalId, digest, text }, itemId);
                    set(undefined);
                  }}
                >
                  {title}
                </button>
              )}
              <button type="button" onClick={() => set(undefined)}>
                Keep reviewing
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </>
  );
}

function Counts({ diff, file }: { diff: Diff; file: number }) {
  if (diff.binary.includes(diff.files[file] ?? "")) return "Binary · content hidden";
  return (
    <>
      <span className="green">+{diff.counts[file]?.added}</span>
      <span className="red">−{diff.counts[file]?.removed}</span>
    </>
  );
}

/** The lines to show, in parts that each begin with a file. */
function byFile(rows: readonly DiffLine[]) {
  const parts: { file: number | undefined; lines: DiffLine[] }[] = [];
  for (const row of rows) {
    if (row.file !== undefined || parts.length === 0) parts.push({ file: row.file, lines: [] });
    if (!row.repeated) parts.at(-1)?.lines.push(row);
  }
  return parts;
}

const Patch = memo(function Patch({ diff }: { diff: Diff }) {
  const widest = diff.rows.reduce((most, row) => Math.max(most, row.old ?? 0, row.new ?? 0), 0);
  return (
    <div className="patch" style={{ "--digits": `${String(widest).length}ch` } as CSSProperties}>
      {byFile(diff.rows).map(({ file, lines }) => (
        <section key={file ?? 0}>
          {file !== undefined && (
            <h3 id={`file-${file}`} className="row" data-file={file}>
              <b className="grow">{diff.files[file - 1]}</b>
              <Counts diff={diff} file={file - 1} />
            </h3>
          )}
          <div className="lines">
            {lines.map((line, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the lines never change places
              <div key={index} data-sign={line.sign}>
                <span className="number">{line.old}</span>
                <span className="number">{line.new}</span>
                <span className="code">{line.text || " "}</span>
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
});

function Review({ detail, approval, props }: { detail: ApprovalDetail; approval: OpenApproval; props: Props }) {
  const { change, critical, scopeDigest, approvalId } = detail;
  const { request, file, link, controller, fresh } = props;
  const stop = obstacle(approval, detail, fresh);
  const lines = change.state === "shown" ? change.lines : undefined;
  const diff = useMemo(() => lines && readDiff(lines), [lines]);
  const decision = useRef<HTMLHeadingElement>(null);
  const expanding = useRef(false);
  const complete = change.state === "shown" && !change.leftOut;
  useEffect(() => {
    // A replacement may finish loading after the warning took focus. The old file number belongs to the old request.
    const target = expanding.current && complete && typeof file !== "number" ? 1 : file;
    if (complete) expanding.current = false;
    if (
      !target ||
      document.activeElement?.matches(".requestChanged,textarea") ||
      document.querySelector("dialog.modal[open]")
    )
      return;
    const node = target === "decide" ? decision.current : document.getElementById(`file-${target}`);
    if (!node) return;
    node.tabIndex = -1;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: "start" });
  }, [file, complete]);
  return (
    <section className="surface pad stack review">
      <h2 ref={decision} tabIndex={-1} className={critical.state === "not_critical" ? "purple" : "red"}>
        {critical.state === "critical"
          ? "Critical approval · Owner only"
          : critical.state === "unknown"
            ? "Approval · Risk unknown"
            : "Approval"}
      </h2>
      {stop && stop !== "left_out" && (
        <Notice>
          {
            {
              old: "The request is out of date. Refresh the board to check whether it still waits.",
              no_decision: "The factory isn’t taking this decision here. Check the request in the terminal.",
              unread: "The whole change can’t be verified here. Inspect the request in the terminal.",
              binary: "The board can’t show binary content. Inspect and decide in the terminal.",
            }[stop]
          }
        </Notice>
      )}
      <Request detail={detail} />
      {change.state === "shown" && diff ? (
        <>
          {diff.files.length !== 1 && (
            <div className="row wrap">
              <strong>
                {diff.files.length} files
                {change.leftOut > 0 && " in preview"}
              </strong>
              <span className="grow" />
              {diff.files.length > 1 && <span className="small">H / L · Move between files</span>}
            </div>
          )}
          {change.leftOut > 0 && (
            <Notice>
              {change.leftOut} lines missing. Read the whole change before deciding.
              <button
                type="button"
                onClick={() => {
                  expanding.current = true;
                  controller.showWhole(approvalId, scopeDigest);
                }}
              >
                Show all {change.lines.length + change.leftOut} lines
              </button>
            </Notice>
          )}
          {change.writtenOut > 0 && (
            <p>Lines starting with ! spell out hidden characters and non-text bytes. Two backslashes mean one.</p>
          )}
          <nav aria-label="Files">
            {diff.files.map((name, i) => (
              <a
                key={link(request, i + 1)}
                className="row"
                href={link(request, i + 1)}
                aria-current={file === i + 1 ? "location" : undefined}
              >
                <span className="muted">{i + 1}</span>
                <b className="grow">{name}</b>
                <Counts diff={diff} file={i} />
              </a>
            ))}
          </nav>
          <Patch diff={diff} />
          <p className="small">
            {change.byteCount} bytes · Commit <code>{change.commit}</code>
          </p>
        </>
      ) : (
        <Notice>{change.state !== "shown" && NO_CHANGE[change.state]}</Notice>
      )}

      {!stop && <p>Only this exact change can be approved.</p>}
    </section>
  );
}

export default function Changes(props: Props) {
  const { open, request, link, state, dock, fresh } = props;
  const approval = open[request - 1];
  const key = approval && approvalKey(approval.approvalId, approval.scopeDigest);
  const asked = key ? state.approvals[key] : undefined;
  const detail =
    approval && asked?.state === "read" && !obstacle(approval, asked.detail, fresh) ? asked.detail : undefined;
  return (
    <>
      {/* Keep the question mounted while a replacement loads. Only the verified request can have buttons. */}
      {dock && createPortal(<Decision {...props} detail={detail} />, dock)}
      {open.length > 1 && (
        <div className="row wrap">
          {open.map((a, i) => (
            <a
              key={approvalKey(a.approvalId, a.scopeDigest)}
              className="button"
              aria-current={i + 1 === request ? "true" : undefined}
              href={link(i + 1, "decide")}
            >
              Request {i + 1}
            </a>
          ))}
        </div>
      )}
      {!approval ? (
        <Notice>This request number isn’t on the board.</Notice>
      ) : asked?.state === "read" ? (
        <Review key={key} detail={asked.detail} approval={approval} props={props} />
      ) : (
        <Notice>
          {asked?.state === "unreadable"
            ? "The request couldn’t be verified. The board will retry. Check the terminal for the latest request."
            : "Reading the request…"}
        </Notice>
      )}
    </>
  );
}
