import { useEffect, useState } from "react";
import type { RunActions } from "../../source.ts";

function selectCommand(field: HTMLInputElement | null) {
  field?.focus();
  field?.select();
}

function CopyCommand({ command }: { command: string }) {
  const [state, set] = useState<"ready" | "copying" | "copied" | "manual">("ready");
  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => set("ready"), 2000);
    return () => clearTimeout(timer);
  }, [state]);
  async function copy() {
    if (state === "copying") return;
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
      <button type="button" className="copyCommand" onClick={copy} aria-live="polite">
        {state === "copied" ? "Copied" : "Copy tmux command"}
      </button>
      {state === "manual" && <input ref={selectCommand} aria-label="tmux command" readOnly value={command} />}
    </>
  );
}

export function RunTools({ label, actions }: { label: string; actions: RunActions }) {
  const [opening, setOpening] = useState(false);
  const [message, show] = useState<string>();
  async function open() {
    if (!actions.canOpen || opening) return;
    setOpening(true);
    show(undefined);
    try {
      const answer = await actions.open();
      show(answer.variant === "refused" ? answer.reason : answer.warning || undefined);
    } catch {
      show("Couldn’t confirm whether the editor opened.");
    } finally {
      setOpening(false);
    }
  }
  const command = actions.attachCommand?.trim() ? actions.attachCommand : undefined;
  return (
    // biome-ignore lint/a11y/useSemanticElements: the agent line accepts phrasing content only, so no fieldset
    <span role="group" aria-label={label} className="runTools">
      <span className="row wrap">
        <strong>{label}</strong>
        {command && <CopyCommand key={command} command={command} />}
        {actions.canOpen && (
          <button type="button" aria-disabled={opening} onClick={open}>
            Open in editor
          </button>
        )}
      </span>
      {command && <span className="muted">Read-only view. Detach with Ctrl-b d.</span>}
      <span role="status">{message}</span>
    </span>
  );
}
