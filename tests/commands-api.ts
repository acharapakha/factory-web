// The factory's commands that the engine's development API doesn't answer yet. Everything else goes on to that one.

import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type IncomingMessage, request, type ServerResponse } from "node:http";
import type { TestContext } from "node:test";
import capabilities from "@acharapakha/factory-client/examples/projects/ProjectCapabilities/available.json" with {
  type: "json",
};

interface Body {
  readonly commandId: string;
  readonly schemaId: string;
  readonly expectedRevision?: string;
  readonly payload: Readonly<Record<string, unknown>>;
}
export interface Call {
  readonly operation: string;
  readonly path: string;
  readonly body: Body;
}
type Decline = { readonly code: string; readonly reason?: string };

const AT = "2030-01-01T10:00:00.000Z";
const LABELS = { untrusted: false, sensitive: false, uSources: [], sSources: [] };
const OPERATIONS: readonly (readonly [RegExp, string, string])[] = [
  [/\/admission\/policy$/, "SetAdmission", "admission"],
  [/\/admission\/drain$/, "DrainAdmission", "admission"],
  [/\/commands\/stop$/, "StopWork", "item"],
  [/\/reports$/, "HumanReport", "item"],
  [/\/direction$/, "SubmitDirection", "item"],
  [/\/intakes$/, "SubmitIntake", "item"],
  [/\/commands\/resume$/, "ResumeWork", "item"],
  [/\/commands\/cancel$/, "CancelWork", "item"],
  [/\/commands\/steer$/, "SubmitSteer", "citation"],
  [/\/send-back$/, "SendBackApproval", "approval"],
  [/\/responses$/, "SubmitApprovalDecision", "approval"],
];
const bodyOf = async (request: IncomingMessage) => {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part);
  return Buffer.concat(parts);
};

