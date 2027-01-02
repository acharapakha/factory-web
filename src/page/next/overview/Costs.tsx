import { useMemo } from "react";
import type { BoardSnapshot } from "../../controller.ts";
import { costNote, numbersAreOld, ticketCost } from "../../numbers.ts";
import { clock } from "../../view.ts";
import { weekFigures } from "../analytics/model.ts";
import { Skeleton } from "../ui/Skeleton.tsx";

export default function Costs({ state: { numbers }, itemId }: { state: BoardSnapshot; itemId: string }) {
  const answer = numbers.state === "read" ? numbers.numbers : undefined;
  const text = useMemo(() => answer && ticketCost(answer, itemId), [answer, itemId]);
  return text ?? (numbers.state === "unreadable" ? "Cost unknown" : <Skeleton />);
}

export function WeekNumbers({ state: { numbers, now } }: { state: BoardSnapshot }) {
  const answer = numbers.state === "read" ? numbers.numbers : undefined;
  const week = useMemo(() => answer && weekFigures(answer), [answer]);
  if (!week || !answer)
    return numbers.state === "unreadable" ? "Can’t read weekly numbers. Check again shortly." : <Skeleton />;
  return (
    <>
      <span className="row wrap">
        <span>{week.delivered} delivered</span>
        {week.median && <span>Median {week.median}</span>}
      </span>
      <span>
        {week.cost}
        {numbersAreOld(numbers, now) && (
          <time dateTime={answer.asOf} title={`As of ${clock(answer.asOf)}`}>
            {" · Out of date"}
          </time>
        )}
      </span>
    </>
  );
}

export function WeekGaps({ state: { numbers } }: { state: BoardSnapshot }) {
  const answer = numbers.state === "read" ? numbers.numbers : undefined;
  const gaps = useMemo(() => answer && weekFigures(answer).gaps, [answer]);
  return gaps ? (
    <details>
      <summary>Some attempts are excluded</summary>
      <p>{gaps}</p>
    </details>
  ) : null;
}

/** Reasons for partial numbers stand last, so nothing moves when they arrive. */
export function CostNote({ state: { numbers, now }, itemIds }: { state: BoardSnapshot; itemIds: readonly string[] }) {
  const answer = numbers.state === "read" ? numbers.numbers : undefined;
  const week = useMemo(() => answer && weekFigures(answer), [answer]);
  const rows = itemIds.length > 0;
  const text = answer
    ? [
        rows && numbersAreOld(numbers, now) && "Costs out of date",
        (rows || week?.atMost) && costNote(answer, itemIds, week?.atMost),
      ].filter(Boolean)
    : rows && numbers.state === "unreadable" && ["Can’t read prices"];
  return text && text.length > 0 ? <p className="muted small">{text.join(" · ")}</p> : null;
}
