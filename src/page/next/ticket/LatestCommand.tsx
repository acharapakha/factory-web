import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { BoardController } from "../../controller.ts";
import { lasted } from "../../live.ts";
import type { ReadResult } from "../../source.ts";

type Answer = Extract<ReadResult<"run-command">, { ok: true }>;
type Snapshot = NonNullable<Extract<Answer["value"], { snapshot: unknown }>["snapshot"]>;

const ENDS = {
  exited: "Exited",
  memory_limit: "Reached the memory limit",
  time_limit: "Reached the time limit",
  idle: "Stopped while idle",
  output_limit: "Reached the output limit",
  cancelled: "Cancelled",
  container_lost: "Lost its container",
  unknown: "Ended for an unknown reason",
} satisfies Record<NonNullable<Snapshot["end"]>["reason"], string>;

export function LatestCommand({
  controller,
  runId,
  turn,
  active,
}: {
  controller: BoardController;
  runId: string;
  turn: number | null;
  active: boolean;
}) {
  const [last, keep] = useState<Answer>();
  const [failed, fail] = useState(false);
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout>;
    let cancel: (() => void) | undefined;
    let supported = true;
    function ask() {
      if (document.hidden || !supported) return;
      cancel = controller.readDetail({ kind: "run-command", id: runId }, (answer) => {
        cancel = undefined;
        fail(!answer.ok);
        if (answer.ok) {
          keep(answer);
          supported = !("unsupported" in answer.value);
        }
        if (supported) timer = setTimeout(ask, 1000);
      });
    }
    function stop() {
      clearTimeout(timer);
      cancel?.();
    }
    function visible() {
      stop();
      ask();
    }
    ask();
    document.addEventListener("visibilitychange", visible);
    return () => {
      document.removeEventListener("visibilitychange", visible);
      stop();
    };
  }, [active, controller, runId]);

  const answer = last?.value;
  if (answer && "unsupported" in answer) return null;
  if (!answer && !failed) return null;
  const snapshot = answer?.turn === turn ? answer.snapshot : undefined;
  const age = last ? Date.now() - Date.parse(last.at) : 0;
  const old = !!last && (failed || !active || age > 60_000);
  return (
    <section className="console commandOutput" aria-label="Latest command">
      {snapshot ? <Command key={snapshot.startedAt} snapshot={snapshot} old={old} /> : null}
      {snapshot === null && <p>No command observed yet.</p>}
      {snapshot === undefined && answer && <p>Waiting for the latest command in this turn.</p>}
      {failed && !last && <p>The latest command couldn’t be read. The page will try again.</p>}
      {old && <p>Last read {lasted(age)} ago.</p>}
    </section>
  );
}

function Command({ snapshot: { view, end, idleMs }, old }: { snapshot: Snapshot; old: boolean }) {
  const command = view.variant === "visible" ? view.command : "Latest command";
  const status = end
    ? `${ENDS[end.reason]}${end.exitCode === null ? "" : ` with code ${end.exitCode}`} · ${lasted(end.durationMs)}`
    : old
      ? "Running at last read"
      : "Running";
  return (
    <>
      <div className="row">
        <bdi title={command}>{command}</bdi>
        <span>{status}</span>
      </div>
      {end === null && idleMs !== undefined && idleMs > 60_000 && <p>Idle for {lasted(idleMs)}</p>}
      {view.variant === "withheld" && <p>Command and output are withheld.</p>}
      {view.variant === "unavailable" && <p>Command and output couldn't be checked.</p>}
      {view.variant === "visible" && (
        <>
          {view.cut && <p>Earlier output was cut.</p>}
          <Lines text={view.lines.join("\n")} />
          {!view.lines.length && !view.cut && !view.partial && <p>No output yet.</p>}
          {view.partial && <p>Last line is incomplete.</p>}
        </>
      )}
    </>
  );
}

function Lines({ text }: { text: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const [held, hold] = useState<string>();
  const shown = held ?? text;
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    let down = false;
    function update(event: Event) {
      if (event.type === "mousedown") down = true;
      if (event.type === "mouseup") down = false;
      const selection = window.getSelection();
      const inside = box && selection && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(box);
      hold(down || inside ? (box?.textContent ?? "") : undefined);
    }
    box.addEventListener("mousedown", update);
    document.addEventListener("mouseup", update);
    document.addEventListener("selectionchange", update);
    return () => {
      box.removeEventListener("mousedown", update);
      document.removeEventListener("mouseup", update);
      document.removeEventListener("selectionchange", update);
    };
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: follow the tail when the displayed text changes
  useLayoutEffect(() => {
    const box = ref.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [shown]);
  return <pre ref={ref}>{shown}</pre>;
}
