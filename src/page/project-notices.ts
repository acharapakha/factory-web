// What became of a request to add a project, and of a stop or a start, in words. Only Settings says it, so this loads with it.
import { projectRefusal, projectText } from "@acharapakha/factory-client/words";
import type { Adding, Controlling, Outdated } from "./project-presses.ts";

export const HOSTS =
  "If the factory limits this project to named hosts, its agents reach none yet. If its checks install packages, the owner adds the hosts to allowedHosts in the project's file and starts the factory again before the first ticket.";

const ADD_LOST =
  "The answer was lost. Nobody knows whether the factory has the request. Sending the same one again adds nothing twice. If you stop waiting, that doesn't take it back: the project may still be added.";
const OUTDATED: Readonly<Record<Outdated, string>> = {
  old: "The list is old, so nobody knows how the project stands now. Nothing was sent. Ask again once the list is new.",
  closed: "The factory takes no requests now. Nothing was sent.",
  changed: "The project has changed since the question. Nothing was sent. Look at it, then decide again.",
};

/** The refusals of the board itself. The client's shared words know only those of the factory. */
const UNSENT: Readonly<Record<string, string>> = {
  not_sent: "The board got no usable answer from the factory, so it sent nothing. Try again in a minute.",
  list_old: "The list is old, so the board sent nothing. Send it once the list is new.",
  list_closed: "The factory takes no requests now, so the board sent nothing. Send it again later.",
};
const refusal = (action: "add" | "stop" | "start", code: string, ticket?: string): string =>
  UNSENT[code] ?? projectRefusal(action, code, ticket);

export interface Notice {
  /** `bad`: the owner has to look at it. */
  readonly tone: "good" | "bad";
  readonly title: string;
  readonly text: string;
}
export function addingNotice(adding: Adding): Notice | undefined {
  switch (adding.state) {
    case "none":
    case "sending":
      return undefined;
    case "taken":
      return adding.row?.state === "ready"
        ? { tone: "good", title: `${adding.row.name} is ready`, text: HOSTS }
        : { tone: "good", title: "The factory has the request", text: "The list above shows how it goes on." };
    case "refused":
      if (!("code" in adding.why)) return { tone: "bad", title: "Not added", text: projectText(adding.why) };
      // The fields say it themselves.
      if (adding.why.fields?.length) return undefined;
      if (adding.why.receipt)
        return { tone: "bad", title: "Not added", text: "The factory refused the request. The list says why." };
      return { tone: "bad", title: "Not done", text: refusal("add", adding.why.code) };
    case "unknown":
      return adding.why
        ? {
            tone: "bad",
            title: "Outcome still unknown",
            text: `The repeat failed. ${refusal("add", adding.why.code)} ${ADD_LOST}`,
          }
        : { tone: "bad", title: "Outcome unknown", text: ADD_LOST };
  }
}
export function controlNotice(control: Controlling): Notice | undefined {
  if (control.state === "refused") {
    const { name, press, why } = control;
    const stop = press.action.kind === "stop_project";
    const ticket = /^open_item:(.+)$/.exec(why.reason ?? "")?.[1];
    return {
      tone: "bad",
      title: `${name} was not ${stop ? "stopped" : "started"}`,
      text: refusal(stop ? "stop" : "start", why.code, ticket),
    };
  }
  if (control.state === "outdated")
    return { tone: "bad", title: `The question about ${control.name} is closed`, text: OUTDATED[control.why] };
  if (control.state !== "unknown") return undefined;
  const stopWaiting = "If you stop waiting, that doesn't take it back: the factory may still do it.";
  if (control.stored)
    return {
      tone: "good",
      title: `The factory has the request about ${control.name}`,
      text: `It hasn't carried it out yet. This page goes on asking. ${stopWaiting}`,
    };
  const text = `The answer was lost. Nobody knows yet whether it was done. This page goes on asking. ${stopWaiting}`;
  return { tone: "bad", title: `No answer about ${control.name}`, text };
}
