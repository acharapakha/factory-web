import type { BoardController } from "../controller.ts";
import { createDrafts } from "../drafts.ts";

export const words = createDrafts();

// Receipts can arrive long after the ticket closed. Apply each once, before the next render.
export function followDrafts(controller: BoardController) {
  let project: string | undefined;
  let handled = new Set<string>();
  window.addEventListener("pagehide", words.clear);
  controller.subscribe(() => {
    const { connection, sent } = controller.getSnapshot();
    const id = connection.state === "shown" ? connection.board.projectId : undefined;
    if (project !== id) words.clear();
    project = id;
    if (!id) return;
    const ended = new Set<string>();
    for (const { commandId, action, outcome } of Object.values(sent)) {
      if ("text" in action && outcome !== "sending" && (outcome.state === "done" || outcome.state === "refused")) {
        ended.add(commandId);
        if (handled.has(commandId)) continue;
        const target = { ...action, projectId: id };
        if (outcome.state === "done") words.confirmed(target, action.text);
        // A refused reason is still in its question. An instruction may have made room for the next one.
        else if (action.kind === "instruct") words.refused(target, action.text);
      }
    }
    handled = ended;
  });
}
