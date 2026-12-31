import { useMemo } from "react";
import type { BoardSnapshot } from "../../controller.ts";
import { costNote, numbersAreOld, ticketCost } from "../../numbers.ts";
import { weekCost } from "../analytics/model.ts";
import { Skeleton } from "../ui/Skeleton.tsx";

/** What the ticket of an item cost, or the last 7 days without one. Rows of tickets leave shared reasons to the note. */
export default function Costs({ state: { numbers, now }, itemId }: { state: BoardSnapshot; itemId?: string }) {
  const answer = numbers.state === "read" ? numbers.numbers : undefined;
  const text = useMemo(
    () => answer && (itemId === undefined ? weekCost(answer) : ticketCost(answer, itemId)),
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

/** What holds for the costs of all rows above it. */
export function CostNote({ state: { numbers, now }, itemIds }: { state: BoardSnapshot; itemIds: readonly string[] }) {
  const text =
    numbers.state === "read"
      ? [numbersAreOld(numbers, now) && "Costs out of date", costNote(numbers.numbers, itemIds)]
          .filter(Boolean)
          .join(" · ")
      : numbers.state === "unreadable" && "Can’t read prices";
  return text ? <p className="muted small">{text}</p> : null;
}
