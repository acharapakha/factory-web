// What the owner can do on the board, each as one command of the factory's API.
import { randomUUID } from "node:crypto";
import { ApiError, createClient } from "@acharapakha/factory-client/sdk";

/** Everything here names exactly what the page showed, so the factory can refuse it once that has changed. */
export type Action =
  | { readonly kind: "approve"; readonly approvalId: string; readonly digest: string }
  | {
      readonly kind: "reject" | "send_back";
      readonly approvalId: string;
      readonly digest: string;
      readonly text: string;
    }
  | { readonly kind: "start"; readonly ticket: string }
  | { readonly kind: "resume"; readonly itemId: string; readonly revision: string; readonly runId?: string }
  | { readonly kind: "cancel"; readonly itemId: string; readonly revision: string; readonly reason?: string }
  | {
      readonly kind: "instruct";
      readonly itemId: string;
      /** The agent and the state of the conversation that the page showed. */
      readonly runId: string;
      readonly revision: string;
      readonly text: string;
    };

/** One press of a button. The same ID again is the same press, so the factory carries it out once. */
export interface Press {
  readonly commandId: string;
  readonly action: Action;
}

export type Outcome =
  | { readonly state: "done"; readonly itemId?: string; readonly already?: true }
  /** The factory has stored it, and its worker still has to carry it out. */
  | { readonly state: "accepted" }
  /**
   * Nothing was done. `reason` is the stored reason of a refusal, which says more than the code. With `receipt` the
   * factory has stored the refusal of this very press. Without it, only this try was refused.
   */
  | { readonly state: "refused"; readonly code: string; readonly reason?: string; readonly receipt?: true }
  /** The answer got lost. Only the same press again can tell. */
  | { readonly state: "unknown" };

/** The board could not find out about the press's project, so it asked the factory for nothing. */
export const NOT_SENT: Outcome = { state: "refused", code: "not_sent" };

const ID = /^[A-Za-z0-9][A-Za-z0-9._:~-]{0,127}$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
/** What the contract allows for words that go back with a change. An instruction gets the same room. */
const TEXT_LIMIT = 16_384;

const id = (value: unknown): value is string => typeof value === "string" && ID.test(value);
const digest = (value: unknown): value is string => typeof value === "string" && DIGEST.test(value);
const text = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= TEXT_LIMIT &&
  value.trim() !== "" &&
  value.isWellFormed() &&
  !value.includes("\0");
const maybe = (check: (value: unknown) => boolean) => (value: unknown) => value === undefined || check(value);

const FIELDS: Readonly<Record<Action["kind"], Readonly<Record<string, (value: unknown) => boolean>>>> = {
  approve: { approvalId: id, digest },
  reject: { approvalId: id, digest, text },
  send_back: { approvalId: id, digest, text },
  start: { ticket: id },
  resume: { itemId: id, revision: id, runId: maybe(id) },
  cancel: { itemId: id, revision: id, reason: maybe(text) },
  instruct: { itemId: id, runId: id, revision: id, text },
};

/** The press in a request, or undefined if it holds anything but the known fields in their form. */
export function pressIn(body: Readonly<Record<string, unknown>> | undefined): Press | undefined {
  if (!body || !id(body.commandId) || typeof body.kind !== "string" || !Object.hasOwn(FIELDS, body.kind)) return;
  const { commandId, ...action } = body;
  const checks: Readonly<Record<string, (value: unknown) => boolean>> = {
    ...FIELDS[body.kind as Action["kind"]],
    kind: () => true,
  };
  const known = Object.keys(action).every((name) => Object.hasOwn(checks, name));
  const good = Object.entries(checks).every(([name, check]) => check(action[name]));
  // Every field was just checked against its kind.
  return known && good ? { commandId, action: action as unknown as Action } : undefined;
}

const OPERATIONS: Readonly<Record<Action["kind"], string>> = {
  approve: "SubmitApprovalDecision",
  reject: "SubmitApprovalDecision",
  send_back: "SendBackApproval",
  start: "SubmitIntake",
  resume: "ResumeWork",
  cancel: "CancelWork",
  instruct: "SubmitSteer",
};
/** With these the factory may have stored the command, or may still be at it. */
const UNSURE = ["POLICY_STORE_UNAVAILABLE"];
const WITHIN_MS = 30_000;
/** The tracker can take a while to answer about a ticket. */
const START_WITHIN_MS = 90_000;
const SETTLE_MS = 10_000;

type Client = ReturnType<typeof createClient>;
type SteerTarget = Extract<Parameters<Client["submitSteer"]>[1]["payload"], { variant: "direct" }>["target"];
type Receipt = Awaited<ReturnType<Client["getCommand"]>>;
class Refused extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

/** What a stored receipt says about its press. */
export function outcomeOf({ operationName, disposition, decline, resultingRef }: Receipt): Outcome {
  if (disposition === "accepted") return { state: "accepted" };
  if (disposition === "declined") {
    const { code = "unknown", recovery } = decline ?? {};
    return {
      state: "refused",
      code,
      ...(recovery?.variant === "ref" && { reason: recovery.recoveryRef }),
      receipt: true,
    };
  }
  if (operationName !== OPERATIONS.start || !resultingRef) return { state: "done" };
  return { state: "done", itemId: resultingRef.id, ...(resultingRef.kind === "running_item" && { already: true }) };
}

