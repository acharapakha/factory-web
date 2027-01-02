// What the owner can do on the board, each as one command of the factory's API.
import { randomUUID } from "node:crypto";
import { ApiError, type CallOptions, createClient } from "@acharapakha/factory-client/sdk";
import {
  resumeTakenOverConversation,
  TAKEOVER_DETAILS_UNAVAILABLE,
  type TakeoverDetails,
} from "@acharapakha/factory-client/words";
import { chatClient } from "./chat.ts";
import { isEnvironmentChange } from "./environment.ts";
import { type Version, versionIn } from "./new-version.ts";
import { writeUnseen } from "./page/visible-text.ts";
import { type Opened, runClient } from "./run-actions.ts";

/** What the owner does with the work of one project. */
export type TicketAction =
  | { readonly kind: "approve"; readonly approvalId: string; readonly digest: string }
  | {
      readonly kind: "reject" | "send_back";
      readonly approvalId: string;
      readonly digest: string;
      readonly text: string;
    }
  | { readonly kind: "start"; readonly ticket: string }
  | { readonly kind: "ask"; readonly itemId: string; readonly text: string }
  | { readonly kind: "take_over"; readonly itemId: string }
  | { readonly kind: "stop"; readonly itemId: string; readonly runId: string }
  | {
      readonly kind: "report";
      readonly stepId: string;
      readonly revision: string;
      readonly outcome: "done" | "failed" | "unsure";
    }
  | {
      readonly kind: "direction";
      readonly itemId: string;
      readonly revision: string;
      readonly traversalId: string;
      readonly digest: string;
      readonly choice: Parameters<Client["submitDirection"]>[1]["payload"]["choice"];
    }
  | {
      readonly kind: "answer";
      readonly itemId: string;
      readonly pipelineId: string;
      readonly questionId: string;
      /** Of the question. */
      readonly revision: string;
      /** The place of the option in the question, from 1. */
      readonly option: number;
    }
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
export type AddProject = {
  readonly kind: "add_project";
  readonly repository: string;
  readonly linearTeam: string;
  readonly name?: string;
};
/** The revision is the one that the page showed. */
export type ControlProject = {
  readonly kind: "stop_project" | "start_project";
  readonly projectId: string;
  readonly revision: string;
};
export type ModelSelection = { provider: string; model: string; effort: string }[];

export type ChangeProject = {
  readonly kind: "change_project";
  readonly projectId: string;
  readonly revision: string;
  readonly linearTeams?: string[];
  readonly model?: string;
  readonly effort?: string;
  readonly modelSelection?: ModelSelection | null;
  readonly workType?: string;
  readonly environment?: string;
};
export type SetAdmission = {
  readonly kind: "set_admission";
  readonly projectId: string;
  readonly mode: "manual" | "auto";
  readonly maxOpen: number;
};
export type SettingsAction = ChangeProject | SetAdmission;
export type ProjectAction = AddProject | ControlProject | SettingsAction;
/** Everything here names exactly what the page showed, so the factory can refuse it once that has changed. */
export type Action = TicketAction | ProjectAction | OpenFolder | ChooseVersion | OwnAction;
export type OwnAction =
  | (Pick<Parameters<Client["addOwn"]>[0], "name" | "why" | "files"> & {
      readonly kind: "add_own";
      readonly entryKind: "instruction" | "skill";
    })
  | { readonly kind: "undo_own"; readonly commit: string };
/** When the factory updates itself. The answer has no receipt, and the same ID again counts once. */
export type ChooseVersion = { readonly kind: "choose_version"; readonly choice: "now" | "once-idle" | "cancel" };
/** Opening a run’s folder locally has an immediate answer and no command receipt. */
export type OpenFolder = { readonly kind: "open_folder"; readonly itemId: string; readonly runId: string };

/** One press of a button. The same ID again is the same press, so the factory carries it out once. */
export interface Press<A extends Action = Action> {
  readonly commandId: string;
  readonly action: A;
}

