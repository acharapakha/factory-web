import { countText } from "../overview/summary.ts";

const missing = "Not everything could be read, so there may be more.";

export function countReason(...values: string[]) {
  return values.includes("?") ? missing : undefined;
}

export function Count({
  value,
  inline,
}: {
  value: string;
  /** Links and rows of totals give the explanation once for the whole phrase. */
  inline?: "text" | "link" | "total";
}) {
  const reason = countReason(value);
  const Tag = inline === "total" ? "b" : "span";
  const className = inline ? undefined : "count";
  return (
    <>
      <Tag className={className} title={reason}>
        {countText(value)}
      </Tag>
      {reason && (!inline || inline === "text") && <span className="visuallyHidden">. {reason}</span>}
    </>
  );
}
