// A modal makes the rest of the document inert. Only the active surface announces loading.
export function LoadingStatus() {
  return (
    <span className="visuallyHidden loadingStatus" role="status">
      <span>Loading…</span>
    </span>
  );
}

export function Skeleton({
  shape = "value",
  count = 1,
}: {
  shape?: "value" | "panel" | "rows" | "cards" | "tiles" | "bars" | "control";
  count?: number;
}) {
  if (shape === "value" || shape === "control") return <span aria-hidden="true" className={`skeleton ${shape}`} />;
  return (
    <div aria-hidden="true" className={`skeleton ${shape}${shape === "rows" ? " surface" : ""}`}>
      {Array.from({ length: count }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed slots with no identity beyond position
        <div key={i} className={shape === "panel" || shape === "cards" || shape === "tiles" ? "surface pad" : ""}>
          <span />
        </div>
      ))}
    </div>
  );
}
