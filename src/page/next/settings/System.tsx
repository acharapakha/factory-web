import { useEffect } from "react";
import type { BoardController, BoardSnapshot } from "../../controller.ts";
import { PROBLEMS } from "../../parts.tsx";
import type { ProjectsSnapshot } from "../../projects-store.ts";
import { tracker, when } from "./facts.ts";

interface Props {
  controller: BoardController;
  state: BoardSnapshot;
  snapshot: ProjectsSnapshot;
  fresh: boolean;
  old: boolean;
  empty: boolean;
}

export function System({ controller, state, snapshot, fresh, old, empty }: Props) {
  const { list, at } = snapshot;
  const { connection, now, queue } = state;
  const board = connection.state === "shown" ? connection.board : undefined;
  // Only this view needs tracker reads. The controller handles visibility, timeouts and login refusal.
  useEffect(() => {
    controller.setProjectsOpen(false);
    return () => controller.setProjectsOpen(true);
  }, [controller]);
  return (
    <div className="surface pad stack connection">
      <div className="row wrap">
        <h2>Factory</h2>
        <span className={list && !old ? "pill blue" : "pill orange"}>
          {old ? (list ? "Out of date" : "No connection") : list ? "Connected" : "Connecting…"}
        </span>
      </div>
      <p>{at ? `Project list received at ${when(at, now)}` : "No project list received yet."}</p>
      {board && (
        <div className="row wrap reading">
          <strong className="grow">{state.project?.name ?? board.projectId}</strong>
          <span className={fresh ? "muted" : "orange"}>
            {fresh ? "Board updated" : "Old board answer"} at {when(board.asOf, now)}
          </span>
        </div>
      )}
      {board && (
        <div className="row wrap reading">
          <strong className="grow">Ticket tracker</strong>
          <span className={queue.failed || queue.queue?.failure ? "orange" : "muted"}>
            {tracker(board.projectId, queue, now)}
          </span>
        </div>
      )}
      {connection.state === "failed" && !empty && <p className="orange">{PROBLEMS[connection.problem]}</p>}
    </div>
  );
}
