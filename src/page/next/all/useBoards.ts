import { useLayoutEffect, useMemo, useState } from "react";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import type { Options } from "../shell/Scope.tsx";
import { type Answers, watchBoards } from "./boards.ts";

export function useBoards({
  controller,
  choices,
  current,
  state: { connection, itemId, silentSince: since },
}: {
  controller: BoardController;
  state: BoardSnapshot;
  choices: Options;
  current: string;
}) {
  const [others, publish] = useState<Answers>(new Map());
  const { follow, retry } = useMemo(() => watchBoards(controller.readProject, publish), [controller]);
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
  useLayoutEffect(() => () => follow([]), [follow]);
  const answers = new Map(others);
  if (current)
    answers.set(current, {
      ...(connection.state === "shown" && { board: connection.board }),
      ...(since !== undefined && { since }),
    });
  return { answers, retry: (id: string) => (id === current ? controller.retryBoard() : retry(id)) };
}
