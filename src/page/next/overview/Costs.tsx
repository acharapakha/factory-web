import { useMemo } from "react";
import type { BoardSnapshot } from "../../controller.ts";
import { numbersAreOld, ticketCost } from "../../numbers.ts";
import { weekCost } from "../analytics/model.ts";
import { Skeleton } from "../ui/Skeleton.tsx";

/** What the ticket of an item cost, or the last 7 days without one. */
export default function Costs({ state: { numbers, now }, itemId }: { state: BoardSnapshot; itemId?: string }) {
  const answer = numbers.state === "read" ? numbers.numbers : undefined;
  const text = useMemo(
    () => answer && (itemId === undefined ? weekCost(answer) : ticketCost(answer, itemId)),
    [answer, itemId],
  );
  if (!text) return numbers.state === "unreadable" ? "Cost unknown · Can’t read prices" : <Skeleton />;
  return numbersAreOld(numbers, now) ? `${text} · Out of date` : text;
}
