import { lazy, Suspense } from "react";
import type { Board } from "../../../reads.ts";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import type { Card } from "../../view.ts";
import { Skeleton } from "../ui/Skeleton.tsx";

const RunControls = lazy(async () => ({ default: (await import("../ticket/Dock.tsx")).RunControls }));
export const Results = lazy(async () => ({ default: (await import("../ui/Results.tsx")).Results }));

export function RunButtons({
  card,
  state,
  controller,
  fresh,
}: {
  card: Card;
  state: BoardSnapshot;
  controller: BoardController;
  fresh: boolean;
}) {
  if (!card.resume && !card.cancel) return null;
  return (
    <Suspense
      fallback={
        <div className="row wrap">
          {card.resume && (
            <button type="button" className="primary" disabled>
              Resume
            </button>
          )}
          {card.cancel && (
            <button type="button" className="red" disabled>
              Cancel run
            </button>
          )}
        </div>
      }
    >
      <RunControls {...{ controller, state, fresh, card }} itemId={card.itemId} />
    </Suspense>
  );
}

export function RunResults({
  board,
  state,
  controller,
  fresh,
}: {
  board: Board;
  state: BoardSnapshot;
  controller: BoardController;
  fresh: boolean;
}) {
  if (state.itemId) return null;
  const results = Object.fromEntries(
    Object.entries(state.sent).filter(([, p]) => p.action.kind === "resume" || p.action.kind === "cancel"),
  );
  return [...new Set(Object.values(results).map((p) => p.about))].map((itemId) => (
    <Suspense key={itemId} fallback={<Skeleton shape="rows" />}>
      <strong>{board.items.find((row) => row.status.itemId === itemId)?.ticket.key ?? itemId}</strong>
      <Results {...{ controller, itemId, fresh }} state={{ ...state, sent: results }} />
    </Suspense>
  ));
}