export type AddField = Exclude<keyof AddProject, "kind">;
type KeptFolder = Pick<TakeoverDetails["folders"][number], "path" | "until" | "resumeCommand"> & {
  readonly copyPath?: false;
};
export interface Handoff {
  readonly details?: Pick<TakeoverDetails, "actor" | "at" | "branch" | "pullRequest"> & {
    readonly folders: readonly KeptFolder[];
  };
  readonly folders?: readonly KeptFolder[];
  readonly waiting?: true;
}
export type Outcome =
  | {
      readonly state: "done";
      readonly itemId?: string;
      readonly turnId?: string;
      readonly already?: true;
      readonly opened?: Opened;
      /** What the factory says of its update after a choice. */
      readonly version?: Version;
    }
  /** The factory has stored it, and its worker still has to carry it out. */
  | { readonly state: "accepted" }
  /**
   * Nothing was done. `reason` is the stored reason of a refusal, which says more than the code. With `receipt` the
   * factory has stored the refusal of this very press. Without it, only this try was refused. `fields` are those that
   * can't be used, where that is known.
   */
  | {
      readonly state: "refused";
      readonly code: string;
      readonly reason?: string;
      readonly receipt?: true;
      readonly fields?: readonly AddField[];
    }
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
/** What the owner typed. The client judges it by its own rule before it sends anything. */
const typed = (value: unknown): value is string => typeof value === "string" && value.length <= TEXT_LIMIT;
const maybe = (check: (value: unknown) => boolean) => (value: unknown) => value === undefined || check(value);

