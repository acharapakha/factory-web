import { countText } from "../overview/summary.ts";

export function Count({
  value,
  reason = "Not everything could be read, so there may be more.",
}: {
  value: string;
  reason?: string | undefined;
}) {
  const text = countText(value);
  if (text === value) return <span className="count">{text}</span>;
  return (
    <>
      <span className="count" title={reason} aria-hidden="true">
        {text}
      </span>
      <span className="visuallyHidden">
        {text}. {reason}
      </span>
    </>
  );
}
