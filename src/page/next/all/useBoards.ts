import { useLayoutEffect, useMemo, useState } from "react";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import type { Options } from "../shell/Scope.tsx";
import { type Answer, type Answers, shownOf, watchBoards } from "./boards.ts";

export function useBoards({
  controller,
  choices,
  current,
  kept,
  state: { connection, itemId, silentSince: since, ownRefused },
}: {
  controller: BoardController;
  state: BoardSnapshot;
  choices: Options;
  current: string;
  /** The answers of this session. They outlive the page that asked for them. */
  kept: Map<string, Answer>;
}) {
  const [others, publish] = useState<Answers>(() => new Map(kept));
  const { follow, retry } = useMemo(
    () => watchBoards(controller.readProject, publish, undefined, kept),
    [controller, kept],
  );
  const ticketOpen = connection.state === "shown" && itemId !== undefined;
  useLayoutEffect(() => {
    const ids = choices.map((p) => p.id).filter((id) => id !== current);
    function update() {
      // Opening a ticket cancels list reads in the controller. Forget them here too so they restart on close.
      follow(ids, document.hidden || ticketOpen);
    }
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, [choices, current, follow, ticketOpen]);
  useLayoutEffect(() => () => follow([...kept.keys()], true), [follow, kept]);
  const answers = shownOf(others, ownRefused);
  // While the page's own board is silent, what was read of the others before is no present answer either.
  if (since !== undefined)
    for (const [id, answer] of answers)
      if (answer.board && answer.since === undefined && Date.parse(answer.board.asOf) < since)
        answers.set(id, { ...answer, since });
  if (current)
    answers.set(current, {
      ...(connection.state === "shown" && { board: connection.board }),
      ...(since !== undefined && { since }),
    });
  return { answers, retry: (id: string) => (id === current ? controller.retryBoard() : retry(id)) };
}
