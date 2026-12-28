import type { BoardController, BoardSnapshot } from "../controller.ts";
import { createDrafts } from "../drafts.ts";
import { createStopped } from "./stopped.ts";

export const words = createDrafts();
export const stopped = createStopped();

// A press is noted as it begins, before its draft can change. Its receipt can arrive long after the ticket closed.
export function followDrafts(controller: BoardController) {
  let project: string | undefined;
  let before: BoardSnapshot["sent"] = {};
  // Stopped instructions are forgotten whenever the drafts are.
  function clear() {
    words.clear();
    stopped.clear();
    before = {};
  }
  window.addEventListener("pagehide", clear);
  controller.subscribe(() => {
    const { connection, sent } = controller.getSnapshot();
    const id = connection.state === "shown" ? connection.board.projectId : undefined;
    if (project !== id) clear();
    project = id;
    if (!id) return;
    stopped.follow(id, before, sent);
    before = sent;
    for (const { commandId, action, outcome } of Object.values(sent)) {
      if (!("text" in action)) continue;
      if (outcome === "sending") words.sent(commandId, { ...action, projectId: id });
      else if (outcome.state === "done") words.confirmed(commandId);
    }
  });
}