/** Sends what the owner pressed. It never says that something is done before the factory has confirmed it. */
export function boardActions(login: { readonly baseUrl: string; readonly token: string; readonly projectId: string }) {
  const client = createClient(login);
  const call = { timeoutMs: WITHIN_MS };
  /** Presses on their way. The same press sent again meanwhile waits for the same answer. */
  const underWay = new Map<string, Promise<Outcome>>();

  /** What the factory already stored for this press. */
  const earlier = (commandId: string) =>
    client.getCommand(commandId, call).catch((error: unknown) => {
      // An unknown command and one of somebody else look the same.
      if (error instanceof ApiError && error.problem.code === "access_denied") return undefined;
      throw error;
    });

  /** The owner's press is the answer to the factory's question, for exactly the request that the page showed. */
  async function confirm(approvalId: string, expectedDigest: string) {
    await client.issueApprovalChallenge(
      approvalId,
      {
        commandId: randomUUID() as Receipt["commandId"],
        schemaId: "urn:factory:human-desk:IssueApprovalChallenge:1",
        payload: { expectedDigest: expectedDigest as Receipt["normalizedInputDigest"] },
      },
      call,
    );
    const { challengeId, method, state } = await client.getApprovalQuestion(approvalId, call);
    if (method !== "yes") throw new Refused("approval_code_required");
    if (state !== "issued") throw new Refused("stale_revision");
    return { challengeId, proof: "yes" };
  }

  async function send(commandId: Receipt["commandId"], action: Action): Promise<Receipt> {
    switch (action.kind) {
      case "approve":
      case "reject": {
        const { kind, approvalId } = action;
        const expectedDigest = action.digest as Receipt["normalizedInputDigest"];
        // A repeated decision gets its first answer. The question before it was answered then.
        const stepUp =
          kind === "approve" && !(await earlier(commandId)) ? await confirm(approvalId, expectedDigest) : undefined;
        return client.submitApprovalDecision(
          approvalId,
          {
            commandId,
            schemaId: "urn:factory:security:SubmitApprovalDecision:1",
            payload:
              kind === "approve"
                ? { expectedDigest, decision: "approve" }
                : { expectedDigest, decision: "deny", note: action.text },
          },
          { ...call, ...(stepUp && { stepUp }) },
        );
      }
      case "send_back":
        return client.sendBackApproval(
          action.approvalId,
          {
            commandId,
            schemaId: "urn:factory:human-desk:SendBackApproval:1",
            payload: { expectedDigest: action.digest as Receipt["normalizedInputDigest"], note: action.text },
          },
          call,
        );
      case "start":
        return client.submitIntake(
          { commandId, schemaId: "urn:factory:intake:SubmitIntake:1", payload: { ticketRef: action.ticket } },
          { timeoutMs: START_WITHIN_MS },
        );
      case "resume": {
        const { itemId, revision: expectedRevision, runId } = action;
        type Target = Parameters<Client["resumeWork"]>[1]["payload"]["target"];
        const target = (runId === undefined ? { variant: "item" } : { variant: "run", runId }) as Target;
        return client.resumeWork(
          itemId,
          { commandId, schemaId: "urn:factory:work:ResumeWork:1", expectedRevision, payload: { target } },
          call,
        );
      }
      case "cancel": {
        const { itemId, revision: expectedRevision, reason } = action;
        const payload = { target: { variant: "item" as const }, ...(reason !== undefined && { reason }) };
        return client.cancelWork(
          itemId,
          { commandId, schemaId: "urn:factory:work:CancelWork:1", expectedRevision, payload },
          call,
        );
      }
      case "instruct": {
        return client.submitSteer(
          action.itemId,
          {
            commandId,
            schemaId: "urn:factory:work:SubmitSteer:1",
            expectedRevision: action.revision,
            payload: {
              variant: "direct",
              text: action.text,
              target: { variant: "run", runId: action.runId } as SteerTarget,
              reviewedThrough: 0,
            },
          },
          call,
        );
      }
    }
  }

  async function carryOut({ commandId: given, action }: Press): Promise<Outcome> {
    const commandId = given as Receipt["commandId"];
    try {
      let receipt = await send(commandId, action);
      if (receipt.operationName !== OPERATIONS[action.kind]) return { state: "refused", code: "IDEMPOTENCY_CONFLICT" };
      if (receipt.disposition === "accepted") {
        const settled = await client.awaitDisposition(commandId, { timeoutMs: SETTLE_MS }).catch(() => undefined);
        if (!settled || !("projectId" in settled)) return { state: "accepted" };
        receipt = settled;
      }
      return outcomeOf(receipt);
    } catch (error) {
      if (error instanceof Refused) return { state: "refused", code: error.code };
      const code = error instanceof ApiError ? error.problem.code : undefined;
      if (code !== undefined && !UNSURE.includes(code)) return { state: "refused", code };
      console.error(`The factory gave no usable answer to a command: ${code ?? "no answer"}`);
      return { state: "unknown" };
    }
  }

  return (press: Press): Promise<Outcome> => {
    const key = JSON.stringify(press);
    const running = underWay.get(key);
    if (running) return running;
    const answer = carryOut(press).finally(() => underWay.delete(key));
    underWay.set(key, answer);
    return answer;
  };
}
