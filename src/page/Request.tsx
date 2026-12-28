import { fileCountPoint, warningsIn } from "@acharapakha/factory-client/words";
import { memo } from "react";
import type { ApprovalDetail } from "../reads.ts";
import type { DiffLine } from "./diff.ts";
import { CriticalWord } from "./parts.tsx";

/**
 * A line of the factory that quotes a text of several lines. Each of these begins a new one here, after the written-out
 * end of the one before. It stands behind an edge, so it never looks like a line of the factory.
 */
function Quoted({ text }: { readonly text: string }) {
  // Two backslashes are one that was in the text, so an `n` after them ends no line.
  const [first, ...others] = text.split(/(?<=(?<!\\)(?:\\\\)*\\n)/);
  return (
    <>
      {first}
      {others.map((part, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the parts never change places
        <span key={index} className="part">
          {part}
        </span>
      ))}
    </>
  );
}

interface Row extends DiffLine {
  readonly id?: string;
}
/** Text that others wrote. Each line is a block of its own, so the rest of a long one never looks like the next. */
export const Lines = ({ rows, parts }: { readonly rows: readonly Row[]; readonly parts?: boolean }) => (
  <div className={parts ? "lines prose" : "lines"}>
    {rows.map(({ text, sign, file, id }, index) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: the lines never change places
      <div key={index} id={id} data-sign={sign} data-file={file}>
        {parts ? <Quoted text={text} /> : text || " "}
      </div>
    ))}
  </div>
);

/** What the owner has to know before a decision: each warning of the request, and whether it fits the change. */
export function OpenPoints({ detail: { would, critical, change } }: { readonly detail: ApprovalDetail }) {
  const warns = warningsIn(would, critical.state === "critical");
  const points = would.filter((_, index) => warns[index]);
  const count = change.state === "shown" ? fileCountPoint(would, change.fileCount) : undefined;
  if (count) points.push(count);
  if (points.length === 0) return null;
  return (
    <div className="warn">
      <strong>Know this before you decide</strong>
      <ul className="points">
        {points.map((point, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the points never change places
          <li key={index}>{point}</li>
        ))}
      </ul>
    </div>
  );
}

export const NO_CHANGE = {
  none: "This approval names no single change, so there is none to show.",
  unreadable: "The change can't be read at the moment, so nothing of it is shown. The page asks again.",
  differs: "What the factory sent is not the change that this approval is about, so nothing of it is shown.",
} as const;

export const Request = memo(({ detail, compact }: { readonly detail: ApprovalDetail; compact?: boolean }) => {
  const { title, would, untrusted, critical, steps, evidence } = detail;
  const warns = warningsIn(would, critical.state === "critical");
  const consequences = (
    <>
      {untrusted && <p>Parts of this come from the ticket and the agent. They stand in quotes.</p>}
      <Lines parts rows={would.map((text, index) => ({ text, ...(warns[index] && { sign: "!" }) }))} />
    </>
  );
  return (
    <>
      <h3>{title}</h3>
      {compact ? (
        critical.state === "critical" && (
          <ul>
            {[...new Set(critical.hits.map((hit) => hit.reason))].map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        )
      ) : (
        <CriticalWord critical={critical} />
      )}
      {critical.state === "critical" && (
        <ul className="subjects" aria-label="What makes it critical">
          {critical.hits.flatMap(({ rule, subjects, subjectCount }) => [
            ...subjects.map((subject) => (
              <li key={`${rule} ${subject}`}>
                <code>{subject}</code>
              </li>
            )),
            ...(subjectCount > subjects.length ? [<li key={rule}>and {subjectCount - subjects.length} more</li>] : []),
          ])}
        </ul>
      )}
      <OpenPoints detail={detail} />
      {compact ? (
        <details>
          <summary>What approval would do</summary>
          {consequences}
        </details>
      ) : (
        <>
          <h4>Approving would</h4>
          {consequences}
        </>
      )}
      <details>
        <summary>Steps and evidence</summary>
        <Lines
          rows={[
            ...steps.flatMap(({ id, action, target, revision, commit, conditions }) => [
              `Step ${id}: ${action} on ${target}`,
              `  Revision: ${revision ?? "None"}`,
              `  Commit: ${commit ?? "None"}`,
              `  Conditions: ${conditions}`,
            ]),
            ...evidence.map(({ name, digest }) => `${name} (${digest})`),
          ].map((text) => ({ text }))}
        />
      </details>
    </>
  );
});
