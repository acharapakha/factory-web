import { fileCountPoint, warningsIn } from "@acharapakha/factory-client/words";
import { memo } from "react";
import type { ApprovalDetail } from "../reads.ts";
import type { Explanation } from "./approval.ts";
import type { DiffLine } from "./diff.ts";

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
  <div className="lines">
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
    <div className="surface pad">
      <strong>Know this before you decide</strong>
      <ul>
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

export const Request = memo(({ detail, explanation }: { detail: ApprovalDetail; explanation: Explanation }) => {
  const { title, would, untrusted, critical, steps, evidence, change } = detail;
  const { reasons, objections } = explanation;
  const count = change.state === "shown" ? fileCountPoint(would, change.fileCount) : undefined;
  return (
    <>
      {reasons.map((reason, i) => (i === 0 ? <h3 key={reason}>{reason}</h3> : <p key={reason}>{reason}</p>))}
      {objections.length > 0 && (
        <ol className="objections" aria-label="Open objections">
          {objections.map(({ text, paths }, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: recorded review order
            <li key={index}>
              <p>
                <bdi>“{text}”</bdi>
              </p>
              {paths.length > 0 && (
                <code className="small">
                  <bdi>{paths.join(", ")}</bdi>
                </code>
              )}
            </li>
          ))}
        </ol>
      )}
      {explanation.joined && <p className="small">Asked again, because the target branch changed.</p>}
      {count && <p className="warn">{count}</p>}
      <details>
        <summary>Technical details</summary>
        <h3>{title}</h3>
        {critical.state === "critical" &&
          critical.hits.map(({ reason, subjects, subjectCount }, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: recorded order, a rule can occur twice
            <div key={index}>
              <p>{reason}</p>
              <ul>
                {subjects.map((subject, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: subjects can repeat
                  <li key={i}>
                    <code>{subject}</code>
                  </li>
                ))}
                {subjectCount > subjects.length && <li>and {subjectCount - subjects.length} more</li>}
              </ul>
            </div>
          ))}
        <h3>What approval would do</h3>
        {untrusted && <p>Parts of this come from the ticket and the agent. They stand in quotes.</p>}
        <Lines parts rows={would.map((text) => ({ text }))} />
        <h3>Steps and evidence</h3>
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
