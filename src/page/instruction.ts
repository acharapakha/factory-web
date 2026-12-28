import { useState } from "react";
import type { Told } from "./controller.ts";
import type { Sent } from "./presses.ts";

export function useInstruction(itemId: string, told: Told, sent: Readonly<Record<string, Sent>>) {
  const [text, setText] = useState("");

  const [cleared, setCleared] = useState<string>();

  const last = Object.values(sent).find(({ action }) => action.kind === "instruct" && action.itemId === itemId);
  const done = typeof last?.outcome === "object" && last.outcome.state === "done" ? last.commandId : undefined;
  // Only what the factory has confirmed leaves the field.
  if (done !== undefined && done !== cleared) {
    setCleared(done);
    if (last?.action.kind === "instruct" && last.action.text === text) setText("");
  }

  // The agent for whom the owner began to write.
  const [meant, setMeant] = useState<string>();

  const talk = told.state === "read" ? told.talk : undefined;
  const writer = talk?.writer;
  const another = writer !== undefined && text !== "" && meant !== writer.runId;
  const action = writer && ({ kind: "instruct", itemId, ...writer, text } as const);

  function write(value: string) {
    if (text === "") setMeant(writer?.runId);
    setText(value);
  }
  return { text, write, action, talk, writer, another };
}
