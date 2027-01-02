import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { BoardController } from "../../controller.ts";
import { lasted } from "../../live.ts";
import type { ReadResult } from "../../source.ts";
import { type CommandSeen, type CommandSnapshot, commandTiming, observeCommand } from "./output.ts";

type Answer = Extract<ReadResult<"run-command">, { ok: true }>;

interface KeptCommand {
  readonly answer: Answer;
  readonly seen: CommandSeen | undefined;
}

interface HeldPanel {
  readonly snapshot: CommandSnapshot | null | undefined;
  readonly seen: CommandSeen | undefined;
  readonly at: string | undefined;
  readonly old: boolean;
  readonly age: number;
  readonly hasAnswer: boolean;
  readonly failed: boolean;
}

const keptCommands = new WeakMap<BoardController, Map<string, KeptCommand>>();

function commandsOf(controller: BoardController): Map<string, KeptCommand> {
  let map = keptCommands.get(controller);
  if (!map) {
    map = new Map();
    keptCommands.set(controller, map);
    controller.subscribe(() => {
      if (controller.getSnapshot().connection.state !== "shown") map?.clear();
    });
  }
  return map;
}

export function LatestCommand({
  controller,
  runId,
  runKey,
  turn,
  active,
}: {
  controller: BoardController;
  runId: string;
  runKey: string;
  turn: number | null;
  active: boolean;
}) {
  const saved = commandsOf(controller).get(runKey);
  const [current, keep] = useState<KeptCommand | undefined>(() => saved);
  const [renewed, setRenewed] = useState(() => !saved);
  const [failed, fail] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [held, hold] = useState<HeldPanel>();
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
          setRenewed(true);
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
  // A newer restriction takes effect even when the reader is copying an older visible snapshot.
  const restricted = Boolean(unsupported || (view && view.variant !== "visible"));
  const revoked = Boolean(unsupported || (restricted && held?.snapshot?.view.variant === "visible"));
  if (revoked && held) hold(undefined);

  useLayoutEffect(() => {
    const store = commandsOf(controller);
    if (!current || restricted || controller.getSnapshot().connection.state !== "shown") {
      store.delete(runKey);
      return;
    }
    if (!store.has(runKey) && store.size >= 8) {
      const oldest = store.keys().next().value;
      if (oldest !== undefined) store.delete(oldest);
    }
    store.set(runKey, current);
  }, [controller, current, restricted, runKey]);

  const snapshot = received?.turn === turn ? received.snapshot : undefined;
  const age = last ? Math.max(0, now - Date.parse(last.at)) : 0;
  const old = !!last && (failed || !renewed || !active || age > 60_000);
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

  const selected = revoked ? undefined : held;
  const shown = selected ? selected.snapshot : snapshot;
  const shownSeen = selected ? selected.seen : current?.seen;
  const shownAt = selected ? selected.at : last?.at;
  const shownOld = selected ? selected.old : old;
  const shownAge = selected ? selected.age : age;
  const shownHasAnswer = selected ? selected.hasAnswer : Boolean(answer);
  const shownFailed = selected ? selected.failed : failed;
  const canSelect = !unsupported && Boolean(answer || failed);
  const updateSelection = useEffectEvent((keepSelection: boolean) => {
    if (!keepSelection) {
      setNow(Date.now());
      hold(undefined);
    } else if (!unsupported) {
      hold(
        (before) =>
          before ?? {
            snapshot,
            seen: current?.seen,
            at: last?.at,
            old,
            age,
            hasAnswer: Boolean(answer),
            failed,
          },
      );
    }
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
      {shown && shownAt && (
        <Command key={shown.startedAt} snapshot={shown} seen={shownSeen} at={shownAt} old={shownOld} />
      )}
      {selected && <p>Command display paused while text is selected.</p>}
      {shown === null && <p>No command observed yet.</p>}
      {shown === undefined && shownHasAnswer && <p>Waiting for the latest command in this turn.</p>}
      {shownFailed && !shownHasAnswer && <p>The latest command couldn’t be read. The page will try again.</p>}
      {shownOld && <p>Last read {lasted(shownAge)} ago.</p>}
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
        <span className={end || old ? undefined : "commandTime"}>{status}</span>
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
