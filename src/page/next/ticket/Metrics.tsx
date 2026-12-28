import { usageLines } from "@acharapakha/factory-client/words";
import { useEffect } from "react";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import { lasted } from "../../live.ts";
import { attemptCost, numbersAreOld } from "../../numbers.ts";
import { type Card, clock } from "../../view.ts";

export default function Metrics({
  controller,
  card,
  state: { itemId, usage, numbers, now },
}: {
  controller: BoardController | undefined;
  card: Card;
  state: BoardSnapshot;
}) {
  useEffect(() => {
    if (!controller) return;
    controller.setNumbersOpen(true);
    return () => controller.setNumbersOpen(false);
  }, [controller]);
  const spend = numbers.state === "read" ? numbers.numbers.spend : null;
  const cost = spend?.tickets.flatMap((ticket) => ticket.tries).find((t) => t.itemId === itemId)?.cost;
  const estimate = cost && attemptCost(cost);
  const elapsed = card.at ? Date.parse(card.at) - Date.parse(card.startedAt) : Number.NaN;
  return (
    <section className="surface pad stack">
      <h2>This attempt</h2>
      {elapsed > 0 && (
        <div>
          Start to {["failed", "delivered", "cancelled"].includes(card.state) ? "end" : "last step"} · {lasted(elapsed)}
        </div>
      )}
      {usage.state === "read" ? (
        <>
          {usageLines(usage.usage).map((line) => (
            <div key={line}>{line}</div>
          ))}
          <p>Usage read at {clock(usage.at)}</p>
        </>
      ) : (
        <p>{usage.state === "loading" ? "Reading usage…" : "Usage unavailable. Reload to try again."}</p>
      )}
      <strong>Estimated cost</strong>
      {cost && estimate ? (
        <div>
          {estimate} at list prices on {spend?.priceListDate}
          {cost.unpriced > 0 && <p className="orange">Partial estimate · {cost.unpriced} unpriced</p>}
        </div>
      ) : (
        <p>{numbers.state === "loading" ? "Reading prices…" : "Cost unknown"}</p>
      )}
      {numbers.state === "read" && (
        <p>
          {numbersAreOld(numbers, now) && "Out of date · "}Prices read at {clock(numbers.numbers.asOf)}
        </p>
      )}
    </section>
  );
}
