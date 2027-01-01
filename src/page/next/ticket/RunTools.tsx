import { useEffect, useId, useState } from "react";
import type { BoardController } from "../../controller.ts";
import { useDetail } from "../ui/detail.ts";

function selectCommand(field: HTMLInputElement | null) {
  field?.focus();
  field?.select();
}

export function CopyCommand({
  command,
  name,
  describedBy,
}: {
  command: string;
  name: string;
  describedBy?: string | undefined;
}) {
  const [state, set] = useState<"ready" | "copying" | "copied" | "manual">("ready");
  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => set("ready"), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  async function copy() {
    if (state === "copying" || describedBy) return;
    set("copying");
    try {
      await navigator.clipboard.writeText(command);
      set("copied");
    } catch {
      set("manual");
    }
  }
  return (
    <>
      <button
        type="button"
        className="copyCommand"
        onClick={copy}
        aria-live="polite"
        disabled={!!describedBy}
        aria-describedby={describedBy}
      >
        {state === "copied" ? "Copied" : `Copy ${name}`}
      </button>
      {state === "manual" && <input ref={selectCommand} aria-label={name} readOnly value={command} />}
    </>
  );
}

interface Props {
  label: string;
  controller: BoardController;
  itemId: string;
  runId: string;
  asOf: string;
  reason?: string | undefined;
}

export function RunTools({ label, controller, itemId, runId, asOf, reason }: Props) {
  const id = useId();
  const read = useDetail(controller, "run-actions", runId, asOf);
  // A read between turns can omit controls that the active run offered.
  const [last, remember] = useState(read);
  if (!reason && read !== last) remember(read);
  const actions = reason ? (last ?? read) : read;
  const describedBy = reason ? id : undefined;
  const [opening, setOpening] = useState(false);
  const [message, show] = useState<string>();
  async function open() {
    if (!actions?.canOpen || opening || reason) return;
    setOpening(true);
    show(undefined);
    const answer = await controller.actImmediate({ kind: "open_folder", itemId, runId });
    setOpening(false);
    if (answer.state === "done" && answer.opened) {
      show(`Opened in ${answer.opened.editor}. ${answer.opened.warning}`);
    } else if (answer.state === "refused") {
      show(answer.reason ?? "The factory refused to open the folder.");
    } else show("Couldn’t confirm whether the folder opened.");
  }
  const command = actions?.attachCommand?.trim() ? actions.attachCommand : undefined;
  if (!command && !actions?.attachHidden && !actions?.canOpen && !message && !opening) return <strong>{label}</strong>;
  return (
    // biome-ignore lint/a11y/useSemanticElements: the agent line accepts phrasing content only, so no fieldset
    <span role="group" aria-label={label} className="runTools">
      <span className="row wrap">
        <strong>{label}</strong>
        {command && <CopyCommand key={command} command={command} name="attach command" describedBy={describedBy} />}
        {actions?.canOpen && (
          <button
            type="button"
            aria-disabled={opening}
            disabled={!!reason}
            aria-describedby={describedBy}
            onClick={open}
          >
            Open run folder
          </button>
        )}
      </span>
      {reason && <span id={id}>{reason}</span>}
      {actions?.attachHidden && <span>The board can’t show the attach command without changing it.</span>}
      <span role="status">{message}</span>
    </span>
  );
}