/** Like the real API it stores one receipt for each command ID and gives it again for the same command. */
export async function commandsApi(t: TestContext, upstream?: string) {
  const calls: Call[] = [];
  const receipts = new Map<string, { readonly same: string; readonly receipt: object }>();
  const admissions = new Map<string, object>();
  const initial = { mode: "manual", maxOpen: 1, draining: false, revision: 1, activeItemIds: [] };
  const remarks: { id: string; runId: string; text: string; state: string }[] = [];
  const control = {
    /** The next command of this operation is stored, and its answer gets lost. */
    lose: undefined as string | undefined,
    /** Receipts can't be read, though the same command again still gets its own. */
    hideReceipts: false,
    decline: undefined as Decline | undefined,
    /** How the factory wants an approval confirmed, when no other API answers for it. */
    method: "yes" as "yes" | "totp",
    /** How often that question was asked for. */
    asked: 0,
    writer: "run-1" as string | undefined,
    question: false,
    operations: undefined as string[] | undefined,
    steps: [] as readonly object[],
  };
  const say = (response: ServerResponse, status: number, body: object) =>
    response
      .writeHead(status, {
        "Content-Type": status < 400 ? "application/json" : "application/problem+json",
        "Cache-Control": "no-store",
      })
      .end(JSON.stringify(body));
  const problem = (response: ServerResponse, status: number, code: string) =>
    say(response, status, {
      type: `urn:factory:problem:${code}`,
      title: code,
      status,
      code,
      retryable: false,
      correlationId: "request-1",
    });

  const challenge = (pathname: string) => ({
    projectId: "proj-1",
    approvalId: /\/approvals\/([^/]+)\//.exec(pathname)?.[1],
    challengeId: "challenge-1",
    method: control.method,
    state: "issued",
    expiresAt: "2099-01-01T10:00:00.000Z",
  });

  /** Like the real API: an instruction is for one agent and for the conversation as it was read. */
  function unheard(revision: string | undefined, { target }: Body["payload"]): Decline | undefined {
    if ((target as { readonly runId?: string }).runId !== control.writer)
      return { code: "attempt_superseded", reason: "writer_finished" };
    return revision === `talk-${remarks.length}` ? undefined : { code: "stale_revision" };
  }

  function store(
    operation: string,
    kind: string,
    { commandId, schemaId, expectedRevision, payload }: Body,
    projectId = "proj-1",
  ) {
    const declined =
      operation === "SubmitSteer" ? (control.decline ?? unheard(expectedRevision, payload)) : control.decline;
    control.decline = undefined;
    const id = operation === "SubmitIntake" ? "item-30" : `ref-${calls.length}`;
    if (!declined && operation === "SubmitSteer")
      remarks.push({ id, runId: "run-1", text: String(payload.text), state: "pending" });
    if (!declined && (operation === "SetAdmission" || operation === "DrainAdmission"))
      admissions.set(projectId, { ...(admissions.get(projectId) ?? initial), ...payload, revision: calls.length + 1 });
    const receipt = {
      instanceId: "inst-1",
      projectId,
      commandId,
      principalScopeId: "principal-1",
      operationName: operation,
      normalizedInputDigest: `sha256:${"ab".repeat(32)}`,
      originalSchemaId: schemaId,
      actor: { instanceId: "inst-1", actorId: "actor-1", kind: "human" },
      acceptedAt: AT,
      causation: { variant: "request", requestId: commandId, correlationId: commandId },
      servingBuild: "build-1",
      ...(declined
        ? {
            disposition: "declined",
            decline: {
              code: declined.code,
              recovery: declined.reason ? { variant: "ref", recoveryRef: declined.reason } : { variant: "none" },
            },
          }
        : {
            disposition: "applied",
            resultingRef: {
              projectId,
              kind,
              id,
              schemaId: kind === "admission" ? "urn:factory:intake:Admission:1" : "urn:factory:messaging:Message:1",
              labels: LABELS,
              provenanceRef: "prov-1",
            },
          }),
    };
    receipts.set(commandId, { same: JSON.stringify([operation, expectedRevision, payload]), receipt });
    return receipt;
  }

  const server = createServer(async (asked, response) => {
    const path = asked.url ?? "";
    const { pathname } = new URL(path, "http://factory");
    const sent = await bodyOf(asked);
    const on = () => {
      if (!upstream) return problem(response, 404, "access_denied");
      const to = new URL(path, upstream);
      const onward = request(to, { method: asked.method, headers: { ...asked.headers, host: to.host } }, (reply) => {
        response.writeHead(reply.statusCode ?? 500, reply.headers);
        reply.pipe(response);
      });
      onward.on("error", () => response.destroy());
      onward.end(sent);
    };
    const projectId = /\/projects\/([^/]+)\//.exec(pathname)?.[1];
    const itemId = /\/work\/([^/]+)\//.exec(pathname)?.[1];
    if (asked.method === "GET") {
      if (projectId && pathname.endsWith("/admission") && (!upstream || admissions.has(projectId)))
        return say(response, 200, { projectId, ...(admissions.get(projectId) ?? initial) });
      if (projectId && pathname.endsWith("/capabilities") && control.operations)
        return say(response, 200, { ...capabilities.value, projectId, operations: control.operations });
      const known = receipts.get(/\/commands\/([^/]+)$/.exec(pathname)?.[1] ?? "");
      if (known && !control.hideReceipts) return say(response, 200, known.receipt);
      const runId = control.writer && { runId: control.writer };
      const revision = `talk-${remarks.length}`;
      if (pathname.endsWith("/talk")) return say(response, 200, { itemId, revision, ...runId, entries: remarks });
      if (pathname.endsWith("/talk/thread")) {
        const question = {
          variant: "question",
          id: "question-1",
          runId: "run-1",
          sequence: 1,
          text: "Which of the two tables is the right one?",
          options: ["The old one", "The new one"],
          revision: "1",
          openedAt: AT,
          waitUntil: "2099-01-01T10:00:00.000Z",
          state: "open",
        };
        const entries = control.question && itemId === "item-1" ? [question] : [];
        return say(response, 200, {
          itemId,
          pipelineId: "pipeline-1",
          revision,
          ...runId,
          reviewedThrough: 0,
          entries,
        });
      }
      if (pathname.endsWith("/human-steps")) return say(response, 200, { projectId: "proj-1", items: control.steps });
      if (pathname.endsWith("/returns"))
        return say(response, 200, {
          projectId: "proj-1",
          approvalId: /\/approvals\/([^/]+)\//.exec(pathname)?.[1],
          scopeDigest: `sha256:${"a".repeat(64)}`,
          state: "possible",
          used: 0,
          limit: 2,
        });
      if (!upstream && pathname.endsWith("/question")) return say(response, 200, challenge(pathname));
      return on();
    }
    if (!upstream && pathname.endsWith("/challenges")) {
      control.asked += 1;
      return say(response, 202, store("IssueApprovalChallenge", "approval_challenge", JSON.parse(sent.toString())));
    }
    const [, operation, kind] = OPERATIONS.find(([form]) => form.test(pathname)) ?? [];
    if (!operation || !kind) return on();
    const body: Body = JSON.parse(sent.toString());
    calls.push({ operation, path: pathname, body });
    // The development API decides about approvals itself.
    if (
      operation === "SubmitApprovalDecision" &&
      upstream &&
      control.lose !== operation &&
      !receipts.has(body.commandId)
    )
      return on();
    const known = receipts.get(body.commandId);
    if (known && known.same !== JSON.stringify([operation, body.expectedRevision, body.payload]))
      return problem(response, 409, "IDEMPOTENCY_CONFLICT");
    const receipt = known?.receipt ?? store(operation, kind, body, projectId);
    if (control.lose === operation) {
      control.lose = undefined;
      return response.destroy();
    }
    return say(response, 202, receipt);
  }).listen(0, "127.0.0.1");
  t.after(() => {
    server.close();
    server.closeAllConnections();
  });
  await once(server, "listening");
  const at = server.address();
  assert.ok(at && typeof at === "object");
  return { url: `http://127.0.0.1:${at.port}`, calls, control, stored: () => receipts.size };
}
