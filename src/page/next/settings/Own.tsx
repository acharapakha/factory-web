import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Outcome, OwnAction } from "../../../actions.ts";
import type { BoardController } from "../../controller.ts";
import { newId } from "../../ids.ts";
import type { ReadValues } from "../../source.ts";
import { Dialog, Notice } from "../ui/controls.tsx";
import { Skeleton } from "../ui/Skeleton.tsx";
import { when } from "./facts.ts";
import "./own.css";

type OwnList = ReadValues["own"];
type List = Extract<OwnList, { variant: "listed" }>;
type Entry = List["entries"][number];
type Editor = "instruction" | "skill" | Entry;

interface InstructionDraft {
  readonly name: string;
  readonly why: string;
  readonly instruction: string;
}

const EMPTY_DRAFT: InstructionDraft = { name: "", why: "", instruction: "" };
let instructionDraft = EMPTY_DRAFT;
let draftVersion = 0;
const watchedControllers = new WeakSet<BoardController>();

export default function Own({ controller }: { controller: BoardController }) {
  const [list, setList] = useState<OwnList | undefined>(() => controller.cached?.({ kind: "own" })?.value);
  const [renewed, setRenewed] = useState(false);
  const [attempt, retry] = useState(0);
  const [editor, edit] = useState<Editor>();
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (watchedControllers.has(controller)) return;
    watchedControllers.add(controller);
    // A draft ends with the project that it was typed under, and so before another session.
    instructionDraft = EMPTY_DRAFT;
    draftVersion++;
    controller.subscribe(() => {
      if (controller.getSnapshot().connection.state === "signed_out") {
        instructionDraft = EMPTY_DRAFT;
        draftVersion++;
      }
    });
  }, [controller]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a retry or finished change requests a new list
  useEffect(
    () =>
      controller.readDetail({ kind: "own" }, (answer) => {
        setRenewed(answer.ok && answer.value.variant === "listed");
        setList(
          answer.ok
            ? answer.value
            : {
                variant: "refused",
                reason: "The factory’s instructions and skills couldn’t be read.",
              },
        );
      }),
    [controller, attempt],
  );

  function refresh() {
    setRenewed(false);
    if (list?.variant !== "listed") setList(undefined);
    retry((n) => n + 1);
  }

  return (
    <div className="stack own">
      <p>These entries apply to all projects. Changes take effect on the next agent run.</p>
      <div className="row wrap" ref={heading} tabIndex={-1}>
        {list?.variant === "listed" && (
          <>
            <button type="button" onClick={() => edit("instruction")}>
              Add instruction
            </button>
            <button type="button" onClick={() => edit("skill")}>
              Add skill
            </button>
          </>
        )}
        <span role="status">{notice}</span>
      </div>
      {!list ? (
        <Skeleton shape="bars" />
      ) : list.variant === "refused" ? (
        <Notice>
          {list.reason}
          <button type="button" onClick={refresh}>
            Retry
          </button>
        </Notice>
      ) : list.entries.length ? (
        <ul className="rows" aria-label="Own instructions and skills">
          {list.entries.map((entry) => (
            <li className="row wrap" key={`${entry.kind}/${entry.name}`}>
              <div className="grow">
                <strong>{entry.name}</strong>
                <p>
                  {entry.kind === "skill" ? "Skill" : "Instruction"} ·{" "}
                  <span>
                    {entry.state === "waiting" ? "Waiting for approval" : entry.state === "on" ? "On" : entry.state}
                  </span>
                  {" · "}
                  <time dateTime={entry.time}>{when(entry.time, Date.now())}</time>
                </p>
                <p>{entry.why}</p>
              </div>
              <button type="button" disabled={!renewed} aria-label={`Undo ${entry.name}`} onClick={() => edit(entry)}>
                Undo
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>No instructions or skills yet.</p>
      )}
      {editor && (
        <OwnEditor
          editor={editor}
          list={list}
          renewed={renewed}
          refresh={refresh}
          send={controller.actImmediate}
          close={(result) => {
            edit(undefined);
            if (!result) return;
            setNotice(
              result === "unchanged"
                ? "No change was needed."
                : typeof editor === "string"
                  ? "Saved."
                  : "Last change undone.",
            );
            refresh();
            requestAnimationFrame(() => heading.current?.focus());
          }}
        />
      )}
    </div>
  );
}

function OwnEditor({
  editor,
  list,
  renewed,
  refresh,
  send,
  close,
}: {
  editor: Editor;
  list: OwnList | undefined;
  renewed: boolean;
  refresh: () => void;
  send: (action: OwnAction) => Promise<Outcome>;
  close: (result?: "done" | "unchanged") => void;
}) {
  const entry = typeof editor === "string" ? undefined : editor;
  const isInstruction = editor === "instruction";
  const [name, setName] = useState(() => (isInstruction ? instructionDraft.name : ""));
  const [hasDraft, setHasDraft] = useState(
    () => isInstruction && Boolean(instructionDraft.name || instructionDraft.why || instructionDraft.instruction),
  );
  const [files, setFiles] = useState<{ file: File; id: string }[]>([]);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  const whyInput = useRef<HTMLInputElement>(null);
  const instructionInput = useRef<HTMLTextAreaElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  const entryKind = editor === "skill" ? "skill" : "instruction";
  const entries = list?.variant === "listed" ? list.entries : undefined;
  const replacing = entries?.some((item) => item.kind === entryKind && item.name === name);
  const staleUndo =
    entry &&
    entries &&
    !entries.some((item) => item.kind === entry.kind && item.name === entry.name && item.commit === entry.commit);
  const blocked = sending || !entries || !renewed || staleUndo;

  function changeDraft(nextName = name) {
    setName(nextName);
    if (!isInstruction) return;
    draftVersion++;
    instructionDraft = {
      name: nextName,
      why: whyInput.current?.value ?? "",
      instruction: instructionInput.current?.value ?? "",
    };
    setHasDraft(Boolean(instructionDraft.name || instructionDraft.why || instructionDraft.instruction));
  }

  useLayoutEffect(() => {
    if (!isInstruction) return;
    if (whyInput.current) whyInput.current.value = instructionDraft.why;
    if (instructionInput.current) instructionInput.current.value = instructionDraft.instruction;
  }, [isInstruction]);

  useEffect(() => {
    nameInput.current?.focus();
  }, []);
  useEffect(() => {
    if (error) result.current?.focus();
  }, [error]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked) return;
    const fields = new FormData(event.currentTarget);
    const sentVersion = draftVersion;
    setError("");
    setSending(true);
    let action: OwnAction;
    try {
      if (entry) {
        action = { kind: "undo_own", commit: entry.commit };
      } else {
        const why = String(fields.get("why"));
        if (files.reduce((bytes, { file }) => bytes + file.size, 0) > 128 * 1024) {
          setError("The files are too large for the board. Use the factory terminal to save this skill.");
          return;
        }
        const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
        const content =
          entryKind === "skill"
            ? await Promise.all(
                files.map(async ({ file, id }) => ({
                  path: String(fields.get(`path-${id}`)),
                  content: decoder.decode(await file.arrayBuffer()),
                })),
              )
            : [{ path: `${name}.md`, content: String(fields.get("instruction")) }];
        action = { kind: "add_own", entryKind, name, why, files: content };
      }
      const answer = await send(action);
      if (answer.state === "done") {
        if (isInstruction && draftVersion === sentVersion) {
          instructionDraft = EMPTY_DRAFT;
          draftVersion++;
        }
        return close(answer.already ? "unchanged" : "done");
      }
      if (answer.state === "refused") {
        setError(
          answer.reason ??
            (answer.code === "invalid_request"
              ? entry
                ? "The board couldn’t send this request. Check the latest change in the factory terminal."
                : "The board couldn’t send this request. Check the name, reason and file paths, or use the factory terminal for large entries."
              : "The factory refused this change."),
        );
        return;
      }
      setError("The factory didn’t confirm the change. Review the current entry before trying again.");
      refresh();
    } catch {
      setError("A skill file couldn’t be read as UTF-8 text. Select readable text files and try again.");
    } finally {
      setSending(false);
    }
  }

  const title = entry ? "Undo last change" : editor === "skill" ? "Add a skill" : "Add an instruction";
  return (
    <Dialog title={title} busy={sending} close={() => close()}>
      <form className="stack ownForm" autoComplete="off" onSubmit={(event) => void submit(event)}>
        <fieldset className="stack" disabled={sending}>
          {entry ? (
            <p>
              Take back the change to <strong>{entry.name}</strong> made {when(entry.time, Date.now())}? {entry.why}
            </p>
          ) : (
            <>
              <label>
                Name{" "}
                <input
                  ref={nameInput}
                  value={name}
                  onChange={(event) => changeDraft(event.currentTarget.value)}
                  required
                />
              </label>
              <label>
                Reason{" "}
                <input ref={whyInput} name="why" onChange={isInstruction ? () => changeDraft() : undefined} required />
              </label>
              {editor === "instruction" ? (
                <label>
                  Instruction text{" "}
                  <textarea
                    ref={instructionInput}
                    name="instruction"
                    rows={6}
                    onChange={() => changeDraft()}
                    required
                  />
                </label>
              ) : (
                <>
                  <label>
                    Skill files{" "}
                    <input
                      type="file"
                      multiple
                      required
                      onChange={(event) =>
                        setFiles(Array.from(event.currentTarget.files ?? [], (file) => ({ file, id: newId() })))
                      }
                    />
                  </label>
                  {files.map(({ file, id }, i) => (
                    <label key={id}>
                      File {i + 1} path
                      <input name={`path-${id}`} defaultValue={file.name} required />
                    </label>
                  ))}
                </>
              )}
              {replacing ? (
                isInstruction ? (
                  <label className="ownCheck" key={name}>
                    <input type="checkbox" required />
                    <span>
                      Replace the existing {entryKind} named {name}.
                    </span>
                  </label>
                ) : (
                  <label key={name}>
                    <input type="checkbox" required /> Replace the existing {entryKind} named {name}.
                  </label>
                )
              ) : (
                <p className="small">Saving replaces any {entryKind} with the same name.</p>
              )}
            </>
          )}
        </fieldset>
        {error && (
          <p ref={result} className="red" role="alert" tabIndex={-1}>
            {error}
          </p>
        )}
        {!list && <p role="status">Checking the current entries…</p>}
        {list?.variant === "refused" && (
          <Notice>
            {list.reason}
            <button type="button" onClick={refresh}>
              Retry list
            </button>
          </Notice>
        )}
        {staleUndo && <p role="status">The entry changed. Close this dialog and review its latest change.</p>}
        <div className="row wrap">
          <button type="submit" className="primary" aria-disabled={blocked}>
            {sending ? "Saving…" : entry ? "Undo last change" : "Save"}
          </button>
          {hasDraft && (
            <button
              type="button"
              disabled={sending}
              onClick={() => {
                instructionDraft = EMPTY_DRAFT;
                draftVersion++;
                setName("");
                if (whyInput.current) whyInput.current.value = "";
                if (instructionInput.current) instructionInput.current.value = "";
                setHasDraft(false);
                setError("");
                nameInput.current?.focus();
              }}
            >
              Discard draft
            </button>
          )}
          <button type="button" disabled={sending} onClick={() => close()}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}
