import { useEffect, useRef, useState } from "react";
import type { BoardController } from "../../controller.ts";
import type { ReadValues } from "../../source.ts";

/**
 * One record, read again with each board. Its panel is keyed by the record. The last answer and its buttons stay while a
 * new one is read, so a renewal takes neither the focus nor a press: a press names the revision that is shown, and the
 * factory refuses it once that has changed. A failed read takes both away. A slow read ends before the next one begins.
 */
export function useDetail<K extends "step" | "manual" | "research" | "run-actions" | "chat">(
  controller: BoardController,
  kind: K,
  id: string,
  asOf: string,
) {
  const [detail, set] = useState<ReadValues[K] | null>();
  const renew = useRef<(asOf: string) => void>(undefined);
  useEffect(() => {
    let wanted = "";
    let cancel: (() => void) | undefined;
    function ask() {
      const asked = wanted;
      cancel = controller.readDetail({ kind, id }, (result) => {
        cancel = undefined;
        set(result.ok ? result.value : null);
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
  return detail;
}
