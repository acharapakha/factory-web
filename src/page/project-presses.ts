// What becomes of a request to add a project, and of a stop or a start. Pure, so that every way can be tested.
//
// An addition:       none -> sending -> taken -> refused     the list tells how it goes on, by the ID of the request
//                            sending -> refused | unknown
//                            unknown -> sending              the very same request once more
//                    A list that has the request refused ends it in every state. A later one gives the reason.
// A stop or a start: none -> asking -> none                  the owner said no, or left the page
//                            asking -> outdated              the list no longer says what the question was about
//                            asking -> sending -> none | refused | unknown
//                            unknown -> none | refused       only by its receipt
// Which project the page shows is no state here: it is fixed by the page's address (see `live-source.ts`).
import type { AddProject, ControlProject, Outcome, Press } from "../actions.ts";
import type { ProjectRow } from "../projects.ts";

type Refusal = Extract<Outcome, { readonly state: "refused" }>;
type Add = Press<AddProject>;
type Control = Press<ControlProject>;
/** Why a question can't be answered any more. */
export type Outdated = "old" | "closed" | "changed";

export type Adding =
  | { readonly state: "none" }
  /** With `doubt` an earlier answer got lost, so the factory may have it already. */
  | { readonly state: "sending"; readonly press: Add; readonly doubt: boolean }
  /** The factory has it, which is no success yet. */
  | { readonly state: "taken"; readonly press: Add; readonly row?: ProjectRow }
  /** With a row the factory took it and then refused it. */
  | { readonly state: "refused"; readonly press: Add; readonly why: Refusal | ProjectRow }
  | { readonly state: "unknown"; readonly press: Add; readonly why?: Refusal };
export type Controlling =
  | { readonly state: "none" }
  | { readonly state: "asking"; readonly action: ControlProject; readonly name: string }
  | { readonly state: "outdated"; readonly name: string; readonly why: Outdated }
  | { readonly state: "sending"; readonly press: Control; readonly name: string }
  | { readonly state: "refused"; readonly press: Control; readonly name: string; readonly why: Refusal }
  /** `stored`: the factory has it and hasn't carried it out. */
  | { readonly state: "unknown"; readonly press: Control; readonly name: string; readonly stored?: true };

/** Whether another question can be asked. What was refused about one project doesn't hold up the others. */
export const canAsk = ({ state }: Controlling): boolean => ["none", "refused", "outdated"].includes(state);

/** Whether another addition can begin. */
export const canAdd = ({ state }: Adding): boolean => state !== "sending" && state !== "unknown";

/** These judge the request itself. Any other refusal of a repeat says nothing about the try before it. */
const JUDGED = ["IDEMPOTENCY_CONFLICT", "invalid_request"];

export function addingAnswered(adding: Adding, commandId: string, outcome: Outcome): Adding {
  if (adding.state !== "sending" || adding.press.commandId !== commandId) return adding;
  const { press, doubt } = adding;
  switch (outcome.state) {
    case "done":
    case "accepted":
      return { state: "taken", press };
    case "unknown":
      return { state: "unknown", press };
    case "refused":
      return {
        state: doubt && !outcome.receipt && !JUDGED.includes(outcome.code) ? "unknown" : "refused",
        press,
        why: outcome,
      };
  }
}

/**
 * A refusal is the end. An older list can't take it back, and neither can one without the request. It can only say why.
 * While a request is on its way, only its answer or a refusal in the list ends that.
 */
export function addingListed(adding: Adding, rows: readonly ProjectRow[]): Adding {
  if (adding.state === "none") return adding;
  const { press } = adding;
  const row = rows.find(({ requestId }) => requestId === press.commandId);
  // Without any project in the list, the name of an added one goes, too. A request of somebody else is no project.
  if (!row && adding.state === "taken" && !rows.some(({ projectId }) => projectId)) return { state: "taken", press };
  if (row?.state === "refused") return { state: "refused", press, why: row };
  return row && (adding.state === "unknown" || adding.state === "taken") ? { state: "taken", press, row } : adding;
}

/** An answer to the press, or to the question about its receipt. */
export function controlAnswered(control: Controlling, commandId: string, outcome: Outcome): Controlling {
  if ((control.state !== "sending" && control.state !== "unknown") || control.press.commandId !== commandId)
    return control;
  const { press, name } = control;
  switch (outcome.state) {
    case "done":
      return { state: "none" };
    case "refused":
      return { state: "refused", press, name, why: outcome };
    case "accepted":
      return { state: "unknown", press, name, stored: true };
    case "unknown":
      return control.state === "unknown" ? control : { state: "unknown", press, name };
  }
}

/**
 * What the owner asked for, without what the factory said of it. The answer to a press on its way is for nobody then, so
 * only the next list tells whether the factory has it.
 */
export function addingAlone(adding: Adding): Adding {
  if (adding.state === "sending") return { state: "unknown", press: adding.press };
  const told = adding.state === "taken" || (adding.state === "refused" && !("code" in adding.why));
  return told ? { state: "taken", press: adding.press } : adding;
}
