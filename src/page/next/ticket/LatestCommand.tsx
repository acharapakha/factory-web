import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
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
  const [held, hold] = useState<{ snapshot: Snapshot; old: boolean }>();
  const panel = useRef<HTMLElement>(null);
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
  const unsupported = answer && "unsupported" in answer;
  const received = unsupported ? undefined : answer;
  const view = received?.snapshot?.view;
  // A newer restriction takes effect even when the reader is copying an older snapshot.
  const restricted = unsupported || (view && view.variant !== "visible");
  if (restricted && held) hold(undefined);

  const snapshot = received?.turn === turn ? received.snapshot : undefined;
  const age = last ? Date.now() - Date.parse(last.at) : 0;
  const old = !!last && (failed || !active || age > 60_000);
  const selected = restricted ? undefined : held;
  const shown = selected?.snapshot ?? snapshot;
  const canSelect = shown?.view.variant === "visible";
  const updateSelection = useEffectEvent((keep: boolean) => {
    if (!keep) hold(undefined);
    else if (shown?.view.variant === "visible") hold((before) => before ?? { snapshot: shown, old });
  });
  useLayoutEffect(() => {
    const box = panel.current;
    if (!box || !canSelect) return;
    let down = false;
    function update(event: Event) {
      if (event.type === "mousedown") down = true;
      if (event.type === "mouseup") down = false;
      const selection = window.getSelection();
      const inside = !!box && !!selection && !selection.isCollapsed && selection.getRangeAt(0).intersectsNode(box);
      updateSelection(down || inside);
    }
    box.addEventListener("mousedown", update);
    document.addEventListener("mouseup", update);
    document.addEventListener("selectionchange", update);
    return () => {
      box.removeEventListener("mousedown", update);
      document.removeEventListener("mouseup", update);
      document.removeEventListener("selectionchange", update);
    };
  }, [canSelect]);

  if (unsupported || (!answer && !failed)) return null;
  return (
    <section ref={panel} className="console commandOutput" aria-label="Latest command">
      {shown && <Command key={shown.startedAt} snapshot={shown} old={selected?.old ?? old} />}
      {selected && <p>Command display paused while text is selected.</p>}
      {shown === null && <p>No command observed yet.</p>}
      {shown === undefined && answer && <p>Waiting for the latest command in this turn.</p>}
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
          {!view.lines.length && !view.cut && !view.partial && (
            <p>{end ? "The command printed no output." : "No output yet."}</p>
          )}
          {view.partial && <p>Last line is incomplete.</p>}
        </>
      )}
    </>
  );
}

function Lines({ text }: { text: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const follows = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: follow the tail when the displayed text changes
  useLayoutEffect(() => {
    const box = ref.current;
    if (box && follows.current) box.scrollTop = box.scrollHeight;
  }, [text]);
  return (
    <pre
      ref={ref}
      onScroll={({ currentTarget: box }) => {
        follows.current = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
      }}
    >
      {text}
    </pre>
  );
}
