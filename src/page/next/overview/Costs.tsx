import { useMemo } from "react";
import type { BoardSnapshot } from "../../controller.ts";
import { costNote, numbersAreOld, ticketCost } from "../../numbers.ts";
import { weekCost } from "../analytics/model.ts";
import { Skeleton } from "../ui/Skeleton.tsx";

/** What the ticket of an item cost, or the last 7 days without one. `CostNote` has the reasons that would make it grow. */
export default function Costs({ state: { numbers, now }, itemId }: { state: BoardSnapshot; itemId?: string }) {
  const answer = numbers.state === "read" ? numbers.numbers : undefined;
  const text = useMemo(
    () => answer && (itemId === undefined ? weekCost(answer).text : ticketCost(answer, itemId)),
    [answer, itemId],
  );
  if (!text)
    return numbers.state !== "unreadable" ? (
      <Skeleton />
    ) : itemId === undefined ? (
      "Cost unknown · Can’t read prices"
    ) : (
      "Cost unknown"
    );
  return itemId === undefined && numbersAreOld(numbers, now) ? `${text} · Out of date` : text;
}

/** What holds for the costs above it. It stands last, so nothing moves when it comes. */
export function CostNote({
  state: { numbers, now },
  itemIds,
  week,
}: {
  state: BoardSnapshot;
  itemIds: readonly string[];
  week: boolean;
}) {
  const answer = numbers.state === "read" ? numbers.numbers : undefined;
  const cost = useMemo(() => (week && answer ? weekCost(answer) : undefined), [week, answer]);
  const rows = itemIds.length > 0;
  const text = answer
    ? [
        rows && numbersAreOld(numbers, now) && "Costs out of date",
        (rows || cost?.atMost) && costNote(answer, itemIds, cost?.atMost),
        cost?.gaps && `Cost of 7 days · ${cost.gaps}`,
      ].filter(Boolean)
    : rows && numbers.state === "unreadable" && ["Can’t read prices"];
  return text && text.length > 0 ? <p className="muted small">{text.join(" · ")}</p> : null;
}
