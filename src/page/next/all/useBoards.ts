import { useLayoutEffect, useMemo, useState } from "react";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import type { ProjectsSnapshot } from "../../projects-store.ts";
import type { Options } from "../shell/Scope.tsx";
import { type Answer, watchBoards } from "./boards.ts";

function seed(
  answers: Map<string, Answer>,
  controller: BoardController,
  ids: readonly string[],
  withQueue: boolean,
  now: number,
) {
  for (const id of ids) {
    const existing = answers.get(id);
    if (!existing?.board && existing?.since !== 0) {
      const cached = controller.cached?.({ kind: "board", projectId: id });
      const saved = cached ? undefined : controller.kept?.({ kind: "board", projectId: id });
      const board = cached?.value ?? saved?.value;
      if (board?.projectId === id) {
        const failed = cached ? cached.failed : true;
        answers.set(id, { ...existing, board, ...(failed && { since: existing?.since ?? now }) });
      }
    }
    if (withQueue && !answers.get(id)?.queue) {
      const cached = controller.cached?.({ kind: "queue", askNow: false, projectId: id });
      const saved = cached ? undefined : controller.kept?.({ kind: "queue", askNow: false, projectId: id });
      const queue = cached?.value ?? saved?.value;
      if (queue?.projectId === id) {
        answers.set(id, {
          ...answers.get(id),
          queue: cached
            ? { queue, readAt: Date.parse(cached.at), failed: cached.failed, refreshing: false }
            : { queue, ...(saved && { savedAt: saved.at }), failed: false, refreshing: false },
        });
      }
    }
  }
}

export function useBoards({
  controller,
  choices,
  current,
  snapshot,
  withQueue = false,
  state: { connection, queue, itemId, silentSince: since, now },
}: {
  controller: BoardController;
  state: BoardSnapshot;
  snapshot: ProjectsSnapshot;
  choices: Options;
  current: string;
  withQueue?: boolean;
}) {
  const [, publish] = useState({});
  const [kept] = useState(() => new Map<string, Answer>());
  // Every refusal empties both the shared cache and the project list, so nothing outlives a refused project.
  if (!snapshot.list) kept.clear();
  const ids = choices.map((p) => p.id).filter((id) => id !== current);
  if (snapshot.list) seed(kept, controller, ids, withQueue, now);
  const { follow, retry } = useMemo(
    () => watchBoards(controller.readProject, () => publish({}), undefined, kept, controller.readProjectQueue),
    [controller, kept],
  );
  const ticketOpen = connection.state === "shown" && itemId !== undefined;
  useLayoutEffect(() => {
    const otherIds = choices.map((p) => p.id).filter((id) => id !== current);
    function update() {
      // Opening a ticket cancels list reads in the controller. Forget them here too so they restart on close.
      follow(otherIds, document.hidden || ticketOpen, withQueue);
    }
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, [choices, current, follow, ticketOpen, withQueue]);
  useLayoutEffect(() => () => follow([...kept.keys()], true), [follow, kept]);
  const answers = new Map(kept);
  // While the page's own board is silent, what was read of the others before is no present answer either.
  if (since !== undefined)
    for (const [id, answer] of answers)
      if (answer.board && answer.since === undefined && Date.parse(answer.board.asOf) < since)
        answers.set(id, { ...answer, since });
  if (current)
    answers.set(current, {
      ...(connection.state === "shown" && { board: connection.board }),
      ...(withQueue && { queue }),
      ...(since !== undefined && { since }),
    });
  return { answers, retry: (id: string) => (id === current ? controller.retryBoard() : retry(id)) };
}
