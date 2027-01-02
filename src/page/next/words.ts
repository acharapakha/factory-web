import type { BoardController, BoardSnapshot } from "../controller.ts";
import { createDrafts } from "../drafts.ts";
import { createStopped } from "./stopped.ts";

export const words = createDrafts();
export const stopped = createStopped();

// A press is noted as it begins, before its draft can change. Its receipt can arrive long after the ticket closed.
// Returns what stops following, once the page shows another project.
export function followDrafts(controller: BoardController) {
  let project: string | undefined;
  let before: BoardSnapshot["sent"] = {};
  function clearStopped() {
    stopped.clear();
    before = {};
  }
  function clear() {
    words.clear();
    clearStopped();
  }
  window.addEventListener("pagehide", clear);
  const stop = controller.subscribe(() => {
    const { connection, sent } = controller.getSnapshot();
    if (connection.state === "loading" || (connection.state === "failed" && connection.problem === "login_refused")) {
      // The board hides its forms until it is read again. Keep drafts tied to the last shown project.
      clearStopped();
      return;
    }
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
  return () => {
    stop();
    window.removeEventListener("pagehide", clear);
    clear();
  };
}
