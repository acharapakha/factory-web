import { useEffect, useRef, useState } from "react";
import type { BoardController } from "../../controller.ts";
import { isAway } from "../../silence.ts";
import type { ReadValues } from "../../source.ts";

/**
 * One record, read again with each board. Its panel is keyed by the record. The last answer and its buttons stay while a
 * new one is read, so a renewal takes neither the focus nor a press: a press names the revision that is shown, and the
 * factory refuses it once that has changed. A failed read takes both away, but not while the whole factory is away: the
 * old board then holds back each press. A panel showing a saved answer can also wait through failures until its first
 * successful read. A slow read ends before the next one begins.
 */
export function useDetail<K extends "step" | "manual" | "research" | "run-actions" | "chat" | "takeover">(
  controller: BoardController,
  kind: K,
  id: string,
  asOf: string,
  keepWaiting = false,
) {
  // A conversation begins with what was last read in this page. What carries a press waits for its present revision.
  const [detail, set] = useState<ReadValues[K] | undefined>(() =>
    kind === "chat" && !keepWaiting ? controller.cached?.({ kind, id })?.value : undefined,
  );
  const [failed, fail] = useState(false);
  const renew = useRef<(asOf: string) => void>(undefined);
  useEffect(() => {
    let wanted = "";
    let cancel: (() => void) | undefined;
    function ask() {
      const asked = wanted;
      cancel = controller.readDetail({ kind, id }, (result) => {
        cancel = undefined;
        fail(!result.ok);
        if (result.ok) set(result.value);
        if (wanted !== asked) ask();
      });
    }
    renew.current = (asOf) => {
      wanted = asOf;
      if (!cancel) ask();
    };
    return () => cancel?.();
  }, [controller, kind, id]);
  useEffect(() => renew.current?.(asOf), [asOf]);
  const waitingForFirstAnswer = keepWaiting && detail === undefined;
  return failed && !waitingForFirstAnswer && !isAway(controller.getSnapshot()) ? null : detail;
}

/** Recalls which run tools were offered without keeping the attach command text. */
export function keptRunActions(controller: Pick<BoardController, "kept">, id: string) {
  const kept = controller.kept?.({ kind: "run-actions", id });
  if (!kept) return undefined;
  const { canOpen, attachCommand, attachHidden } = kept.value;
  return {
    value: {
      canOpen,
      ...((attachCommand === " " || attachCommand?.trim()) && { attachCommand: " " }),
      ...(attachHidden && { attachHidden }),
    },
    at: kept.at,
  };
}
