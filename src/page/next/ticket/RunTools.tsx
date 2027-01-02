import { useEffect, useId, useState } from "react";
import type { BoardController } from "../../controller.ts";
import { clock } from "../../view.ts";
import { keptRunActions, useDetail } from "../ui/detail.ts";

function selectCommand(field: HTMLInputElement | null) {
  field?.focus();
  field?.select();
}

export function CopyCommand({
  command,
  name,
  describedBy,
}: {
  command: string | undefined;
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
    if (state === "copying" || !command || describedBy) return;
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
        disabled={!command || !!describedBy}
        aria-describedby={describedBy}
      >
        {state === "copied" ? "Copied" : `Copy ${name}`}
      </button>
      {state === "manual" && command && !describedBy && (
        <input ref={selectCommand} aria-label={name} readOnly value={command} />
      )}
    </>
  );
}

interface Props {
  label: string;
  controller: BoardController;
  itemId: string;
  runId: string;
  asOf: string;
  fresh: boolean;
  reason?: string | undefined;
  betweenTurns: boolean;
}

export function RunTools({ label, controller, itemId, runId, asOf, fresh, reason, betweenTurns }: Props) {
  const id = useId();
  const [kept] = useState(() => keptRunActions(controller, runId));
  const live = useDetail(controller, "run-actions", runId, asOf, kept !== undefined);
  const actions = live === undefined ? kept?.value : live;
  const pending = live === undefined;
  const old = pending && kept !== undefined && fresh;
  const describedBy = reason || old ? id : undefined;
  const [opening, setOpening] = useState(false);
  const [message, show] = useState<string>();
  async function open() {
    if (!live?.canOpen || opening || reason) return;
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
  const command = live?.attachCommand?.trim() ? live.attachCommand : undefined;
  const hasAttach = command !== undefined || !!actions?.attachCommand;
  if (!betweenTurns && !hasAttach && !actions?.attachHidden && !actions?.canOpen && !message && !opening)
    return <strong>{label}</strong>;
  return (
    // biome-ignore lint/a11y/useSemanticElements: the agent line accepts phrasing content only, so no fieldset
    <span role="group" aria-label={label} className={old ? "runTools old" : "runTools"}>
      <span className="row wrap">
        <strong>{label}</strong>
        {(hasAttach || betweenTurns) && (
          <CopyCommand key={command} command={command} name="attach command" describedBy={describedBy} />
        )}
        {(actions?.canOpen || betweenTurns) && (
          <button
            type="button"
            aria-disabled={opening}
            disabled={!!reason || pending}
            aria-describedby={describedBy}
            onClick={open}
          >
            Open run folder
          </button>
        )}
      </span>
      {reason && <span id={id}>{reason}</span>}
      {old && (
        <span className="small" id={reason ? undefined : id}>
          As of {clock(kept.at)}
        </span>
      )}
      {actions?.attachHidden && <span>The board can’t show the attach command without changing it.</span>}
      <span role="status">{message}</span>
    </span>
  );
}
