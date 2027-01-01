import { type FormEvent, useEffect, useRef, useState } from "react";
import type { Outcome, OwnAction } from "../../../actions.ts";
import type { BoardController } from "../../controller.ts";
import { newId } from "../../ids.ts";
import type { ReadValues } from "../../source.ts";
import { Dialog, Notice } from "../ui/controls.tsx";
import { Skeleton } from "../ui/Skeleton.tsx";
import { when } from "./facts.ts";
import "./own.css";

type List = Extract<ReadValues["own"], { variant: "listed" }>;
type Entry = List["entries"][number];
type Editor = "instruction" | "skill" | Entry;

export default function Own({ controller }: { controller: BoardController }) {
  const [list, setList] = useState<ReadValues["own"]>();
  const [attempt, retry] = useState(0);
  const [editor, edit] = useState<Editor>();
  const [notice, setNotice] = useState("");
  const heading = useRef<HTMLDivElement>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a retry or finished change requests a new list
  useEffect(
    () =>
      controller.readDetail({ kind: "own" }, (answer) => {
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
    setList(undefined);
    retry((n) => n + 1);
  }

  return (
    <div className="surface pad stack own">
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
              <button type="button" aria-label={`Undo ${entry.name}`} onClick={() => edit(entry)}>
                Undo
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>No instructions or skills yet.</p>
      )}
      {editor && list?.variant === "listed" && (
        <OwnEditor
          editor={editor}
          entries={list.entries}
          send={controller.actImmediate}
          close={(result) => {
            edit(undefined);
            if (!result) return;
            setNotice(
              result === "unchanged"
                ? "No change was needed."
                : result === "done"
                  ? typeof editor === "string"
                    ? "Saved."
                    : "Last change undone."
                  : "Refreshing the list.",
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
  entries,
  send,
  close,
}: {
  editor: Editor;
  entries: List["entries"];
  send: (action: OwnAction) => Promise<Outcome>;
  close: (result?: "done" | "unchanged" | "unknown") => void;
}) {
  const entry = typeof editor === "string" ? undefined : editor;
  const [name, setName] = useState("");
  const [files, setFiles] = useState<{ file: File; id: string }[]>([]);
  const [sending, setSending] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const [error, setError] = useState("");
  const nameInput = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLParagraphElement>(null);
  const entryKind = editor === "skill" ? "skill" : "instruction";
  const replacing = entries.some((item) => item.kind === entryKind && item.name === name);

  useEffect(() => {
    nameInput.current?.focus();
  }, []);
  useEffect(() => {
    if (error) result.current?.focus();
  }, [error]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || unknown) return;
    const fields = new FormData(event.currentTarget);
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
      if (answer.state === "done") return close(answer.already ? "unchanged" : "done");
      if (answer.state === "refused") {
        setError(
          answer.reason ??
            (answer.code === "invalid_request"
              ? "The board couldn’t send this request. Check the fields or use the factory terminal for large entries."
              : "The factory refused this change."),
        );
        return;
      }
      setUnknown(true);
      setError("The factory didn’t confirm the change. Close this form and check the list before trying again.");
    } catch {
      setError("A skill file couldn’t be read as UTF-8 text. Select readable text files and try again.");
    } finally {
      setSending(false);
    }
  }

  const title = entry ? "Undo last change" : editor === "skill" ? "Add a skill" : "Add an instruction";
  return (
    <Dialog title={title} busy={sending} close={() => close(unknown ? "unknown" : undefined)}>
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
                <input ref={nameInput} value={name} onChange={(event) => setName(event.currentTarget.value)} required />
              </label>
              <label>
                Reason <input name="why" required />
              </label>
              {editor === "instruction" ? (
                <label>
                  Instruction text <textarea name="instruction" rows={6} required />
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
                <label key={name}>
                  <input type="checkbox" required /> Replace the existing {entryKind} named {name}.
                </label>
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
        <div className="row wrap">
          <button type="submit" className="primary" aria-disabled={sending || unknown}>
            {sending ? "Saving…" : entry ? "Undo last change" : "Save"}
          </button>
          <button type="button" disabled={sending} onClick={() => close(unknown ? "unknown" : undefined)}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}