function modelSelection(value: unknown): boolean {
  if (value === null) return true;
  if (!Array.isArray(value) || value.length < 1 || value.length > 32) return false;
  const seen = new Set<string>();
  for (const entry of value) {
    if (
      !entry ||
      typeof entry !== "object" ||
      Object.keys(entry).length !== 3 ||
      !id(entry.provider) ||
      !id(entry.model) ||
      !id(entry.effort)
    )
      return false;
    const key = `${entry.provider}/${entry.model}`;
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

function ownFiles(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.every(
      (file) =>
        file &&
        typeof file === "object" &&
        !Array.isArray(file) &&
        Object.keys(file).every((key) => key === "path" || key === "content") &&
        typeof file.path === "string" &&
        typeof file.content === "string",
    )
  );
}

const FIELDS: Readonly<Record<Action["kind"], Readonly<Record<string, (value: unknown) => boolean>>>> = {
  approve: { approvalId: id, digest },
  reject: { approvalId: id, digest, text },
  send_back: { approvalId: id, digest, text },
  start: { ticket: id },
  take_over: { itemId: id },
  stop: { itemId: id, runId: id },
  open_folder: { itemId: id, runId: id },
  report: { stepId: id, revision: id, outcome: (v) => v === "done" || v === "failed" || v === "unsure" },
  direction: {
    itemId: id,
    revision: id,
    traversalId: id,
    digest,
    choice: (v) => typeof v === "string" && /^(?:[1-6]|decline)$/.test(v),
  },
  answer: {
    itemId: id,
    pipelineId: id,
    questionId: id,
    revision: id,
    option: (v) => Number.isInteger(v) && Number(v) >= 1 && Number(v) <= 6,
  },
  resume: { itemId: id, revision: id, runId: maybe(id) },
  cancel: { itemId: id, revision: id, reason: maybe(text) },
  ask: { itemId: id, text: (v) => text(v) && v.length <= 4096 },
  instruct: { itemId: id, runId: id, revision: id, text },
  add_project: { repository: typed, linearTeam: typed, name: maybe(typed) },
  stop_project: { projectId: id, revision: id },
  start_project: { projectId: id, revision: id },
  change_project: {
    projectId: id,
    revision: id,
    linearTeams: maybe((v) => Array.isArray(v) && v.length >= 1 && v.length <= 20 && v.every(typed)),
    model: maybe(id),
    effort: maybe(id),
    modelSelection: maybe(modelSelection),
    workType: maybe(id),
    environment: maybe(isEnvironmentChange),
  },
  set_admission: {
    projectId: id,
    mode: (v) => v === "manual" || v === "auto",
    maxOpen: (v) => Number.isInteger(v) && Number(v) >= 1 && Number(v) <= 2_147_483_647,
  },
  choose_version: { choice: (v) => v === "now" || v === "once-idle" || v === "cancel" },
  add_own: {
    entryKind: (v) => v === "instruction" || v === "skill",
    name: typed,
    why: typed,
    files: ownFiles,
  },
  undo_own: { commit: id },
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

const OPERATIONS: Readonly<
  Record<Exclude<Action["kind"], "add_project" | "open_folder" | "choose_version" | OwnAction["kind"]>, string>
> = {
  approve: "SubmitApprovalDecision",
  reject: "SubmitApprovalDecision",
  send_back: "SendBackApproval",
  start: "SubmitIntake",
  take_over: "TakeOverWork",
  stop: "StopWork",
  report: "HumanReport",
  direction: "SubmitDirection",
  answer: "AnswerAsk",
  resume: "ResumeWork",
  cancel: "CancelWork",
  ask: "AskTicket",
  instruct: "SubmitSteer",
  stop_project: "ControlProjectLifecycle",
  start_project: "ControlProjectLifecycle",
  change_project: "ChangeProject",
  set_admission: "SetAdmission",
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

export function canTakeOver(client: Client): boolean {
  return typeof client.takeOverWork === "function";
}

class Refused extends Error {
  readonly code: string;
  readonly fields: readonly AddField[] | undefined;
  constructor(code: string, fields?: readonly AddField[]) {
    super(code);
    this.code = code;
    this.fields = fields;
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
  if (operationName === OPERATIONS.ask && resultingRef) return { state: "done", turnId: resultingRef.id };
  if (operationName !== OPERATIONS.start || !resultingRef) return { state: "done" };
  return { state: "done", itemId: resultingRef.id, ...(resultingRef.kind === "running_item" && { already: true }) };
}

/** Sends what the owner pressed. It never says that something is done before the factory has confirmed it. */
export function boardActions(login: { readonly baseUrl: string; readonly token: string; readonly projectId: string }) {
  const client = createClient(login);
  const call = { timeoutMs: WITHIN_MS };
  /** Presses on their way. The same press sent again meanwhile waits for the same answer. */
  const underWay = new Map<string, Promise<Outcome>>();
  // Keep owner-only handoff data in this project's server process for page reloads.
  const handoffs = new Map<string, Handoff | { commandId: Receipt["commandId"] }>();
  const takingOver = new Set<string>();

  function keepHandoff(itemId: string, handoff: Handoff | { commandId: Receipt["commandId"] }) {
    handoffs.set(itemId, handoff);
    if (handoffs.size > 100) {
      const oldest = handoffs.keys().next().value;
      if (oldest !== undefined) handoffs.delete(oldest);
    }
  }

  async function takeover(itemId: string): Promise<Handoff> {
    if (takingOver.has(itemId)) return { waiting: true };
    let saved = handoffs.get(itemId);
    if (!saved) return {};
    if ("commandId" in saved) {
      const { commandId } = saved;
      takingOver.add(itemId);
      try {
        const receipt = await earlier(commandId).catch(() => null);
        if (receipt === null) return { waiting: true };
        if (
          receipt?.commandId !== commandId ||
          receipt.projectId !== login.projectId ||
          receipt.operationName !== OPERATIONS.take_over
        ) {
          handoffs.delete(itemId);
          return {};
        }
        if (receipt.disposition === "accepted") return { waiting: true };
        handoffs.delete(itemId);
        if (receipt.disposition !== "applied") return {};
        await askTakeover(commandId, itemId).catch(() => undefined);
        saved = handoffs.get(itemId);
        if (!saved || "commandId" in saved) return {};
      } finally {
        takingOver.delete(itemId);
      }
    }
    const folders = (saved.details?.folders ?? saved.folders ?? []).filter(
      ({ until }) => Date.parse(until) > Date.now(),
    );
    return saved.details ? { details: { ...saved.details, folders } } : { folders };
  }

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

  /**
   * Whether the client refuses to send this at all. It judges a request before it asks `beforeSend`, and here that sends
   * nothing. Without this a request that never left would look like one whose answer got lost.
   */
  async function isUnfit(ask: (dry: Client) => Promise<unknown>): Promise<boolean> {
    const fit = new Error("The request could be sent");
    const dry = createClient({ ...login, beforeSend: () => Promise.reject(fit) });
    return ask(dry).then(
      () => false,
      (error: unknown) => error !== fit,
    );
  }

  /** The answer says only that the factory has the request. What comes of it the list of all projects tells. */
  async function add(requestId: string, { kind: _, ...input }: AddProject): Promise<Outcome> {
    if (await isUnfit((dry) => dry.requestProject({ requestId, ...input }))) {
      const good = { requestId: randomUUID(), repository: "a/a", linearTeam: "A" };
      const fields: AddField[] = [];
      for (const field of ["repository", "linearTeam", "name"] as const)
        if (
          input[field] !== undefined &&
          (await isUnfit((dry) => dry.requestProject({ ...good, [field]: input[field] })))
        )
          fields.push(field);
      throw new Refused("invalid_request", fields);
    }
    const { state } = await client.requestProject({ requestId, ...input }, call);
    return state === "refused" ? { state: "refused", code: "project_refused", receipt: true } : { state: "accepted" };
  }

  async function control(commandId: Receipt["commandId"], action: ControlProject): Promise<Receipt> {
    const command = {
      commandId,
      schemaId: "urn:factory:projects:ProjectLifecycleCommand:1",
      expectedRevision: action.revision,
      payload: { variant: action.kind === "stop_project" ? "suspend" : "resume" },
    } satisfies Parameters<Client["controlProjectLifecycle"]>[0];
    if (await isUnfit((dry) => dry.controlProjectLifecycle(command))) throw new Refused("invalid_request");
    return client.controlProjectLifecycle(command, call);
  }

  async function requireOperations(...needed: string[]) {
    const available = await client.getProjectCapabilities(call).catch((error: unknown) => {
      if (error instanceof ApiError && error.problem.code === "unauthenticated") throw error;
      return undefined;
    });
    if (!available || available.projectId !== login.projectId) throw new Refused("not_sent");
    if (!needed.every((op) => available.operations.includes(op))) throw new Refused("unsupported");
  }

  async function send(
    commandId: Receipt["commandId"],
    action: Exclude<Action, AddProject | OpenFolder | ChooseVersion | OwnAction | { kind: "take_over" }>,
  ): Promise<Receipt> {
    switch (action.kind) {
      case "ask": {
        const chat = chatClient(client);
        if (!chat) throw new Refused("unsupported");
        await requireOperations("GetTicketChat", OPERATIONS.ask);
        return chat.askTicket(
          action.itemId,
          { commandId, schemaId: "urn:factory:human-desk:AskTicket:1", payload: { text: action.text } },
          call,
        );
      }
      case "stop":
        await requireOperations(OPERATIONS.stop);
        return client.stopWork(
          action.itemId,
          {
            commandId,
            schemaId: "urn:factory:work:StopWork:1",
            payload: { runId: action.runId as Parameters<Client["stopWork"]>[1]["payload"]["runId"] },
          },
          call,
        );
      case "report":
        await requireOperations("ListHumanSteps", "GetHumanStepDetails", OPERATIONS.report);
        return client.humanReport(
          action.stepId,
          {
            commandId,
            schemaId: "urn:factory:human-desk:HumanReportRequest:1",
            expectedRevision: action.revision,
            payload: { commandId, outcome: action.outcome },
          },
          call,
        );
      case "direction":
        await requireOperations("GetResearchResult", OPERATIONS.direction);
        return client.submitDirection(
          action.itemId,
          {
            commandId,
            schemaId: "urn:factory:work:SubmitDirection:1",
            expectedRevision: action.revision,
            payload: {
              traversalId: action.traversalId,
              resultDigest: action.digest as Receipt["normalizedInputDigest"],
              choice: action.choice,
            },
          },
          call,
        );
      case "answer":
        await requireOperations(OPERATIONS.answer);
        return client.answerAsk(
          action.pipelineId,
          {
            commandId,
            schemaId: "urn:factory:human-desk:AnswerAsk:1",
            expectedRevision: action.revision,
            payload: {
              askId: action.questionId,
              replyTo: action.questionId,
              choice: { variant: "option", optionId: `o${action.option}` },
            },
          },
          call,
        );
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
      case "change_project": {
        const { kind: _, projectId: __, revision: expectedRevision, ...payload } = action;
        const fields = Object.keys(payload).length;
        if (!fields || (payload.modelSelection !== undefined && fields !== 1)) throw new Refused("invalid_request");
        const command = {
          commandId,
          schemaId: "urn:factory:projects:ChangeProjectCommand:1",
          expectedRevision,
          payload,
        } satisfies Parameters<Client["changeProject"]>[0];
        if (await isUnfit((dry) => dry.changeProject(command))) throw new Refused("invalid_request");
        await requireOperations(OPERATIONS.change_project);
        return client.changeProject(command, call);
      }
      case "set_admission": {
        await requireOperations(OPERATIONS.set_admission);
        const { mode, maxOpen } = action;
        return client.setAdmission(
          { commandId, schemaId: "urn:factory:intake:SetAdmission:1", payload: { mode, maxOpen } },
          call,
        );
      }
      case "stop_project":
      case "start_project":
        return control(commandId, action);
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

  async function askTakeover(commandId: Receipt["commandId"], itemId: string, timeoutMs = WITHIN_MS) {
    let details: Handoff["details"];
    const folders: KeptFolder[] = [];
    function folder(path: string, until: string, resumeCommand?: string): KeptFolder {
      return {
        path,
        until,
        ...(writeUnseen(path) !== path && { copyPath: false as const }),
        ...(resumeCommand &&
          writeUnseen(path) === path &&
          writeUnseen(resumeCommand) === resumeCommand && { resumeCommand }),
      };
    }
    const options: CallOptions = {
      timeoutMs,
      onTakeoverDetails: ({ actor, at, branch, pullRequest, folders }) => {
        details = {
          actor,
          at,
          branch,
          pullRequest,
          folders: folders.map(({ path, until, resumeCommand }) => folder(path, until, resumeCommand)),
        };
      },
      onKeptFolder: (path, until, conversation) => {
        folders.push(
          folder(path, until, conversation && resumeTakenOverConversation(path, conversation.program, conversation.id)),
        );
      },
    };
    const receipt = await client.takeOverWork(
      itemId,
      { commandId, schemaId: "urn:factory:work:TakeOverWork:1", payload: {} },
      options,
    );
    if (
      receipt.operationName === OPERATIONS.take_over &&
      receipt.disposition === "applied" &&
      (details || folders.length)
    ) {
      keepHandoff(itemId, details ? { details } : { folders });
    }
    return receipt;
  }

  async function takeOver(commandId: Receipt["commandId"], itemId: string): Promise<Outcome> {
    if (takingOver.has(itemId)) return { state: "refused", code: "busy", reason: "takeover_under_way" };
    takingOver.add(itemId);
    try {
      await requireOperations(OPERATIONS.take_over);
      if (!canTakeOver(client)) throw new Refused("unsupported");
      let receipt = await askTakeover(commandId, itemId, 180_000);
      if (receipt.operationName !== OPERATIONS.take_over) return { state: "refused", code: "IDEMPOTENCY_CONFLICT" };
      if (receipt.disposition === "accepted") {
        const settled = await client.awaitDisposition(commandId, { timeoutMs: SETTLE_MS }).catch(() => undefined);
        if (!settled || !("projectId" in settled) || settled.disposition === "accepted") {
          keepHandoff(itemId, { commandId });
          return { state: "accepted" };
        }
        receipt = settled;
        if (receipt.operationName !== OPERATIONS.take_over) return { state: "refused", code: "IDEMPOTENCY_CONFLICT" };
        // The receipt confirms the stop and takeover. Send the same command only to recover its handoff.
        if (receipt.disposition === "applied") await askTakeover(commandId, itemId).catch(() => undefined);
      }
      return outcomeOf(receipt);
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.problem.code === "POLICY_STORE_UNAVAILABLE" &&
        error.problem.title === TAKEOVER_DETAILS_UNAVAILABLE
      )
        return { state: "done" };
      throw error;
    } finally {
      takingOver.delete(itemId);
    }
  }

  async function carryOut({ commandId: given, action }: Press): Promise<Outcome> {
    const commandId = given as Receipt["commandId"];
    try {
      if (action.kind === "take_over") return await takeOver(commandId, action.itemId);
      if (action.kind === "add_project") return await add(commandId, action);
      if (action.kind === "choose_version") {
        const { answer } = await client.chooseNewVersion({ requestId: commandId, choice: action.choice }, call);
        return { state: "done", version: versionIn(answer, true) };
      }
      if (action.kind === "add_own" || action.kind === "undo_own") {
        const ask = (to: Client) =>
          action.kind === "add_own"
            ? to.addOwn(
                { requestId: given, kind: action.entryKind, name: action.name, why: action.why, files: action.files },
                call,
              )
            : to.undoOwn({ requestId: given, commit: action.commit }, call);
        if (await isUnfit(ask)) throw new Refused("invalid_request");
        const { requestId, answer } = await ask(client);
        if (requestId !== given) return { state: "unknown" };
        if (answer.variant === "refused") return { state: "refused", code: "own_refused", reason: answer.reason };
        return answer.variant === "unchanged" ? { state: "done", already: true } : { state: "done" };
      }
      if (action.kind === "open_folder") {
        const runs = runClient(client);
        if (!runs) throw new Refused("unsupported");
        type Input = Parameters<typeof runs.openRunFolder>[0];
        const { itemId, runId } = action;
        const { requestId, answer } = await runs.openRunFolder(
          {
            requestId: given,
            targetProjectId: login.projectId as Input["targetProjectId"],
            itemId: itemId as Input["itemId"],
            runId: runId as NonNullable<Input["runId"]>,
          },
          call,
        );
        if (requestId !== given) return { state: "unknown" };
        if (answer.variant === "refused") return { state: "refused", code: "open_refused", reason: answer.reason };
        if (answer.runId !== runId) return { state: "unknown" };
        return { state: "done", opened: { editor: answer.editor, warning: answer.warning } };
      }
      let receipt = await send(commandId, action);
      if (receipt.operationName !== OPERATIONS[action.kind]) return { state: "refused", code: "IDEMPOTENCY_CONFLICT" };
      if (receipt.disposition === "accepted" && action.kind !== "change_project") {
        const settled = await client.awaitDisposition(commandId, { timeoutMs: SETTLE_MS }).catch(() => undefined);
        if (!settled || !("projectId" in settled)) return { state: "accepted" };
        receipt = settled;
      }
      return outcomeOf(receipt);
    } catch (error) {
      if (error instanceof Refused)
        return { state: "refused", code: error.code, ...(error.fields && { fields: error.fields }) };
      const code = error instanceof ApiError ? error.problem.code : undefined;
      if (code !== undefined && !UNSURE.includes(code)) return { state: "refused", code };
      console.error(`The factory gave no usable answer to a command: ${code ?? "no answer"}`);
      return { state: "unknown" };
    }
  }

  const act = (press: Press): Promise<Outcome> => {
    const key = JSON.stringify(press);
    const running = underWay.get(key);
    if (running) return running;
    const answer = carryOut(press).finally(() => underWay.delete(key));
    underWay.set(key, answer);
    return answer;
  };
  return Object.assign(act, { takeover });
}
