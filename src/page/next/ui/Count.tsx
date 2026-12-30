import { countText } from "../overview/summary.ts";

const missing = "Not everything could be read, so there may be more.";

export function countReason(...values: string[]) {
  return values.some((value) => countText(value) !== value) ? missing : undefined;
}

export function Count({
  value,
  reason = missing,
  inline,
  children,
}: {
  value: string;
  reason?: string | undefined;
  /** Links and rows of totals give the explanation once for the whole phrase. */
  inline?: "text" | "link" | "total";
  children?: string;
}) {
  const text = children ?? countText(value);
  const Tag = inline === "total" ? "b" : "span";
  const className = inline ? undefined : "count";
  if (!countReason(value)) return <Tag className={className}>{text}</Tag>;
  return (
    <>
      <Tag className={className} title={reason} aria-hidden="true">
        {text}
      </Tag>
      <span className="visuallyHidden">
        {text}
        {(!inline || inline === "text") && `. ${reason}`}
      </span>
    </>
  );
}
