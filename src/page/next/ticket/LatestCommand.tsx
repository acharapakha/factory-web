import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { BoardController } from "../../controller.ts";
import { lasted } from "../../live.ts";
import type { ReadResult } from "../../source.ts";
import { type CommandSeen, type CommandSnapshot, commandTiming, observeCommand } from "./output.ts";

type Answer = Extract<ReadResult<"run-command">, { ok: true }>;

interface HeldCommand {
  readonly snapshot: CommandSnapshot;
  readonly seen: CommandSeen | undefined;
  readonly at: string;
  readonly old: boolean;
  readonly inOutput: boolean;
}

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
  const [current, keep] = useState<{ answer: Answer; seen: CommandSeen | undefined }>();
  const [failed, fail] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [held, hold] = useState<HeldCommand>();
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
        setNow(Date.now());
        fail(!answer.ok);
        if (answer.ok) {
          const unsupported = "unsupported" in answer.value;
          supported = !unsupported;
          const value = unsupported ? undefined : answer.value;
          keep((before) => ({
            answer,
            seen: value ? observeCommand(before?.seen, value, answer.at) : before?.seen,
          }));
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
      if (!document.hidden) setNow(Date.now());
      ask();
    }
    ask();
    document.addEventListener("visibilitychange", visible);
    return () => {
      document.removeEventListener("visibilitychange", visible);
      stop();
    };
  }, [active, controller, runId]);

  const last = current?.answer;
  const answer = last?.value;
  const unsupported = answer && "unsupported" in answer;
  const received = unsupported ? undefined : answer;
  const view = received?.snapshot?.view;
  // A newer restriction takes effect even when the reader is copying an older snapshot.
  const restricted = unsupported || (view && view.variant !== "visible");
  if (restricted && held) hold(undefined);

  const snapshot = received?.turn === turn ? received.snapshot : undefined;
  const age = last ? Math.max(0, now - Date.parse(last.at)) : 0;
  const old = !!last && (failed || !active || age > 60_000);
  useEffect(() => {
    if (!last) return;
    const readAt = Date.parse(last.at);
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      clearTimeout(timer);
      if (document.hidden) return;
      const delay = old || !active ? 1000 : Math.max(1000, 60_001 - (Date.now() - readAt));
      timer = setTimeout(() => {
        setNow(Date.now());
        schedule();
      }, delay);
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      document.removeEventListener("visibilitychange", schedule);
      clearTimeout(timer);
    };
  }, [active, last, old]);

  const selected = restricted ? undefined : held;
  if (
    selected?.inOutput &&
    last &&
    snapshot?.startedAt === selected.snapshot.startedAt &&
    snapshot.end === null &&
    (selected.at !== last.at || selected.old !== old || selected.seen !== current?.seen)
  ) {
    hold({ ...selected, seen: current?.seen, at: last.at, old });
  }
  const shown = selected?.snapshot ?? snapshot;
  const canSelect = shown?.view.variant === "visible";
  const updateSelection = useEffectEvent((keepSelection: boolean, inOutput: boolean) => {
    if (!keepSelection) hold(undefined);
    else if (shown?.view.variant === "visible" && last)
      hold((before) =>
        before
          ? before.inOutput === inOutput
            ? before
            : { ...before, inOutput }
          : { snapshot: shown, seen: current?.seen, at: last.at, old, inOutput },
      );
  });
  useLayoutEffect(() => {
    const box = panel.current;
    if (!box || !canSelect) return;
    let down = false;
    let downInOutput = false;
    function update(event: Event) {
      const pre = box?.querySelector("pre");
      if (event.type === "mousedown") {
        down = true;
        downInOutput = event.target instanceof Node && Boolean(pre?.contains(event.target));
      }
      if (event.type === "mouseup") down = false;
      const selection = window.getSelection();
      const range = selection && !selection.isCollapsed && selection.rangeCount ? selection.getRangeAt(0) : undefined;
      const inside = !!box && !!range && range.intersectsNode(box);
      const inOutput = inside
        ? Boolean(pre && range && pre.contains(range.startContainer) && pre.contains(range.endContainer))
        : downInOutput;
      updateSelection(down || inside, inOutput);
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
      {shown && last && (
        <Command
          key={shown.startedAt}
          snapshot={shown}
          seen={selected ? selected.seen : current?.seen}
          at={selected ? selected.at : last.at}
          old={selected ? selected.old : old}
        />
      )}
      {selected && <p>Command display paused while text is selected.</p>}
      {shown === null && <p>No command observed yet.</p>}
      {shown === undefined && answer && <p>Waiting for the latest command in this turn.</p>}
      {failed && !last && <p>The latest command couldn’t be read. The page will try again.</p>}
      {old && <p>Last read {lasted(age)} ago.</p>}
    </section>
  );
}

function Command({
  snapshot,
  seen,
  at,
  old,
}: {
  snapshot: CommandSnapshot;
  seen: CommandSeen | undefined;
  at: string;
  old: boolean;
}) {
  const { view, end, idleMs } = snapshot;
  const command = view.variant === "visible" ? view.command : "Latest command";
  const { status, outputAge } = commandTiming(snapshot, seen, at, old);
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
          {outputAge && <p className="liveAt">{outputAge}</p>}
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
