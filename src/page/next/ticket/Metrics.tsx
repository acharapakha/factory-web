import { usageLines } from "@acharapakha/factory-client/words";
import { useLayoutEffect } from "react";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import { lasted } from "../../live.ts";
import { attemptCost, counted, ENDS, numbersAreOld } from "../../numbers.ts";
import { type Card, clock } from "../../view.ts";
import { Skeleton } from "../ui/Skeleton.tsx";

export default function Metrics({
  controller,
  card,
  state: { itemId, usage, numbers, now },
}: {
  controller: BoardController;
  card: Card;
  state: BoardSnapshot;
}) {
  useLayoutEffect(() => {
    controller.setNumbersOpen(true);
    return () => controller.setNumbersOpen(false);
  }, [controller]);
  const spend = numbers.state === "read" ? numbers.numbers.spend : null;
  const ticket = spend?.tickets.find(({ tries }) => tries.some((attempt) => attempt.itemId === itemId));
  const cost = ticket?.tries.find((attempt) => attempt.itemId === itemId)?.cost;
  const estimate = cost && attemptCost(cost);
  const end = ENDS.some((status) => status === card.state);
  const elapsed = card.at ? Date.parse(card.at) - Date.parse(card.startedAt) : Number.NaN;
  return (
    <>
      <section className="surface pad stack">
        <h2>This attempt</h2>
        {elapsed > 0 && (
          <div>
            Start to {card.state === "taken_over" ? "takeover" : end ? "end" : "last step"} · {lasted(elapsed)}
          </div>
        )}
        {usage.state === "read" ? (
          <>
            {usageLines(usage.usage).map((line) => (
              <div key={line}>{line}</div>
            ))}
            <p>Usage read at {clock(usage.at)}</p>
          </>
        ) : usage.state === "loading" ? (
          <Skeleton shape="bars" count={3} />
        ) : (
          <p>Usage unavailable. Reload to try again.</p>
        )}
        <strong>Estimated cost</strong>
        {cost && estimate ? (
          <div>
            {estimate} at list prices on {spend?.priceListDate}
            {cost.unpriced > 0 && <p className="orange">Partial estimate · {cost.unpriced} unpriced</p>}
          </div>
        ) : (
          <p>{numbers.state === "loading" || numbers.state === "closed" ? <Skeleton /> : "Cost unknown"}</p>
        )}
        {numbers.state === "read" && (
          <p>
            {numbersAreOld(numbers, now) && "Out of date · "}Prices read at {clock(numbers.numbers.asOf)}
          </p>
        )}
      </section>
      {/* It comes with the prices, so it stands where it moves nothing. */}
      {ticket && ticket.tries.length > 1 && (
        <section className="surface pad stack">
          <h2>This ticket</h2>
          <div>{counted(ticket.tries.length, "try", "tries")}</div>
          <strong>Estimated cost</strong>
          <div>
            {ticket.total.usd === null
              ? "Cost unknown"
              : `${attemptCost(ticket.total)} at list prices on ${spend?.priceListDate}`}
          </div>
          {ticket.total.unpriced > 0 && (
            <p className="orange">{counted(ticket.total.unpriced, "run")} without a price</p>
          )}
        </section>
      )}
    </>
  );
}
